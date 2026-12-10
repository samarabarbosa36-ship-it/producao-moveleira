import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { BoardService } from '../board/board.service';
import { STAGES } from '../production/scans.service';
import { PayablesService } from '../payables/payables.service';

const r2 = (n: number) => Math.round(n * 100) / 100;
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const SECTIONS = ['vendas', 'financeiro', 'producao', 'avarias'] as const;
export type ReportSection = (typeof SECTIONS)[number];

/** Quem vê cada parte do relatório: valores só para quem vê valores no quadro; fábrica para quem vê os lotes. */
const NEED: Record<ReportSection, string> = { vendas: 'board.values', financeiro: 'board.values', producao: 'lots.view', avarias: 'lots.view' };

/**
 * Relatórios do mês (Quadro de Gestão › Relatórios). Tudo lido do banco no momento, nada estimado:
 * - vendas: cartões com data da venda no mês (mesma regra do Painel de vendas);
 * - financeiro: pagamentos lançados nos projetos com data no mês (recebido = marcado como recebido) e o que está em aberto;
 * - produção: chapas marcadas como cortadas, peças apontadas em cada etapa, lotes criados e finalizados, entregas e montagens concluídas;
 * - avarias: avarias registradas no mês, por motivo e por lote.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService, private readonly board: BoardService, private readonly payables: PayablesService) {}

  private range(month: string) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException('Mês inválido (AAAA-MM).');
    const [y, m] = month.split('-').map(Number);
    if (m < 1 || m > 12) throw new BadRequestException('Mês inválido (AAAA-MM).');
    // Horários (corte, bipagem, avaria) no fuso do servidor; datas puras (pagamento, agenda) em UTC, como o banco guarda.
    return { from: new Date(y, m - 1, 1), to: new Date(y, m, 1), dFrom: new Date(Date.UTC(y, m - 1, 1)), dTo: new Date(Date.UTC(y, m, 1)) };
  }

  async report(month: string, perms: string[]) {
    const can = (s: ReportSection) => perms.includes(NEED[s]);
    const out: Record<string, unknown> = { month, sections: SECTIONS.filter(can) };
    if (can('vendas')) out.vendas = await this.vendas(month);
    if (can('financeiro')) out.financeiro = await this.financeiro(month, perms.includes('payables.view'));
    if (can('producao')) out.producao = await this.producao(month, perms.includes('agenda.view'));
    if (can('avarias')) out.avarias = await this.avarias(month);
    return out;
  }

  async vendas(month: string) {
    const s = await this.board.sales(month);
    return { totals: s.totals, sellers: s.sellers, months: s.months, sold: s.sold, saleColumn: s.saleColumn };
  }

  async financeiro(month: string, withPayables = false) {
    const { dFrom, dTo } = this.range(month);
    const today = isoDay(new Date());
    const card = { select: { id: true, number: true, title: true, clientName: true, cancelledAt: true, seller: { select: { name: true } } } } as const;
    const rows = await this.prisma.cardPayment.findMany({
      where: { date: { gte: dFrom, lt: dTo }, card: { sourceCardId: null } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      include: { card },
    });
    const payments = rows.map((p) => {
      const date = p.date.toISOString().slice(0, 10);
      return {
        id: p.id, date, description: p.description, amount: Number(p.amount), receivedAt: p.receivedAt,
        status: p.receivedAt ? 'RECEBIDO' : date < today ? 'ATRASADO' : 'A_RECEBER',
        card: { id: p.card.id, number: p.card.number, title: p.card.title, clientName: p.card.clientName, seller: p.card.seller?.name ?? null, cancelled: !!p.card.cancelledAt },
      };
    });
    const sum = (st?: string) => r2(payments.filter((p) => !st || p.status === st).reduce((a, p) => a + p.amount, 0));

    // Em aberto hoje, de qualquer mês: tudo que foi lançado e não foi marcado como recebido (projetos não cancelados).
    const open = await this.prisma.cardPayment.findMany({
      where: { receivedAt: null, card: { sourceCardId: null, cancelledAt: null } },
      select: { amount: true, date: true },
    });
    const openTotal = r2(open.reduce((a, p) => a + Number(p.amount), 0));
    const overdueTotal = r2(open.filter((p) => p.date.toISOString().slice(0, 10) < today).reduce((a, p) => a + Number(p.amount), 0));

    // Vendidos (não cancelados, não concluídos) cujo contrato é maior que o total de pagamentos lançados: falta lançar parcelas.
    const sold = await this.prisma.boardCard.findMany({
      where: { soldAt: { not: null }, completedAt: null, cancelledAt: null, sourceCardId: null, archived: false, saleValue: { gt: 0 } },
      select: { id: true, number: true, title: true, clientName: true, saleValue: true, payments: { select: { amount: true } }, seller: { select: { name: true } } },
    });
    const unscheduled = sold
      .map((c) => {
        const launched = c.payments.reduce((a, p) => a + Number(p.amount), 0);
        return { id: c.id, number: c.number, title: c.title, clientName: c.clientName, seller: c.seller?.name ?? null, saleValue: Number(c.saleValue), launched: r2(launched), missing: r2(Number(c.saleValue) - launched) };
      })
      .filter((c) => c.missing > 0.009)
      .sort((a, b) => b.missing - a.missing);

    // Saídas (contas a pagar): só para quem vê as contas a pagar.
    const out = withPayables ? await this.payables.monthSummary(month) : null;
    return {
      payables: out && { paid: out.paid, paidCount: out.paidCount, toPay: out.toPay, overdue: out.overdue, dueTotal: out.dueTotal, balance: r2(sum('RECEBIDO') - out.paid), paidList: out.paidList },
      totals: {
        expected: sum(), received: sum('RECEBIDO'), toReceive: sum('A_RECEBER'), overdue: sum('ATRASADO'),
        count: payments.length, openTotal, overdueTotal,
        unscheduledCount: unscheduled.length, unscheduledTotal: r2(unscheduled.reduce((a, c) => a + c.missing, 0)),
      },
      payments,
      unscheduled,
    };
  }

  async producao(month: string, withAgenda = true) {
    const { from, to, dFrom, dTo } = this.range(month);
    const sheets = await this.prisma.cutPlanSheet.findMany({
      where: { cutAt: { gte: from, lt: to } },
      select: { lengthMm: true, widthMm: true, usedAreaMm2: true, offcutId: true, cutAt: true, material: { select: { id: true, name: true, thicknessMm: true } }, plan: { select: { lot: { select: { id: true, code: true } } } } },
    });
    type M = { id: string; name: string; sheets: number; offcuts: number; areaM2: number; usedM2: number };
    const byMat = new Map<string, M>();
    for (const s of sheets) {
      const k = s.material.id;
      if (!byMat.has(k)) byMat.set(k, { id: k, name: s.material.name, sheets: 0, offcuts: 0, areaM2: 0, usedM2: 0 });
      const e = byMat.get(k)!;
      if (s.offcutId) e.offcuts++;
      else e.sheets++;
      e.areaM2 += (Number(s.lengthMm) * Number(s.widthMm)) / 1e6;
      e.usedM2 += Number(s.usedAreaMm2) / 1e6;
    }
    const materials = [...byMat.values()]
      .map((e) => ({ ...e, areaM2: r2(e.areaM2), usedM2: r2(e.usedM2), usePct: e.areaM2 ? Math.round((e.usedM2 / e.areaM2) * 1000) / 10 : null }))
      .sort((a, b) => b.sheets + b.offcuts - (a.sheets + a.offcuts) || a.name.localeCompare(b.name));
    const areaM2 = r2(materials.reduce((a, e) => a + e.areaM2, 0));
    const usedM2 = r2(materials.reduce((a, e) => a + e.usedM2, 0));

    // Peças apontadas (bipadas ou pela chapa cortada) em cada etapa; quantidade = soma da quantidade das peças.
    const scans = await this.prisma.pieceScan.findMany({
      where: { createdAt: { gte: from, lt: to } },
      select: { stage: true, createdAt: true, piece: { select: { quantity: true } } },
    });
    const stages = STAGES.map((st) => {
      const l = scans.filter((s) => s.stage === st);
      return { stage: st, records: l.length, pieces: l.reduce((a, s) => a + s.piece.quantity, 0) };
    });
    const days: { day: string; sheets: number; pieces: number }[] = [];
    for (let d = new Date(from); d < to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) days.push({ day: isoDay(d), sheets: 0, pieces: 0 });
    const dayOf = (x: Date) => days.find((e) => e.day === isoDay(x));
    for (const s of sheets) { const e = dayOf(s.cutAt!); if (e) e.sheets++; }
    for (const s of scans) if (s.stage === 'Corte') { const e = dayOf(s.createdAt); if (e) e.pieces += s.piece.quantity; }

    const [finishedEv, created] = await Promise.all([
      this.prisma.lotEvent.findMany({
        where: { toStatus: 'FINALIZADO', at: { gte: from, lt: to } },
        orderBy: { at: 'asc' },
        select: { at: true, lot: { select: { id: true, code: true, client: true, sourceLotId: true, project: { select: { name: true } } } } },
      }),
      this.prisma.lot.findMany({ where: { createdAt: { gte: from, lt: to }, status: { not: 'CANCELADO' } }, select: { sourceLotId: true } }),
    ]);
    const seen = new Set<string>();
    const finished = finishedEv.filter((e) => !seen.has(e.lot.id) && seen.add(e.lot.id)).map((e) => ({
      id: e.lot.id, code: e.lot.code, client: e.lot.client ?? e.lot.project?.name ?? null, replacement: !!e.lot.sourceLotId, at: e.at,
    }));

    let agenda: { kind: string; count: number }[] | null = null;
    if (withAgenda) {
      const g = await this.prisma.scheduleEvent.groupBy({ by: ['kind'], where: { status: 'CONCLUIDO', date: { gte: dFrom, lt: dTo } }, _count: true });
      agenda = ['ENTREGA', 'MONTAGEM', 'ASSISTENCIA', 'MEDICAO'].map((k) => ({ kind: k, count: g.find((x) => x.kind === k)?._count ?? 0 }));
    }

    return {
      totals: {
        sheets: materials.reduce((a, e) => a + e.sheets, 0), offcuts: materials.reduce((a, e) => a + e.offcuts, 0),
        areaM2, usedM2, usePct: areaM2 ? Math.round((usedM2 / areaM2) * 1000) / 10 : null,
        lotsCreated: created.filter((l) => !l.sourceLotId).length, replacementLotsCreated: created.filter((l) => l.sourceLotId).length,
        lotsFinished: finished.length,
      },
      materials, stages, days, finished, agenda,
    };
  }

  async avarias(month: string) {
    const { from, to } = this.range(month);
    const rows = await this.prisma.damage.findMany({
      where: { createdAt: { gte: from, lt: to } },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true, quantity: true, reason: true, notes: true, status: true, createdAt: true, serviceCaseId: true,
        lot: { select: { id: true, code: true, client: true } },
        piece: { select: { externalId: true, name: true, lengthMm: true, widthMm: true, materialRaw: true } },
        reportedBy: { select: { name: true } },
        replacementLot: { select: { code: true } },
      },
    });
    const group = <K extends string>(key: (d: (typeof rows)[number]) => K, label: (d: (typeof rows)[number]) => string) => {
      const m = new Map<K, { key: K; label: string; records: number; pieces: number }>();
      for (const d of rows) {
        const k = key(d);
        if (!m.has(k)) m.set(k, { key: k, label: label(d), records: 0, pieces: 0 });
        const e = m.get(k)!;
        e.records++;
        e.pieces += d.quantity;
      }
      return [...m.values()].sort((a, b) => b.pieces - a.pieces || a.label.localeCompare(b.label));
    };
    return {
      totals: {
        records: rows.length, pieces: rows.reduce((a, d) => a + d.quantity, 0),
        open: rows.filter((d) => d.status === 'ABERTA').length, replaced: rows.filter((d) => d.status !== 'ABERTA').length,
        fromService: rows.filter((d) => d.serviceCaseId).length,
      },
      byReason: group((d) => d.reason, (d) => d.reason),
      byLot: group((d) => d.lot.id, (d) => `${d.lot.code}${d.lot.client ? ` · ${d.lot.client}` : ''}`),
      list: rows.map((d) => ({
        id: d.id, createdAt: d.createdAt, lot: d.lot, piece: { code: d.piece.externalId, name: d.piece.name, lengthMm: Number(d.piece.lengthMm), widthMm: Number(d.piece.widthMm), material: d.piece.materialRaw },
        quantity: d.quantity, reason: d.reason, notes: d.notes, status: d.status, reportedBy: d.reportedBy.name, replacementLot: d.replacementLot?.code ?? null, fromService: !!d.serviceCaseId,
      })),
    };
  }

  // ---------- Planilha (CSV com ; e vírgula decimal, abre direto no Excel) ----------

  async csv(section: string, month: string, perms: string[]) {
    if (!(SECTIONS as readonly string[]).includes(section)) throw new BadRequestException('Relatório desconhecido.');
    const s = section as ReportSection;
    if (!perms.includes(NEED[s])) throw new ForbiddenException('Sem permissão para este relatório.');
    const c = (v: unknown) => (v == null ? '' : String(v).replace(/[;\r\n]+/g, ' ').trim());
    const n = (v: number | null | undefined) => (v == null ? '' : String(r2(v)).replace('.', ','));
    const d = (v: Date | string | null | undefined) => {
      if (!v) return '';
      const iso = typeof v === 'string' ? v.slice(0, 10) : isoDay(v);
      return iso.split('-').reverse().join('/');
    };
    const lines: string[][] = [];
    if (s === 'vendas') {
      const r = await this.vendas(month);
      lines.push(['NUMERO', 'PROJETO', 'CLIENTE', 'VENDEDOR', 'DATA DA VENDA', 'VALOR', 'RECEBIDO', 'ETAPA']);
      for (const x of r.sold) lines.push([c(x.number), c(x.title), c(x.clientName), c(x.seller?.name ?? 'Sem vendedor'), d(x.soldAt), n(x.saleValue), n(x.paidValue), c(x.column)]);
      lines.push([], ['VENDEDOR', 'VENDIDOS NO MES', 'TOTAL VENDIDO', 'EM NEGOCIACAO', 'VALOR EM NEGOCIACAO', 'A RECEBER']);
      for (const x of r.sellers) lines.push([c(x.name), String(x.soldCount), n(x.soldTotal), String(x.negCount), n(x.negTotal), n(x.receivable)]);
    } else if (s === 'financeiro') {
      const r = await this.financeiro(month, perms.includes('payables.view'));
      const st: Record<string, string> = { RECEBIDO: 'Recebido', A_RECEBER: 'A receber', ATRASADO: 'Atrasado' };
      lines.push(['DATA', 'NUMERO', 'PROJETO', 'CLIENTE', 'VENDEDOR', 'DESCRICAO', 'VALOR', 'SITUACAO', 'MARCADO COMO RECEBIDO EM']);
      for (const x of r.payments) lines.push([d(x.date), c(x.card.number), c(x.card.title), c(x.card.clientName), c(x.card.seller), c(x.description), n(x.amount), st[x.status] + (x.card.cancelled ? ' (projeto cancelado)' : ''), d(x.receivedAt)]);
      lines.push([], ['VENDIDOS SEM TODAS AS PARCELAS LANCADAS'], ['NUMERO', 'PROJETO', 'CLIENTE', 'VENDEDOR', 'VALOR DO CONTRATO', 'LANCADO', 'FALTA LANCAR']);
      for (const x of r.unscheduled) lines.push([c(x.number), c(x.title), c(x.clientName), c(x.seller), n(x.saleValue), n(x.launched), n(x.missing)]);
      if (r.payables) {
        lines.push([], ['CONTAS PAGAS NO MES'], ['PAGO EM', 'VENCIMENTO', 'DESCRICAO', 'CATEGORIA', 'FORNECEDOR / FAVORECIDO', 'PARCELA', 'VALOR PAGO', 'FORMA']);
        for (const x of r.payables.paidList) lines.push([d(x.paidAt), d(x.dueDate), c(x.description), c(x.category), c(x.supplier?.name ?? x.payee), x.installment ? `${x.installment}/${x.installments}` : '', n(x.paidAmount ?? x.amount), c(x.method)]);
        lines.push([], ['RECEBIDO NO MES', n(r.totals.received)], ['PAGO NO MES', n(r.payables.paid)], ['SALDO', n(r.payables.balance)]);
      }
    } else if (s === 'producao') {
      const r = await this.producao(month);
      lines.push(['MATERIAL', 'CHAPAS CORTADAS', 'RETALHOS USADOS', 'AREA (M2)', 'AREA DAS PECAS (M2)', 'APROVEITAMENTO (%)']);
      for (const x of r.materials) lines.push([c(x.name), String(x.sheets), String(x.offcuts), n(x.areaM2), n(x.usedM2), n(x.usePct)]);
      lines.push([], ['ETAPA', 'PECAS APONTADAS']);
      for (const x of r.stages) lines.push([x.stage, String(x.pieces)]);
      lines.push([], ['DIA', 'CHAPAS CORTADAS', 'PECAS NO CORTE']);
      for (const x of r.days) if (x.sheets || x.pieces) lines.push([d(x.day), String(x.sheets), String(x.pieces)]);
      lines.push([], ['LOTE FINALIZADO', 'CLIENTE', 'REPOSICAO', 'FINALIZADO EM']);
      for (const x of r.finished) lines.push([c(x.code), c(x.client), x.replacement ? 'Sim' : 'Não', d(x.at)]);
    } else {
      const r = await this.avarias(month);
      lines.push(['DATA', 'LOTE', 'CLIENTE', 'PECA', 'NOME', 'COMPRIMENTO', 'LARGURA', 'MATERIAL', 'QUANTIDADE', 'MOTIVO', 'OBSERVACAO', 'REGISTRADO POR', 'SITUACAO', 'LOTE DE REPOSICAO']);
      for (const x of r.list) lines.push([d(x.createdAt), c(x.lot.code), c(x.lot.client), c(x.piece.code), c(x.piece.name), n(x.piece.lengthMm), n(x.piece.widthMm), c(x.piece.material), String(x.quantity), c(x.reason), c(x.notes), c(x.reportedBy), x.status === 'ABERTA' ? 'Aberta' : 'Em reposição', c(x.replacementLot)]);
      lines.push([], ['MOTIVO', 'REGISTROS', 'PECAS']);
      for (const x of r.byReason) lines.push([c(x.label), String(x.records), String(x.pieces)]);
    }
    const names: Record<ReportSection, string> = { vendas: 'Vendas', financeiro: 'Financeiro', producao: 'Producao', avarias: 'Avarias' };
    return { name: `Relatorio ${names[s]} ${month}.csv`, csv: '﻿' + lines.map((l) => l.join(';')).join('\r\n') + '\r\n' };
  }
}
