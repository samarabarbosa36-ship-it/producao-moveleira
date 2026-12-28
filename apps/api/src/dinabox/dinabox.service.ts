import type { LotMeta } from './dinabox.controller';
import { MaterialInfoService } from '../materials/material-info.service';
import { BoardEventsService } from '../board/board-events.service';
import { BadGatewayException, BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { CatalogService } from '../catalog/catalog.service';
import { buildLines, explodeProject, summarize } from './explode';
import { ImportsService } from '../imports/imports.service';
import { lotCsvRows, toCsv } from './lot-csv';

/** Endereço da API do Dinabox, o mesmo que o plugin do Speedy usa. */
const BASE = () => (process.env.DINABOX_URL ?? 'https://www.dinabox.app/api/v1').replace(/\/$/, '');

// A senha do Dinabox fica cifrada com uma chave derivada do segredo do servidor (JWT_SECRET).
const key = () => createHash('sha256').update(`${process.env.JWT_SECRET ?? ''}:dinabox`).digest();
export function encrypt(text: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}
export function decrypt(blob: string): string {
  const [iv, tag, enc] = blob.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

@Injectable()
export class DinaboxService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly catalog: CatalogService, private readonly imports: ImportsService, private readonly board: BoardEventsService, private readonly materialInfo: MaterialInfoService) {}

  async getSettings() {
    const s = await this.prisma.dinaboxSettings.findUnique({ where: { id: 1 } });
    return { username: s?.username ?? '', hasPassword: !!s?.passwordEnc, updatedAt: s?.updatedAt ?? null };
  }

  async saveSettings(username: string, password: string | null, userId: string) {
    const current = await this.prisma.dinaboxSettings.findUnique({ where: { id: 1 } });
    if (!password && !current) throw new BadRequestException('Informe a senha do Dinabox.');
    const passwordEnc = password ? encrypt(password) : current!.passwordEnc;
    await this.prisma.dinaboxSettings.upsert({
      where: { id: 1 }, create: { id: 1, username, passwordEnc, updatedById: userId }, update: { username, passwordEnc, updatedById: userId },
    });
    await this.audit.log({ userId, action: 'alterar-login-dinabox', entity: 'dinabox', details: { username, senhaAlterada: !!password } });
    return this.getSettings();
  }

  private async token(): Promise<string> {
    const s = await this.prisma.dinaboxSettings.findUnique({ where: { id: 1 } });
    if (!s) throw new BadRequestException('Cadastre o usuário e a senha do Dinabox em Configurações > Dinabox.');
    let password: string;
    try {
      password = decrypt(s.passwordEnc);
    } catch {
      throw new BadRequestException('Não foi possível ler a senha salva do Dinabox (a chave do servidor mudou). Cadastre a senha de novo.');
    }
    const res = await this.call(`${BASE()}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
      body: new URLSearchParams({ username: s.username, password }).toString(),
    });
    const body: any = await res.json().catch(() => null);
    if (!res.ok || !body?.token) throw new BadGatewayException('O Dinabox recusou o login. Confira o usuário e a senha em Configurações > Dinabox.');
    return String(body.token);
  }

  private async call(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
    } catch {
      throw new BadGatewayException('Não foi possível falar com o Dinabox. Verifique a internet do servidor.');
    }
  }

  async testLogin() {
    await this.token();
    return { ok: true };
  }

  /** Busca o projeto pelo código do Dinabox, guarda o JSON e devolve o projeto do sistema. */
  async importFromApi(code: string, userId: string) {
    const clean = code.trim();
    if (!/^\d{4,20}$/.test(clean)) throw new BadRequestException('O código do projeto do Dinabox tem só números (ex.: 0717815036).');
    const token = await this.token();
    const res = await this.call(`${BASE()}/project?project_id=${encodeURIComponent(clean)}`, {
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    });
    const body: any = await res.json().catch(() => null);
    if (!res.ok || !body?.project_id) {
      throw new BadGatewayException(res.status === 404 || !body?.project_id ? `O Dinabox não encontrou o projeto ${clean}.` : `O Dinabox respondeu com erro ${res.status}.`);
    }
    return this.saveProject(body, 'api', userId);
  }

  async saveProject(raw: any, source: 'api' | 'arquivo' | '3d', userId: string) {
    if (!raw?.project_id || !Array.isArray(raw.woodwork)) {
      throw new BadRequestException('Este arquivo não é um projeto do Dinabox (falta project_id ou woodwork). Envie o pedido.json.');
    }
    const code = String(raw.project_id).trim();
    const name = String(raw.project_description ?? '').trim() || `Projeto ${code}`;
    const client = String(raw.project_customer_name ?? '').trim() || null;
    const project = await this.prisma.project.upsert({
      where: { code },
      create: { code, name, client },
      update: { name, ...(client ? { client } : {}) },
    });
    const imp = await this.prisma.dinaboxImport.create({
      data: {
        projectId: project.id, dinaboxId: code, version: Number.isFinite(Number(raw.project_version)) ? Number(raw.project_version) : null,
        source, raw, createdById: userId,
      },
    });
    await this.audit.log({ userId, action: 'importar-dinabox', entity: 'project', entityId: project.id, details: { code, versao: imp.version, origem: source } });
    // Fabricante, linha e foto dos materiais usados no projeto (só completa o que está em branco no cadastro).
    await this.materialInfo.afterImport(raw).catch(() => undefined);
    return { projectId: project.id, importId: imp.id, code, name, client };
  }

  private async latest(projectId: string) {
    const imp = await this.prisma.dinaboxImport.findFirst({ where: { projectId }, orderBy: { createdAt: 'desc' }, include: { project: true, createdBy: { select: { name: true } } } });
    if (!imp) throw new NotFoundException('Este projeto ainda não foi buscado no Dinabox.');
    return imp;
  }

  /** Itens do projeto (com regras e roteiro do cadastro atual) e o resumo por etapa. */
  async rawJson(projectId: string) {
    const imp = await this.latest(projectId);
    return { name: `pedido-${imp.project.code}-v${imp.version ?? 0}.json`, raw: imp.raw };
  }

  async projectItems(projectId: string) {
    const imp = await this.latest(projectId);
    const cat = await this.catalog.forExplode();
    const lines = buildLines(explodeProject(imp.raw), cat.rules, cat.products).map((l) => ({ ...l, projectCode: imp.project.code }));
    const raw = imp.raw as any;
    return {
      import: { id: imp.id, version: imp.version, source: imp.source, createdAt: imp.createdAt, createdBy: imp.createdBy.name },
      project: {
        id: imp.project.id, code: imp.project.code, name: imp.project.name, client: imp.project.client,
        designId: imp.source === '3d' ? raw.design_id ?? null : null,
        author: raw.project_author_name ?? null, status: raw.project_status ?? null, lastModified: raw.project_last_modified ?? null,
        modules: (raw.woodwork ?? []).length,
      },
      catalogEmpty: cat.products.length === 0,
      lines,
      groups: summarize(lines, cat.products, cat.operationOrder),
    };
  }

  /** Lista combinada de vários projetos (ex.: os cômodos de um mesmo cliente, antes de montar o lote). */
  async needs(projectIds: string[]) {
    if (!projectIds.length) throw new BadRequestException('Escolha pelo menos um projeto.');
    const cat = await this.catalog.forExplode();
    const all = [];
    const projects = [];
    for (const id of projectIds) {
      const imp = await this.latest(id);
      projects.push({ id, code: imp.project.code, name: imp.project.name, client: imp.project.client });
      all.push(...buildLines(explodeProject(imp.raw), cat.rules, cat.products).map((l) => ({ ...l, projectCode: imp.project.code })));
    }
    return { projects, groups: summarize(all, cat.products, cat.operationOrder) };
  }

  /** Sugestão de número para o próximo lote: o maior número de lote já usado + 1. */
  async nextLotCode() {
    const rows = await this.prisma.lot.findMany({ select: { code: true } });
    const max = rows.reduce((m, r) => (/^\d+$/.test(r.code) ? Math.max(m, Number(r.code)) : m), 0);
    return { code: String(max + 1) };
  }

  /**
   * Cria o lote a partir de um ou mais projetos do Dinabox: gera o mesmo CSV de corte que o Speedy exportaria
   * e abre a conferência da importação (a mesma tela do CSV). Nada é gravado como lote até confirmar.
   */
  async createLot(projectIds: string[], lotCode: string, userId: string, meta?: LotMeta) {
    if (!projectIds.length) throw new BadRequestException('Escolha pelo menos um projeto.');
    if (!/^[\w-]{1,30}$/.test(lotCode)) throw new BadRequestException('Número do lote inválido.');
    if (await this.prisma.lot.findFirst({ where: { code: lotCode, status: { not: 'CANCELADO' } } })) {
      throw new BadRequestException(`Já existe o lote ${lotCode}.`);
    }
    // Só projeto aprovado pelos chefes vira lote (decisão do Michael, 08/12). Vale a última aprovação de cada projeto.
    const ids = [...new Set(projectIds)];
    const appr = await this.prisma.projectApproval.findMany({ where: { projectId: { in: ids } }, orderBy: { requestedAt: 'desc' }, select: { projectId: true, status: true } });
    const last = new Map<string, string>();
    for (const a of appr) if (!last.has(a.projectId)) last.set(a.projectId, a.status);
    const notOk = ids.filter((id) => last.get(id) !== 'APROVADO');
    if (notOk.length) {
      const ps = await this.prisma.project.findMany({ where: { id: { in: notOk } }, select: { code: true } });
      throw new BadRequestException(`Projeto ainda não aprovado: ${ps.map((p) => p.code).join(', ')}. Envie para aprovação (tela do projeto) e espere os chefes aprovarem.`);
    }
    const cat = await this.catalog.forExplode();
    const imps = [];
    for (const id of ids) imps.push(await this.latest(id));
    // Módulo vai para a Pré Montagem quando o roteiro dele (depois das regras) manda para lá.
    const pre = new Set<string>();
    // Observação do roteiro da peça (ex.: "Enc. p/ duplagem."), como o Speedy escreve no CSV. O "%" do fim é do Speedy.
    const routeNotes = new Map<string, string[]>();
    for (const imp of imps) {
      for (const l of buildLines(explodeProject(imp.raw), cat.rules, cat.products)) {
        const rn = (l.routeNotes ?? '').replace(/%+\s*$/, '').trim();
        if (l.source === 'PECA' && !l.blocked && rn && l.pieceId) {
          const k = `${(imp.raw as any).project_id}|${l.pieceId}`;
          const cur = routeNotes.get(k) ?? [];
          if (!cur.includes(rn)) routeNotes.set(k, [...cur, rn]);
        }
        if (l.source === 'MODULO' && !l.blocked && l.operation.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === 'pre montagem') {
          pre.add(`${(imp.raw as any).project_id}|${l.moduleMid}`);
        }
      }
    }
    const total = imps.reduce((acc, imp) => acc + ((imp.raw as any).woodwork ?? []).reduce((a: number, m: any) =>
      a + (Number(m.qt) || 1) * (m.parts ?? []).reduce((b: number, p: any) => b + (Number(p.count) || 1), 0), 0), 0);
    if (!total) throw new BadRequestException('Os projetos escolhidos não têm peças.');
    if (total > 20000) throw new BadRequestException('Lote grande demais (mais de 20.000 peças).');
    // Código da peça (Nome do Ficheiro): sequência nossa, a partir de 500001, para não misturar com os do Speedy.
    const codes = await this.prisma.$queryRaw<{ v: bigint }[]>`SELECT nextval('piece_code_seq') AS v FROM generate_series(1, ${total})`;
    let i = 0;
    const rows = lotCsvRows(imps.map((x) => x.raw), {
      lotCode,
      nextCode: () => String(codes[i++].v),
      preMontagem: (pid, mid) => pre.has(`${pid}|${mid}`),
      routeNotes: (pid, partId) => routeNotes.get(`${pid}|${partId}`) ?? [],
    });
    const name = `Lote ${lotCode} - Dinabox ${imps.map((x) => x.project.code).join(' ')}.csv`;
    const r = await this.imports.createPreview({ originalname: name, buffer: toCsv(rows) }, { origin: 'DINABOX', lotMeta: meta }, userId);
    const actor = await this.board.actor(userId);
    for (const imp of imps) await this.board.projectEvent(imp.project.id, `Lote ${lotCode} criado (${rows.length} peças): vai para a conferência e o plano de corte.`, actor, 'LOTE');
    await this.audit.log({ userId, action: 'criar-lote-dinabox', entity: 'import', entityId: r.id, details: { lote: lotCode, projetos: imps.map((x) => x.project.code), pecas: rows.length } });
    return { importId: r.id, projectId: imps[0].project.id, projectIds: imps.map((x) => x.project.id), pieces: rows.length };
  }

  /**
   * Projetos aprovados pelos chefes que ainda não estão em nenhum lote (cancelados não contam), com cliente,
   * peças, módulos, área (m²) e fita (m) da última busca do Dinabox. Para a tela Criar lote.
   */
  async waitingProjects() {
    const rows = await this.prisma.project.findMany({
      where: { cancelledAt: null, dinaboxImports: { some: {} }, lotLinks: { none: { lot: { status: { not: 'CANCELADO' } } } } },
      select: {
        id: true, code: true, name: true, client: true, updatedAt: true,
        approvals: { orderBy: { requestedAt: 'desc' }, take: 1, select: { status: true, decidedAt: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    const ok = rows.filter((p) => p.approvals[0]?.status === 'APROVADO');
    const out = [];
    for (const p of ok) {
      const imp = await this.prisma.dinaboxImport.findFirst({ where: { projectId: p.id }, orderBy: { createdAt: 'desc' }, select: { raw: true, createdAt: true } });
      let pieces = 0, modules = 0, area = 0, edge = 0;
      const mats = new Set<string>();
      for (const m of ((imp?.raw as any)?.woodwork ?? []) as any[]) {
        const mq = Number(m.qt) || 1;
        modules += mq;
        for (const part of (m.parts ?? []) as any[]) {
          const n = mq * (Number(part.count) || 1);
          const w = Number(part.width) || 0;
          const h = Number(part.height) || 0;
          pieces += n;
          area += (n * w * h) / 1e6;
          if (part.material_name) mats.add(String(part.material_name));
          // Fita: lados com fita (nome preenchido) somam o comprimento do lado.
          const e = (k: string) => (String(part[k] ?? '').trim() ? 1 : 0);
          edge += (n * ((e('edge_left') + e('edge_right')) * h + (e('edge_top') + e('edge_bottom')) * w)) / 1000;
        }
      }
      out.push({
        id: p.id, code: p.code, name: p.name, client: p.client, approvedAt: p.approvals[0]?.decidedAt ?? null,
        pieces, modules, areaM2: Math.round(area * 100) / 100, edgeM: Math.round(edge * 100) / 100, materials: [...mats].slice(0, 12),
      });
    }
    return out;
  }

  /** Projetos que já vieram do Dinabox, com a última busca. */
  async listProjects() {
    const rows = await this.prisma.project.findMany({
      where: { dinaboxImports: { some: {} } },
      include: {
        dinaboxImports: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true, version: true, source: true } },
        approvals: { orderBy: { requestedAt: 'desc' }, take: 1, select: { id: true, status: true, items: true } },
        _count: { select: { lots: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map(({ dinaboxImports, approvals, ...p }) => {
      const a = approvals[0];
      const missing = a ? ((a.items as any[]) ?? []).filter((i) => Number(i.missing) > 0).length : 0;
      return { ...p, lastImport: dinaboxImports[0] ?? null, approval: a ? { id: a.id, status: a.status, missing } : null };
    });
  }
}
