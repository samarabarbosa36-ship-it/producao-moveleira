import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PurchaseStatus } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { StockService } from '../stock/stock.service';
import { ApprovalsService } from '../approvals/approvals.service';

const r4 = (n: number) => Math.round(n * 10000) / 10000;
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Compra se faz em unidade inteira (un, chapa, caixa...); metro e m² arredondam para cima em 2 casas. */
const WHOLE = new Set(['un', 'und', 'ch', 'chapa', 'pc', 'pç', 'peca', 'peça', 'cx', 'caixa', 'par', 'jg', 'jogo', 'kit', 'rolo', 'pct', 'pacote', 'lata', 'gl', 'galao']);
export const roundUp = (q: number, unit: string) => (q <= 0 ? 0 : WHOLE.has(unit.trim().toLowerCase()) ? Math.ceil(q - 1e-9) : Math.ceil(q * 100 - 1e-9) / 100);
const OPEN: PurchaseStatus[] = ['RASCUNHO', 'ENVIADO', 'PARCIAL'];

export type SupplierInput = { name?: string | null; document?: string | null; contact?: string | null; phone?: string | null; email?: string | null; city?: string | null; notes?: string | null; active?: boolean | null };
export type OrderItemInput = { productId: string; quantity: number; unitCost: number | null };

/** Item comprado nos projetos aprovados que ficou faltando (a aprovação guarda o que faltou em items[].missing). */
type Shortage = { productId: string; missing: number; projects: string[] };

/**
 * Compras: fornecedores, pedidos de compra e sugestão do que comprar.
 * A sugestão usa só números do sistema: falta dos projetos aprovados, estoque abaixo do mínimo e o que já está pedido.
 * Receber o pedido dá ENTRADA no estoque (com o número do pedido) e, se escolhido, baixa nos projetos que esperavam o material.
 */
