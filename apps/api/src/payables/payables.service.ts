import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';

const r2 = (n: number) => Math.round(n * 100) / 100;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const asDay = (v: string) => new Date(`${v}T00:00:00Z`);
const br = (v: string) => v.split('-').reverse().join('/');
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Mesmo dia N meses depois; se o mês não tem o dia (31), fica no último dia do mês. */
export function addMonths(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
}

/** Valores das parcelas: divide em centavos, a diferença do arredondamento vai na última. */
export function splitAmount(total: number, n: number) {
  const cents = Math.round(total * 100);
  const each = Math.floor(cents / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? cents - each * (n - 1) : each) / 100);
}

/** Sugestões de categoria (o campo é livre: o que for digitado passa a aparecer nas sugestões). */
export const DEFAULT_CATEGORIES = ['Chapas e matéria-prima', 'Ferragens e acessórios', 'Fitas de borda', 'Frete', 'Folha de pagamento', 'Aluguel', 'Energia', 'Água e internet', 'Impostos', 'Manutenção de máquinas', 'Combustível', 'Terceirizados', 'Outros'];

export type PayableInput = {
  description: string; category: string; supplierId: string | null; payee: string | null; purchaseOrderId: string | null;
  document: string | null; amount: number; dueDate: string; installments: number; mode: 'dividir' | 'repetir'; note: string | null;
};

const include = {
  supplier: { select: { id: true, name: true, phone: true } },
  purchaseOrder: { select: { id: true, number: true } },
  createdBy: { select: { name: true } },
  paidBy: { select: { name: true } },
} satisfies Prisma.PayableInclude;
type Row = Prisma.PayableGetPayload<{ include: typeof include }>;

/**
 * Contas a pagar: cada conta tem vencimento e só conta como paga quando alguém marca (com a data e o valor pago).
 * Lançamento em parcelas (divide o valor) ou repetido todo mês (mesmo valor), sempre com o mesmo groupId.
 */
