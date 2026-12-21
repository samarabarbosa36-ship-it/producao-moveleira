import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const localIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const OPENING_KEY = 'cashflow.opening';
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function monthRange(month: string) {
  const [y, m] = month.split('-').map(Number);
  if (!/^\d{4}-\d{2}$/.test(month) || m < 1 || m > 12) throw new BadRequestException('Mês inválido (AAAA-MM).');
  return { from: new Date(y, m - 1, 1), to: new Date(y, m, 1) };
}
const pctOk = (v: number | null) => {
  if (v === null) return null;
  if (!Number.isFinite(v) || v < 0 || v > 50) throw new BadRequestException('Comissão: de 0 a 50%.');
  return r2(v);
};

/**
 * Comissão dos vendedores e fluxo de caixa futuro (Quadro de Gestão).
 * - Comissão: % do vendedor (ou % próprio do projeto) sobre o que o cliente pagou, no mês em que o pagamento foi
 *   marcado como recebido. Nada é presumido: parcela não marcada não gera comissão. Fechar o mês lança a conta a pagar.
 * - Fluxo de caixa: parcelas a receber dos projetos e contas a pagar em aberto, por semana ou por mês, a partir do saldo
 *   em caixa informado. O que venceu e não foi marcado fica em "Atrasados".
 */
