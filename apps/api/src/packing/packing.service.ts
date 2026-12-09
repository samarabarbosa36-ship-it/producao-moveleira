import { BoardEventsService } from '../board/board-events.service';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { CatalogService } from '../catalog/catalog.service';
import { buildLines, explodeProject } from '../dinabox/explode';
import { THICKNESS_FIX } from '../dinabox/lot-csv';

/**
 * Embalagem e carregamento (como no Speedy: Apontamento de embalagem e de volumes, Michael 08/12).
 * O que vai para a embalagem vem do roteiro do cadastro (etapa com "embalagem" marcada), igual ao Speedy:
 * módulos da Pré Montagem (um por módulo), peças soltas e ferragens/comprados. Peças entram bipando a etiqueta;
 * módulos, ferragens e itens escritos à mão entram pelo botão. Volume fechado ganha etiqueta com código de barras
 * (V + número), que é bipada no carregamento.
 */

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const isPreMontagem = (op: string) => op.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === 'pre montagem';
/**
 * Peso como no Speedy (conferido no backup: todas as peças de Corte): comprimento × largura × espessura × 700 kg/m³.
 * Módulo = soma das peças dele; ferragem e item escrito à mão não pesam (no Speedy também ficam 0).
 */
export const DENSITY_KG_M3 = 700;
export const pieceKg = (l: unknown, w: unknown, t: unknown) => (Number(l) * Number(w) * Number(t) / 1e9) * DENSITY_KG_M3;
const kg = (n: number) => Math.round(n * 1000) / 1000;

const ACTIVE_LOTS = ['LIBERADO', 'EM_PRODUCAO', 'COM_PENDENCIAS', 'FINALIZADO'] as const;

export interface ExpectedRow {
  key: string;
  kind: 'MODULO' | 'PECA' | 'ITEM';
  reference: string;
  description: string;
  unit: string;
  quantity: number;
  packed: number;
  /** Etapa de onde vem (Pré Montagem, Corte, Almoxarifado...). */
  operation: string;
  /** Peças: ids das peças nos lotes (para saber quais faltam bipar). */
  pieceIds?: string[];
  /** Medidas (módulo ou peça). */
  size?: string | null;
}

const volumeInclude = {
  items: { orderBy: { createdAt: 'asc' }, include: { user: { select: { name: true } }, piece: { select: { externalId: true, name: true, lengthMm: true, widthMm: true, thicknessMm: true, moduleCode: true } } } },
  createdBy: { select: { name: true } },
  closedBy: { select: { name: true } },
  shippedBy: { select: { name: true } },
} satisfies Prisma.PackVolumeInclude;

const mm = (v: unknown) => String(Math.round(Number(v) * 10) / 10).replace('.', ',');

