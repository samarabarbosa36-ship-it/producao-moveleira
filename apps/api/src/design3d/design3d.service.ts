import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { DinaboxService } from '../dinabox/dinabox.service';
import { StockService } from '../stock/stock.service';
import { guardarPuxadores, limpar, limparModulo, pegada, type Ponto, limparPadroes, Padroes3D, Mat3D, Modulo3D, paraDinabox, Prod3D, Projeto3D, resolver } from './engine';
import { type Acab3D, limparAcab } from './formas';
import { lerLink, LinkRuim } from './link';
import { limparPuxador, linkBom, MODELOS_PUX, PUX_SISTEMA, type Puxador3D } from './puxadores';

export const MAX_FOTO = 5 * 1024 * 1024;
/** O tipo da imagem pelo começo do arquivo (não pelo que o navegador disse). */
const tipoFoto = (b: Buffer) => (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'image/jpeg' : b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png' : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null);

/** Código do projeto na produção. Sem traço: o QR da peça separa projeto, módulo e peça por traço. */
export const codigo3D = (n: number) => `3D${String(n).padStart(4, '0')}`;

/** Módulo da empresa, guardado na biblioteca do Projeto 3D com a montagem inteira (peças, furos e fitas). */
export type Modelo3D = { id: string; grupo: string; m: Omit<Modulo3D, 'id' | 'n' | 'parede' | 's'>; por: string | null; em: string };
/** Os puxadores ficam na mesma tabela dos acabamentos, com este tipo. */
const PUX = 'puxador';
const MODELOS = 'design3d.modelos', PADROES = 'design3d.padroes';

/** Projetos 3D feitos no próprio sistema: guarda o desenho e, quando pedido, gera as peças para a produção. */
/** Desenho pequeno da lista: contorno do ambiente e, depois, cada módulo visto de cima. */
function planta({ sala, mods }: Projeto3D): Ponto[][] {
  if (!sala?.pts?.length) return [];
  return [sala.fechado ? [...sala.pts, sala.pts[0]] : sala.pts, ...(mods ?? []).flatMap((m) => { const p = pegada(m, sala); return p ? [p] : []; })];
}

@Injectable()
export class Design3DService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly dinabox: DinaboxService, private readonly stock: StockService) {}

  /** Materiais e ferragens do cadastro, para escolher no projeto. */
  async base(): Promise<{ mats: Mat3D[]; prods: Prod3D[] }> {
    const [ms, ps] = await Promise.all([
      this.prisma.material.findMany({ where: { active: true }, include: { sheetFormats: true }, orderBy: [{ name: 'asc' }, { thicknessMm: 'asc' }] }),
      this.prisma.product.findMany({ where: { active: true }, select: { id: true, code: true, name: true, unit: true }, orderBy: { name: 'asc' } }),
    ]);
    return {
      mats: ms.map((m) => ({
        // O lote escreve "<nome> <espessura>mm"; aqui o nome vai sem a espessura.
        id: m.id, nome: m.name.replace(/\s*\d+([.,]\d+)?\s*mm\s*$/i, '').trim() || m.name, esp: Number(m.thicknessMm), fabricante: m.manufacturer, linha: m.line, veio: m.grain !== 'NONE',
        comp: Number(m.sheetFormats[0]?.lengthMm ?? 2750), larg: Number(m.sheetFormats[0]?.widthMm ?? 1840), foto: !!m.imageAt,
      })),
      prods: ps,
    };
  }

  /** Padrões da empresa: como os módulos novos nascem e as regras de furos, folgas e gavetas. */
  async padroes(): Promise<{ rev: number; p: Padroes3D }> {
    const v = (await this.prisma.appSetting.findUnique({ where: { key: PADROES } }))?.value as { rev?: number; p?: unknown } | undefined;
    return { rev: v?.rev ?? 0, p: limparPadroes(v?.p) };
  }
  async savePadroes(rev: number, p: unknown, userId: string) {
    const novo = limparPadroes(p);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${PADROES}))`;
      const v = (await tx.appSetting.findUnique({ where: { key: PADROES } }))?.value as { rev?: number } | undefined;
      if ((v?.rev ?? 0) !== rev) throw new ConflictException('Outra pessoa mudou os padrões depois que você abriu. Recarregue a página para ver.');
      const value = { rev: rev + 1, p: novo } as unknown as Prisma.InputJsonValue;
      await tx.appSetting.upsert({ where: { key: PADROES }, create: { key: PADROES, value }, update: { value } });
    });
    await this.audit.log({ userId, action: 'mudar-padroes-3d', entity: 'design3d', entityId: PADROES, details: novo as unknown as Record<string, unknown> });
    return { rev: rev + 1, p: novo };
  }

  /** Biblioteca de módulos da empresa. */
  async modelos(db: Prisma.TransactionClient = this.prisma): Promise<Modelo3D[]> {
    const v = (await db.appSetting.findUnique({ where: { key: MODELOS } }))?.value as unknown as Modelo3D[] | undefined;
    return Array.isArray(v) ? v : [];
  }
  /** Um de cada vez, para duas pessoas salvando juntas não perderem nada. */
  private mudarModelos<T>(f: (l: Modelo3D[]) => { l: Modelo3D[]; r: T }): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${MODELOS}))`;
      const { l, r } = f(await this.modelos(tx)), value = l as unknown as Prisma.InputJsonValue;
      await tx.appSetting.upsert({ where: { key: MODELOS }, create: { key: MODELOS, value }, update: { value } });
      return r;
    });
  }
  /** Salva um módulo na biblioteca; com id, troca o que já existe. */
  async saveModelo(b: { id: string | null; nome: string; grupo: string | null; m: unknown }, userId: string) {
    const me = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    // Sem lugar e sem a cor: quem define a cor é o projeto.
    const { id: _i, n: _n, parede: _p, s: _s, matCaixa: _c, matFrente: _f, ...m } = limparModulo(b.m);
    m.nome = b.nome.slice(0, 60);
    const x: Modelo3D = { id: b.id ?? Math.random().toString(36).slice(2, 12), grupo: b.grupo || 'Meus módulos', m, por: me?.name ?? null, em: new Date().toISOString() };
    await this.mudarModelos((l) => {
      if (b.id && !l.some((o) => o.id === b.id)) throw new NotFoundException('Este módulo não está mais na biblioteca.');
      if (!b.id && l.length >= 500) throw new BadRequestException('A biblioteca chegou no limite de 500 módulos. Apague os que não usa.');
      if (l.some((o) => o.id !== x.id && o.m.nome.toLowerCase() === m.nome.toLowerCase() && o.grupo.toLowerCase() === x.grupo.toLowerCase())) throw new ConflictException(`Já existe um módulo "${m.nome}" em "${x.grupo}". Use outro nome ou troque o que existe.`);
      return { l: b.id ? l.map((o) => (o.id === b.id ? x : o)) : [...l, x], r: null };
    });
    await this.audit.log({ userId, action: b.id ? 'trocar-modulo-biblioteca-3d' : 'criar-modulo-biblioteca-3d', entity: 'design3d', entityId: x.id, details: { nome: m.nome, grupo: x.grupo } });
    return this.modelos();
  }
  async removeModelo(id: string, userId: string) {
    const x = await this.mudarModelos((l) => ({ l: l.filter((o) => o.id !== id), r: l.find((o) => o.id === id) }));
    if (!x) throw new NotFoundException('Este módulo não está mais na biblioteca.');
    await this.audit.log({ userId, action: 'excluir-modulo-biblioteca-3d', entity: 'design3d', entityId: id, details: { nome: x.m.nome, grupo: x.grupo } });
    return this.modelos();
  }

  /** Pedras, pisos e tintas da empresa. Os que saíram da biblioteca vêm marcados, para os projetos antigos não perderem a cor. */
  async acabamentos(): Promise<Acab3D[]> {
    const l = await this.prisma.finish3D.findMany({ where: { NOT: { data: { path: ['tipo'], equals: PUX } } }, select: { id: true, data: true, photoAt: true, active: true }, orderBy: { createdAt: 'asc' } });
    return l.map((x) => ({ ...limparAcab(x.data), id: x.id, ...(x.photoAt ? { foto: String(x.photoAt.getTime()) } : {}), ...(x.active ? {} : { fora: true }) }));
  }
  /** Com id muda o que existe; semFoto tira a foto. */
  async saveAcabamento(b: any, file: { buffer: Buffer } | undefined, userId: string) {
    const data = limparAcab(b), id = typeof b?.id === 'string' && b.id ? b.id : null;
    if (!data.nome) throw new BadRequestException('Dê um nome.');
    const mime = file ? tipoFoto(file.buffer) : null;
    if (file && !mime) throw new BadRequestException('A foto precisa ser JPG, PNG ou WEBP.');
    const todos = await this.acabamentos();
    if (id && !todos.some((x) => x.id === id && !x.fora)) throw new NotFoundException('Este item não está mais na biblioteca.');
    if (todos.some((x) => !x.fora && x.id !== id && x.tipo === data.tipo && x.nome.toLowerCase() === data.nome.toLowerCase())) throw new ConflictException(`Já existe "${data.nome}" na biblioteca.`);
    if (!id && todos.filter((x) => !x.fora).length >= 1000) throw new BadRequestException('A biblioteca chegou no limite de 1000 itens. Tire os que não usa.');
    const foto = file ? { photo: new Uint8Array(file.buffer), photoMime: mime, photoAt: new Date() } : b?.semFoto ? { photo: null, photoMime: null, photoAt: null } : {};
    const r = id ? await this.prisma.finish3D.update({ where: { id }, data: { data, ...foto }, select: { id: true } }) : await this.prisma.finish3D.create({ data: { data, ...foto, createdById: userId }, select: { id: true } });
    await this.audit.log({ userId, action: id ? 'mudar-acabamento-3d' : 'criar-acabamento-3d', entity: 'design3d', entityId: r.id, details: { nome: data.nome, tipo: data.tipo } });
    return { id: r.id, lista: await this.acabamentos() };
  }
  async removeAcabamento(id: string, userId: string) {
    const x = (await this.acabamentos()).find((o) => o.id === id && !o.fora);
    if (!x) throw new NotFoundException('Este item não está mais na biblioteca.');
    await this.prisma.finish3D.update({ where: { id }, data: { active: false } });
    await this.audit.log({ userId, action: 'excluir-acabamento-3d', entity: 'design3d', entityId: id, details: { nome: x.nome, tipo: x.tipo } });
    return this.acabamentos();
  }
  /** Puxadores da empresa, com a unidade do produto ligado a cada um. */
  async puxadores(): Promise<Puxador3D[]> {
    const l = await this.prisma.finish3D.findMany({ where: { data: { path: ['tipo'], equals: PUX } }, select: { id: true, data: true, photoAt: true, active: true }, orderBy: { createdAt: 'asc' } });
    const xs = l.map((x) => ({ x, p: limparPuxador(x.data) }));
    const ps = new Map((await this.prisma.product.findMany({ where: { id: { in: xs.flatMap(({ p }) => (p.prod ? [p.prod] : [])) }, active: true }, select: { id: true, unit: true } })).map((p) => [p.id, p.unit]));
    // Produto que saiu do Estoque deixa de valer: o puxador volta a aparecer sem preço.
    return xs.map(({ x, p: { foto: _f, prod, un: _u, ...p } }) => ({ ...p, id: x.id, ...(prod && ps.has(prod) ? { prod, un: ps.get(prod) } : {}), ...(x.photoAt ? { foto: String(x.photoAt.getTime()) } : {}), ...(x.active ? {} : { fora: true }) }));
  }
  /** Cria ou muda um puxador. Com "novo", cadastra também o produto no Estoque, com o preço. */
  async savePuxador(b: any, novo: { code: string; name: string; unit: string; cost: number; margem: number | null } | null, file: { buffer: Buffer } | undefined, userId: string) {
    const id = typeof b?.id === 'string' && b.id ? b.id : null, { id: _i, foto: _f, un: _u, ...data } = limparPuxador(b);
    if (!data.nome) throw new BadRequestException('Dê um nome ao puxador.');
    const mime = file ? tipoFoto(file.buffer) : null;
    if (file && !mime) throw new BadRequestException('A foto precisa ser JPG, PNG ou WEBP.');
    const todos = await this.puxadores();
    if (id && !todos.some((x) => x.id === id && !x.fora)) throw new NotFoundException('Este puxador não está mais na biblioteca.');
    if (todos.some((x) => !x.fora && x.id !== id && x.nome.toLowerCase() === data.nome.toLowerCase())) throw new ConflictException(`Já existe "${data.nome}" na biblioteca.`);
    if (!id && todos.filter((x) => !x.fora).length >= 500) throw new BadRequestException('A biblioteca chegou no limite de 500 puxadores. Tire os que não usa.');
    if (novo) data.prod = (await this.stock.create({ code: novo.code, name: novo.name, category: 'Puxadores', unit: novo.unit, cost: novo.cost, pricing: novo.margem == null ? null : { valor: null, margem: novo.margem } }, userId)).id;
    else if (data.prod && !(await this.prisma.product.findFirst({ where: { id: data.prod, active: true }, select: { id: true } }))) throw new BadRequestException('Esse produto não está mais no Estoque.');
    const value = { ...data, tipo: PUX }, foto = file ? { photo: new Uint8Array(file.buffer), photoMime: mime, photoAt: new Date() } : b?.semFoto ? { photo: null, photoMime: null, photoAt: null } : {};
    const r = id ? await this.prisma.finish3D.update({ where: { id }, data: { data: value, ...foto }, select: { id: true } }) : await this.prisma.finish3D.create({ data: { data: value, ...foto, createdById: userId }, select: { id: true } });
    await this.audit.log({ userId, action: id ? 'mudar-puxador-3d' : 'criar-puxador-3d', entity: 'design3d', entityId: r.id, details: { nome: data.nome, modelo: MODELOS_PUX[data.modelo].nome, produto: data.prod ?? null } });
    return { id: r.id, lista: await this.puxadores() };
  }
  async removePuxador(id: string, userId: string) {
    const x = (await this.puxadores()).find((o) => o.id === id && !o.fora);
    if (!x) throw new NotFoundException('Este puxador não está mais na biblioteca.');
    await this.prisma.finish3D.update({ where: { id }, data: { active: false } });
    await this.audit.log({ userId, action: 'excluir-puxador-3d', entity: 'design3d', entityId: id, details: { nome: x.nome } });
    return this.puxadores();
  }
  /** Lê o produto na página da loja: nome, preço e foto, para a pessoa conferir antes de salvar. */
  async linkPuxador(link: string) {
    try {
      const { foto, ...r } = await lerLink(link), mime = foto && tipoFoto(foto);
      return { ...r, link: linkBom(r.link), foto: mime ? `data:${mime};base64,${foto.toString('base64')}` : null };
    } catch (e) {
      throw new BadRequestException(`${e instanceof LinkRuim ? e.message : 'Não consegui abrir essa página.'} Você pode colar a foto e escrever o nome aqui.`);
    }
  }

  async fotoAcabamento(id: string) {
    const x = await this.prisma.finish3D.findUnique({ where: { id }, select: { photo: true, photoMime: true } });
    if (!x?.photo || !x.photoMime) throw new NotFoundException('Sem foto.');
    return { mime: x.photoMime, foto: Buffer.from(x.photo) };
  }

  async list() {
    const rows = await this.prisma.design3D.findMany({
      orderBy: { updatedAt: 'desc' },
      include: { updatedBy: { select: { name: true } }, project: { select: { id: true, code: true, approvals: { orderBy: { requestedAt: 'desc' }, take: 1, select: { status: true } }, _count: { select: { lots: true } } } } },
    });
    return rows.map(({ data, project, ...r }) => ({
      ...r, code: codigo3D(r.number), modules: (data as unknown as Projeto3D).mods?.length ?? 0, planta: planta(data as unknown as Projeto3D),
      project: project && { id: project.id, code: project.code, approval: project.approvals[0]?.status ?? null, lots: project._count.lots },
    }));
  }

  private async must(id: string) {
    const r = await this.prisma.design3D.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Projeto 3D não encontrado.');
    return r;
  }

  async get(id: string) {
    const r = await this.must(id);
    return { ...r, data: limpar(r.data), code: codigo3D(r.number), locked: await this.locked(r.projectId) };
  }

  async create(name: string, client: string | null, copyOf: string | null, userId: string) {
    const src = copyOf ? await this.must(copyOf) : null;
    const data = limpar(src?.data);
    // Projeto novo leva uma cópia dos padrões de hoje; mudar o padrão depois não mexe nele.
    if (!src) { const { p } = await this.padroes(); Object.assign(data, guardarPuxadores({ ...data, regras: p.regras, mats: p.mats, ferr: p.ferr, ...(p.pux ? { pux: p.pux } : {}), ...(p.puxPos ? { puxPos: p.puxPos } : {}) }, [...(await this.puxadores()), ...PUX_SISTEMA])); }
    const r = await this.prisma.design3D.create({ data: { name, client, data: data as unknown as Prisma.InputJsonValue, createdById: userId, updatedById: userId } });
    await this.audit.log({ userId, action: 'criar-projeto-3d', entity: 'design3d', entityId: r.id, details: { codigo: codigo3D(r.number), nome: name, ...(src ? { copiaDe: codigo3D(src.number) } : {}) } });
    return { id: r.id };
  }

  async save(id: string, b: { rev: number; name: string; client: string | null; data: unknown }, userId: string) {
    await this.must(id);
    const data = limpar(b.data);
    // Só grava por cima da versão que a pessoa abriu.
    const n = await this.prisma.design3D.updateMany({ where: { id, rev: b.rev }, data: { name: b.name, client: b.client, data: data as unknown as Prisma.InputJsonValue, rev: { increment: 1 }, updatedById: userId } });
    if (!n.count) throw new ConflictException('Outra pessoa salvou este projeto depois que você abriu. Recarregue a página para ver a versão nova.');
    return { rev: b.rev + 1 };
  }

  async remove(id: string, userId: string) {
    const r = await this.must(id);
    if (r.projectId) throw new BadRequestException('Este projeto já foi para a produção. Exclua ou cancele o projeto na produção antes.');
    await this.prisma.design3D.delete({ where: { id } });
    await this.audit.log({ userId, action: 'excluir-projeto-3d', entity: 'design3d', entityId: id, details: { codigo: codigo3D(r.number), nome: r.name } });
    return { ok: true };
  }

  /** Por que o projeto não pode mais trocar as peças da produção (null = pode). */
  private async locked(projectId: string | null): Promise<string | null> {
    if (!projectId) return null;
    const p = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        cancelledAt: true, approvals: { orderBy: { requestedAt: 'desc' }, take: 1, select: { status: true } },
        lotLinks: { where: { lot: { status: { not: 'CANCELADO' } } }, select: { lot: { select: { code: true } } } },
        lots: { where: { status: { not: 'CANCELADO' } }, select: { code: true } },
      },
    });
    if (!p) return null;
    if (p.cancelledAt) return 'O projeto está cancelado na produção.';
    const lot = p.lots[0]?.code ?? p.lotLinks[0]?.lot.code;
    if (lot) return `As peças já estão no lote ${lot}. Para mudar o projeto, duplique ou cancele o lote.`;
    const st = p.approvals[0]?.status;
    if (st === 'PENDENTE') return 'Está esperando a aprovação dos chefes. Para mudar as peças, peça para recusarem.';
    if (st === 'APROVADO') return 'Já foi aprovado pelos chefes. Para mudar as peças, peça para estornarem a aprovação.';
    return null;
  }

  /** Gera as peças da versão salva e manda para a produção (mesma tela e mesmo caminho dos projetos do Dinabox). */
  async send(id: string, rev: number, origin: string, userId: string) {
    const r = await this.must(id);
    if (r.rev !== rev) throw new ConflictException('O projeto mudou depois que você abriu. Recarregue a página e confira antes de mandar.');
    const lock = await this.locked(r.projectId);
    if (lock) throw new BadRequestException(lock);
    const data = guardarPuxadores(limpar(r.data), [...(await this.puxadores()), ...PUX_SISTEMA]);
    if (!data.mods.length) throw new BadRequestException('Coloque pelo menos um módulo no projeto.');
    const { mats, prods } = await this.base();
    // As peças são recalculadas aqui, com o cadastro de agora: nada do que a tela calculou é usado.
    const erros = resolver(data, mats).flatMap((x) => x.avisos.filter((a) => a.nivel === 'erro').map((a) => `M${x.m.n}: ${a.txt}`));
    if (erros.length) throw new BadRequestException(`Corrija antes de mandar para a produção. ${erros.slice(0, 5).join(' ')}`);
    const me = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    if (!resolver(data, mats).some((x) => x.pecas.length)) throw new BadRequestException('Este projeto não tem nenhuma peça de chapa para cortar.');
    const raw = paraDinabox(data, mats, prods, { codigo: codigo3D(r.number), nome: r.name, cliente: r.client, autor: me?.name ?? '', versao: r.rev, visor: `${origin}/m3d`, designId: r.id });
    const s = await this.dinabox.saveProject(raw, '3d', userId);
    await this.prisma.design3D.update({ where: { id }, data: { projectId: s.projectId, sentRev: r.rev, sentAt: new Date() } });
    return { projectId: s.projectId, code: s.code, pieces: raw.woodwork.reduce((t, m) => t + m.parts.length, 0) };
  }

  /** O que o QR da peça abre: o projeto como foi para a produção (não o desenho de agora). */
  async viewer(code: string) {
    const imp = await this.prisma.dinaboxImport.findFirst({ where: { dinaboxId: code, source: '3d' }, orderBy: { createdAt: 'desc' }, select: { raw: true } });
    if (!imp) throw new NotFoundException('Projeto 3D não encontrado.');
    const raw = imp.raw as any;
    return { code, name: raw.project_description, client: raw.project_customer_name || null, data: limpar(raw.design), mats: (await this.base()).mats, acabs: await this.acabamentos() };
  }
}