@Injectable()
export class CaixaService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  // ---------- Comissões ----------

  /** Vendedor ligado ao usuário (para o vendedor ver só a própria comissão). */
  async memberOf(userId: string) {
    return this.prisma.teamMember.findUnique({ where: { userId }, select: { id: true } });
  }

  async commissions(month: string, onlySellerId: string | null) {
    const { from, to } = monthRange(month);
    const pays = await this.prisma.cardPayment.findMany({
      where: { receivedAt: { gte: from, lt: to }, card: { sourceCardId: null, sellerId: onlySellerId ?? { not: null }, cancelledAt: null } },
      orderBy: { receivedAt: 'asc' },
      select: { id: true, description: true, amount: true, date: true, receivedAt: true, card: { select: { id: true, number: true, title: true, clientName: true, sellerId: true, commissionPct: true } } },
    });
    const sellers = await this.prisma.teamMember.findMany({
      where: onlySellerId ? { id: onlySellerId } : { OR: [{ functions: { has: 'VENDEDOR' }, active: true }, { id: { in: pays.map((p) => p.card.sellerId!) } }] },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, commissionPct: true, active: true },
    });
    const closes = await this.prisma.commissionClose.findMany({ where: { month, sellerId: { in: sellers.map((s) => s.id) } } });
    const payables = await this.prisma.payable.findMany({ where: { id: { in: closes.map((c) => c.payableId).filter((x): x is string => !!x) } }, select: { id: true, number: true, dueDate: true, paidAt: true, cancelledAt: true } });

    const out = sellers.map((s) => {
      const lines = pays.filter((p) => p.card.sellerId === s.id).map((p) => {
        const pct = p.card.commissionPct != null ? num(p.card.commissionPct) : num(s.commissionPct);
        const amount = num(p.amount);
        return {
          paymentId: p.id, description: p.description, amount, date: iso(p.date), receivedAt: p.receivedAt,
          card: { id: p.card.id, number: p.card.number, title: p.card.title, clientName: p.card.clientName, pct: p.card.commissionPct == null ? null : num(p.card.commissionPct) },
          pct, commission: r2((amount * pct) / 100),
        };
      });
      const base = r2(lines.reduce((a, l) => a + l.amount, 0));
      const amount = r2(lines.reduce((a, l) => a + l.commission, 0));
      const c = closes.find((x) => x.sellerId === s.id);
      const pay = c?.payableId ? payables.find((p) => p.id === c.payableId) : undefined;
      return {
        id: s.id, name: s.name, active: s.active, pct: s.commissionPct == null ? null : num(s.commissionPct), base, amount, lines,
        closed: c ? { id: c.id, base: num(c.base), amount: num(c.amount), at: c.createdAt, payable: pay ? { id: pay.id, number: pay.number, dueDate: iso(pay.dueDate), paid: !!pay.paidAt, cancelled: !!pay.cancelledAt } : null } : null,
        diff: c ? r2(amount - num(c.amount)) : null,
      };
    }).filter((s) => s.active || s.lines.length || s.closed);
    return {
      month,
      sellers: out,
      totals: { base: r2(out.reduce((a, s) => a + s.base, 0)), amount: r2(out.reduce((a, s) => a + s.amount, 0)), closed: r2(out.reduce((a, s) => a + (s.closed?.amount ?? 0), 0)) },
    };
  }

  async setSellerPct(id: string, pct: number | null, userId: string) {
    const s = await this.prisma.teamMember.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Vendedor não encontrado.');
    const v = pctOk(pct);
    await this.prisma.teamMember.update({ where: { id }, data: { commissionPct: v } });
    await this.audit.log({ userId, action: 'comissao-vendedor', entity: 'teamMember', entityId: id, details: { nome: s.name, de: s.commissionPct == null ? null : num(s.commissionPct), para: v } });
    return { ok: true };
  }

  async setCardPct(cardId: string, pct: number | null, userId: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, select: { number: true, commissionPct: true } });
    if (!c) throw new NotFoundException('Cartão não encontrado.');
    const v = pctOk(pct);
    await this.prisma.boardCard.update({ where: { id: cardId }, data: { commissionPct: v } });
    await this.audit.log({ userId, action: 'comissao-cartao', entity: 'card', entityId: cardId, details: { numero: c.number, de: c.commissionPct == null ? null : num(c.commissionPct), para: v } });
    return { ok: true };
  }

  /** Fecha a comissão do mês do vendedor: grava o valor e lança a conta a pagar. */
  async close(sellerId: string, month: string, dueDate: string, userId: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw new BadRequestException('Informe a data de pagamento.');
    const data = await this.commissions(month, sellerId);
    const s = data.sellers[0];
    if (!s) throw new NotFoundException('Vendedor não encontrado.');
    if (s.closed) throw new BadRequestException('Comissão deste mês já fechada. Reabra para fechar de novo.');
    if (s.amount <= 0) throw new BadRequestException('Sem comissão neste mês (nada recebido ou % zerado).');
    const [y, m] = month.split('-').map(Number);
    const r = await this.prisma.$transaction(async (tx) => {
      const p = await tx.payable.create({
        data: {
          description: `Comissão ${s.name} · ${MONTHS[m - 1]}/${y}`, category: 'Comissão', payee: s.name, amount: s.amount,
          dueDate: new Date(`${dueDate}T00:00:00Z`), note: `${s.pct ?? 0}% sobre ${s.base.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} recebido em ${MONTHS[m - 1]}/${y} (${s.lines.length} pagamento(s)).`, createdById: userId,
        },
      });
      return tx.commissionClose.create({ data: { sellerId, month, base: s.base, amount: s.amount, payableId: p.id, createdById: userId } });
    });
    await this.audit.log({ userId, action: 'comissao-fechar', entity: 'teamMember', entityId: sellerId, details: { mes: month, valor: s.amount, base: s.base } });
    return { id: r.id };
  }

  async reopen(id: string, userId: string) {
    const c = await this.prisma.commissionClose.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Fechamento não encontrado.');
    const p = c.payableId ? await this.prisma.payable.findUnique({ where: { id: c.payableId } }) : null;
    if (p?.paidAt) throw new BadRequestException('A comissão já foi paga (Contas a pagar). Desfaça o pagamento antes de reabrir.');
    await this.prisma.$transaction([
      ...(p && !p.cancelledAt ? [this.prisma.payable.update({ where: { id: p.id }, data: { cancelledAt: new Date(), note: [p.note, 'Cancelada: comissão reaberta.'].filter(Boolean).join('\n') } })] : []),
      this.prisma.commissionClose.delete({ where: { id } }),
    ]);
    await this.audit.log({ userId, action: 'comissao-reabrir', entity: 'teamMember', entityId: c.sellerId, details: { mes: c.month, valor: num(c.amount) } });
    return { ok: true };
  }

  // ---------- Fluxo de caixa ----------

  async opening() {
    const r = await this.prisma.appSetting.findUnique({ where: { key: OPENING_KEY } });
    const v = (r?.value ?? null) as { value: number; date: string; by?: string } | null;
    return v && Number.isFinite(v.value) ? v : null;
  }

  async setOpening(value: number, userId: string) {
    if (!Number.isFinite(value) || Math.abs(value) > 1e10) throw new BadRequestException('Saldo inválido.');
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    const v = { value: r2(value), date: localIso(new Date()), by: u?.name ?? '' };
    await this.prisma.appSetting.upsert({ where: { key: OPENING_KEY }, create: { key: OPENING_KEY, value: v }, update: { value: v } });
    await this.audit.log({ userId, action: 'caixa-saldo', entity: 'setting', details: v });
    return v;
  }

  async cashflow(by: 'mes' | 'semana', count: number) {
    const today = localIso(new Date());
    const t0 = new Date(`${today}T00:00:00Z`);
    // Períodos: semanas começando na segunda ou meses, a partir de hoje.
    const buckets: { key: string; label: string; from: string; to: string }[] = [];
    if (by === 'semana') {
      const dow = (t0.getUTCDay() + 6) % 7;
      let start = new Date(t0.getTime() - dow * 86400000);
      for (let i = 0; i < count; i++) {
        const end = new Date(start.getTime() + 7 * 86400000);
        const last = new Date(end.getTime() - 86400000);
        buckets.push({ key: iso(start), label: `${start.getUTCDate()}/${start.getUTCMonth() + 1} a ${last.getUTCDate()}/${last.getUTCMonth() + 1}`, from: iso(i === 0 ? t0 : start), to: iso(end) });
        start = end;
      }
    } else {
      const y = t0.getUTCFullYear();
      const m = t0.getUTCMonth();
      for (let i = 0; i < count; i++) {
        const s = new Date(Date.UTC(y, m + i, 1));
        const e = new Date(Date.UTC(y, m + i + 1, 1));
        buckets.push({ key: iso(s).slice(0, 7), label: `${MONTHS[s.getUTCMonth()]}/${String(s.getUTCFullYear()).slice(2)}`, from: iso(i === 0 ? t0 : s), to: iso(e) });
      }
    }
    const end = new Date(`${buckets[buckets.length - 1].to}T00:00:00Z`);

    const recv = await this.prisma.cardPayment.findMany({
      where: { receivedAt: null, date: { lt: end }, card: { sourceCardId: null, cancelledAt: null } },
      orderBy: { date: 'asc' },
      select: { id: true, description: true, amount: true, date: true, card: { select: { id: true, number: true, title: true, clientName: true } } },
    });
    const pay = await this.prisma.payable.findMany({
      where: { paidAt: null, cancelledAt: null, dueDate: { lt: end } },
      orderBy: { dueDate: 'asc' },
      select: { id: true, number: true, description: true, category: true, amount: true, dueDate: true, payee: true, supplier: { select: { name: true } } },
    });
    const ins = recv.map((p) => ({ type: 'in' as const, id: p.id, date: iso(p.date), amount: num(p.amount), description: p.description, who: p.card.clientName ?? p.card.title, card: { id: p.card.id, number: p.card.number, title: p.card.title } }));
    const outs = pay.map((p) => ({ type: 'out' as const, id: p.id, date: iso(p.dueDate), amount: num(p.amount), description: p.description, who: p.supplier?.name ?? p.payee ?? '', category: p.category, number: p.number }));
    const all = [...ins, ...outs];

    const sum = (l: { amount: number }[]) => r2(l.reduce((a, x) => a + x.amount, 0));
    const lateIn = ins.filter((x) => x.date < today);
    const lateOut = outs.filter((x) => x.date < today);
    const opening = await this.opening();
    let balance = (opening?.value ?? 0) + sum(lateIn) - sum(lateOut);
    const rows = buckets.map((b) => {
      const items = all.filter((x) => x.date >= b.from && x.date < b.to).sort((a, c) => a.date.localeCompare(c.date));
      const inn = sum(items.filter((x) => x.type === 'in'));
      const out = sum(items.filter((x) => x.type === 'out'));
      balance = r2(balance + inn - out);
      return { ...b, in: inn, out, net: r2(inn - out), balance, items };
    });
    const firstNegative = rows.find((r) => r.balance < 0) ?? null;
    return {
      today, by, opening,
      late: { in: sum(lateIn), out: sum(lateOut), items: [...lateIn, ...lateOut].sort((a, c) => a.date.localeCompare(c.date)) },
      rows,
      totals: { in: r2(sum(lateIn) + rows.reduce((a, r) => a + r.in, 0)), out: r2(sum(lateOut) + rows.reduce((a, r) => a + r.out, 0)), final: rows.length ? rows[rows.length - 1].balance : balance },
      firstNegative: firstNegative ? { label: firstNegative.label, balance: firstNegative.balance } : null,
    };
  }
}
