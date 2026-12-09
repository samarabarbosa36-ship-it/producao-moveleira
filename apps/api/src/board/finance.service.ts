import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';

const money = (v: unknown, what: string) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim().replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) throw new BadRequestException(`${what}: informe um valor maior que zero.`);
  if (n > 1e11) throw new BadRequestException(`${what}: valor alto demais.`);
  return new Prisma.Decimal(n.toFixed(2));
};
const day = (v: unknown) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException('Data do pagamento inválida.');
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new BadRequestException('Data do pagamento inválida.');
  return d;
};
const brl = (v: Prisma.Decimal | number) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');
const br = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('/');

export type FinanceState = { missing: boolean; why: string[] };

/**
 * Financeiro do projeto (cartão do quadro): lista de pagamentos com descrição, valor e data.
 * Pagamento só conta como recebido quando alguém marca; o "recebido" do cartão (paidValue, usado no
 * painel de vendas) é sempre a soma dos pagamentos marcados como recebidos.
 */
@Injectable()
export class BoardFinanceService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /**
   * Projeto vendido (da coluna de venda fechada em diante, fora concluídos/perdidos/filas) sem valor do contrato
   * ou sem nenhum pagamento lançado fica com o alerta "PROJETO SEM INFORMAÇÕES FINANCEIRAS".
   */
  async missingMap(cards: { id: string; columnId: string; saleValue: unknown; cancelledAt?: Date | null; sourceCardId?: string | null }[]) {
    const out = new Map<string, FinanceState>();
    if (!cards.length) return out;
    const cols = await this.prisma.boardColumn.findMany({ where: { archived: false }, select: { id: true, position: true, sale: true, done: true, lost: true, queue: true } });
    const sale = cols.filter((c) => c.sale).sort((a, b) => a.position - b.position)[0];
    if (!sale) return out;
    const byId = new Map(cols.map((c) => [c.id, c]));
    const sold = cards.filter((c) => {
      const k = byId.get(c.columnId);
      return k && !c.cancelledAt && !c.sourceCardId && !k.done && !k.lost && !k.queue && k.position >= sale.position;
    });
    if (!sold.length) return out;
    const counts = await this.prisma.cardPayment.groupBy({ by: ['cardId'], where: { cardId: { in: sold.map((c) => c.id) } }, _count: true });
    const n = new Map(counts.map((r) => [r.cardId, r._count]));
    for (const c of sold) {
      const why: string[] = [];
      if (c.saleValue == null || Number(c.saleValue) <= 0) why.push('valor do contrato');
      if (!n.get(c.id)) why.push('pagamentos');
      if (why.length) out.set(c.id, { missing: true, why });
    }
    return out;
  }

  async list(cardId: string) {
    const rows = await this.prisma.cardPayment.findMany({ where: { cardId }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
    const list = rows.map((p) => ({ id: p.id, description: p.description, amount: Number(p.amount), date: p.date.toISOString().slice(0, 10), receivedAt: p.receivedAt }));
    const total = list.reduce((a, p) => a + p.amount, 0);
    const received = list.filter((p) => p.receivedAt).reduce((a, p) => a + p.amount, 0);
    const today = new Date().toISOString().slice(0, 10);
    const overdue = list.filter((p) => !p.receivedAt && p.date < today).reduce((a, p) => a + p.amount, 0);
    return { payments: list, total: round(total), received: round(received), pending: round(total - received), overdue: round(overdue) };
  }

  private async card(cardId: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, select: { id: true, sourceCardId: true, saleValue: true } });
    if (!c) throw new NotFoundException('Projeto não encontrado.');
    if (c.sourceCardId) throw new BadRequestException('Esta é a cópia de uma fila: lance os pagamentos no projeto original.');
    return c;
  }

  /** paidValue (painel de vendas) = soma do que foi marcado como recebido. */
  private async sync(cardId: string) {
    const agg = await this.prisma.cardPayment.aggregate({ where: { cardId, receivedAt: { not: null } }, _sum: { amount: true } });
    const any = await this.prisma.cardPayment.count({ where: { cardId } });
    await this.prisma.boardCard.update({ where: { id: cardId }, data: { paidValue: any ? agg._sum.amount ?? new Prisma.Decimal(0) : null } });
  }

  private async history(cardId: string, userId: string, text: string) {
    await this.prisma.boardComment.create({ data: { cardId, userId, type: 'financeiro', text } });
  }

  async add(cardId: string, b: any, userId: string) {
    await this.card(cardId);
    const description = String(b?.description ?? '').trim().slice(0, 200);
    if (!description) throw new BadRequestException('Escreva a descrição do pagamento (ex.: Entrada, 2ª parcela).');
    const amount = money(b?.amount, 'Valor');
    const date = day(b?.date);
    if ((await this.prisma.cardPayment.count({ where: { cardId } })) >= 500) throw new BadRequestException('Pagamentos demais neste projeto.');
    const p = await this.prisma.cardPayment.create({ data: { cardId, description, amount, date, receivedAt: b?.received ? new Date() : null, createdById: userId } });
    await this.sync(cardId);
    await this.history(cardId, userId, `Pagamento lançado: ${description}, ${brl(amount)} em ${br(date)}${p.receivedAt ? ' (recebido)' : ' (a receber)'}.`);
    await this.audit.log({ userId, action: 'pagamento-criar', entity: 'board-card', entityId: cardId, details: { id: p.id, description, amount: Number(amount), date: br(date), received: !!p.receivedAt } });
    return this.list(cardId);
  }

  async update(cardId: string, id: string, b: any, userId: string) {
    const p = await this.prisma.cardPayment.findFirst({ where: { id, cardId } });
    if (!p) throw new NotFoundException('Pagamento não encontrado.');
    const data: Prisma.CardPaymentUpdateInput = {};
    if (b?.description !== undefined) {
      const d = String(b.description ?? '').trim().slice(0, 200);
      if (!d) throw new BadRequestException('Escreva a descrição do pagamento.');
      data.description = d;
    }
    if (b?.amount !== undefined) data.amount = money(b.amount, 'Valor');
    if (b?.date !== undefined) data.date = day(b.date);
    if (b?.received !== undefined) data.receivedAt = b.received ? p.receivedAt ?? new Date() : null;
    const n = await this.prisma.cardPayment.update({ where: { id }, data });
    await this.sync(cardId);
    const changes: string[] = [];
    if (n.description !== p.description) changes.push(`descrição "${p.description}" → "${n.description}"`);
    if (!n.amount.equals(p.amount)) changes.push(`valor ${brl(p.amount)} → ${brl(n.amount)}`);
    if (n.date.getTime() !== p.date.getTime()) changes.push(`data ${br(p.date)} → ${br(n.date)}`);
    if (!!n.receivedAt !== !!p.receivedAt) changes.push(n.receivedAt ? 'marcado como RECEBIDO' : 'desmarcado: voltou para a receber');
    if (changes.length) {
      await this.history(cardId, userId, `Pagamento "${n.description}": ${changes.join('; ')}.`);
      await this.audit.log({ userId, action: 'pagamento-alterar', entity: 'board-card', entityId: cardId, details: { id, changes } });
    }
    return this.list(cardId);
  }

  async remove(cardId: string, id: string, userId: string) {
    const p = await this.prisma.cardPayment.findFirst({ where: { id, cardId } });
    if (!p) throw new NotFoundException('Pagamento não encontrado.');
    await this.prisma.cardPayment.delete({ where: { id } });
    await this.sync(cardId);
    await this.history(cardId, userId, `Pagamento excluído: ${p.description}, ${brl(p.amount)} em ${br(p.date)}${p.receivedAt ? ' (estava recebido)' : ''}.`);
    await this.audit.log({ userId, action: 'pagamento-excluir', entity: 'board-card', entityId: cardId, details: { description: p.description, amount: Number(p.amount), date: br(p.date), received: !!p.receivedAt } });
    return this.list(cardId);
  }
}

const round = (n: number) => Math.round(n * 100) / 100;
