import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { ROLE_LABELS } from '../common/permissions';
import { PrismaService } from '../common/prisma.service';

const MIN = 60_000;
const DAY = 86_400_000;
/** Horário de Brasília (UTC-3, sem horário de verão desde 2019), seja qual for o fuso do servidor. */
const OFFSET = 3 * 60 * MIN;
const local = (d: Date) => new Date(d.getTime() - OFFSET).toISOString();
export const dayOf = (d: Date) => local(d).slice(0, 10);
export const timeOf = (d: Date) => local(d).slice(11, 16);
const startOf = (day: string) => new Date(`${day}T00:00:00-03:00`);
const dateCol = (day: string) => new Date(`${day}T00:00:00Z`);
const colDay = (d: Date) => d.toISOString().slice(0, 10);
const minute = (d: Date) => new Date(Math.floor(d.getTime() / MIN) * MIN);

type ReportItem = { text: string; ref: string | null };
type Punch = { id: string; at: Date; manual: boolean; reason: string | null; cancelledAt: Date | null; cancelReason: string | null; createdAt: Date };

/** Soma os pares entrada/saída. Batida sem par fica em `openAt` (trabalhando agora ou esqueceu de bater). */
export function sumPunches(times: Date[]) {
  let minutes = 0;
  for (let i = 0; i + 1 < times.length; i += 2) minutes += Math.round((times[i + 1].getTime() - times[i].getTime()) / MIN);
  return { minutes, openAt: times.length % 2 ? times[times.length - 1] : null };
}

function checkDay(day?: string) {
  if (!day) return dayOf(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(dateCol(day).getTime()) || colDay(dateCol(day)) !== day) throw new BadRequestException('Data inválida.');
  return day;
}

