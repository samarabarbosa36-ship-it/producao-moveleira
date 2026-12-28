import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { BoardEventsService } from '../board/board-events.service';

const r4 = (n: number) => Math.round(n * 10000) / 10000;

type ApItem = { productId: string; reference: string; description: string; unit: string; operation: string; quantity: number; taken: number; missing: number };
type DeliveredItem = { productId: string; reference: string; description: string; unit: string; quantity: number };

/** Endereço da prateleira em ordem natural: A2 antes de A10; sem endereço vai para o fim. */
export function byShelf(a: string | null, b: string | null) {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });
}

/** Situação da separação de um projeto. */
export function pickStatus(t: { need: number; separated: number; delivered: number; missing: number }) {
  if (t.need <= 0) return 'SEM_ITENS';
  if (t.delivered >= t.need - 1e-6) return 'ENTREGUE';
  if (t.separated >= t.need - 1e-6) return 'SEPARADO';
  if (t.separated > 0) return 'SEPARANDO';
  return 'A_SEPARAR';
}

/**
 * Almoxarifado: separação por projeto aprovado.
 * A baixa no estoque já acontece na aprovação (e em "Dar baixa do que chegou"); aqui o almoxarife marca o que tirou
 * da prateleira e para quem entregou. Só dá para separar o que já foi baixado: o que faltou espera a compra.
 */
