import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { BoardFinanceService } from '../board/finance.service';
import { stageDate } from '../board/stage-date';
import { addDays, dbDay, localDay, localTime, weekday } from '../common/local-day';
import { effectivePermissions } from '../common/permissions';
import { PrismaService } from '../common/prisma.service';
import { PushService } from '../common/push.service';
import { OPEN_STAGES } from '../crm/crm.service';

export type DailyItem = { text: string; note: string; url: string };
export type DailySection = { key: string; title: string; short: string; tone: 'err' | 'warn' | 'info'; items: DailyItem[] };
export type DailyConfig = { enabled: boolean; time: string; days: number[] };

const DEFAULTS: DailyConfig = { enabled: true, time: '07:30', days: [1, 2, 3, 4, 5, 6] };
const CONFIG_KEY = 'daily.config';
const LAST_KEY = 'daily.last';
const DAY = 86400000;
const br = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Base = Awaited<ReturnType<DailyService['load']>>;
type Person = { member: { id: string; name: string } | null; userId: string | null; perms: string[] };

/**
 * Resumo do dia: o que cada pessoa tem para resolver, montado com o que já está no sistema.
 * Cada projeto aparece uma vez só, no motivo mais grave (atrasado > etapa atrasada > parado > entrega da semana);
 * a falta de informação financeira vai à parte, para o vendedor.
 */
