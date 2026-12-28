import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { DinaboxService } from '../dinabox/dinabox.service';
import { limpar, Mat3D, paraDinabox, Prod3D, Projeto3D, resolver } from './engine';

/** Código do projeto na produção. Sem traço: o QR da peça separa projeto, módulo e peça por traço. */
export const codigo3D = (n: number) => `3D${String(n).padStart(4, '0')}`;

/** Projetos 3D feitos no próprio sistema: guarda o desenho e, quando pedido, gera as peças para a produção. */
@Injectable()
export class Design3DService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly dinabox: DinaboxService) {}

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

  async list() {
    const rows = await this.prisma.design3D.findMany({
      orderBy: { updatedAt: 'desc' },
      include: { updatedBy: { select: { name: true } }, project: { select: { id: true, code: true, approvals: { orderBy: { requestedAt: 'desc' }, take: 1, select: { status: true } }, _count: { select: { lots: true } } } } },
    });
    return rows.map(({ data, project, ...r }) => ({
      ...r, code: codigo3D(r.number), modules: (data as unknown as Projeto3D).mods?.length ?? 0,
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
    const r = await this.prisma.design3D.create({ data: { name, client, data: limpar(src?.data) as unknown as Prisma.InputJsonValue, createdById: userId, updatedById: userId } });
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
    const data = limpar(r.data);
    if (!data.mods.length) throw new BadRequestException('Coloque pelo menos um balcão no projeto.');
    const { mats, prods } = await this.base();
    // As peças são recalculadas aqui, com o cadastro de agora: nada do que a tela calculou é usado.
    const erros = resolver(data, mats).flatMap((x) => x.avisos.filter((a) => a.nivel === 'erro').map((a) => `M${x.m.n}: ${a.txt}`));
    if (erros.length) throw new BadRequestException(`Corrija antes de mandar para a produção. ${erros.slice(0, 5).join(' ')}`);
    const me = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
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
    return { code, name: raw.project_description, client: raw.project_customer_name || null, data: limpar(raw.design), mats: (await this.base()).mats };
  }
}
