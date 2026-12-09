import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { LotStatus } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { BoardEventsService } from '../board/board-events.service';

/** Lotes que ainda não começaram a ser cortados: são cancelados junto com o projeto. */
const NOT_STARTED: LotStatus[] = ['AGUARDANDO_IMPORTACAO', 'IMPORTADO', 'EM_CONFERENCIA', 'AGUARDANDO_PLANO', 'PLANO_GERADO', 'AGUARDANDO_LIBERACAO', 'LIBERADO', 'COM_PENDENCIAS'];

type Target = { cardId?: string | null; projectId?: string | null };

/**
 * Cancelar projeto (o cliente desistiu): num passo só, o cartão vai para os perdidos, o atendimento do CRM fica perdido,
 * a aprovação é desfeita (e o que foi baixado pode voltar ao estoque), os lotes que não começaram são cancelados
 * e as entregas/montagens agendadas são canceladas. O que já foi cortado, embalado ou concluído fica como está.
 */
@Injectable()
export class ProjectCancelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly events: BoardEventsService,
  ) {}

  /** Acha o cartão e o projeto da produção ligados (pelo nº do Dinabox). */
  private async resolve(t: Target) {
    let card = t.cardId ? await this.prisma.boardCard.findUnique({ where: { id: t.cardId }, include: { column: true } }) : null;
    if (t.cardId && !card) throw new NotFoundException('Cartão não encontrado.');
    // Cópia de fila separada (ex.: Caderno de montagem): vale o cartão do projeto.
    if (card?.sourceCardId) card = await this.prisma.boardCard.findUnique({ where: { id: card.sourceCardId }, include: { column: true } });
    let project = t.projectId ? await this.prisma.project.findUnique({ where: { id: t.projectId } }) : null;
    if (t.projectId && !project) throw new NotFoundException('Projeto não encontrado.');
    if (!card && !project) throw new BadRequestException('Escolha o cartão ou o projeto.');
    if (card && !project && card.dinaboxCode) project = await this.prisma.project.findUnique({ where: { code: card.dinaboxCode } });
    const cards = card
      ? [card]
      : await this.prisma.boardCard.findMany({ where: { dinaboxCode: project!.code, archived: false, sourceCardId: null }, include: { column: true } });
    card = cards[0] ?? null;
    return { cards, project };
  }

  /** O que vai acontecer, para a tela mostrar antes de confirmar. */
  async preview(t: Target) {
    const { cards, project } = await this.resolve(t);
    const lost = await this.prisma.boardColumn.findFirst({ where: { archived: false, lost: true }, orderBy: { position: 'asc' } });
    const approval = project ? await this.prisma.projectApproval.findFirst({ where: { projectId: project.id }, orderBy: { requestedAt: 'desc' } }) : null;
    const taken = approval?.status === 'APROVADO' ? (approval.items as { taken: number }[]).filter((i) => i.taken > 0).length : 0;
    const lots = project ? await this.prisma.lot.findMany({ where: { projectId: project.id, status: { not: 'CANCELADO' } }, select: { id: true, code: true, status: true } }) : [];
    const cut = lots.length ? await this.prisma.pieceScan.count({ where: { lotId: { in: lots.map((l) => l.id) } } }) : 0;
    const volumes = project ? await this.prisma.packVolume.count({ where: { projectId: project.id } }) : 0;
    const cardIds = cards.map((c) => c.id);
    const agenda = await this.prisma.scheduleEvent.count({
      where: { status: { in: ['AGENDADO', 'EM_ANDAMENTO'] }, OR: [{ cardId: { in: cardIds } }, ...(project ? [{ projectId: project.id }] : [])] },
    });
    const deals = cards.filter((c) => c.dealId).length;
    return {
      cancelled: !!(project?.cancelledAt ?? cards.find((c) => c.cancelledAt)?.cancelledAt),
      cancelReason: project?.cancelReason ?? cards.find((c) => c.cancelReason)?.cancelReason ?? null,
      cards: cards.map((c) => ({ id: c.id, number: c.number, title: c.title, column: c.column.name })),
      lostColumn: lost?.name ?? null,
      project: project ? { id: project.id, code: project.code, name: project.name } : null,
      approval: approval ? { status: approval.status, itemsTaken: taken } : null,
      lots: lots.map((l) => ({ ...l, cancel: NOT_STARTED.includes(l.status) })),
      piecesScanned: cut,
      volumes,
      agenda,
      deals,
    };
  }

  async cancel(t: Target, b: { reason?: string; returnStock?: boolean }, userId: string) {
    const reason = String(b?.reason ?? '').trim().slice(0, 500);
    if (!reason) throw new BadRequestException('Escreva o motivo do cancelamento.');
    const { cards, project } = await this.resolve(t);
    if (project?.cancelledAt || cards.some((c) => c.cancelledAt)) throw new BadRequestException('Este projeto já está cancelado.');
    const now = new Date();
    const done: string[] = [];

    if (project) {
      // Aprovação: pedido aguardando é recusado; aprovado é estornado (o que foi baixado volta ao estoque, se pedido).
      const ap = await this.prisma.projectApproval.findFirst({ where: { projectId: project.id }, orderBy: { requestedAt: 'desc' } });
      if (ap?.status === 'PENDENTE') {
        await this.prisma.projectApproval.update({ where: { id: ap.id }, data: { status: 'RECUSADO', decidedById: userId, decidedAt: now, decisionNote: `Projeto cancelado: ${reason}` } });
        done.push('pedido de aprovação retirado');
      } else if (ap?.status === 'APROVADO') {
        if (b?.returnStock !== false) {
          await this.approvals.reverse(ap.id, `Projeto cancelado: ${reason}`, userId);
          done.push('aprovação desfeita e material devolvido ao estoque');
        } else {
          await this.prisma.projectApproval.update({ where: { id: ap.id }, data: { status: 'ESTORNADO', decisionNote: `${ap.decisionNote ? `${ap.decisionNote} | ` : ''}Projeto cancelado (material NÃO voltou ao estoque): ${reason}` } });
          done.push('aprovação desfeita (material ficou baixado)');
        }
      }
      // Lotes que ainda não começaram.
      const lots = await this.prisma.lot.findMany({ where: { projectId: project.id, status: { in: NOT_STARTED } } });
      for (const l of lots) {
        const r = await this.prisma.lot.updateMany({ where: { id: l.id, status: l.status }, data: { status: 'CANCELADO' } });
        if (r.count) await this.prisma.lotEvent.create({ data: { lotId: l.id, userId, type: 'status', fromStatus: l.status, toStatus: 'CANCELADO', note: `Projeto cancelado: ${reason}` } });
      }
      if (lots.length) done.push(`${lots.length} lote(s) cancelado(s): ${lots.map((l) => l.code).join(', ')}`);
      await this.prisma.project.update({ where: { id: project.id }, data: { cancelledAt: now, cancelReason: reason, cancelledById: userId } });
    }

    // Agenda: entregas e montagens que não aconteceram.
    const cardIds = cards.map((c) => c.id);
    const ag = await this.prisma.scheduleEvent.updateMany({
      where: { status: { in: ['AGENDADO', 'EM_ANDAMENTO'] }, OR: [{ cardId: { in: cardIds } }, ...(project ? [{ projectId: project.id }] : [])] },
      data: { status: 'CANCELADO', doneNote: `Projeto cancelado: ${reason}` },
    });
    if (ag.count) done.push(`${ag.count} compromisso(s) da agenda cancelado(s)`);

    // Cartões: vão para a coluna de perdidos (o atendimento do CRM fica perdido junto) e ganham a etiqueta CANCELADO.
    const actor = await this.events.actor(userId);
    const lost = await this.prisma.boardColumn.findFirst({ where: { archived: false, lost: true }, orderBy: { position: 'asc' } });
    for (const c of cards) {
      await this.prisma.boardCard.update({ where: { id: c.id }, data: { cancelledAt: now, cancelReason: reason, labels: [...new Set([...c.labels, 'CANCELADO'])] } });
      if (c.dealId) {
        const d = await this.prisma.deal.findUnique({ where: { id: c.dealId } });
        if (d && d.stage !== 'PERDIDO') {
          await this.prisma.deal.update({ where: { id: d.id }, data: { stage: 'PERDIDO', stageAt: now, closedAt: now, lostReason: `Cliente desistiu: ${reason}`, nextAt: null } });
        }
      }
      if (lost && c.columnId !== lost.id) {
        await this.events.placeCard(c.id, lost.id, false);
        await this.prisma.boardComment.create({ data: { cardId: c.id, userId: null, authorName: 'Sistema', type: 'movido', text: `Movido de "${c.column.name}" para "${lost.name}" (projeto cancelado).` } });
      }
      if (c.clientId) await this.prisma.clientInteraction.create({ data: { clientId: c.clientId, type: 'SISTEMA', text: `Projeto cancelado (cartão #${c.number}): ${reason}`, userId } });
      await this.prisma.boardComment.create({ data: { cardId: c.id, userId, type: 'producao', text: `PROJETO CANCELADO: ${reason}${done.length ? ` (${done.join('; ')})` : ''}.` } });
      // Cópias nas filas separadas ficam onde estão, marcadas como canceladas.
      for (const q of await this.prisma.boardCard.findMany({ where: { sourceCardId: c.id } })) {
        await this.prisma.boardCard.update({ where: { id: q.id }, data: { cancelledAt: now, cancelReason: reason, labels: [...new Set([...q.labels, 'CANCELADO'])] } });
        await this.prisma.boardComment.create({ data: { cardId: q.id, userId, type: 'producao', text: `PROJETO CANCELADO: ${reason}.` } });
      }
    }
    // Avisa quem acompanha (o primeiro cartão basta para a tela oferecer o WhatsApp).
    const notify = cards.length ? await this.events.notify(cards[0].id, 'cancelado', `Projeto cancelado: "${cards[0].title}". Motivo: ${reason}`, actor) : [];
    await this.audit.log({ userId, action: 'cancelar-projeto', entity: project ? 'project' : 'boardCard', entityId: project?.id ?? cards[0].id, details: { motivo: reason, feito: done, cartoes: cards.map((c) => c.number) } });
    return { ok: true, done, notify, preview: await this.preview(t) };
  }

  /** Desfaz o cancelamento: o projeto volta a poder ir para aprovação. Lotes, estoque e agenda não voltam sozinhos. */
  async reactivate(t: Target, userId: string) {
    const { cards, project } = await this.resolve(t);
    if (!project?.cancelledAt && !cards.some((c) => c.cancelledAt)) throw new BadRequestException('Este projeto não está cancelado.');
    if (project) await this.prisma.project.update({ where: { id: project.id }, data: { cancelledAt: null, cancelReason: null, cancelledById: null } });
    for (const c of cards) {
      await this.prisma.boardCard.update({ where: { id: c.id }, data: { cancelledAt: null, cancelReason: null, labels: c.labels.filter((l) => l !== 'CANCELADO') } });
      for (const q of await this.prisma.boardCard.findMany({ where: { sourceCardId: c.id } })) {
        await this.prisma.boardCard.update({ where: { id: q.id }, data: { cancelledAt: null, cancelReason: null, labels: q.labels.filter((l) => l !== 'CANCELADO') } });
      }
      await this.prisma.boardComment.create({ data: { cardId: c.id, userId, type: 'producao', text: 'Projeto reativado (o cancelamento foi desfeito). Mova o cartão para a etapa certa e, se precisar, mande de novo para aprovação.' } });
    }
    await this.audit.log({ userId, action: 'reativar-projeto', entity: project ? 'project' : 'boardCard', entityId: project?.id ?? cards[0].id, details: {} });
    return this.preview(t);
  }
}