@Injectable()
export class DailyService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Resumo do dia');
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService, private readonly finance: BoardFinanceService, private readonly push: PushService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick().catch((e) => this.log.warn(`Não consegui mandar o resumo: ${(e as Error).message}`)), 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async config(): Promise<DailyConfig> {
    const row = await this.prisma.appSetting.findUnique({ where: { key: CONFIG_KEY } });
    return { ...DEFAULTS, ...((row?.value as Partial<DailyConfig> | undefined) ?? {}) };
  }

  async saveConfig(body: any): Promise<DailyConfig> {
    const days: number[] = Array.isArray(body?.days) ? [...new Set<number>(body.days.map(Number))].sort() : [];
    if (typeof body?.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.time)) throw new BadRequestException('Escolha a hora do resumo.');
    if (!days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new BadRequestException('Escolha pelo menos um dia da semana.');
    const value: DailyConfig = { enabled: body.enabled === true, time: body.time, days };
    await this.prisma.appSetting.upsert({ where: { key: CONFIG_KEY }, create: { key: CONFIG_KEY, value }, update: { value } });
    return value;
  }

  /** De minuto em minuto: na hora marcada manda uma vez no dia. Servidor ligado até 3 h depois ainda manda; mais tarde, não. */
  async tick(now = new Date()) {
    const cfg = await this.config();
    const day = localDay(now);
    const time = localTime(now);
    const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const late = mins(time) - mins(cfg.time);
    if (!cfg.enabled || !cfg.days.includes(weekday(day)) || late < 0 || late > 180) return 0;
    const last = await this.prisma.appSetting.findUnique({ where: { key: LAST_KEY } });
    if (last?.value === day) return 0;
    // Marca antes de mandar: se cair no meio, ninguém recebe duas vezes.
    await this.prisma.appSetting.upsert({ where: { key: LAST_KEY }, create: { key: LAST_KEY, value: day }, update: { value: day } });
    return this.sendAll(now);
  }

  async sendAll(now = new Date()) {
    const base = await this.load(now);
    let sent = 0;
    for (const u of base.users) {
      const p = { member: u.teamMember, userId: u.id, perms: effectivePermissions(u) as string[] };
      if (await this.send(u.id, u.role, this.sections(base, p))) sent++;
    }
    if (sent) this.log.log(`Resumo do dia mandado para ${sent} pessoa(s).`);
    return sent;
  }

  /** Aviso no aparelho de uma pessoa; sem nada para resolver, não incomoda. */
  private send(userId: string, role: string, sections: DailySection[]) {
    if (!sections.length) return Promise.resolve(0);
    return this.push.toUsers([userId], {
      title: '☀️ Seu resumo do dia', body: sections.map((s) => s.short).join(' · '), url: role === 'MONTADOR' ? '/celular' : '/resumo', tag: 'resumo-do-dia',
    });
  }

  async sendTo(userId: string) {
    const base = await this.load();
    const u = base.users.find((x) => x.id === userId);
    if (!u) return { devices: 0, items: 0 };
    const sections = this.sections(base, { member: u.teamMember, userId, perms: effectivePermissions(u) as string[] });
    return { devices: await this.send(u.id, u.role, sections), items: sections.reduce((n, s) => n + s.items.length, 0) };
  }

  /** Tela do resumo: o meu e, para os chefes, o de cada pessoa da equipe. */
  async mine(userId: string) {
    const base = await this.load();
    const u = base.users.find((x) => x.id === userId);
    if (!u) return { day: base.day, linked: false, sections: [] as DailySection[] };
    const perms = effectivePermissions(u) as string[];
    const boss = perms.includes('users.manage') || (perms.includes('board.view') && !!u.teamMember?.functions.includes('CHEFE'));
    const team = boss ? base.members.map((m) => {
      const login = base.users.find((x) => x.id === m.userId) ?? null;
      // Pessoa sem login: só o que é do quadro, da agenda e das ferramentas.
      const sections = this.sections(base, { member: m, userId: login?.id ?? null, perms: login ? (effectivePermissions(login) as string[]) : ['board.view', 'board.values'] })
        .filter((s) => PERSONAL.has(s.key));
      return { id: m.id, name: m.name, phone: m.phone ?? login?.phone ?? null, devices: login?._count.pushSubscriptions ?? 0, login: !!login, sections };
    }).filter((m) => m.sections.length) : undefined;
    return {
      day: base.day, linked: !!u.teamMember, sections: this.sections(base, { member: u.teamMember, userId, perms }), team,
      devices: u._count.pushSubscriptions, config: perms.includes('users.manage') ? await this.config() : undefined,
    };
  }

  /** Lê tudo uma vez; depois cada pessoa é montada sem voltar ao banco. */
  private async load(now = new Date()) {
    const day = localDay(now);
    const today = new Date(`${day}T00:00:00Z`);
    // Fim do dia de hoje na fábrica (Brasília = UTC-3, sem horário de verão).
    const end = new Date(today.getTime() + DAY + 3 * 3600_000);
    const [users, members, columns, tools, events, deals, tickets, approvals, cancels, payables, toolsLate] = await Promise.all([
      this.prisma.user.findMany({
        where: { active: true },
        select: { id: true, name: true, role: true, phone: true, extraPermissions: true, revokedPermissions: true, teamMember: { select: { id: true, name: true, functions: true } }, _count: { select: { pushSubscriptions: true } } },
      }),
      this.prisma.teamMember.findMany({ where: { active: true }, select: { id: true, name: true, phone: true, userId: true }, orderBy: { name: 'asc' } }),
      this.prisma.boardColumn.findMany({ where: { archived: false, done: false, lost: false } }),
      this.prisma.shopToolUse.findMany({ where: { state: 'USANDO', dueAt: { lt: end }, memberId: { not: null }, tool: { retiredAt: null } }, select: { memberId: true, dueAt: true, tool: { select: { name: true } } } }),
      this.prisma.scheduleEvent.findMany({
        where: { status: { in: ['AGENDADO', 'EM_ANDAMENTO', 'PENDENCIA'] }, date: { lte: today }, OR: [{ date: today }, { endDate: { gte: today } }] },
        orderBy: { time: 'asc' }, select: { memberIds: true, time: true, title: true, city: true },
      }),
      this.prisma.deal.findMany({ where: { stage: { in: OPEN_STAGES }, nextAt: { lt: end }, sellerId: { not: null } }, orderBy: { nextAt: 'asc' }, select: { sellerId: true, nextAt: true, nextText: true, title: true, client: { select: { name: true } } } }),
      this.prisma.ticket.findMany({ where: { status: { in: ['ABERTO', 'EM_ANDAMENTO'] } }, orderBy: { createdAt: 'asc' }, select: { id: true, number: true, assigneeId: true, clientName: true, projectName: true, dueDate: true } }),
      this.prisma.projectApproval.count({ where: { status: 'PENDENTE' } }),
      this.prisma.projectCancelRequest.count({ where: { status: 'PENDENTE' } }),
      this.prisma.payable.findMany({ where: { paidAt: null, cancelledAt: null, dueDate: { lte: today } }, orderBy: { dueDate: 'asc' }, select: { description: true, dueDate: true } }),
      this.prisma.shopToolUse.count({ where: { state: 'USANDO', dueAt: { lt: now }, tool: { retiredAt: null } } }),
    ]);
    const cards = await this.prisma.boardCard.findMany({
      where: { archived: false, cancelledAt: null, queueDoneAt: null, columnId: { in: columns.map((c) => c.id) } },
      select: {
        id: true, number: true, title: true, columnId: true, sellerId: true, designerId: true, dueDate: true, enteredAt: true, saleValue: true, cancelledAt: true, sourceCardId: true, queueSubmittedAt: true,
        payments: { where: { receivedAt: null, date: { lt: today } }, select: { date: true }, orderBy: { date: 'asc' } },
      },
      orderBy: { dueDate: 'asc' },
    });
    const missing = await this.finance.missingMap(cards);
    return { now, day, users, members, columns: new Map(columns.map((c) => [c.id, c])), cards, missing, tools, events, deals, tickets, approvals, cancels, payables, toolsLate };
  }

  private sections(b: Base, p: Person): DailySection[] {
    const out: DailySection[] = [];
    const add = (key: string, title: string, tone: DailySection['tone'], short: (n: number) => string, items: DailyItem[]) => {
      if (items.length) out.push({ key, title, tone, short: short(items.length), items });
    };
    const me = p.member?.id;
    const can = (x: string) => p.perms.includes(x);
    if (me && can('board.view')) {
      const late: DailyItem[] = [], stage: DailyItem[] = [], stuck: DailyItem[] = [], week: DailyItem[] = [], money: DailyItem[] = [], unpaid: DailyItem[] = [], review: DailyItem[] = [];
      const soon = addDays(b.day, 7);
      for (const c of b.cards) {
        const col = b.columns.get(c.columnId)!;
        const mine = c.sellerId === me || c.designerId === me;
        const owner = col.ownerIds.includes(me);
        // Quem faz a etapa andar: os responsáveis da coluna; sem responsável, o projetista; sem projetista, o vendedor.
        const doer = col.ownerIds.length ? owner : c.designerId ? c.designerId === me : c.sellerId === me;
        const item = (note: string): DailyItem => ({ text: c.title, note: `${col.name} · ${note}`, url: `/quadro?cartao=${c.id}` });
        const days = Math.floor((b.now.getTime() - c.enteredAt.getTime()) / DAY);
        const isStuck = col.maxDays != null && days > col.maxDays;
        if (col.queue) {
          // Fila separada (ex.: Caderno de montagem): é uma tarefa à parte, sem entrega própria.
          if (c.queueSubmittedAt) { if (col.reviewerIds.includes(me)) review.push(item('pronto, falta você aprovar')); }
          else if (doer && isStuck) stuck.push(item(`parado há ${days} dias`));
          continue;
        }
        const due = c.dueDate ? dbDay(c.dueDate) : null;
        const until = stageDate(due, col.daysBefore);
        if (due && due < b.day) { if (mine || owner) late.push(item(`entrega era ${br(due)}`)); }
        else if (until && until < b.day) { if (doer) stage.push(item(`era para sair até ${br(until)} (entrega ${br(due!)})`)); }
        else if (isStuck) { if (doer) stuck.push(item(`parado há ${days} dias`)); }
        else if (due && due <= soon && mine) week.push(item(`entrega ${br(due)}`));
        if (c.sellerId === me && can('board.values')) {
          const why = b.missing.get(c.id)?.why;
          if (why) money.push(item(`falta ${why.join(' e ')}`));
          if (c.payments.length) unpaid.push(item(`${plural(c.payments.length, 'pagamento vencido', 'pagamentos vencidos')} desde ${br(dbDay(c.payments[0].date))}`));
        }
      }
      add('atrasados', 'Entrega atrasada', 'err', (n) => plural(n, 'projeto atrasado', 'projetos atrasados'), late);
      add('etapa', 'Etapa atrasada', 'err', (n) => plural(n, 'etapa atrasada', 'etapas atrasadas'), stage);
      add('aprovar-fila', 'Pronto esperando você aprovar', 'warn', (n) => `${n} para você aprovar`, review);
      add('parados', 'Parados na etapa', 'warn', (n) => plural(n, 'parado', 'parados'), stuck);
      add('semana', 'Entregas dos próximos 7 dias', 'info', (n) => plural(n, 'entrega na semana', 'entregas na semana'), week);
      add('receber', 'Cliente com pagamento vencido', 'warn', (n) => `${n} com pagamento vencido`, unpaid);
      add('financeiro', 'Sem informação financeira', 'warn', (n) => `${n} sem informação financeira`, money);
    }
    if (me) {
      add('agenda', 'Na sua agenda hoje', 'info', (n) => `${n} na agenda hoje`, b.events.filter((e) => e.memberIds.includes(me)).map((e) => ({ text: e.title, note: [e.time, e.city].filter(Boolean).join(' · '), url: '/agenda/minha' })));
      if (can('crm.view')) add('retornos', 'Clientes para retornar', 'warn', (n) => plural(n, 'cliente para retornar', 'clientes para retornar'), b.deals.filter((d) => d.sellerId === me).map((d) => ({ text: d.client.name, note: [d.nextText || d.title, `combinado ${br(localDay(d.nextAt!))}`].join(' · '), url: '/crm/retornos' })));
      add('ferramentas', 'Ferramentas para devolver', 'warn', (n) => plural(n, 'ferramenta para devolver', 'ferramentas para devolver'), b.tools.filter((t) => t.memberId === me).map((t) => ({ text: t.tool.name, note: `devolver ${br(localDay(t.dueAt!))}`, url: '/ferramentas' })));
    }
    if (p.userId) add('chamados', 'Chamados para você', 'warn', (n) => plural(n, 'chamado', 'chamados'), b.tickets.filter((t) => t.assigneeId === p.userId).map((t) => ({ text: `Nº ${t.number} · ${t.clientName}`, note: [t.projectName, t.dueDate && `prazo ${br(dbDay(t.dueDate))}`].filter(Boolean).join(' · '), url: `/chamados/${t.id}` })));
    const one = (n: number, text: string, url: string): DailyItem[] => (n ? [{ text, note: 'toque para abrir', url }] : []);
    if (can('projects.approve')) add('aprovacoes', 'Projetos para aprovar', 'warn', () => `${b.approvals} para aprovar`, one(b.approvals, plural(b.approvals, 'projeto esperando aprovação', 'projetos esperando aprovação'), '/aprovacoes'));
    if (can('projects.cancel')) add('cancelamentos', 'Cancelamentos para decidir', 'err', () => plural(b.cancels, 'cancelamento', 'cancelamentos'), one(b.cancels, plural(b.cancels, 'pedido de cancelamento', 'pedidos de cancelamento'), '/cancelamentos'));
    if (can('tools.manage')) add('ferramentas-todas', 'Ferramentas fora do prazo', 'warn', () => plural(b.toolsLate, 'ferramenta fora do prazo', 'ferramentas fora do prazo'), one(b.toolsLate, `${plural(b.toolsLate, 'ferramenta não voltou', 'ferramentas não voltaram')} no prazo`, '/ferramentas'));
    if (can('payables.view')) add('contas', 'Contas a pagar', 'err', (n) => plural(n, 'conta para pagar', 'contas para pagar'), b.payables.map((x) => ({ text: x.description, note: dbDay(x.dueDate) < b.day ? `venceu ${br(dbDay(x.dueDate))}` : 'vence hoje', url: '/contas-pagar' })));
    return out;
  }
}

/** O que aparece na linha de cada pessoa para o chefe (o que é da função dela; aprovações e contas são de todos os chefes). */
const PERSONAL = new Set(['atrasados', 'etapa', 'aprovar-fila', 'parados', 'semana', 'receber', 'financeiro', 'agenda', 'retornos', 'ferramentas', 'chamados']);
