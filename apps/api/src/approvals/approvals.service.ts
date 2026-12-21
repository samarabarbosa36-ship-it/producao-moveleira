import { AutoStage, BoardEventsService } from '../board/board-events.service';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { DinaboxService } from '../dinabox/dinabox.service';
import { StockService } from '../stock/stock.service';
import { effectivePermissions } from '../common/permissions';

const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** Item comprado do projeto, como fica guardado na aprovação. */
export interface ApprovalItem {
  productId: string;
  reference: string;
  description: string;
  unit: string;
  operation: string;
  quantity: number;
  unitCost: number | null;
  /** Disponível (estoque - reservado) quando foi pedida a aprovação. */
  availableAtRequest: number | null;
  /** Quanto já saiu do estoque para o projeto. */
  taken: number;
  /** O que faltou (fica em vermelho; não vira compra). */
  missing: number;
}

const include = {
  project: { select: { id: true, code: true, name: true, client: true } },
  dinaboxImport: { select: { id: true, version: true, createdAt: true } },
  requestedBy: { select: { id: true, name: true } },
  decidedBy: { select: { id: true, name: true } },
} satisfies Prisma.ProjectApprovalInclude;

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly dinabox: DinaboxService,
    private readonly stock: StockService,
    private readonly board: BoardEventsService,
  ) {}

  private async boardEvent(projectId: string, text: string, userId: string, stage?: AutoStage) {
    await this.board.projectEvent(projectId, text, await this.board.actor(userId), stage);
  }

  async list(status?: string) {
    const where: Prisma.ProjectApprovalWhereInput = {};
    if (status) {
      if (!Object.values(ApprovalStatus).includes(status as ApprovalStatus)) throw new BadRequestException('Situação inválida.');
      where.status = status as ApprovalStatus;
    }
    const rows = await this.prisma.projectApproval.findMany({ where, include, orderBy: [{ requestedAt: 'desc' }], take: 300 });
    return rows.map((r) => this.view(r));
  }

  async get(id: string) {
    const r = await this.prisma.projectApproval.findUnique({ where: { id }, include });
    if (!r) throw new NotFoundException('Aprovação não encontrada.');
    return this.view(r);
  }

  /** Quem pode aprovar (para escolher a quem mandar o aviso no WhatsApp). Sem telefone aparece, mas sem botão. */
  async notifyTargets() {
    const users = await this.prisma.user.findMany({ where: { active: true }, orderBy: { name: 'asc' } });
    return users
      .filter((u) => effectivePermissions(u).includes('projects.approve'))
      .map((u) => ({ id: u.id, name: u.name, phone: u.phone }));
  }

    /** Últimas aprovações de cada projeto (para mostrar a situação na lista de projetos do Dinabox). */
  async byProject(projectIds: string[]) {
    const rows = await this.prisma.projectApproval.findMany({
      where: { projectId: { in: projectIds } }, orderBy: { requestedAt: 'desc' },
      select: { id: true, projectId: true, status: true, requestedAt: true },
    });
    const out: Record<string, { id: string; status: ApprovalStatus }> = {};
    for (const r of rows) if (!out[r.projectId]) out[r.projectId] = { id: r.id, status: r.status };
    return out;
  }

  private view(r: Prisma.ProjectApprovalGetPayload<{ include: typeof include }>) {
    const items = (r.items as unknown as ApprovalItem[]) ?? [];
    return {
      ...r,
      items,
      missingItems: items.filter((i) => i.missing > 0).length,
      // Antes de aprovar: falta prevista pelo disponível de agora não é guardada; a tela recalcula pelo estoque.
    };
  }

  /** Itens comprados (com cadastro) do projeto, pela última busca no Dinabox. */
  private async boughtItems(projectId: string) {
    const data = await this.dinabox.projectItems(projectId);
    const items: ApprovalItem[] = [];
    const ids = new Set<string>();
    for (const g of data.groups) {
      for (const row of g.rows) {
        if (!row.bought || !row.productId || !(row.quantity > 0)) continue;
        items.push({
          productId: row.productId, reference: row.reference, description: row.description, unit: row.unit, operation: g.operation,
          quantity: r4(row.quantity), unitCost: null, availableAtRequest: row.available, taken: 0, missing: 0,
        });
        ids.add(row.productId);
      }
    }
    const costs = await this.prisma.product.findMany({ where: { id: { in: [...ids] } }, select: { id: true, cost: true } });
    const cost = new Map(costs.map((c) => [c.id, c.cost ? Number(c.cost) : null]));
    for (const it of items) it.unitCost = cost.get(it.productId) ?? null;
    return { importId: data.import.id, project: data.project, items };
  }

  /** Envia o projeto (última versão buscada no Dinabox) para os chefes aprovarem. */
  async request(projectId: string, b: { price: number | null; deliveryDate: string | null; note: string | null }, userId: string) {
    const proj = await this.prisma.project.findUnique({ where: { id: projectId }, select: { cancelledAt: true } });
    if (proj?.cancelledAt) throw new BadRequestException('Este projeto foi cancelado. Reative o projeto antes de mandar para aprovação.');
    const open = await this.prisma.projectApproval.findFirst({ where: { projectId, status: { in: ['PENDENTE', 'APROVADO'] } } });
    if (open) throw new BadRequestException(open.status === 'PENDENTE' ? 'Este projeto já está aguardando aprovação.' : 'Este projeto já foi aprovado. Para mandar de novo, estorne a aprovação.');
    const { importId, items } = await this.boughtItems(projectId);
    const materialCost = items.reduce((s, i) => s + (i.unitCost ?? 0) * i.quantity, 0);
    const r = await this.prisma.projectApproval.create({
      data: {
        projectId, dinaboxImportId: importId, items: items as unknown as Prisma.InputJsonValue,
        price: b.price ?? null, deliveryDate: b.deliveryDate ? new Date(`${b.deliveryDate}T00:00:00Z`) : null, note: b.note,
        materialCost: Math.round(materialCost * 100) / 100, requestedById: userId,
      },
    });
    await this.boardEvent(projectId, 'Projeto enviado para a aprovação dos chefes.', userId, 'APROVACAO');
    await this.audit.log({ userId, action: 'pedir-aprovacao', entity: 'project', entityId: projectId, details: { aprovacao: r.id, itens: items.length, preco: b.price } });
    return this.get(r.id);
  }

  /** Previsão para a tela: com o estoque de agora, quanto sairia e quanto faltaria. */
  async preview(id: string) {
    const a = await this.get(id);
    const products = await this.prisma.product.findMany({ where: { id: { in: a.items.map((i) => i.productId) } }, select: { id: true, stock: true, reserved: true, location: true } });
    const byId = new Map(products.map((p) => [p.id, p]));
    return a.items.map((i) => {
      const p = byId.get(i.productId);
      const available = p ? Number(p.stock) - Number(p.reserved) : 0;
      const need = r4(i.quantity - i.taken);
      const take = r4(Math.max(0, Math.min(need, available)));
      return { productId: i.productId, available: r4(available), location: p?.location ?? null, take, missing: r4(need - take) };
    });
  }

  /** Baixa do que houver disponível (estoque - reservado) para os itens ainda não baixados. */
  private async takeFromStock(tx: Prisma.TransactionClient, projectCode: string, items: ApprovalItem[], userId: string, note: string) {
    for (const it of items) {
      const need = r4(it.quantity - it.taken);
      if (need <= 0) { it.missing = 0; continue; }
      await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${it.productId} FOR UPDATE`;
      const p = await tx.product.findUnique({ where: { id: it.productId }, select: { stock: true, reserved: true, cost: true } });
      const available = p ? Number(p.stock) - Number(p.reserved) : 0;
      const take = r4(Math.max(0, Math.min(need, available)));
      if (take > 0) {
        // Custo do dia da baixa (última entrada) fica gravado: é o custo real do projeto (Custo real × orçado).
        const unitCost = p?.cost != null ? Number(p.cost) : it.unitCost ?? null;
        await this.stock.apply(tx, { productId: it.productId, type: 'SAIDA', quantity: take, unitCost, document: `Projeto ${projectCode}`, note }, userId);
        it.taken = r4(it.taken + take);
      }
      it.missing = r4(it.quantity - it.taken);
    }
  }

  async approve(id: string, note: string | null, userId: string) {
    const a = await this.get(id);
    if (a.status !== 'PENDENTE') throw new BadRequestException('Só dá para aprovar um pedido que está aguardando.');
    const items = a.items.map((i) => ({ ...i }));
    await this.prisma.$transaction(async (tx) => {
      // Trava o pedido: dois chefes aprovando ao mesmo tempo não dão baixa duas vezes.
      const n = await tx.projectApproval.updateMany({ where: { id, status: 'PENDENTE' }, data: { status: 'APROVADO' } });
      if (n.count !== 1) throw new BadRequestException('Este pedido já foi decidido por outra pessoa.');
      await this.takeFromStock(tx, a.project.code, items, userId, 'Aprovação do projeto');
      await tx.projectApproval.update({
        where: { id },
        data: { items: items as unknown as Prisma.InputJsonValue, decidedById: userId, decidedAt: new Date(), decisionNote: note },
      });
    }, { timeout: 60000 });
    const short = items.filter((i) => i.missing > 0).length;
    await this.boardEvent(a.project.id, `Projeto APROVADO pelos chefes${short ? ` (${short} item(ns) em falta no estoque)` : ''}. Já pode virar lote.`, userId, 'APROVADO');
    await this.audit.log({ userId, action: 'aprovar-projeto', entity: 'project', entityId: a.project.id, details: { aprovacao: id, faltas: items.filter((i) => i.missing > 0).length, obs: note } });
    return this.get(id);
  }

  async reject(id: string, note: string, userId: string) {
    if (!note?.trim()) throw new BadRequestException('Escreva o motivo.');
    const n = await this.prisma.projectApproval.updateMany({ where: { id, status: 'PENDENTE' }, data: { status: 'RECUSADO', decidedById: userId, decidedAt: new Date(), decisionNote: note.trim() } });
    if (n.count !== 1) throw new BadRequestException('Só dá para recusar um pedido que está aguardando.');
    const a = await this.get(id);
    await this.boardEvent(a.project.id, `Projeto RECUSADO pelos chefes: ${note.trim()}`, userId, 'RECUSADO');
    await this.audit.log({ userId, action: 'recusar-projeto', entity: 'project', entityId: a.project.id, details: { aprovacao: id, motivo: note } });
    return a;
  }

  /** Projeto aprovado com falta: dá baixa do que chegou desde então. */
  async takeMissing(id: string, userId: string) {
    const a = await this.get(id);
    if (a.status !== 'APROVADO') throw new BadRequestException('O projeto não está aprovado.');
    const items = a.items.map((i) => ({ ...i }));
    const before = items.reduce((s, i) => s + i.taken, 0);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ProjectApproval" WHERE id = ${id} FOR UPDATE`;
      await this.takeFromStock(tx, a.project.code, items, userId, 'Baixa do que faltava');
      await tx.projectApproval.update({ where: { id }, data: { items: items as unknown as Prisma.InputJsonValue } });
    }, { timeout: 60000 });
    const after = items.reduce((s, i) => s + i.taken, 0);
    await this.audit.log({ userId, action: 'baixar-faltas', entity: 'project', entityId: a.project.id, details: { aprovacao: id, faltas: items.filter((i) => i.missing > 0).length } });
    return { ...(await this.get(id)), changed: after !== before };
  }

  /** Desfaz a aprovação: o que foi baixado volta ao estoque. */
  async reverse(id: string, note: string, userId: string) {
    if (!note?.trim()) throw new BadRequestException('Escreva o motivo do estorno.');
    const a = await this.get(id);
    if (a.status !== 'APROVADO') throw new BadRequestException('Só dá para estornar um projeto aprovado.');
    await this.prisma.$transaction(async (tx) => {
      const n = await tx.projectApproval.updateMany({ where: { id, status: 'APROVADO' }, data: { status: 'ESTORNADO', decisionNote: `${a.decisionNote ? `${a.decisionNote} | ` : ''}Estorno: ${note.trim()}` } });
      if (n.count !== 1) throw new BadRequestException('Este projeto já foi estornado.');
      for (const it of a.items) {
        if (it.taken > 0) await this.stock.apply(tx, { productId: it.productId, type: 'ENTRADA', quantity: it.taken, document: `Projeto ${a.project.code}`, note: `Estorno da aprovação: ${note.trim()}` }, userId);
      }
    }, { timeout: 60000 });
    await this.audit.log({ userId, action: 'estornar-aprovacao', entity: 'project', entityId: a.project.id, details: { aprovacao: id, motivo: note } });
    return this.get(id);
  }
}

