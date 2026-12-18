import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { canInline, keepUpload, originalName, removeStored } from '../common/file-storage';
import { AuditService } from '../common/audit.service';
import { PushService } from '../common/push.service';
import { BoardEventsService } from '../board/board-events.service';
import { ServiceCaseService } from '../service/service.service';

/** Tipos de compromisso da agenda. */
export const KINDS: Record<string, string> = {
  ENTREGA: 'Entrega',
  MONTAGEM: 'Montagem',
  ASSISTENCIA: 'Assistência',
  MEDICAO: 'Medição / visita',
};
export const STATUSES: Record<string, string> = {
  AGENDADO: 'Agendado',
  EM_ANDAMENTO: 'Em andamento',
  CONCLUIDO: 'Concluído',
  PENDENCIA: 'Concluído com pendência',
  CANCELADO: 'Cancelado',
};
const DONE = ['CONCLUIDO', 'PENDENCIA'];
const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

const txt = (v: unknown, max: number) => {
  if (v === undefined) return undefined;
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};
function phone(v: unknown) {
  if (v === undefined) return undefined;
  const d = String(v ?? '').replace(/\D/g, '');
  if (!d) return null;
  const full = d.length <= 11 ? `55${d}` : d;
  if (full.length < 12 || full.length > 13) throw new BadRequestException('Telefone inválido: use DDD + número, ex.: 38 99999-9999.');
  return full;
}
/** Dia sem hora ("2026-12-12"), guardado à meia-noite UTC. */
export function day(v: unknown, label: string): Date | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new BadRequestException(`${label} inválida.`);
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(+d)) throw new BadRequestException(`${label} inválida.`);
  return d;
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Hoje (ou daqui a n dias) no fuso do servidor, como dia sem hora. */
const localDay = (plus = 0) => {
  const d = new Date(Date.now() + plus * 86400000);
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};
/** "qui 12/12 08:00" */
export function when(date: Date, endDate: Date | null, time: string | null) {
  const f = (d: Date) => `${WEEKDAYS[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  return `${f(date)}${endDate && +endDate !== +date ? ` a ${f(endDate)}` : ''}${time ? ` ${time}` : ''}`;
}

/** Dois compromissos ocupam algum dia em comum? */
export function overlaps(a: { date: Date; endDate: Date | null }, b: { date: Date; endDate: Date | null }) {
  const aEnd = a.endDate ?? a.date;
  const bEnd = b.endDate ?? b.date;
  return +a.date <= +bEnd && +b.date <= +aEnd;
}

const include = {
  card: { select: { id: true, number: true, title: true, dinaboxCode: true, column: { select: { name: true } } } },
  project: { select: { id: true, code: true, name: true } },
  client: { select: { id: true, number: true, name: true } },
  serviceCase: { select: { id: true, number: true, title: true, status: true } },
  files: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true, createdById: true, createdBy: { select: { name: true } } }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.ScheduleEventInclude;
type Ev = Prisma.ScheduleEventGetPayload<{ include: typeof include }>;

@Injectable()
export class AgendaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: BoardEventsService,
    private readonly service: ServiceCaseService,
    private readonly push: PushService,
  ) {}

  private me(userId: string) {
    return this.prisma.teamMember.findUnique({ where: { userId } });
  }

  async meta(userId: string) {
    const team = await this.prisma.teamMember.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, functions: true, phone: true } });
    const me = await this.me(userId);
    return { kinds: KINDS, statuses: STATUSES, team, meMemberId: me?.id ?? null };
  }

  /** Compromissos que ocupam algum dia entre de e ate (inclusive), com aviso de pessoa marcada em dois lugares no mesmo dia. */
  async list(q: { de?: string; ate?: string; pessoa?: string; tipo?: string; cancelados?: string }) {
    const de = day(q.de, 'Data inicial') ?? localDay();
    const ate = day(q.ate, 'Data final') ?? new Date(+de + 6 * 86400000);
    if (+ate < +de) throw new BadRequestException('A data final vem antes da inicial.');
    if (+ate - +de > 62 * 86400000) throw new BadRequestException('Escolha no máximo dois meses.');
    const rows = await this.prisma.scheduleEvent.findMany({
      where: {
        date: { lte: ate },
        OR: [{ endDate: null, date: { gte: de } }, { endDate: { gte: de } }],
        ...(q.tipo && KINDS[q.tipo] ? { kind: q.tipo } : {}),
        ...(q.cancelados === '1' ? {} : { status: { not: 'CANCELADO' } }),
      },
      include,
      orderBy: [{ date: 'asc' }, { time: 'asc' }, { number: 'asc' }],
    });
    const withConflicts = await this.decorate(rows);
    return q.pessoa ? withConflicts.filter((e) => e.memberIds.includes(q.pessoa!)) : withConflicts;
  }

  /** Acrescenta as pessoas (nome e WhatsApp), os volumes do projeto e os conflitos de agenda. */
  private async decorate(rows: Ev[]) {
    const ids = [...new Set(rows.flatMap((r) => r.memberIds))];
    const people = new Map((await this.prisma.teamMember.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, phone: true } })).map((p) => [p.id, p]));
    // Conflito: mesma pessoa em outro compromisso ativo num dia em comum (procura também fora do período mostrado).
    const active = rows.filter((r) => r.status !== 'CANCELADO');
    const others = active.length
      ? await this.prisma.scheduleEvent.findMany({
        where: {
          status: { not: 'CANCELADO' }, memberIds: { hasSome: ids },
          date: { lte: new Date(Math.max(...active.map((r) => +(r.endDate ?? r.date)))) },
          OR: [{ endDate: null, date: { gte: new Date(Math.min(...active.map((r) => +r.date))) } }, { endDate: { gte: new Date(Math.min(...active.map((r) => +r.date))) } }],
        },
        select: { id: true, number: true, title: true, date: true, endDate: true, memberIds: true, kind: true },
      })
      : [];
    const projectIds = [...new Set(rows.map((r) => r.projectId).filter(Boolean))] as string[];
    const vols = projectIds.length
      ? await this.prisma.packVolume.groupBy({ by: ['projectId', 'status'], where: { projectId: { in: projectIds } }, _count: true })
      : [];
    return rows.map((r) => {
      const conflicts = r.status === 'CANCELADO' ? [] : others
        .filter((o) => o.id !== r.id && overlaps(r, o))
        .flatMap((o) => o.memberIds.filter((m) => r.memberIds.includes(m)).map((m) => ({ eventId: o.id, number: o.number, title: o.title, member: people.get(m)?.name ?? '?' })));
      const v = vols.filter((x) => x.projectId === r.projectId);
      const volumes = r.projectId && v.length
        ? { total: v.reduce((n, x) => n + x._count, 0), closed: v.filter((x) => x.status !== 'ABERTO').reduce((n, x) => n + x._count, 0), shipped: v.filter((x) => x.status === 'EXPEDIDO').reduce((n, x) => n + x._count, 0) }
        : null;
      return { ...r, members: r.memberIds.map((id) => people.get(id)).filter(Boolean), conflicts, volumes };
    });
  }

  async get(id: string) {
    const r = await this.prisma.scheduleEvent.findUnique({ where: { id }, include });
    if (!r) throw new NotFoundException('Compromisso não encontrado.');
    return (await this.decorate([r]))[0];
  }

  forCard(cardId: string) {
    return this.prisma.scheduleEvent
      .findMany({ where: { cardId }, include, orderBy: [{ date: 'desc' }] })
      .then((r) => this.decorate(r));
  }

  /** Os meus compromissos (pessoa da equipe ligada ao login): de ontem para a frente e os em andamento. */
  async mine(userId: string) {
    const me = await this.me(userId);
    if (!me) return { linked: false, rows: [] };
    const from = localDay(-1);
    const rows = await this.prisma.scheduleEvent.findMany({
      where: {
        memberIds: { has: me.id }, status: { not: 'CANCELADO' },
        OR: [{ status: 'EM_ANDAMENTO' }, { date: { gte: from } }, { endDate: { gte: from } }],
      },
      include, orderBy: [{ date: 'asc' }, { time: 'asc' }], take: 100,
    });
    return { linked: true, meMemberId: me.id, rows: await this.decorate(rows) };
  }

  private async memberIds(v: unknown) {
    if (v === undefined) return undefined;
    const list = Array.isArray(v) ? [...new Set(v.map(String))] : [];
    if (list.length > 20) throw new BadRequestException('Pessoas demais no compromisso.');
    const found = await this.prisma.teamMember.count({ where: { id: { in: list } } });
    if (found !== list.length) throw new BadRequestException('Pessoa não encontrada.');
    return list;
  }

  private time(v: unknown) {
    if (v === undefined) return undefined;
    const s = String(v ?? '').trim();
    if (!s) return null;
    const m = /^(\d{1,2})(?::|h)?(\d{2})?$/.exec(s);
    if (!m || +m[1] > 23 || +(m[2] ?? 0) > 59) throw new BadRequestException('Hora inválida: use 08:00.');
    return `${m[1].padStart(2, '0')}:${m[2] ?? '00'}`;
  }

  private names(ids: string[]) {
    return this.prisma.teamMember.findMany({ where: { id: { in: ids } }, select: { name: true } }).then((r) => r.map((p) => p.name).join(', '));
  }

  async create(b: any, userId: string) {
    const kind = String(b?.kind ?? '');
    if (!KINDS[kind]) throw new BadRequestException('Escolha o tipo: entrega, montagem, assistência ou medição.');
    const date = day(b?.date, 'Data');
    if (!date) throw new BadRequestException('Escolha a data.');
    const endDate = day(b?.endDate, 'Data final') ?? null;
    if (endDate && +endDate < +date) throw new BadRequestException('O último dia vem antes do primeiro.');

    // Chamado de assistência: a visita herda o cartão, o cliente e o endereço dele.
    const sc = b?.serviceCaseId ? await this.prisma.serviceCase.findUnique({ where: { id: String(b.serviceCaseId) } }) : null;
    if (b?.serviceCaseId && !sc) throw new BadRequestException('Chamado de assistência não encontrado.');
    if (sc && !b?.cardId && sc.cardId) b = { ...b, cardId: sc.cardId };
    // Cartão do quadro: completa cliente, telefone, cidade, projeto e endereço.
    let card: { id: string; title: string; clientName: string | null; phone: string | null; city: string | null; clientId: string | null; dinaboxCode: string | null } | null = null;
    if (b?.cardId) {
      card = await this.prisma.boardCard.findUnique({ where: { id: String(b.cardId) }, select: { id: true, title: true, clientName: true, phone: true, city: true, clientId: true, dinaboxCode: true } });
      if (!card) throw new BadRequestException('Cartão não encontrado.');
    }
    const clientId = b?.clientId ? String(b.clientId) : sc?.clientId ?? card?.clientId ?? null;
    const client = clientId ? await this.prisma.client.findUnique({ where: { id: clientId } }) : null;
    if (clientId && !client) throw new BadRequestException('Cliente não encontrado.');
    const project = card?.dinaboxCode ? await this.prisma.project.findUnique({ where: { code: card.dinaboxCode }, select: { id: true } }) : null;
    const title = txt(b?.title, 160) ?? (sc ? `Assistência #${sc.number}: ${sc.title}` : null) ?? card?.title ?? client?.name;
    if (!title) throw new BadRequestException('Escreva o que é (ou escolha o cartão do quadro).');

    const ev = await this.prisma.scheduleEvent.create({
      data: {
        kind, date, endDate, time: this.time(b?.time) ?? null, title,
        cardId: card?.id ?? null, clientId: client?.id ?? null,
        clientName: txt(b?.clientName, 120) ?? sc?.clientName ?? card?.clientName ?? client?.name ?? null,
        phone: phone(b?.phone) ?? sc?.phone ?? card?.phone ?? client?.phone ?? null,
        address: txt(b?.address, 300) ?? sc?.address ?? client?.address ?? null,
        city: txt(b?.city, 80) ?? sc?.city ?? card?.city ?? client?.city ?? null,
        serviceCaseId: sc?.id ?? null,
        projectId: project?.id ?? sc?.projectId ?? null,
        memberIds: (await this.memberIds(b?.memberIds)) ?? [],
        vehicle: txt(b?.vehicle, 60) ?? null,
        notes: txt(b?.notes, 2000) ?? null,
        createdById: userId,
      },
    });
    const actor = await this.events.actor(userId);
    const who = ev.memberIds.length ? ` (${await this.names(ev.memberIds)})` : '';
    const text = `${KINDS[kind]} agendada para ${when(ev.date, ev.endDate, ev.time)}${who}.`;
    if (ev.cardId) await this.events.cardEvent(ev.cardId, text, actor);
    if (ev.clientId) await this.prisma.clientInteraction.create({ data: { clientId: ev.clientId, type: 'SISTEMA', text, userId } });
    void this.push.toMembers(ev.memberIds, { title: `🚚 ${KINDS[kind]} para você`, body: `${ev.title} · ${when(ev.date, ev.endDate, ev.time)}`, url: '/agenda/minha', tag: `agenda-${ev.id}` });
    await this.service.fromAgenda(ev, when(ev.date, ev.endDate, ev.time), userId);
    await this.audit.log({ userId, action: 'agendar', entity: 'schedule', entityId: ev.id, details: { tipo: kind, data: iso(date), titulo: title } });
    return this.get(ev.id);
  }

  async update(id: string, b: any, userId: string) {
    const ev = await this.prisma.scheduleEvent.findUnique({ where: { id } });
    if (!ev) throw new NotFoundException('Compromisso não encontrado.');
    const data: Prisma.ScheduleEventUncheckedUpdateInput = {};
    if (b?.kind !== undefined) {
      if (!KINDS[String(b.kind)]) throw new BadRequestException('Tipo inválido.');
      data.kind = String(b.kind);
    }
    const date = day(b?.date, 'Data');
    if (date === null) throw new BadRequestException('Escolha a data.');
    if (date) data.date = date;
    const endDate = day(b?.endDate, 'Data final');
    if (endDate !== undefined) data.endDate = endDate;
    const first = (data.date as Date | undefined) ?? ev.date;
    const last = endDate !== undefined ? endDate : ev.endDate;
    if (last && +last < +first) throw new BadRequestException('O último dia vem antes do primeiro.');
    const time = this.time(b?.time);
    if (time !== undefined) data.time = time;
    const title = txt(b?.title, 160);
    if (title === null) throw new BadRequestException('Escreva o que é.');
    if (title) data.title = title;
    for (const [k, max] of [['clientName', 120], ['address', 300], ['city', 80], ['vehicle', 60], ['notes', 2000], ['doneNote', 2000]] as const) {
      const v = txt(b?.[k], max);
      if (v !== undefined) (data as any)[k] = v;
    }
    const ph = phone(b?.phone);
    if (ph !== undefined) data.phone = ph;
    const members = await this.memberIds(b?.memberIds);
    if (members) data.memberIds = members;
    const r = await this.prisma.scheduleEvent.update({ where: { id }, data });

    // Mudou o dia ou a equipe: fica no histórico do cartão (e todo mundo do cartão fica sabendo).
    const moved = +r.date !== +ev.date || +(r.endDate ?? 0) !== +(ev.endDate ?? 0) || r.time !== ev.time;
    const team = members && members.join() !== ev.memberIds.join();
    if ((moved || team) && r.status !== 'CANCELADO') {
      const text = moved
        ? `${KINDS[r.kind]} remarcada de ${when(ev.date, ev.endDate, ev.time)} para ${when(r.date, r.endDate, r.time)}${r.memberIds.length ? ` (${await this.names(r.memberIds)})` : ''}.`
        : `${KINDS[r.kind]} de ${when(r.date, r.endDate, r.time)}: equipe agora é ${(await this.names(r.memberIds)) || 'ninguém'}.`;
      const actor = await this.events.actor(userId);
      if (r.cardId) await this.events.cardEvent(r.cardId, text, actor);
      if (r.clientId) await this.prisma.clientInteraction.create({ data: { clientId: r.clientId, type: 'SISTEMA', text, userId } });
      void this.push.toMembers([...new Set([...r.memberIds, ...ev.memberIds])], { title: `🚚 Agenda mudou: ${r.title}`, body: text, url: '/agenda/minha', tag: `agenda-${r.id}` });
    }
    await this.audit.log({ userId, action: 'alterar-agenda', entity: 'schedule', entityId: id, details: { campos: Object.keys(data) } });
    return this.get(id);
  }

  /**
   * Começar, concluir, concluir com pendência, cancelar ou reabrir.
   * Quem está no compromisso (montador com login) pode começar e concluir; cancelar e reabrir é de quem organiza a agenda.
   */
  async setStatus(id: string, b: any, userId: string, canManage: boolean) {
    const ev = await this.prisma.scheduleEvent.findUnique({ where: { id } });
    if (!ev) throw new NotFoundException('Compromisso não encontrado.');
    const status = String(b?.status ?? '');
    if (!STATUSES[status]) throw new BadRequestException('Situação inválida.');
    if (!canManage) {
      const me = await this.me(userId);
      if (!me || !ev.memberIds.includes(me.id)) throw new ForbiddenException('Só quem está neste compromisso ou quem organiza a agenda pode mudar.');
      if (status === 'CANCELADO' || status === 'AGENDADO') throw new ForbiddenException('Só quem organiza a agenda pode cancelar ou reabrir.');
    }
    if (status === ev.status) return this.get(id);
    const note = txt(b?.note, 2000) ?? null;
    if (status === 'PENDENCIA' && !note) throw new BadRequestException('Escreva o que ficou pendente.');
    const data: Prisma.ScheduleEventUncheckedUpdateInput = { status };
    if (status === 'EM_ANDAMENTO') data.startedAt = new Date();
    if (DONE.includes(status)) { data.doneAt = new Date(); data.doneNote = note; }
    if (status === 'AGENDADO') { data.startedAt = null; data.doneAt = null; }
    const r = await this.prisma.scheduleEvent.update({ where: { id }, data });

    const k = KINDS[r.kind];
    const text = status === 'EM_ANDAMENTO' ? `${k} começou (${when(r.date, r.endDate, r.time)}).`
      : status === 'CONCLUIDO' ? `${k} concluída.${note ? ` ${note}` : ''}`
        : status === 'PENDENCIA' ? `${k} concluída com pendência: ${note}`
          : status === 'CANCELADO' ? `${k} de ${when(r.date, r.endDate, r.time)} cancelada.${note ? ` ${note}` : ''}`
            : `${k} de ${when(r.date, r.endDate, r.time)} reaberta.`;
    // Entrega concluída / montagem concluída sem pendência leva o cartão para a coluna marcada com esse evento.
    const stage = status === 'CONCLUIDO' ? (r.kind === 'ENTREGA' ? 'ENTREGUE' : r.kind === 'MONTAGEM' ? 'MONTADO' : undefined) : undefined;
    const actor = await this.events.actor(userId);
    if (r.cardId) await this.events.cardEvent(r.cardId, text, actor, stage);
    if (r.clientId && status !== 'EM_ANDAMENTO') await this.prisma.clientInteraction.create({ data: { clientId: r.clientId, type: 'SISTEMA', text, userId } });
    await this.service.fromAgenda(r, when(r.date, r.endDate, r.time), userId);
    await this.audit.log({ userId, action: 'situacao-agenda', entity: 'schedule', entityId: id, details: { de: ev.status, para: status } });
    return this.get(id);
  }

  /** Quem não organiza a agenda só mexe no compromisso em que está. */
  private async mustBeMember(ev: { memberIds: string[] }, userId: string, canManage: boolean) {
    if (canManage) return;
    const me = await this.me(userId);
    if (!me || !ev.memberIds.includes(me.id)) throw new ForbiddenException('Só quem está neste compromisso ou quem organiza a agenda pode mexer.');
  }

  /** Fotos tiradas no celular (antes/depois, problema na obra). Ficam no compromisso e aparecem no cartão do quadro. */
  async addFiles(id: string, files: Express.Multer.File[], userId: string, canManage: boolean) {
    const ev = await this.prisma.scheduleEvent.findUnique({ where: { id } });
    if (!ev) throw new NotFoundException('Compromisso não encontrado.');
    await this.mustBeMember(ev, userId, canManage);
    if (!files.length) throw new BadRequestException('Nenhuma foto enviada.');
    const data = [];
    for (const f of files) {
      const fileName = originalName(f, 'foto.jpg');
      const storagePath = await keepUpload(f, fileName);
      data.push({ eventId: id, fileName, mimeType: f.mimetype || 'application/octet-stream', sizeBytes: f.size, storagePath, createdById: userId });
    }
    await this.prisma.scheduleFile.createMany({ data });
    const actor = await this.events.actor(userId);
    if (ev.cardId) await this.events.cardEvent(ev.cardId, `${files.length} foto(s) da ${KINDS[ev.kind].toLowerCase()} enviada(s) pelo celular (ver na agenda).`, actor);
    return this.get(id);
  }

  async file(id: string, fid: string) {
    const f = await this.prisma.scheduleFile.findFirst({ where: { id: fid, eventId: id } });
    if (!f) throw new NotFoundException('Arquivo não encontrado.');
    return { ...f, inline: canInline(f.mimeType) };
  }

  async removeFile(id: string, fid: string, userId: string, canManage: boolean) {
    const f = await this.prisma.scheduleFile.findFirst({ where: { id: fid, eventId: id }, select: { id: true, createdById: true, storagePath: true } });
    if (!f) throw new NotFoundException('Arquivo não encontrado.');
    if (!canManage && f.createdById !== userId) throw new ForbiddenException('Só quem tirou a foto ou quem organiza a agenda pode apagar.');
    await this.prisma.scheduleFile.delete({ where: { id: fid } });
    await removeStored(f.storagePath);
    return this.get(id);
  }

  /** Volumes do projeto (para conferir o que vai no caminhão / o que chegou na obra). */
  async volumes(id: string) {
    const ev = await this.prisma.scheduleEvent.findUnique({ where: { id }, select: { projectId: true } });
    if (!ev) throw new NotFoundException('Compromisso não encontrado.');
    if (!ev.projectId) return [];
    const rows = await this.prisma.packVolume.findMany({
      where: { projectId: ev.projectId }, orderBy: { number: 'asc' },
      select: { id: true, number: true, code: true, status: true, description: true, shippedAt: true, _count: { select: { items: true } } },
    });
    return rows.map(({ _count, ...v }) => ({ ...v, items: _count.items }));
  }

  async remove(id: string, userId: string) {
    const ev = await this.prisma.scheduleEvent.findUnique({ where: { id } });
    if (!ev) throw new NotFoundException('Compromisso não encontrado.');
    if (DONE.includes(ev.status)) throw new BadRequestException('Compromisso já concluído não pode ser apagado.');
    await this.prisma.scheduleEvent.delete({ where: { id } });
    if (ev.cardId) await this.prisma.boardComment.create({ data: { cardId: ev.cardId, userId, type: 'producao', text: `${KINDS[ev.kind]} de ${when(ev.date, ev.endDate, ev.time)} foi apagada da agenda.` } });
    await this.audit.log({ userId, action: 'apagar-agenda', entity: 'schedule', entityId: id, details: { titulo: ev.title, data: iso(ev.date) } });
    return { ok: true };
  }

  /**
   * Para agendar: cartões vendidos que já estão na fábrica (da primeira coluna com Embalagem/Carregamento automático em diante,
   * ou a partir de uma coluna com "embalagem" / "entrega" no nome) e ainda sem montagem marcada.
   */
  async toSchedule() {
    const cols = await this.prisma.boardColumn.findMany({ where: { archived: false }, orderBy: { position: 'asc' } });
    const start = cols.find((c) => c.autoStages.some((s) => s === 'EMBALAGEM' || s === 'CARREGADO'))
      ?? cols.find((c) => /embalag|entrega/i.test(c.name));
    if (!start) return { column: null, rows: [] };
    const okCols = cols.filter((c) => c.position >= start.position && !c.done && !c.lost && !c.queue).map((c) => c.id);
    const cards = await this.prisma.boardCard.findMany({
      where: { archived: false, columnId: { in: okCols }, NOT: { schedules: { some: { kind: 'MONTAGEM', status: { not: 'CANCELADO' } } } } },
      select: {
        id: true, number: true, title: true, clientName: true, city: true, dueDate: true, dinaboxCode: true, column: { select: { name: true, position: true } },
        schedules: { where: { status: { not: 'CANCELADO' } }, select: { id: true, kind: true, date: true, status: true } },
      },
    });
    cards.sort((a, b) => b.column.position - a.column.position || +(a.dueDate ?? 8.64e15) - +(b.dueDate ?? 8.64e15));
    const codes = [...new Set(cards.map((c) => c.dinaboxCode).filter(Boolean))] as string[];
    const projects = codes.length ? await this.prisma.project.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } }) : [];
    const vols = projects.length
      ? await this.prisma.packVolume.groupBy({ by: ['projectId', 'status'], where: { projectId: { in: projects.map((p) => p.id) } }, _count: true })
      : [];
    return {
      column: start.name,
      rows: cards.map((c) => {
        const p = projects.find((x) => x.code === c.dinaboxCode);
        const v = p ? vols.filter((x) => x.projectId === p.id) : [];
        return {
          ...c,
          volumes: v.length ? { total: v.reduce((n, x) => n + x._count, 0), shipped: v.filter((x) => x.status === 'EXPEDIDO').reduce((n, x) => n + x._count, 0), closed: v.filter((x) => x.status !== 'ABERTO').reduce((n, x) => n + x._count, 0) } : null,
        };
      }),
    };
  }

  /** Quantos compromissos meus hoje (contador no menu). */
  async todayCount(userId: string) {
    const me = await this.me(userId);
    if (!me) return { count: 0 };
    const today = localDay();
    const count = await this.prisma.scheduleEvent.count({
      where: {
        memberIds: { has: me.id }, status: { in: ['AGENDADO', 'EM_ANDAMENTO'] }, date: { lte: today },
        OR: [{ endDate: null, date: { gte: today } }, { endDate: { gte: today } }],
      },
    });
    return { count };
  }
}