@Injectable()
export class PontoService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private view(all: Punch[]) {
    const valid = all.filter((p) => !p.cancelledAt).sort((a, b) => a.at.getTime() - b.at.getTime());
    const row = (p: Punch) => ({ id: p.id, at: p.at, time: timeOf(p.at), manual: p.manual, reason: p.reason, createdAt: p.createdAt });
    return {
      punches: valid.map(row),
      cancelled: all.filter((p) => p.cancelledAt).map((p) => ({ ...row(p), cancelReason: p.cancelReason })),
      ...sumPunches(valid.map((p) => p.at)),
    };
  }

  private async person(id: string) {
    const u = await this.prisma.user.findUnique({ where: { id }, select: { id: true, name: true, role: true } });
    if (!u) throw new NotFoundException('Usuário não encontrado.');
    return { id: u.id, name: u.name, role: ROLE_LABELS[u.role] };
  }

  async day(userId: string, dayIn: string | undefined, own: boolean) {
    const day = checkDay(dayIn);
    const [user, punches, report, suggestions] = await Promise.all([
      this.person(userId),
      this.prisma.timePunch.findMany({ where: { userId, day: dateCol(day) }, orderBy: { at: 'asc' } }),
      this.prisma.dayReport.findUnique({ where: { userId_day: { userId, day: dateCol(day) } } }),
      own ? this.suggestions(userId, day) : Promise.resolve([]),
    ]);
    return {
      user, day, today: dayOf(new Date()), now: new Date(), ...this.view(punches), suggestions,
      report: report ? { items: report.items as ReportItem[], pending: report.pending, updatedAt: report.updatedAt } : null,
    };
  }

  async month(userId: string, monthIn?: string) {
    const today = dayOf(new Date());
    const month = monthIn || today.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('Mês inválido (AAAA-MM).');
    const [y, m] = month.split('-').map(Number);
    const range = { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) };
    const [user, punches, reports] = await Promise.all([
      this.person(userId),
      this.prisma.timePunch.findMany({ where: { userId, day: range }, orderBy: { at: 'asc' } }),
      this.prisma.dayReport.findMany({ where: { userId, day: range } }),
    ]);
    const days = [];
    for (let t = range.gte.getTime(); t < range.lt.getTime(); t += DAY) {
      const day = colDay(new Date(t));
      if (day > today) break;
      const r = reports.find((x) => colDay(x.day) === day);
      days.push({ day, ...this.view(punches.filter((p) => colDay(p.day) === day)), activities: r ? (r.items as ReportItem[]).length : 0 });
    }
    return { user, month, today, days, minutes: days.reduce((s, d) => s + d.minutes, 0), worked: days.filter((d) => d.punches.length).length };
  }

  /** Todas as pessoas ativas (e quem bateu ponto naquele dia, mesmo desativada depois). */
  async team(dayIn?: string) {
    const day = checkDay(dayIn);
    const where = { day: dateCol(day) };
    const [punches, reports] = await Promise.all([
      this.prisma.timePunch.findMany({ where, orderBy: { at: 'asc' } }),
      this.prisma.dayReport.findMany({ where, select: { userId: true, items: true } }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { OR: [{ active: true }, { id: { in: punches.map((p) => p.userId) } }] },
      orderBy: { name: 'asc' }, select: { id: true, name: true, role: true },
    });
    return {
      day, today: dayOf(new Date()), now: new Date(),
      rows: users.map((u) => ({
        user: { id: u.id, name: u.name, role: ROLE_LABELS[u.role] },
        ...this.view(punches.filter((p) => p.userId === u.id)),
        activities: ((reports.find((r) => r.userId === u.id)?.items ?? []) as ReportItem[]).length,
      })),
    };
  }

  private async create(userId: string, at: Date, manual: boolean, reason: string | null) {
    try {
      return await this.prisma.timePunch.create({ data: { userId, day: dateCol(dayOf(at)), at: minute(at), manual, reason } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BadRequestException(`Já existe uma batida às ${timeOf(at)}.`);
      throw e;
    }
  }

  /** Bate o ponto agora: a hora é sempre a do servidor, nunca a do computador da pessoa. */
  async punch(userId: string) {
    const p = await this.create(userId, new Date(), false, null);
    return { id: p.id, time: timeOf(p.at) };
  }

  /** Batida esquecida: a pessoa lança a hora com o motivo, e ela aparece sempre marcada como ajuste. */
  async adjust(userId: string, dayIn: string, time: string, reason: string | null) {
    const day = checkDay(dayIn);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new BadRequestException('Hora inválida (use 07:20).');
    if (!reason) throw new BadRequestException('Escreva o motivo do ajuste.');
    const at = new Date(`${day}T${time}:00-03:00`);
    if (at.getTime() > Date.now()) throw new BadRequestException('Não dá para lançar uma hora que ainda não chegou.');
    const p = await this.create(userId, at, true, reason);
    await this.audit.log({ userId, action: 'ponto-ajuste', entity: 'ponto', entityId: p.id, details: { dia: day, hora: time, motivo: reason } });
    return { id: p.id, time };
  }

  async cancel(userId: string, id: string, reason: string | null) {
    if (!reason) throw new BadRequestException('Escreva o motivo do cancelamento.');
    const p = await this.prisma.timePunch.findFirst({ where: { id, userId } });
    if (!p) throw new NotFoundException('Batida não encontrada.');
    const r = await this.prisma.timePunch.updateMany({ where: { id, cancelledAt: null }, data: { cancelledAt: new Date(), cancelReason: reason } });
    if (!r.count) throw new BadRequestException('Esta batida já estava cancelada.');
    await this.audit.log({ userId, action: 'ponto-cancelar', entity: 'ponto', entityId: id, details: { dia: colDay(p.day), hora: timeOf(p.at), motivo: reason } });
    return { ok: true };
  }

  async saveReport(userId: string, dayIn: string, raw: unknown, pending: string | null) {
    const day = checkDay(dayIn);
    if (day > dayOf(new Date())) throw new BadRequestException('O relatório é de hoje ou de um dia que já passou.');
    if (!Array.isArray(raw) || raw.length > 100) throw new BadRequestException('Lista de atividades inválida.');
    const items: ReportItem[] = raw
      .map((i) => ({ text: String(i?.text ?? '').trim().slice(0, 1000), ref: String(i?.ref ?? '').trim().slice(0, 150) || null }))
      .filter((i) => i.text || i.ref);
    const data = { items: items as unknown as Prisma.InputJsonValue, pending };
    const r = await this.prisma.dayReport.upsert({
      where: { userId_day: { userId, day: dateCol(day) } },
      create: { userId, day: dateCol(day), ...data }, update: data,
    });
    return { updatedAt: r.updatedAt };
  }

  /** O que já ficou registrado no nome da pessoa neste dia: ela escolhe o que entra no relatório. */
  private async suggestions(userId: string, day: string): Promise<ReportItem[]> {
    const from = startOf(day);
    const at = { gte: from, lt: new Date(from.getTime() + DAY) };
    const member = await this.prisma.teamMember.findUnique({ where: { userId }, select: { id: true } });
    const [contacts, quotes, approvals, comments, sheets, scans, tickets, orders, visits] = await Promise.all([
      this.prisma.clientInteraction.findMany({ where: { userId, at, type: { not: 'SISTEMA' } }, orderBy: { at: 'asc' }, take: 50, select: { type: true, text: true, client: { select: { name: true } } } }),
      this.prisma.quote.findMany({ where: { createdById: userId, createdAt: at }, orderBy: { createdAt: 'asc' }, take: 50, select: { number: true, clientName: true } }),
      this.prisma.projectApproval.findMany({ where: { decidedById: userId, decidedAt: at }, orderBy: { decidedAt: 'asc' }, take: 50, select: { status: true, project: { select: { code: true, name: true } } } }),
      this.prisma.boardComment.findMany({ where: { userId, createdAt: at, type: 'comentario' }, orderBy: { createdAt: 'asc' }, take: 100, select: { card: { select: { number: true, title: true } } } }),
      this.prisma.cutPlanSheet.findMany({ where: { cutById: userId, cutAt: at }, select: { plan: { select: { lot: { select: { code: true } } } } } }),
      this.prisma.pieceScan.findMany({ where: { userId, createdAt: at }, select: { stage: true, lot: { select: { code: true } } } }),
      this.prisma.ticket.findMany({ where: { assigneeId: userId, finishedAt: at }, orderBy: { finishedAt: 'asc' }, take: 50, select: { number: true, clientName: true, projectName: true } }),
      this.prisma.purchaseOrder.findMany({ where: { createdById: userId, createdAt: at }, orderBy: { createdAt: 'asc' }, take: 50, select: { number: true, supplier: { select: { name: true } } } }),
      member ? this.prisma.scheduleEvent.findMany({ where: { memberIds: { has: member.id }, doneAt: at }, orderBy: { doneAt: 'asc' }, take: 50, select: { kind: true, title: true, clientName: true } }) : Promise.resolve([]),
    ]);
    const count = (keys: string[]) => [...keys.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>())];
    const short = (s: string) => (s.length > 200 ? `${s.slice(0, 200).trimEnd()}…` : s);
    const CONTACT: Record<string, string> = { LIGACAO: 'Ligação', WHATSAPP: 'WhatsApp', VISITA: 'Visita', EMAIL: 'E-mail', ANOTACAO: 'Anotação' };
    const VISIT: Record<string, string> = { ENTREGA: 'Entrega', MONTAGEM: 'Montagem', ASSISTENCIA: 'Assistência', MEDICAO: 'Medição' };
    return [
      ...contacts.map((c) => ({ text: `${CONTACT[c.type] ?? c.type}: ${short(c.text)}`, ref: c.client.name })),
      ...quotes.map((q) => ({ text: `Orçamento nº ${q.number}`, ref: q.clientName })),
      ...approvals.map((a) => ({ text: a.status === 'APROVADO' ? 'Aprovação de projeto' : 'Análise de projeto (não aprovado)', ref: `${a.project.code} ${a.project.name}` })),
      ...count(comments.map((c) => `#${c.card.number} ${c.card.title}`)).map(([ref, n]) => ({ text: n > 1 ? `Acompanhamento do projeto no quadro (${n} mensagens)` : 'Acompanhamento do projeto no quadro', ref })),
      ...count(sheets.map((s) => s.plan.lot.code)).map(([lot, n]) => ({ text: `Corte de ${n} chapa(s)`, ref: `Lote ${lot}` })),
      ...count(scans.map((s) => `${s.stage}\u0000${s.lot.code}`)).map(([k, n]) => ({ text: `${k.split('\u0000')[0]}: ${n} peça(s)`, ref: `Lote ${k.split('\u0000')[1]}` })),
      ...tickets.map((t) => ({ text: `Chamado #${t.number} resolvido`, ref: `${t.clientName} · ${t.projectName}` })),
      ...orders.map((o) => ({ text: `Pedido de compra nº ${o.number}`, ref: o.supplier.name })),
      ...visits.map((v) => ({ text: `${VISIT[v.kind] ?? v.kind}: ${v.title}`, ref: v.clientName })),
    ];
  }
}