@Injectable()
export class PayablesService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private view(p: Row) {
    const due = iso(p.dueDate);
    const today = todayIso();
    const status = p.cancelledAt ? 'CANCELADA' : p.paidAt ? 'PAGA' : due < today ? 'VENCIDA' : due === today ? 'HOJE' : 'A_PAGAR';
    return {
      id: p.id, number: p.number, description: p.description, category: p.category, supplier: p.supplier, payee: p.payee,
      purchaseOrder: p.purchaseOrder, document: p.document, amount: Number(p.amount), dueDate: due,
      installment: p.installment, installments: p.installments, groupId: p.groupId,
      paidAt: p.paidAt ? iso(p.paidAt) : null, paidAmount: p.paidAmount == null ? null : Number(p.paidAmount), paidBy: p.paidBy?.name ?? null, method: p.method,
      note: p.note, cancelledAt: p.cancelledAt, createdBy: p.createdBy.name, createdAt: p.createdAt, status,
    };
  }

  private month(m: string) {
    if (!/^\d{4}-\d{2}$/.test(m)) throw new BadRequestException('Mês inválido (AAAA-MM).');
    const [y, mm] = m.split('-').map(Number);
    if (mm < 1 || mm > 12) throw new BadRequestException('Mês inválido (AAAA-MM).');
    return { from: new Date(Date.UTC(y, mm - 1, 1)), to: new Date(Date.UTC(y, mm, 1)) };
  }

  /** Contas com vencimento no mês + as vencidas de meses anteriores que ainda não foram pagas. */
  async list(q: { month: string; purchaseOrderId?: string }) {
    if (q.purchaseOrderId) {
      const rows = await this.prisma.payable.findMany({ where: { purchaseOrderId: q.purchaseOrderId }, orderBy: [{ dueDate: 'asc' }, { number: 'asc' }], include });
      return { items: rows.map((r) => this.view(r)) };
    }
    const { from, to } = this.month(q.month);
    const [rows, older] = await Promise.all([
      this.prisma.payable.findMany({ where: { dueDate: { gte: from, lt: to } }, orderBy: [{ dueDate: 'asc' }, { number: 'asc' }], include }),
      this.prisma.payable.findMany({ where: { dueDate: { lt: from }, paidAt: null, cancelledAt: null }, orderBy: [{ dueDate: 'asc' }, { number: 'asc' }], include }),
    ]);
    const items = rows.map((r) => this.view(r));
    const previous = older.filter((r) => iso(r.dueDate) < todayIso()).map((r) => this.view(r));
    const live = items.filter((i) => i.status !== 'CANCELADA');
    const sum = (l: typeof items, f: (i: (typeof items)[number]) => number) => r2(l.reduce((a, i) => a + f(i), 0));
    const in7 = addDays(todayIso(), 7);
    const allOpen = await this.prisma.payable.findMany({ where: { paidAt: null, cancelledAt: null }, select: { amount: true, dueDate: true } });
    const byCat = new Map<string, { category: string; total: number; paid: number; count: number }>();
    for (const i of live) {
      const e = byCat.get(i.category) ?? { category: i.category, total: 0, paid: 0, count: 0 };
      e.total = r2(e.total + i.amount);
      if (i.paidAt) e.paid = r2(e.paid + (i.paidAmount ?? i.amount));
      e.count++;
      byCat.set(i.category, e);
    }
    return {
      month: q.month,
      items,
      previous,
      totals: {
        month: sum(live, (i) => i.amount),
        paid: sum(live.filter((i) => i.paidAt), (i) => i.paidAmount ?? i.amount),
        open: sum(live.filter((i) => !i.paidAt), (i) => i.amount),
        overdueMonth: sum(live.filter((i) => i.status === 'VENCIDA'), (i) => i.amount),
        previous: sum(previous, (i) => i.amount),
        previousCount: previous.length,
        overdueAll: r2(allOpen.filter((p) => iso(p.dueDate) < todayIso()).reduce((a, p) => a + Number(p.amount), 0)),
        overdueAllCount: allOpen.filter((p) => iso(p.dueDate) < todayIso()).length,
        next7: r2(allOpen.filter((p) => iso(p.dueDate) >= todayIso() && iso(p.dueDate) <= in7).reduce((a, p) => a + Number(p.amount), 0)),
        next7Count: allOpen.filter((p) => iso(p.dueDate) >= todayIso() && iso(p.dueDate) <= in7).length,
      },
      byCategory: [...byCat.values()].sort((a, b) => b.total - a.total),
    };
  }

  async categories() {
    const used = await this.prisma.payable.groupBy({ by: ['category'], _count: true, orderBy: { _count: { category: 'desc' } } });
    const names = used.map((u) => u.category);
    for (const c of DEFAULT_CATEGORIES) if (!names.some((n) => n.toLowerCase() === c.toLowerCase())) names.push(c);
    return names;
  }

  async create(b: PayableInput, userId: string) {
    const description = b.description?.trim();
    if (!description) throw new BadRequestException('Escreva a descrição da conta.');
    const category = b.category?.trim();
    if (!category) throw new BadRequestException('Escolha a categoria.');
    if (!Number.isFinite(b.amount) || b.amount <= 0) throw new BadRequestException('O valor deve ser maior que zero.');
    if (b.amount > 1e10) throw new BadRequestException('Valor alto demais.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.dueDate ?? '')) throw new BadRequestException('Informe o vencimento.');
    const n = Math.trunc(b.installments || 1);
    if (n < 1 || n > 120) throw new BadRequestException('Parcelas: de 1 a 120.');
    if (b.supplierId && !(await this.prisma.supplier.findUnique({ where: { id: b.supplierId } }))) throw new BadRequestException('Fornecedor não encontrado.');
    let supplierId = b.supplierId;
    if (b.purchaseOrderId) {
      const o = await this.prisma.purchaseOrder.findUnique({ where: { id: b.purchaseOrderId } });
      if (!o) throw new BadRequestException('Pedido de compra não encontrado.');
      supplierId = supplierId ?? o.supplierId;
    }
    const values = n === 1 ? [r2(b.amount)] : b.mode === 'repetir' ? Array(n).fill(r2(b.amount)) : splitAmount(b.amount, n);
    const groupId = n > 1 ? randomUUID() : null;
    await this.prisma.$transaction(
      values.map((amount, i) =>
        this.prisma.payable.create({
          data: {
            description, category, supplierId, payee: supplierId ? null : b.payee?.trim() || null, purchaseOrderId: b.purchaseOrderId,
            document: b.document?.trim() || null, amount: new Prisma.Decimal(amount), dueDate: asDay(addMonths(b.dueDate, i)),
            installment: n > 1 ? i + 1 : null, installments: n > 1 ? n : null, groupId, note: b.note?.trim() || null, createdById: userId,
          },
        }),
      ),
    );
    await this.audit.log({ userId, action: 'conta-pagar-criar', entity: 'payable', entityId: groupId ?? undefined, details: { description, category, amount: b.amount, n, mode: b.mode, first: br(b.dueDate) } });
    return { created: n };
  }

  private async get(id: string) {
    const p = await this.prisma.payable.findUnique({ where: { id }, include });
    if (!p) throw new NotFoundException('Conta não encontrada.');
    return p;
  }

  async update(id: string, b: Partial<Pick<PayableInput, 'description' | 'category' | 'supplierId' | 'payee' | 'document' | 'amount' | 'dueDate' | 'note'>>, userId: string) {
    const p = await this.get(id);
    if (p.cancelledAt) throw new BadRequestException('Conta cancelada.');
    if (p.paidAt && (b.amount !== undefined || b.dueDate !== undefined)) throw new BadRequestException('Conta já paga: desfaça o pagamento para mudar valor ou vencimento.');
    const data: Prisma.PayableUpdateInput = {};
    if (b.description !== undefined) {
      if (!b.description?.trim()) throw new BadRequestException('Escreva a descrição da conta.');
      data.description = b.description.trim();
    }
    if (b.category !== undefined) {
      if (!b.category?.trim()) throw new BadRequestException('Escolha a categoria.');
      data.category = b.category.trim();
    }
    if (b.supplierId !== undefined) {
      if (b.supplierId && !(await this.prisma.supplier.findUnique({ where: { id: b.supplierId } }))) throw new BadRequestException('Fornecedor não encontrado.');
      data.supplier = b.supplierId ? { connect: { id: b.supplierId } } : { disconnect: true };
    }
    if (b.payee !== undefined) data.payee = b.payee?.trim() || null;
    if (b.document !== undefined) data.document = b.document?.trim() || null;
    if (b.note !== undefined) data.note = b.note?.trim() || null;
    if (b.amount !== undefined) {
      if (!Number.isFinite(b.amount) || b.amount <= 0) throw new BadRequestException('O valor deve ser maior que zero.');
      data.amount = new Prisma.Decimal(r2(b.amount));
    }
    if (b.dueDate !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(b.dueDate ?? '')) throw new BadRequestException('Vencimento inválido.');
      data.dueDate = asDay(b.dueDate);
    }
    const n = await this.prisma.payable.update({ where: { id }, data, include });
    await this.audit.log({ userId, action: 'conta-pagar-alterar', entity: 'payable', entityId: id, details: { number: p.number, fields: Object.keys(data) } });
    return this.view(n);
  }

  async pay(id: string, b: { paidAt: string; paidAmount: number | null; method: string | null }, userId: string) {
    const p = await this.get(id);
    if (p.cancelledAt) throw new BadRequestException('Conta cancelada.');
    if (p.paidAt) throw new BadRequestException('Esta conta já está paga.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.paidAt ?? '')) throw new BadRequestException('Informe a data do pagamento.');
    if (b.paidAt > todayIso()) throw new BadRequestException('A data do pagamento não pode ser no futuro.');
    if (b.paidAmount != null && (!Number.isFinite(b.paidAmount) || b.paidAmount <= 0)) throw new BadRequestException('Valor pago inválido.');
    const paid = b.paidAmount == null ? Number(p.amount) : r2(b.paidAmount);
    const n = await this.prisma.payable.update({ where: { id }, data: { paidAt: asDay(b.paidAt), paidAmount: new Prisma.Decimal(paid), method: b.method?.trim() || null, paidById: userId }, include });
    await this.audit.log({ userId, action: 'conta-pagar-pagar', entity: 'payable', entityId: id, details: { number: p.number, paidAt: br(b.paidAt), paid: brl(paid), method: b.method } });
    return this.view(n);
  }

  async unpay(id: string, userId: string) {
    const p = await this.get(id);
    if (!p.paidAt) throw new BadRequestException('Esta conta não está paga.');
    const n = await this.prisma.payable.update({ where: { id }, data: { paidAt: null, paidAmount: null, method: null, paidById: null }, include });
    await this.audit.log({ userId, action: 'conta-pagar-desfazer', entity: 'payable', entityId: id, details: { number: p.number, paidAt: iso(p.paidAt) } });
    return this.view(n);
  }

  /** Cancela a conta (ou ela e as próximas parcelas não pagas do mesmo lançamento). Contas pagas não são canceladas. */
  async cancel(id: string, reason: string, next: boolean, userId: string) {
    if (!reason?.trim()) throw new BadRequestException('Escreva o motivo.');
    const p = await this.get(id);
    if (p.cancelledAt) throw new BadRequestException('Conta já cancelada.');
    if (p.paidAt) throw new BadRequestException('Conta paga: desfaça o pagamento antes de cancelar.');
    const where: Prisma.PayableWhereInput = next && p.groupId
      ? { groupId: p.groupId, paidAt: null, cancelledAt: null, dueDate: { gte: p.dueDate } }
      : { id };
    const rows = await this.prisma.payable.findMany({ where, select: { id: true, note: true } });
    await this.prisma.$transaction(rows.map((r) => this.prisma.payable.update({ where: { id: r.id }, data: { cancelledAt: new Date(), note: [r.note, `Cancelada: ${reason.trim()}`].filter(Boolean).join('\n') } })));
    await this.audit.log({ userId, action: 'conta-pagar-cancelar', entity: 'payable', entityId: id, details: { number: p.number, reason, count: rows.length } });
    return { cancelled: rows.length };
  }

  /** Pago e a pagar com vencimento/pagamento no mês, para o relatório Financeiro. */
  async monthSummary(month: string) {
    const { from, to } = this.month(month);
    const [due, paid] = await Promise.all([
      this.prisma.payable.findMany({ where: { dueDate: { gte: from, lt: to }, cancelledAt: null }, include }),
      this.prisma.payable.findMany({ where: { paidAt: { gte: from, lt: to }, cancelledAt: null }, include }),
    ]);
    const today = todayIso();
    const open = due.filter((p) => !p.paidAt);
    return {
      paid: r2(paid.reduce((a, p) => a + Number(p.paidAmount ?? p.amount), 0)),
      paidCount: paid.length,
      toPay: r2(open.filter((p) => iso(p.dueDate) >= today).reduce((a, p) => a + Number(p.amount), 0)),
      overdue: r2(open.filter((p) => iso(p.dueDate) < today).reduce((a, p) => a + Number(p.amount), 0)),
      dueTotal: r2(due.reduce((a, p) => a + Number(p.amount), 0)),
      paidList: paid.sort((a, b) => +a.paidAt! - +b.paidAt!).map((p) => this.view(p)),
    };
  }
}

function addDays(day: string, n: number) {
  const d = asDay(day);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