@Injectable()
export class PickingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly board: BoardEventsService,
  ) {}

  private async sums(approvalIds: string[]) {
    const [picks, deliveries] = await Promise.all([
      this.prisma.pickEntry.groupBy({ by: ['approvalId', 'productId'], where: { approvalId: { in: approvalIds } }, _sum: { quantity: true } }),
      this.prisma.pickDelivery.findMany({ where: { approvalId: { in: approvalIds } }, select: { approvalId: true, items: true } }),
    ]);
    const sep = new Map<string, number>();
    for (const p of picks) sep.set(`${p.approvalId}|${p.productId}`, Number(p._sum.quantity ?? 0));
    const del = new Map<string, number>();
    for (const d of deliveries) {
      for (const it of (d.items as unknown as DeliveredItem[]) ?? []) {
        const k = `${d.approvalId}|${it.productId}`;
        del.set(k, r4((del.get(k) ?? 0) + Number(it.quantity)));
      }
    }
    return { sep, del };
  }

  /** Fila: projetos aprovados, com quanto já foi separado e entregue. Entregues só com "todos". */
  async queue(all = false) {
    const rows = await this.prisma.projectApproval.findMany({
      where: { status: 'APROVADO' },
      include: { project: { select: { id: true, code: true, name: true, client: true } }, decidedBy: { select: { name: true } } },
      orderBy: [{ decidedAt: 'desc' }],
      take: 400,
    });
    const { sep, del } = await this.sums(rows.map((r) => r.id));
    const out = rows.map((r) => {
      const items = (r.items as unknown as ApItem[]) ?? [];
      let need = 0, separated = 0, delivered = 0, missing = 0;
      for (const i of items) {
        need += Number(i.quantity) || 0;
        separated += Math.min(sep.get(`${r.id}|${i.productId}`) ?? 0, Number(i.quantity) || 0);
        delivered += Math.min(del.get(`${r.id}|${i.productId}`) ?? 0, Number(i.quantity) || 0);
        if (Number(i.missing) > 0) missing++;
      }
      const t = { need: r4(need), separated: r4(separated), delivered: r4(delivered), missing };
      return {
        id: r.id, project: r.project, approvedAt: r.decidedAt, approvedBy: r.decidedBy?.name ?? null,
        deliveryDate: r.deliveryDate, items: items.length, ...t,
        percent: need > 0 ? Math.round((separated / need) * 100) : 0, status: pickStatus(t),
      };
    });
    const list = all ? out : out.filter((r) => r.status !== 'ENTREGUE' && r.status !== 'SEM_ITENS');
    // Primeiro o que tem entrega mais perto; sem data vai para o fim.
    return list.sort((a, b) => (a.deliveryDate?.getTime() ?? Infinity) - (b.deliveryDate?.getTime() ?? Infinity) || (b.approvedAt?.getTime() ?? 0) - (a.approvedAt?.getTime() ?? 0));
  }

  private async approval(id: string) {
    const a = await this.prisma.projectApproval.findUnique({
      where: { id },
      include: { project: { select: { id: true, code: true, name: true, client: true } }, decidedBy: { select: { name: true } } },
    });
    if (!a) throw new NotFoundException('Projeto aprovado não encontrado.');
    return a;
  }

  /** Lista do projeto em ordem de prateleira, com o que falta separar, entregar e o que está pedido em Compras. */
  async detail(id: string) {
    const a = await this.approval(id);
    const items = (a.items as unknown as ApItem[]) ?? [];
    const ids = [...new Set(items.map((i) => i.productId))];
    const [{ sep, del }, products, orders, deliveries, history] = await Promise.all([
      this.sums([id]),
      this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, location: true, stock: true, reserved: true } }),
      this.prisma.purchaseItem.findMany({
        where: { productId: { in: ids }, order: { status: { in: ['RASCUNHO', 'ENVIADO', 'PARCIAL'] } } },
        select: { productId: true, quantity: true, received: true, projects: true, order: { select: { id: true, number: true, status: true, expectedDate: true, supplier: { select: { name: true } } } } },
      }),
      this.prisma.pickDelivery.findMany({ where: { approvalId: id }, orderBy: { createdAt: 'desc' }, include: { user: { select: { name: true } } } }),
      this.prisma.pickEntry.findMany({ where: { approvalId: id }, orderBy: { createdAt: 'desc' }, take: 60, include: { user: { select: { name: true } } } }),
    ]);
    const prod = new Map(products.map((p) => [p.id, p]));
    const rows = items.map((i) => {
      const p = prod.get(i.productId);
      const quantity = Number(i.quantity) || 0;
      const taken = Number(i.taken) || 0;
      const separated = sep.get(`${id}|${i.productId}`) ?? 0;
      const delivered = del.get(`${id}|${i.productId}`) ?? 0;
      const ordered = orders.filter((o) => o.productId === i.productId).map((o) => ({
        orderId: o.order.id, number: o.order.number, status: o.order.status, supplier: o.order.supplier.name, expectedDate: o.order.expectedDate,
        pending: r4(Number(o.quantity) - Number(o.received)), forThis: o.projects.includes(a.project.code),
      }));
      return {
        productId: i.productId, reference: i.reference, code: p?.code ?? i.reference, description: i.description, unit: i.unit, operation: i.operation,
        location: p?.location ?? null, quantity, taken, missing: Number(i.missing) || 0,
        separated: r4(separated), toSeparate: r4(Math.max(0, taken - separated)), delivered: r4(delivered), toDeliver: r4(Math.max(0, separated - delivered)),
        ordered,
      };
    }).sort((x, y) => byShelf(x.location, y.location) || x.reference.localeCompare(y.reference));
    const t = {
      need: r4(rows.reduce((s, r) => s + r.quantity, 0)),
      separated: r4(rows.reduce((s, r) => s + Math.min(r.separated, r.quantity), 0)),
      delivered: r4(rows.reduce((s, r) => s + Math.min(r.delivered, r.quantity), 0)),
      missing: rows.filter((r) => r.missing > 0).length,
    };
    return {
      id: a.id, project: a.project, approvedAt: a.decidedAt, approvedBy: a.decidedBy?.name ?? null, deliveryDate: a.deliveryDate,
      status: pickStatus(t), ...t, items: rows,
      deliveries: deliveries.map((d) => ({ id: d.id, number: d.number, receivedBy: d.receivedBy, note: d.note, by: d.user.name, createdAt: d.createdAt, items: d.items as unknown as DeliveredItem[] })),
      history: history.map((h) => ({ id: h.id, productId: h.productId, quantity: Number(h.quantity), note: h.note, by: h.user.name, createdAt: h.createdAt })),
    };
  }

  private approvedItems(a: { status: string; items: Prisma.JsonValue }) {
    if (a.status !== 'APROVADO') throw new BadRequestException('Só dá para separar projeto aprovado.');
    return (a.items as unknown as ApItem[]) ?? [];
  }

  /**
   * Marca itens como separados (quantidade negativa desfaz). Nunca passa do que já saiu do estoque para o projeto,
   * nem fica abaixo do que já foi entregue.
   */
  async separate(id: string, list: { productId: string; quantity: number }[], userId: string, note: string | null = null) {
    if (!Array.isArray(list) || !list.length) throw new BadRequestException('Escolha o que separar.');
    const done: { productId: string; quantity: number }[] = [];
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ProjectApproval" WHERE id = ${id} FOR UPDATE`;
      const a = await tx.projectApproval.findUnique({ where: { id }, select: { status: true, items: true } });
      if (!a) throw new NotFoundException('Projeto aprovado não encontrado.');
      const items = this.approvedItems(a);
      const picks = await tx.pickEntry.groupBy({ by: ['productId'], where: { approvalId: id }, _sum: { quantity: true } });
      const sep = new Map(picks.map((p) => [p.productId, Number(p._sum.quantity ?? 0)]));
      const dels = await tx.pickDelivery.findMany({ where: { approvalId: id }, select: { items: true } });
      const del = new Map<string, number>();
      for (const d of dels) for (const it of (d.items as unknown as DeliveredItem[]) ?? []) del.set(it.productId, (del.get(it.productId) ?? 0) + Number(it.quantity));
      for (const l of list) {
        const q = r4(Number(l.quantity));
        if (!Number.isFinite(q) || q === 0) continue;
        const it = items.find((i) => i.productId === l.productId);
        if (!it) throw new BadRequestException('Item não é deste projeto.');
        const now = sep.get(it.productId) ?? 0;
        const after = r4(now + q);
        if (after > r4(Number(it.taken)) + 1e-6) {
          const can = r4(Math.max(0, Number(it.taken) - now));
          throw new BadRequestException(`${it.reference}: só ${can} ${it.unit} ${Number(it.missing) > 0 ? 'chegaram (o resto está em falta, esperando compra)' : 'para separar'}.`);
        }
        if (after < r4(del.get(it.productId) ?? 0) - 1e-6) throw new BadRequestException(`${it.reference}: já foi entregue; não dá para desfazer a separação.`);
        await tx.pickEntry.create({ data: { approvalId: id, productId: it.productId, quantity: q, userId, note } });
        sep.set(it.productId, after);
        done.push({ productId: it.productId, quantity: q });
      }
    });
    if (!done.length) throw new BadRequestException('Nada para marcar.');
    await this.audit.log({ userId, action: 'separar-itens', entity: 'project-approval', entityId: id, details: { itens: done.length } as any });
    return this.detail(id);
  }

  /** Bipou o código do produto (ou digitou a referência): separa 1 (ou tudo, se não for por unidade). */
  async scan(id: string, code: string, userId: string) {
    const c = (code ?? '').trim().toUpperCase();
    if (!c) throw new BadRequestException('Bipe ou digite o código do produto.');
    const d = await this.detail(id);
    const hits = d.items.filter((i) => i.code.toUpperCase() === c || i.reference.toUpperCase() === c);
    if (!hits.length) throw new BadRequestException(`O código ${c} não é deste projeto.`);
    const it = hits.find((i) => i.toSeparate > 0);
    if (!it) throw new BadRequestException(`${hits[0].reference}: ${hits[0].missing > 0 && hits[0].taken <= hits[0].separated ? 'o que chegou já foi separado; o resto está em falta' : 'já está todo separado'}.`);
    const perUnit = ['un', 'pc', 'pç', 'par', 'jg', 'cj'].includes((it.unit || '').toLowerCase());
    const q = perUnit ? Math.min(1, it.toSeparate) : it.toSeparate;
    const r = await this.separate(id, [{ productId: it.productId, quantity: q }], userId, 'bipado');
    return { ...r, scanned: { productId: it.productId, reference: it.reference, quantity: q, unit: it.unit } };
  }

  /** Entrega o que foi separado (todos ou os escolhidos) a quem recebeu. */
  async deliver(id: string, b: { receivedBy: string; memberId: string | null; note: string | null; items: { productId: string; quantity: number }[] | null }, userId: string) {
    const who = (b.receivedBy ?? '').trim();
    if (!who) throw new BadRequestException('Escreva quem recebeu.');
    const d = await this.detail(id);
    if (d.status === 'SEM_ITENS') throw new BadRequestException('Projeto sem itens.');
    const chosen = b.items?.length ? b.items : d.items.filter((i) => i.toDeliver > 0).map((i) => ({ productId: i.productId, quantity: i.toDeliver }));
    const out: DeliveredItem[] = [];
    for (const c of chosen) {
      const it = d.items.find((i) => i.productId === c.productId);
      if (!it) throw new BadRequestException('Item não é deste projeto.');
      const q = r4(Number(c.quantity));
      if (!(q > 0)) continue;
      if (q > it.toDeliver + 1e-6) throw new BadRequestException(`${it.reference}: só ${it.toDeliver} ${it.unit} separados para entregar.`);
      out.push({ productId: it.productId, reference: it.reference, description: it.description, unit: it.unit, quantity: q });
    }
    if (!out.length) throw new BadRequestException('Nada separado para entregar. Separe os itens antes.');
    const r = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ProjectApproval" WHERE id = ${id} FOR UPDATE`;
      // Confere de novo dentro da trava (duas entregas ao mesmo tempo).
      const dels = await tx.pickDelivery.findMany({ where: { approvalId: id }, select: { items: true } });
      const picks = await tx.pickEntry.groupBy({ by: ['productId'], where: { approvalId: id }, _sum: { quantity: true } });
      const sep = new Map(picks.map((p) => [p.productId, Number(p._sum.quantity ?? 0)]));
      const del = new Map<string, number>();
      for (const x of dels) for (const it of (x.items as unknown as DeliveredItem[]) ?? []) del.set(it.productId, (del.get(it.productId) ?? 0) + Number(it.quantity));
      for (const it of out) if ((del.get(it.productId) ?? 0) + it.quantity > (sep.get(it.productId) ?? 0) + 1e-6) throw new BadRequestException(`${it.reference}: já foi entregue por outra pessoa.`);
      return tx.pickDelivery.create({ data: { approvalId: id, receivedBy: who, memberId: b.memberId || null, note: b.note?.trim() || null, items: out as unknown as Prisma.InputJsonValue, userId } });
    });
    const after = await this.detail(id);
    const actor = await this.board.actor(userId);
    await this.board.projectEvent(d.project.id, `Almoxarifado: ${out.length} item(ns) entregue(s) a ${who}${after.status === 'ENTREGUE' ? ' (tudo entregue)' : ''}. Entrega nº ${r.number}.`, actor);
    await this.audit.log({ userId, action: 'entregar-itens', entity: 'project-approval', entityId: id, details: { entrega: r.number, recebeu: who, itens: out.length } as any });
    return { ...after, delivery: after.deliveries.find((x) => x.id === r.id) };
  }

  people() {
    return this.prisma.teamMember.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, functions: true } });
  }
}