@Injectable()
export class PurchasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly stock: StockService,
    private readonly approvals: ApprovalsService,
  ) {}

  // ---------- Fornecedores ----------

  async suppliers() {
    const rows = await this.prisma.supplier.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }], include: { orders: { select: { status: true, createdAt: true } } } });
    return rows.map(({ orders, ...s }) => ({
      ...s,
      openOrders: orders.filter((o) => OPEN.includes(o.status)).length,
      orders: orders.filter((o) => o.status !== 'CANCELADO').length,
      lastOrderAt: orders.reduce<Date | null>((a, o) => (!a || o.createdAt > a ? o.createdAt : a), null),
    }));
  }

  private supplierData(b: SupplierInput) {
    const data: Prisma.SupplierUpdateInput = {};
    for (const k of ['document', 'contact', 'phone', 'email', 'city', 'notes'] as const) if (b[k] !== undefined) data[k] = b[k] || null;
    if (b.phone) {
      // Guardado só com dígitos e o 55 do Brasil na frente, pronto para o wa.me.
      let digits = b.phone.replace(/\D/g, '');
      if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
      if (digits.length < 12 || digits.length > 13) throw new BadRequestException('WhatsApp inválido: use DDD + número (ex.: 38 99999-9999).');
      data.phone = digits;
    }
    if (b.active !== undefined && b.active !== null) data.active = b.active;
    return data;
  }

  async createSupplier(b: SupplierInput, userId: string) {
    const name = (b.name ?? '').trim();
    if (!name) throw new BadRequestException('Escreva o nome do fornecedor.');
    if (await this.prisma.supplier.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } })) throw new BadRequestException(`Já existe um fornecedor "${name}".`);
    const s = await this.prisma.supplier.create({ data: { ...(this.supplierData(b) as Prisma.SupplierCreateInput), name } });
    await this.audit.log({ userId, action: 'fornecedor-criar', entity: 'supplier', entityId: s.id, details: { name } });
    return s;
  }

  async updateSupplier(id: string, b: SupplierInput, userId: string) {
    const cur = await this.prisma.supplier.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Fornecedor não encontrado.');
    const data = this.supplierData(b);
    if (b.name !== undefined) {
      const name = (b.name ?? '').trim();
      if (!name) throw new BadRequestException('Escreva o nome do fornecedor.');
      if (await this.prisma.supplier.findFirst({ where: { id: { not: id }, name: { equals: name, mode: 'insensitive' } } })) throw new BadRequestException(`Já existe um fornecedor "${name}".`);
      data.name = name;
    }
    const s = await this.prisma.supplier.update({ where: { id }, data });
    await this.audit.log({ userId, action: 'fornecedor-alterar', entity: 'supplier', entityId: id, details: { name: s.name } });
    return s;
  }

  /** Nomes de fornecedor escritos nas entradas do estoque que ainda não estão cadastrados. */
  async supplierNamesFromStock() {
    const rows = await this.prisma.stockMovement.groupBy({ by: ['supplier'], where: { type: 'ENTRADA', supplier: { not: null } }, _count: true });
    const have = new Set((await this.prisma.supplier.findMany({ select: { name: true } })).map((s) => s.name.trim().toLowerCase()));
    return rows
      .map((r) => ({ name: (r.supplier ?? '').trim(), entries: r._count }))
      .filter((r) => r.name && !have.has(r.name.toLowerCase()))
      .sort((a, b) => b.entries - a.entries);
  }

  async importSupplierNames(names: string[], userId: string) {
    const want = [...new Set(names.map((n) => String(n ?? '').trim()).filter(Boolean))].slice(0, 500);
    let created = 0;
    for (const name of want) {
      if (await this.prisma.supplier.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } })) continue;
      await this.prisma.supplier.create({ data: { name } });
      created++;
    }
    if (created) await this.audit.log({ userId, action: 'fornecedor-importar', entity: 'supplier', details: { created } });
    return { created };
  }

  // ---------- Sugestão de compra ----------

  private async shortages(): Promise<Map<string, Shortage>> {
    const rows = await this.prisma.projectApproval.findMany({ where: { status: 'APROVADO' }, orderBy: { decidedAt: 'asc' }, select: { items: true, project: { select: { code: true } } } });
    const out = new Map<string, Shortage>();
    for (const a of rows) {
      for (const it of (a.items as unknown as { productId: string; missing: number }[]) ?? []) {
        if (!it?.productId || !(Number(it.missing) > 0)) continue;
        const e = out.get(it.productId) ?? { productId: it.productId, missing: 0, projects: [] };
        e.missing = r4(e.missing + Number(it.missing));
        if (!e.projects.includes(a.project.code)) e.projects.push(a.project.code);
        out.set(it.productId, e);
      }
    }
    return out;
  }

  /** Quanto já está pedido e não chegou, por produto. */
  private async onOrder() {
    const items = await this.prisma.purchaseItem.findMany({ where: { order: { status: { in: OPEN } } }, select: { productId: true, quantity: true, received: true } });
    const out = new Map<string, number>();
    for (const i of items) out.set(i.productId, r4((out.get(i.productId) ?? 0) + Math.max(0, Number(i.quantity) - Number(i.received))));
    return out;
  }

  /** Último fornecedor de cada produto: o do último pedido, ou o escrito na última entrada do estoque. */
  private async lastSuppliers(productIds: string[]) {
    const out = new Map<string, { id: string | null; name: string; unitCost: number | null }>();
    if (!productIds.length) return out;
    const items = await this.prisma.purchaseItem.findMany({
      where: { productId: { in: productIds }, order: { status: { not: 'CANCELADO' } } },
      orderBy: { order: { createdAt: 'desc' } },
      select: { productId: true, unitCost: true, order: { select: { supplier: { select: { id: true, name: true } } } } },
    });
    for (const i of items) if (!out.has(i.productId)) out.set(i.productId, { id: i.order.supplier.id, name: i.order.supplier.name, unitCost: i.unitCost == null ? null : Number(i.unitCost) });
    const rest = productIds.filter((id) => !out.has(id));
    if (rest.length) {
      const moves = await this.prisma.stockMovement.findMany({ where: { productId: { in: rest }, type: 'ENTRADA', supplier: { not: null } }, orderBy: { createdAt: 'desc' }, select: { productId: true, supplier: true, unitCost: true } });
      const sup = await this.prisma.supplier.findMany({ select: { id: true, name: true } });
      const byName = new Map(sup.map((s) => [s.name.trim().toLowerCase(), s.id]));
      for (const m of moves) {
        if (out.has(m.productId) || !m.supplier) continue;
        out.set(m.productId, { id: byName.get(m.supplier.trim().toLowerCase()) ?? null, name: m.supplier, unitCost: m.unitCost == null ? null : Number(m.unitCost) });
      }
    }
    return out;
  }

  /**
   * O que comprar agora: para cada produto, falta dos projetos aprovados + o que precisa para voltar ao mínimo
   * (se tiver mínimo) ou para sair do negativo, menos o que já está pedido.
   */
  async suggestions() {
    const [short, ordered] = await Promise.all([this.shortages(), this.onOrder()]);
    const products = await this.prisma.product.findMany({
      where: { active: true, OR: [{ id: { in: [...short.keys()] } }, { reorderPoint: { gt: 0 } }, { kind: 'COMPRADO', stock: { lt: 0 } }] },
      select: { id: true, code: true, name: true, unit: true, kind: true, stock: true, reserved: true, reorderPoint: true, cost: true, category: true, location: true },
    });
    const rows = products
      .map((p) => {
        const available = Number(p.stock) - Number(p.reserved);
        const min = p.reorderPoint == null ? 0 : Number(p.reorderPoint);
        const s = short.get(p.id);
        const forProjects = s?.missing ?? 0;
        // Abaixo do mínimo: completa até o mínimo. Sem mínimo, só cobre o negativo.
        const forMin = r4(Math.max(0, min > 0 ? min - available : -available));
        const onOrder = ordered.get(p.id) ?? 0;
        const suggested = roundUp(Math.max(0, forProjects + forMin - onOrder), p.unit);
        return {
          productId: p.id, code: p.code, name: p.name, unit: p.unit, category: p.category, location: p.location,
          stock: Number(p.stock), reserved: Number(p.reserved), available: r4(available), reorderPoint: p.reorderPoint == null ? null : min,
          forProjects, projects: s?.projects ?? [], forMin, onOrder, suggested, cost: p.cost == null ? null : Number(p.cost),
        };
      })
      .filter((r) => r.forProjects > 0 || r.forMin > 0);
    const last = await this.lastSuppliers(rows.map((r) => r.productId));
    const items = rows
      .map((r) => ({ ...r, supplier: last.get(r.productId) ?? null }))
      .sort((a, b) => b.forProjects - a.forProjects || (b.suggested > 0 ? 1 : 0) - (a.suggested > 0 ? 1 : 0) || a.code.localeCompare(b.code));
    return {
      items,
      totals: {
        toBuy: items.filter((i) => i.suggested > 0).length,
        forProjects: items.filter((i) => i.forProjects > 0).length,
        belowMin: items.filter((i) => i.forMin > 0).length,
        covered: items.filter((i) => i.suggested === 0).length,
        estimated: r2(items.reduce((a, i) => a + i.suggested * (i.supplier?.unitCost ?? i.cost ?? 0), 0)),
        noCost: items.filter((i) => i.suggested > 0 && (i.supplier?.unitCost ?? i.cost) == null).length,
      },
    };
  }

  // ---------- Pedidos ----------

  private include = {
    supplier: true,
    createdBy: { select: { id: true, name: true } },
    items: { include: { product: { select: { id: true, code: true, name: true, unit: true, location: true } } } },
  } satisfies Prisma.PurchaseOrderInclude;

  private view(o: Prisma.PurchaseOrderGetPayload<{ include: PurchasesService['include'] }>) {
    const items = o.items
      .map((i) => ({
        id: i.id, productId: i.productId, product: i.product, quantity: Number(i.quantity), unitCost: i.unitCost == null ? null : Number(i.unitCost),
        received: Number(i.received), pending: r4(Math.max(0, Number(i.quantity) - Number(i.received))), projects: i.projects,
        total: i.unitCost == null ? null : r2(Number(i.quantity) * Number(i.unitCost)),
      }))
      .sort((a, b) => a.product.code.localeCompare(b.product.code));
    return {
      id: o.id, number: o.number, status: o.status, supplier: o.supplier, expectedDate: o.expectedDate, note: o.note,
      createdBy: o.createdBy, createdAt: o.createdAt, sentAt: o.sentAt, receivedAt: o.receivedAt, cancelledAt: o.cancelledAt,
      items, total: r2(items.reduce((a, i) => a + (i.total ?? 0), 0)), noCost: items.filter((i) => i.unitCost == null).length,
      late: !!o.expectedDate && (o.status === 'ENVIADO' || o.status === 'PARCIAL') && o.expectedDate.toISOString().slice(0, 10) < new Date().toISOString().slice(0, 10),
    };
  }

  async orders(q: { status?: string; supplierId?: string }) {
    const where: Prisma.PurchaseOrderWhereInput = {};
    if (q.status && (Object.values(PurchaseStatus) as string[]).includes(q.status)) where.status = q.status as PurchaseStatus;
    if (q.supplierId) where.supplierId = q.supplierId;
    const rows = await this.prisma.purchaseOrder.findMany({ where, orderBy: { number: 'desc' }, take: 500, include: this.include });
    return rows.map((o) => this.view(o));
  }

  async order(id: string) {
    const o = await this.prisma.purchaseOrder.findUnique({ where: { id }, include: this.include });
    if (!o) throw new NotFoundException('Pedido de compra não encontrado.');
    return this.view(o);
  }

  private checkItems(items: OrderItemInput[]) {
    if (!Array.isArray(items) || !items.length) throw new BadRequestException('Inclua pelo menos um item no pedido.');
    if (items.length > 500) throw new BadRequestException('Itens demais no pedido.');
    const seen = new Set<string>();
    for (const i of items) {
      if (!i?.productId) throw new BadRequestException('Item sem produto.');
      if (seen.has(i.productId)) throw new BadRequestException('O mesmo produto apareceu duas vezes no pedido: junte as quantidades.');
      seen.add(i.productId);
      if (!Number.isFinite(i.quantity) || i.quantity <= 0) throw new BadRequestException('A quantidade de cada item deve ser maior que zero.');
      if (i.unitCost != null && (!Number.isFinite(i.unitCost) || i.unitCost < 0)) throw new BadRequestException('Custo unitário inválido.');
    }
  }

  async create(b: { supplierId: string; expectedDate: string | null; note: string | null; items: OrderItemInput[] }, userId: string) {
    const sup = await this.prisma.supplier.findUnique({ where: { id: b.supplierId } });
    if (!sup) throw new BadRequestException('Escolha o fornecedor.');
    this.checkItems(b.items);
    const found = await this.prisma.product.count({ where: { id: { in: b.items.map((i) => i.productId) } } });
    if (found !== b.items.length) throw new BadRequestException('Produto não encontrado no cadastro.');
    const short = await this.shortages();
    const o = await this.prisma.purchaseOrder.create({
      data: {
        supplierId: sup.id, expectedDate: b.expectedDate ? new Date(`${b.expectedDate}T00:00:00Z`) : null, note: b.note, createdById: userId,
        items: { create: b.items.map((i) => ({ productId: i.productId, quantity: new Prisma.Decimal(r4(i.quantity)), unitCost: i.unitCost == null ? null : new Prisma.Decimal(r4(i.unitCost)), projects: short.get(i.productId)?.projects ?? [] })) },
      },
    });
    await this.audit.log({ userId, action: 'compra-criar', entity: 'purchase', entityId: o.id, details: { number: o.number, supplier: sup.name, items: b.items.length } });
    return this.order(o.id);
  }

  /** Rascunho: troca fornecedor, previsão, observação e os itens. Depois de enviado só previsão e observação. */
  async update(id: string, b: { supplierId?: string; expectedDate?: string | null; note?: string | null; items?: OrderItemInput[] }, userId: string) {
    const o = await this.prisma.purchaseOrder.findUnique({ where: { id } });
    if (!o) throw new NotFoundException('Pedido de compra não encontrado.');
    if (o.status === 'RECEBIDO' || o.status === 'CANCELADO') throw new BadRequestException('Pedido encerrado: não dá mais para alterar.');
    const draft = o.status === 'RASCUNHO';
    if (!draft && (b.items !== undefined || (b.supplierId !== undefined && b.supplierId !== o.supplierId))) throw new BadRequestException('O pedido já foi enviado: só dá para mudar a previsão e a observação.');
    const data: Prisma.PurchaseOrderUpdateInput = {};
    if (b.supplierId !== undefined) {
      if (!(await this.prisma.supplier.findUnique({ where: { id: b.supplierId } }))) throw new BadRequestException('Fornecedor não encontrado.');
      data.supplier = { connect: { id: b.supplierId } };
    }
    if (b.expectedDate !== undefined) data.expectedDate = b.expectedDate ? new Date(`${b.expectedDate}T00:00:00Z`) : null;
    if (b.note !== undefined) data.note = b.note;
    await this.prisma.$transaction(async (tx) => {
      if (b.items !== undefined) {
        this.checkItems(b.items);
        const short = await this.shortages();
        await tx.purchaseItem.deleteMany({ where: { orderId: id } });
        await tx.purchaseItem.createMany({ data: b.items.map((i) => ({ orderId: id, productId: i.productId, quantity: new Prisma.Decimal(r4(i.quantity)), unitCost: i.unitCost == null ? null : new Prisma.Decimal(r4(i.unitCost)), projects: short.get(i.productId)?.projects ?? [] })) });
      }
      await tx.purchaseOrder.update({ where: { id }, data });
    });
    await this.audit.log({ userId, action: 'compra-alterar', entity: 'purchase', entityId: id, details: { number: o.number, items: b.items?.length } });
    return this.order(id);
  }

  async send(id: string, userId: string) {
    const r = await this.prisma.purchaseOrder.updateMany({ where: { id, status: 'RASCUNHO' }, data: { status: 'ENVIADO', sentAt: new Date() } });
    if (r.count !== 1) throw new BadRequestException('Só dá para marcar como enviado um pedido em rascunho.');
    const o = await this.order(id);
    await this.audit.log({ userId, action: 'compra-enviar', entity: 'purchase', entityId: id, details: { number: o.number } });
    return o;
  }

  async cancel(id: string, reason: string, userId: string) {
    if (!reason?.trim()) throw new BadRequestException('Escreva o motivo do cancelamento.');
    const o = await this.prisma.purchaseOrder.findUnique({ where: { id }, include: { items: true } });
    if (!o) throw new NotFoundException('Pedido de compra não encontrado.');
    if (o.status === 'RECEBIDO' || o.status === 'CANCELADO') throw new BadRequestException('Pedido já encerrado.');
    if (o.items.some((i) => Number(i.received) > 0)) throw new BadRequestException('Parte deste pedido já chegou e entrou no estoque. Use "Encerrar o que falta" em vez de cancelar.');
    await this.prisma.purchaseOrder.update({ where: { id }, data: { status: 'CANCELADO', cancelledAt: new Date(), note: [o.note, `Cancelado: ${reason.trim()}`].filter(Boolean).join('\n') } });
    await this.audit.log({ userId, action: 'compra-cancelar', entity: 'purchase', entityId: id, details: { number: o.number, reason } });
    return this.order(id);
  }

  /** Pedido parcial em que o resto não vai mais chegar: encerra como recebido com o que veio. */
  async close(id: string, reason: string, userId: string) {
    if (!reason?.trim()) throw new BadRequestException('Escreva por que o resto não vem.');
    const o = await this.prisma.purchaseOrder.findUnique({ where: { id } });
    if (!o) throw new NotFoundException('Pedido de compra não encontrado.');
    if (o.status !== 'PARCIAL') throw new BadRequestException('Só dá para encerrar um pedido que chegou em parte.');
    await this.prisma.purchaseOrder.update({ where: { id }, data: { status: 'RECEBIDO', receivedAt: new Date(), note: [o.note, `Encerrado sem o restante: ${reason.trim()}`].filter(Boolean).join('\n') } });
    await this.audit.log({ userId, action: 'compra-encerrar', entity: 'purchase', entityId: id, details: { number: o.number, reason } });
    return this.order(id);
  }

  /**
   * Chegou material: cada item recebido dá ENTRADA no estoque com o número do pedido e o fornecedor.
   * Com takeProjects, em seguida dá baixa (do que houver) nos projetos aprovados que estavam com falta desses itens, do mais antigo para o mais novo.
   */
  async receive(id: string, b: { document: string | null; items: { itemId: string; quantity: number; unitCost?: number | null }[]; takeProjects: boolean }, userId: string) {
    const o = await this.prisma.purchaseOrder.findUnique({ where: { id }, include: { items: true, supplier: true } });
    if (!o) throw new NotFoundException('Pedido de compra não encontrado.');
    if (o.status !== 'ENVIADO' && o.status !== 'PARCIAL' && o.status !== 'RASCUNHO') throw new BadRequestException('Este pedido já foi encerrado.');
    const got = (b.items ?? []).filter((i) => Number(i?.quantity) > 0);
    if (!got.length) throw new BadRequestException('Informe a quantidade que chegou de pelo menos um item.');
    const byId = new Map(o.items.map((i) => [i.id, i]));
    for (const g of got) {
      const it = byId.get(g.itemId);
      if (!it) throw new BadRequestException('Item não pertence a este pedido.');
      if (!Number.isFinite(g.quantity)) throw new BadRequestException('Quantidade inválida.');
      if (g.unitCost != null && (!Number.isFinite(g.unitCost) || g.unitCost < 0)) throw new BadRequestException('Custo unitário inválido.');
    }
    const doc = [`Pedido de compra ${o.number}`, b.document?.trim() ? `NF ${b.document.trim()}` : null].filter(Boolean).join(' · ');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`;
      for (const g of got) {
        const it = byId.get(g.itemId)!;
        const cost = g.unitCost ?? (it.unitCost == null ? null : Number(it.unitCost));
        await this.stock.apply(tx, { productId: it.productId, type: 'ENTRADA', quantity: r4(g.quantity), unitCost: cost, document: doc, supplier: o.supplier.name, note: 'Recebimento de compra' }, userId);
        await tx.purchaseItem.update({ where: { id: it.id }, data: { received: { increment: new Prisma.Decimal(r4(g.quantity)) }, ...(g.unitCost != null ? { unitCost: new Prisma.Decimal(r4(g.unitCost)) } : {}) } });
      }
      const items = await tx.purchaseItem.findMany({ where: { orderId: id } });
      const all = items.every((i) => Number(i.received) >= Number(i.quantity) - 1e-9);
      await tx.purchaseOrder.update({ where: { id }, data: { status: all ? 'RECEBIDO' : 'PARCIAL', receivedAt: all ? new Date() : null, sentAt: o.sentAt ?? new Date() } });
    }, { timeout: 60000 });
    await this.audit.log({ userId, action: 'compra-receber', entity: 'purchase', entityId: id, details: { number: o.number, document: b.document, items: got.length } });

    const taken: string[] = [];
    if (b.takeProjects) {
      const products = new Set(got.map((g) => byId.get(g.itemId)!.productId));
      const waiting = await this.prisma.projectApproval.findMany({ where: { status: 'APROVADO' }, orderBy: { decidedAt: 'asc' }, select: { id: true, items: true, project: { select: { code: true } } } });
      for (const a of waiting) {
        const its = (a.items as unknown as { productId: string; missing: number }[]) ?? [];
        if (!its.some((i) => products.has(i.productId) && Number(i.missing) > 0)) continue;
        const r = await this.approvals.takeMissing(a.id, userId);
        if (r.changed) taken.push(a.project.code);
      }
    }
    return { ...(await this.order(id)), takenProjects: taken };
  }

  /** Texto do pedido para mandar ao fornecedor pelo WhatsApp (botão wa.me) ou copiar. */
  async text(id: string) {
    const o = await this.order(id);
    const n = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
    const lines = [`*Pedido de compra nº ${o.number}* — Paracatu Madeiras`, ''];
    for (const i of o.items) lines.push(`• ${n(i.quantity)} ${i.product.unit} — ${i.product.code} ${i.product.name}`);
    if (o.expectedDate) lines.push('', `Previsão de entrega: ${o.expectedDate.toISOString().slice(0, 10).split('-').reverse().join('/')}`);
    if (o.note) lines.push('', o.note);
    return { text: lines.join('\n'), phone: o.supplier.phone ? o.supplier.phone.replace(/\D/g, '') : null };
  }
}