@Injectable()
export class PackingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly catalog: CatalogService,
    private readonly board: BoardEventsService,
  ) {}

  /** Projetos para embalar: com lote em produção, aprovados no Dinabox ou que já têm volume. */
  async projects() {
    const list = await this.prisma.project.findMany({
      where: {
        OR: [
          { lots: { some: { status: { in: [...ACTIVE_LOTS] } } } },
          { approvals: { some: { status: 'APROVADO' } } },
          { volumes: { some: {} } },
        ],
      },
      select: {
        id: true, code: true, name: true, client: true, updatedAt: true,
        lots: { where: { status: { not: 'CANCELADO' } }, select: { code: true, status: true } },
        volumes: { select: { status: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 300,
    });
    return list.map(({ volumes, ...p }) => ({
      ...p,
      volumes: {
        total: volumes.length,
        open: volumes.filter((v) => v.status === 'ABERTO').length,
        closed: volumes.filter((v) => v.status === 'FECHADO').length,
        shipped: volumes.filter((v) => v.status === 'EXPEDIDO').length,
      },
    }));
  }

  private async project(id: string) {
    const p = await this.prisma.project.findUnique({ where: { id }, select: { id: true, code: true, name: true, client: true } });
    if (!p) throw new NotFoundException('Projeto não encontrado.');
    return p;
  }

  /** Peças do projeto nos lotes: do Dinabox (pelo QR, que leva o id do projeto) ou dos lotes do projeto. */
  private async projectPieces(projectId: string, dinaboxId: string | null) {
    const or: Prisma.PieceWhereInput[] = [{ lot: { projectId } }];
    if (dinaboxId) or.push({ qrcode: { contains: `qrcode=${dinaboxId}-` } });
    return this.prisma.piece.findMany({
      where: { OR: or, lot: { status: { not: 'CANCELADO' } } },
      select: { id: true, qrcode: true, externalId: true, lot: { select: { code: true, sourceLotId: true } } },
    });
  }

  /**
   * O que o projeto tem para embalar (roteiro com "embalagem" marcada) e quanto já foi embalado.
   * Sem projeto do Dinabox (lote só do CSV do Speedy) não há lista: bipa-se o que for embalado.
   */
  async expected(projectId: string): Promise<{ fromDinabox: boolean; rows: ExpectedRow[] }> {
    const imp = await this.prisma.dinaboxImport.findFirst({ where: { projectId }, orderBy: { createdAt: 'desc' }, select: { raw: true } });
    const items = await this.prisma.packItem.findMany({ where: { volume: { projectId } }, select: { kind: true, itemKey: true, pieceId: true, quantity: true } });
    if (!imp) return { fromDinabox: false, rows: [] };
    const raw = imp.raw as any;
    const pid = String(raw?.project_id ?? '');
    const cat = await this.catalog.forExplode();
    const all = buildLines(explodeProject(raw), cat.rules, cat.products);
    // Como no Speedy: módulo que vai para a Pré Montagem é embalado inteiro; as peças e ferragens dele não vão soltas,
    // a não ser as marcadas para ir mesmo assim (bucha, parafuso de fixação... "bloqueia_premontado" no Speedy).
    const premounted = new Set(all.filter((l) => l.source === 'MODULO' && !l.blocked && isPreMontagem(l.operation)).map((l) => l.moduleMid ?? l.moduleRef));
    const lines = all.filter((l) => l.packaging && !l.blocked && (l.source === 'MODULO' || !premounted.has(l.moduleMid ?? l.moduleRef) || l.packWhenPremounted));
    const pieces = await this.projectPieces(projectId, pid || null);
    // Reposição de avaria repete o código da peça: conta a peça do lote original.
    const byPart = new Map<string, string[]>();
    for (const p of pieces) {
      if (p.lot.sourceLotId) continue;
      const m = /qrcode=([^&]+)/.exec(p.qrcode ?? '');
      if (!m) continue;
      const parts = m[1].split('-');
      if (parts.length < 3) continue;
      const k = `${parts[0]}|${parts[1]}|${parts[2]}`;
      byPart.set(k, [...(byPart.get(k) ?? []), p.id]);
    }
    const packedPieces = new Set(items.filter((i) => i.pieceId).map((i) => i.pieceId!));
    const packedKey = new Map<string, number>();
    for (const i of items) if (i.itemKey) packedKey.set(i.itemKey, r3((packedKey.get(i.itemKey) ?? 0) + Number(i.quantity)));

    const rows = new Map<string, ExpectedRow>();
    for (const l of lines) {
      if (l.source === 'MODULO') {
        const key = `M:${l.moduleMid ?? l.moduleRef}`;
        if (rows.has(key)) continue; // roteiro com duas etapas de embalagem: o módulo é um só
        rows.set(key, {
          key, kind: 'MODULO', reference: l.moduleRef, description: l.description, unit: 'un', quantity: l.quantity, packed: 0, operation: l.operation,
          size: l.lengthMm ? `${mm(l.lengthMm)} × ${mm(l.thicknessMm)} × ${mm(l.widthMm)}` : null,
        });
      } else if (l.source === 'PECA') {
        const k = `${pid}|${l.moduleMid ?? ''}|${l.pieceId ?? ''}`;
        const key = `P:${l.moduleMid ?? ''}:${l.pieceId ?? l.description}`;
        if (rows.has(key)) continue;
        rows.set(key, {
          key, kind: 'PECA', reference: `${l.moduleRef}${l.pieceRef ? ` ${l.pieceRef}` : ''}`, description: l.description, unit: 'un', quantity: l.quantity, packed: 0,
          operation: l.operation, pieceIds: byPart.get(k) ?? [], size: l.lengthMm ? `${mm(l.lengthMm)} × ${mm(l.widthMm)} × ${mm(l.thicknessMm)}` : null,
        });
      } else {
        const key = `I:${l.reference}|${l.unit}`;
        const cur = rows.get(key);
        if (cur) cur.quantity = r3(cur.quantity + l.quantity);
        else rows.set(key, { key, kind: 'ITEM', reference: l.reference, description: l.productName ?? l.description, unit: l.unit, quantity: r3(l.quantity), packed: 0, operation: l.operation });
      }
    }
    for (const r of rows.values()) {
      r.packed = r.kind === 'PECA' ? (r.pieceIds ?? []).filter((id) => packedPieces.has(id)).length : packedKey.get(r.key) ?? 0;
    }
    const order = { MODULO: 0, PECA: 1, ITEM: 2 };
    return {
      fromDinabox: true,
      rows: [...rows.values()].sort((a, b) => order[a.kind] - order[b.kind] || a.reference.localeCompare(b.reference, 'pt-BR', { numeric: true })),
    };
  }

  /** Peso de cada módulo do projeto (M:<mid> → kg), somando as peças do Dinabox. */
  private async moduleWeights(projectId: string) {
    const imp = await this.prisma.dinaboxImport.findFirst({ where: { projectId }, orderBy: { createdAt: 'desc' }, select: { raw: true } });
    const out = new Map<string, number>();
    for (const m of Array.isArray((imp?.raw as any)?.woodwork) ? (imp!.raw as any).woodwork : []) {
      let w = 0;
      for (const p of Array.isArray(m.parts) ? m.parts : []) {
        const t = THICKNESS_FIX[String(Number(p.thickness))] ?? Number(p.thickness);
        w += pieceKg(p.height, p.width, t) * (Number(p.count) || 1);
      }
      out.set(`M:${m.mid ?? m.ref}`, w);
    }
    return out;
  }

  /** Peso de cada item e do volume. */
  private weigh<V extends { items: { kind: string; itemKey: string | null; quantity: Prisma.Decimal; piece?: { lengthMm: Prisma.Decimal; widthMm: Prisma.Decimal; thicknessMm: Prisma.Decimal } | null }[] }>(v: V, mods: Map<string, number>) {
    const items = v.items.map((i) => {
      const w = i.kind === 'PECA' && i.piece ? pieceKg(i.piece.lengthMm, i.piece.widthMm, i.piece.thicknessMm)
        : i.kind === 'MODULO' && i.itemKey ? (mods.get(i.itemKey) ?? 0) * Number(i.quantity) : 0;
      return { ...i, weightKg: kg(w) };
    });
    return { ...v, items, weightKg: kg(items.reduce((a, i) => a + i.weightKg, 0)) };
  }

  /** Tela do projeto: volumes com o conteúdo e o que falta embalar. */
  async projectView(projectId: string) {
    const project = await this.project(projectId);
    const [volumes, exp, mods] = await Promise.all([
      this.prisma.packVolume.findMany({ where: { projectId }, orderBy: { number: 'asc' }, include: volumeInclude }),
      this.expected(projectId),
      this.moduleWeights(projectId),
    ]);
    const vols = volumes.map((v) => this.weigh(v, mods));
    return { project, volumes: vols, weightKg: kg(vols.reduce((a, v) => a + v.weightKg, 0)), expected: exp.rows, fromDinabox: exp.fromDinabox };
  }

  async getVolume(id: string) {
    const v = await this.prisma.packVolume.findUnique({ where: { id }, include: { ...volumeInclude, project: { select: { id: true, code: true, name: true, client: true } } } });
    if (!v) throw new NotFoundException('Volume não encontrado.');
    return this.weigh(v, await this.moduleWeights(v.projectId));
  }

  async createVolume(projectId: string, description: string | null, userId: string) {
    await this.project(projectId);
    for (let attempt = 0; ; attempt++) {
      try {
        const vol = await this.prisma.$transaction(async (tx) => {
          const last = await tx.packVolume.aggregate({ where: { projectId }, _max: { number: true } });
          const [{ v }] = await tx.$queryRaw<{ v: bigint }[]>`SELECT nextval('volume_code_seq') AS v`;
          const vol = await tx.packVolume.create({
            data: { projectId, number: (last._max.number ?? 0) + 1, code: `V${String(v).padStart(6, '0')}`, description, createdById: userId },
          });
          await this.audit.log({ userId, action: 'criar-volume', entity: 'project', entityId: projectId, details: { volume: vol.number, codigo: vol.code } }, tx);
          return vol;
        });
        // Primeiro volume do projeto: começou a embalagem (o cartão do quadro anda sozinho).
        if (vol.number === 1) await this.board.projectEvent(projectId, 'Começou a embalagem: primeiro volume criado.', await this.board.actor(userId), 'EMBALAGEM');
        return vol;
      } catch (e) {
        // Dois acessos criando volume ao mesmo tempo: tenta de novo com o próximo número.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && attempt < 3) continue;
        throw e;
      }
    }
  }

  private async openVolume(volumeId: string) {
    const v = await this.prisma.packVolume.findUnique({ where: { id: volumeId }, include: { project: { select: { id: true, code: true, name: true } } } });
    if (!v) throw new NotFoundException('Volume não encontrado.');
    if (v.status !== 'ABERTO') throw new BadRequestException(`O volume ${v.number} está ${v.status === 'FECHADO' ? 'fechado' : 'expedido'}. Reabra ou abra outro volume.`);
    return v;
  }

  /** Bipa a etiqueta da peça e põe no volume aberto. */
  async scanPiece(volumeId: string, code: string, userId: string) {
    const vol = await this.openVolume(volumeId);
    const c = code.trim();
    if (!c) throw new BadRequestException('Código vazio.');
    if (/^V\d+$/i.test(c)) throw new BadRequestException('Este é o código de um volume. Aqui se bipa a etiqueta da peça ou do módulo.');
    // Etiqueta do módulo: "<projeto>.<módulo>" (ex.: 0717815036.M7).
    const dot = c.lastIndexOf('.');
    if (dot > 0 && !/^\d+(\.\d+)?$/.test(c)) return this.scanModule(vol, c.slice(0, dot), c.slice(dot + 1), userId);
    const imp = await this.prisma.dinaboxImport.findFirst({ where: { projectId: vol.projectId }, orderBy: { createdAt: 'desc' }, select: { raw: true } });
    const pid = String((imp?.raw as any)?.project_id ?? '');
    const all = await this.prisma.piece.findMany({
      where: { externalId: c, lot: { status: { not: 'CANCELADO' } } },
      select: {
        id: true, externalId: true, name: true, qrcode: true, moduleCode: true, lengthMm: true, widthMm: true, thicknessMm: true,
        lot: { select: { code: true, projectId: true, sourceLotId: true, project: { select: { code: true, name: true } } } },
        packItem: { select: { volume: { select: { number: true, code: true, projectId: true } } } },
      },
    });
    if (!all.length) throw new NotFoundException(`Peça ${c} não encontrada em nenhum lote.`);
    const mine = (p: (typeof all)[number]) => p.lot.projectId === vol.projectId || (!!pid && (p.qrcode ?? '').includes(`qrcode=${pid}-`));
    const cands = all.filter(mine);
    if (!cands.length) {
      const p = all[0];
      throw new BadRequestException(`A peça ${c} (${p.name}) é do projeto ${p.lot.project.code} ${p.lot.project.name}, não deste.`);
    }
    // Já embalada (a peça original ou a reposição): avisa onde está.
    const packed = cands.find((p) => p.packItem);
    if (packed) {
      const pv = packed.packItem!.volume;
      return { result: 'repeated' as const, piece: packed, volume: pv };
    }
    // Reposição de avaria tem o mesmo código: prefere a peça do lote original.
    const piece = cands.find((p) => !p.lot.sourceLotId) ?? cands[0];
    try {
      const item = await this.prisma.packItem.create({
        data: {
          volumeId, kind: 'PECA', pieceId: piece.id, reference: piece.moduleCode, description: piece.name, quantity: 1, unit: 'un', userId,
        },
      });
      return { result: 'ok' as const, piece, item, volume: { number: vol.number, code: vol.code } };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const again = await this.prisma.packItem.findUnique({ where: { pieceId: piece.id }, select: { volume: { select: { number: true, code: true, projectId: true } } } });
        return { result: 'repeated' as const, piece, volume: again?.volume ?? null };
      }
      throw e;
    }
  }

  /** Bipou a etiqueta do módulo: põe o módulo inteiro no volume aberto. */
  private async scanModule(vol: { id: string; number: number; code: string; projectId: string; project: { code: string; name: string } }, projectCode: string, ref: string, userId: string) {
    if (projectCode !== vol.project.code) {
      const other = await this.prisma.project.findUnique({ where: { code: projectCode }, select: { name: true } });
      throw new BadRequestException(`O módulo ${ref} é do projeto ${projectCode}${other ? ` ${other.name}` : ''}, não deste.`);
    }
    const exp = await this.expected(vol.projectId);
    const row = exp.rows.find((r) => r.kind === 'MODULO' && r.reference.toUpperCase() === ref.toUpperCase());
    if (!row) throw new NotFoundException(`Módulo ${ref} não está na lista da embalagem do projeto ${projectCode}.`);
    const module = { reference: row.reference, description: row.description, size: row.size ?? null };
    if (row.packed >= row.quantity - 1e-9) {
      const it = await this.prisma.packItem.findFirst({ where: { itemKey: row.key, volume: { projectId: vol.projectId } }, orderBy: { createdAt: 'desc' }, select: { volume: { select: { number: true, code: true } } } });
      return { result: 'repeated' as const, module, volume: it?.volume ?? null };
    }
    const item = await this.prisma.packItem.create({
      data: { volumeId: vol.id, kind: 'MODULO', itemKey: row.key, reference: row.reference, description: row.description, quantity: 1, unit: 'un', userId },
    });
    return { result: 'ok' as const, module, item, volume: { number: vol.number, code: vol.code } };
  }

  /**
   * Etiquetas dos módulos que vão para a embalagem inteiros (Pré Montagem). Uma por unidade; o código de barras é
   * "<projeto>.<módulo>" e, bipado na embalagem, põe o módulo no volume.
   */
  async moduleLabels(projectId: string) {
    const project = await this.project(projectId);
    const imp = await this.prisma.dinaboxImport.findFirst({ where: { projectId }, orderBy: { createdAt: 'desc' }, select: { raw: true } });
    if (!imp) throw new BadRequestException('Projeto sem Dinabox: não há lista de módulos.');
    const raw = imp.raw as any;
    const exp = await this.expected(projectId);
    const date = new Date().toLocaleDateString('pt-BR');
    const mods = new Map<string, any>();
    for (const m of Array.isArray(raw?.woodwork) ? raw.woodwork : []) mods.set(String(m.mid ?? m.ref), m);
    const amb = [String(raw?.project_description ?? '').trim()].filter(Boolean).join(' ');
    const items: { key: string; vars: Record<string, string>; piece: unknown }[] = [];
    for (const r of exp.rows.filter((x) => x.kind === 'MODULO')) {
      const m = mods.get(r.key.slice(2)) ?? {};
      const parts = (Array.isArray(m.parts) ? m.parts : []).reduce((a: number, p: any) => a + (Number(p.count) || 1), 0);
      const n = Math.max(1, Math.round(r.quantity));
      for (let i = 1; i <= n; i++) {
        items.push({
          key: `${r.key}#${i}`,
          vars: {
            CLIENTE: project.client ?? '',
            PROJETO_CODIGO: project.code,
            PROJETO_NOME: project.name,
            AMBIENTE: amb,
            MODULO: r.reference,
            MODULO_NOME: r.description,
            LARGURA: mm(m.width ?? 0),
            ALTURA: mm(m.height ?? 0),
            PROFUNDIDADE: mm(m.thickness ?? 0),
            MEDIDAS: `${mm(m.width ?? 0)} × ${mm(m.height ?? 0)} × ${mm(m.thickness ?? 0)}`,
            QTD_PECAS: String(parts),
            MODULO_CODIGO: `${project.code}.${r.reference}`,
            COPIA: `${i}/${n}`,
            DATA: date,
          },
          piece: { lengthMm: Number(m.width) || 100, widthMm: Number(m.height) || 50, edges: { top: false, bottom: false, left: false, right: false } },
        });
      }
    }
    return { items };
  }

  /** Põe no volume um módulo, uma ferragem (da lista do que falta) ou um item escrito à mão. */
  async addItem(volumeId: string, body: { key?: string | null; description?: string | null; quantity?: number | null; unit?: string | null }, userId: string) {
    const vol = await this.openVolume(volumeId);
    if (body.key) {
      const exp = await this.expected(vol.projectId);
      const row = exp.rows.find((r) => r.key === body.key);
      if (!row || row.kind === 'PECA') throw new BadRequestException('Item não está na lista do projeto (peças entram bipando a etiqueta).');
      const left = r3(row.quantity - row.packed);
      const q = body.quantity ?? (row.kind === 'MODULO' ? 1 : left);
      if (!(q > 0)) throw new BadRequestException('Quantidade inválida.');
      if (q > left + 1e-9) throw new BadRequestException(`Só falta embalar ${String(left).replace('.', ',')} ${row.unit} de ${row.description}.`);
      return this.prisma.packItem.create({
        data: { volumeId, kind: row.kind, itemKey: row.key, reference: row.reference, description: row.description, quantity: q, unit: row.unit, userId },
      });
    }
    const d = (body.description ?? '').trim();
    if (!d) throw new BadRequestException('Escreva o que vai no volume.');
    const q = body.quantity ?? 1;
    if (!(q > 0)) throw new BadRequestException('Quantidade inválida.');
    return this.prisma.packItem.create({ data: { volumeId, kind: 'AVULSO', description: d.slice(0, 200), quantity: q, unit: (body.unit ?? 'un').trim().slice(0, 10) || 'un', userId } });
  }

  async removeItem(itemId: string, userId: string) {
    const it = await this.prisma.packItem.findUnique({ where: { id: itemId }, include: { volume: true } });
    if (!it) throw new NotFoundException('Item não encontrado.');
    if (it.volume.status !== 'ABERTO') throw new BadRequestException('Volume fechado: reabra para tirar itens.');
    await this.prisma.packItem.delete({ where: { id: itemId } });
    await this.audit.log({ userId, action: 'tirar-do-volume', entity: 'project', entityId: it.volume.projectId, details: { volume: it.volume.number, item: it.description } });
    return { ok: true };
  }

  async updateVolume(id: string, description: string | null) {
    await this.getVolume(id);
    return this.prisma.packVolume.update({ where: { id }, data: { description } });
  }

  async close(id: string, userId: string) {
    const v = await this.openVolume(id);
    const n = await this.prisma.packItem.count({ where: { volumeId: id } });
    if (!n) throw new BadRequestException('Volume vazio: ponha algo antes de fechar.');
    const r = await this.prisma.packVolume.updateMany({ where: { id, status: 'ABERTO' }, data: { status: 'FECHADO', closedAt: new Date(), closedById: userId } });
    if (!r.count) throw new BadRequestException('O volume já foi fechado.');
    await this.audit.log({ userId, action: 'fechar-volume', entity: 'project', entityId: v.projectId, details: { volume: v.number, codigo: v.code, itens: n } });
    return this.getVolume(id);
  }

  async reopen(id: string, user: { id: string; permissions: string[] }) {
    const v = await this.getVolume(id);
    if (v.status === 'ABERTO') return v;
    if (v.status === 'EXPEDIDO' && !user.permissions.includes('lots.status')) throw new ForbiddenException('Volume já carregado: só o gestor pode reabrir.');
    await this.prisma.packVolume.update({ where: { id }, data: { status: 'ABERTO', closedAt: null, closedById: null, shippedAt: null, shippedById: null } });
    await this.audit.log({ userId: user.id, action: 'reabrir-volume', entity: 'project', entityId: v.projectId, details: { volume: v.number, codigo: v.code, estava: v.status } });
    return this.getVolume(id);
  }

  async remove(id: string, userId: string) {
    const v = await this.getVolume(id);
    if (v.items.length) throw new BadRequestException('Só dá para excluir volume vazio.');
    await this.prisma.packVolume.delete({ where: { id } });
    await this.audit.log({ userId, action: 'excluir-volume', entity: 'project', entityId: v.projectId, details: { volume: v.number, codigo: v.code } });
    return { ok: true };
  }

  /** Carregamento: bipa a etiqueta do volume. Volume de outro projeto é recusado (caminhão errado). */
  async ship(code: string, projectId: string | null, userId: string) {
    const c = code.trim().toUpperCase();
    const v = await this.prisma.packVolume.findUnique({ where: { code: c }, include: { project: { select: { id: true, code: true, name: true } }, shippedBy: { select: { name: true } } } });
    if (!v) throw new NotFoundException(`Volume ${c} não encontrado.`);
    if (projectId && v.projectId !== projectId) throw new BadRequestException(`O volume ${c} é do projeto ${v.project.code} ${v.project.name}, não deste carregamento.`);
    if (v.status === 'ABERTO') throw new BadRequestException(`O volume ${v.number} ainda está aberto: feche na embalagem antes de carregar.`);
    if (v.status === 'EXPEDIDO') return { result: 'repeated' as const, volume: v };
    const r = await this.prisma.packVolume.updateMany({ where: { id: v.id, status: 'FECHADO' }, data: { status: 'EXPEDIDO', shippedAt: new Date(), shippedById: userId } });
    if (!r.count) return { result: 'repeated' as const, volume: v };
    await this.audit.log({ userId, action: 'carregar-volume', entity: 'project', entityId: v.projectId, details: { volume: v.number, codigo: v.code } });
    // Último volume carregado: avisa no quadro de projetos.
    const left = await this.prisma.packVolume.count({ where: { projectId: v.projectId, status: { not: 'EXPEDIDO' } } });
    if (!left) {
      const n = await this.prisma.packVolume.count({ where: { projectId: v.projectId } });
      await this.board.projectEvent(v.projectId, `Carregamento completo: ${n} volume(s) carregado(s), saiu para a entrega.`, await this.board.actor(userId), 'CARREGADO');
    }
    return { result: 'ok' as const, volume: { ...v, status: 'EXPEDIDO' } };
  }

  /** Dados das etiquetas de volume (por ids ou todos os fechados do projeto). */
  async labels(q: { ids?: string; projectId?: string }) {
    const ids = (q.ids ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!ids.length && !q.projectId) throw new BadRequestException('Informe os volumes (ids) ou o projeto.');
    const list = await this.prisma.packVolume.findMany({
      where: ids.length ? { id: { in: ids } } : { projectId: q.projectId, status: { not: 'ABERTO' } },
      orderBy: [{ projectId: 'asc' }, { number: 'asc' }],
      include: {
        project: { select: { id: true, code: true, name: true, client: true } },
        items: { orderBy: { createdAt: 'asc' }, include: { piece: { select: { lengthMm: true, widthMm: true, thicknessMm: true } } } },
      },
    });
    const weights = new Map<string, Map<string, number>>();
    for (const pid of new Set(list.map((v) => v.projectId))) weights.set(pid, await this.moduleWeights(pid));
    const totals = new Map<string, number>();
    for (const pid of new Set(list.map((v) => v.projectId))) totals.set(pid, await this.prisma.packVolume.count({ where: { projectId: pid } }));
    const date = new Date().toLocaleDateString('pt-BR');
    return {
      items: list.map((v) => {
        const mods = v.items.filter((i) => i.kind === 'MODULO').map((i) => i.reference || i.description);
        return {
          key: v.id,
          vars: {
            CLIENTE: v.project.client ?? '',
            PROJETO_CODIGO: v.project.code,
            PROJETO_NOME: v.project.name,
            VOLUME: String(v.number),
            TOTAL_VOLUMES: String(totals.get(v.projectId) ?? v.number),
            VOLUME_CODIGO: v.code,
            DESCRICAO: v.description ?? '',
            CONTEUDO: contentSummary(v.items),
            MODULOS: mods.join(', '),
            QTD_ITENS: String(v.items.length),
            PESO: String(this.weigh(v, weights.get(v.projectId)!).weightKg.toFixed(1)).replace('.', ','),
            DATA: date,
          },
          piece: { lengthMm: 100, widthMm: 50, edges: { top: false, bottom: false, left: false, right: false } },
        };
      }),
    };
  }
}

/** "M9 Torre; 3 peças; Parafuso 4x45 ×36" para a etiqueta (o romaneio tem a lista completa). */
export function contentSummary(items: { kind: string; reference: string | null; description: string; quantity: Prisma.Decimal | number; unit: string }[]) {
  const out: string[] = [];
  const pieces = items.filter((i) => i.kind === 'PECA').length;
  for (const i of items.filter((x) => x.kind === 'MODULO')) out.push(`${i.reference ? `${i.reference} ` : ''}${i.description}`);
  if (pieces) out.push(`${pieces} peça${pieces > 1 ? 's' : ''}`);
  for (const i of items.filter((x) => x.kind === 'ITEM' || x.kind === 'AVULSO')) {
    const q = Number(i.quantity);
    out.push(`${i.description}${q !== 1 || i.unit !== 'un' ? ` ×${String(q).replace('.', ',')}${i.unit !== 'un' ? ` ${i.unit}` : ''}` : ''}`);
  }
  return out.join('; ');
}
