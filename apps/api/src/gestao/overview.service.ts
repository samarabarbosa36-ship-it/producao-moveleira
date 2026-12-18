import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { BoardFinanceService } from '../board/finance.service';
import { BoardService } from '../board/board.service';
import { OPEN_STAGES } from '../crm/crm.service';
import { backupStatus } from '../common/backup-status';

const DAY = 86400000;
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Visão geral do Quadro de Gestão: números lidos do banco no momento (nada estimado).
 * Cada bloco só vem para quem tem a permissão daquela área.
 */
@Injectable()
export class OverviewService {
  constructor(private readonly prisma: PrismaService, private readonly finance: BoardFinanceService, private readonly board: BoardService) {}

  async overview(perms: string[]) {
    const can = (p: string) => perms.includes(p);
    const today = startOfToday();
    const todayIso = isoDay(today);
    const out: Record<string, unknown> = { today: todayIso };

    if (can('board.view')) {
      const columns = await this.prisma.boardColumn.findMany({ where: { archived: false }, orderBy: { position: 'asc' } });
      const open = columns.filter((c) => !c.done && !c.lost && !c.queue);
      const openIds = new Set(open.map((c) => c.id));
      const cards = await this.prisma.boardCard.findMany({
        where: { archived: false, sourceCardId: null, cancelledAt: null, columnId: { in: [...openIds] } },
        select: { id: true, number: true, title: true, clientName: true, columnId: true, saleValue: true, dueDate: true, enteredAt: true, labels: true, cancelledAt: true, sourceCardId: true },
      });
      const col = new Map(columns.map((c) => [c.id, c]));
      const late = cards.filter((c) => c.dueDate && isoDay(new Date(c.dueDate.getTime() + c.dueDate.getTimezoneOffset() * 60000)) < todayIso);
      const stalled = cards.filter((c) => { const m = col.get(c.columnId)?.maxDays; return m != null && Date.now() - c.enteredAt.getTime() > m * DAY; });
      const fin = await this.finance.missingMap(cards);
      const pick = (c: (typeof cards)[number]) => ({ id: c.id, number: c.number, title: c.title, clientName: c.clientName, column: col.get(c.columnId)?.name ?? '', dueDate: c.dueDate, enteredAt: c.enteredAt });
      const doneSince = new Date(today.getFullYear(), today.getMonth(), 1);
      const doneMonth = await this.prisma.boardCard.count({ where: { sourceCardId: null, completedAt: { gte: doneSince }, column: { done: true } } });
      const archived = await this.prisma.boardCard.count({ where: { archivedAt: { not: null }, sourceCardId: null } });
      out.board = {
        open: cards.length,
        late: late.length,
        stalled: stalled.length,
        financeMissing: fin.size,
        doneMonth,
        archived,
        byColumn: open.map((c) => ({ id: c.id, name: c.name, count: cards.filter((x) => x.columnId === c.id).length, color: c.color })),
        lateList: late.sort((a, b) => +a.dueDate! - +b.dueDate!).slice(0, 8).map(pick),
        stalledList: stalled.sort((a, b) => +a.enteredAt - +b.enteredAt).slice(0, 8).map(pick),
      };
    }
    if (can('users.manage')) {
      const st = backupStatus();
      out.backup = { avisos: st.avisos, nuvemEm: st.nuvem.em, localEm: st.local.em };
    }
    if (can('projects.cancel.request') || can('projects.cancel')) {
      out.cancel = { pending: await this.prisma.projectCancelRequest.count({ where: { status: 'PENDENTE' } }) };
    }
    if (can('projects.view')) {
      out.approvals = { pending: await this.prisma.projectApproval.count({ where: { status: 'PENDENTE' } }) };
    }
    if (can('lots.view')) {
      const g = await this.prisma.lot.groupBy({ by: ['status'], where: { status: { in: ['AGUARDANDO_LIBERACAO', 'LIBERADO', 'EM_PRODUCAO', 'COM_PENDENCIAS'] } }, _count: true });
      const n = (s: string) => g.find((x) => x.status === s)?._count ?? 0;
      const damages = await this.prisma.damage.count({ where: { status: 'ABERTA' } });
      out.lots = { waiting: n('AGUARDANDO_LIBERACAO'), released: n('LIBERADO'), producing: n('EM_PRODUCAO'), issues: n('COM_PENDENCIAS'), damages };
    }
    if (can('agenda.view')) {
      const events = await this.prisma.scheduleEvent.findMany({
        where: { status: { not: 'CANCELADO' }, date: { lte: new Date(`${todayIso}T00:00:00Z`) }, OR: [{ endDate: null, date: new Date(`${todayIso}T00:00:00Z`) }, { endDate: { gte: new Date(`${todayIso}T00:00:00Z`) } }] },
        orderBy: [{ time: 'asc' }], select: { id: true, number: true, kind: true, status: true, time: true, title: true, clientName: true, city: true },
        take: 20,
      });
      out.agenda = { today: events };
    }
    if (can('crm.view')) {
      const end = new Date(today.getTime() + DAY);
      const [due, openDeals] = await Promise.all([
        this.prisma.deal.count({ where: { stage: { in: OPEN_STAGES }, nextAt: { lt: end } } }),
        this.prisma.deal.count({ where: { stage: { in: OPEN_STAGES } } }),
      ]);
      out.crm = { due, open: openDeals };
    }
    if (can('service.view')) {
      out.service = { open: await this.prisma.serviceCase.count({ where: { status: { in: ['ABERTO', 'AGENDADO', 'AGUARDANDO_PECA'] } } }) };
    }
    if (can('board.values')) {
      const s = await this.board.sales(todayIso.slice(0, 7));
      out.sales = { month: s.month, ...s.totals, saleColumn: s.saleColumn };
    }
    return out;
  }
}
