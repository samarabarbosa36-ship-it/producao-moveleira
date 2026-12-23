import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { closeLotOffcuts } from '../offcuts/reservations';
import { LotStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { BoardEventsService } from '../board/board-events.service';
import { effectivePermissions } from '../common/permissions';

/** Etiqueta do cartão enquanto o pedido de cancelamento espera um chefe. */
export const PENDING_LABEL = 'AGUARDANDO CANCELAMENTO';
const SELF_KEY = 'cancel.selfApprove';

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
    const request = await this.pendingFor(cards.map((c) => c.id), project?.id ?? null);
    return {
      request: request ? this.shapeRequest(request) : null,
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

  /** Cancela de verdade. Só é chamado na aprovação do pedido (decide). */
  private async execute(t: Target, b: { reason?: string; returnStock?: boolean }, userId: string) {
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
        const r = await this.prisma.$transaction(async (tx) => {
          const upd = await tx.lot.updateMany({ where: { id: l.id, status: l.status }, data: { status: 'CANCELADO' } });
          if (upd.count) {
            const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, name: true } });
            await closeLotOffcuts(tx, l, 'CANCELADO', user);
          }
          return upd;
        });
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

  // ---------- Pedido de cancelamento (dupla confirmação) ----------

  private pendingFor(cardIds: string[], projectId: string | null) {
    return this.prisma.projectCancelRequest.findFirst({
      where: { status: 'PENDENTE', OR: [{ cardId: { in: cardIds } }, ...(projectId ? [{ projectId }] : [])] },
      include: reqInclude,
      orderBy: { requestedAt: 'desc' },
    });
  }

  private shapeRequest(r: ReqRow) {
    return {
      id: r.id, status: r.status, reason: r.reason, returnStock: r.returnStock, requestedAt: r.requestedAt, decidedAt: r.decidedAt, decisionNote: r.decisionNote,
      requestedBy: r.requestedBy, decidedBy: r.decidedBy, result: r.result,
      card: r.card ? { id: r.card.id, number: r.card.number, title: r.card.title, column: r.card.column.name } : null,
      project: r.project ? { id: r.project.id, code: r.project.code, name: r.project.name } : null,
    };
  }

  async selfApprove() {
    const s = await this.prisma.appSetting.findUnique({ where: { key: SELF_KEY } });
    return s?.value === true;
  }

  async setSelfApprove(on: boolean, userId: string) {
    await this.prisma.appSetting.upsert({ where: { key: SELF_KEY }, create: { key: SELF_KEY, value: on }, update: { value: on } });
    await this.audit.log({ userId, action: 'cancelamento-regra', entity: 'setting', entityId: SELF_KEY, details: { quemPediuPodeAprovar: on } });
    return { selfApprove: on };
  }

  /** Pessoas da equipe (com login) que podem aprovar: têm a permissão projects.cancel. */
  private async approverMembers(exceptUserId?: string) {
    const users = await this.prisma.user.findMany({ where: { active: true }, select: { id: true, role: true, extraPermissions: true, revokedPermissions: true } });
    const ok = users.filter((u) => u.id !== exceptUserId && effectivePermissions(u).includes('projects.cancel')).map((u) => u.id);
    const members = await this.prisma.teamMember.findMany({ where: { userId: { in: ok }, active: true }, select: { id: true } });
    return members.map((m) => m.id);
  }

  private async setPendingLabel(cardIds: string[], on: boolean) {
    for (const id of cardIds) {
      const c = await this.prisma.boardCard.findUnique({ where: { id }, select: { labels: true } });
      if (!c) continue;
      const labels = on ? [...new Set([...c.labels, PENDING_LABEL])] : c.labels.filter((l) => l !== PENDING_LABEL);
      if (labels.length !== c.labels.length) await this.prisma.boardCard.update({ where: { id }, data: { labels } });
    }
  }

  /** Passo 1: qualquer pessoa com projects.cancel.request pede, com o motivo. O projeto continua no quadro. */
  async request(t: Target, b: { reason?: string; returnStock?: boolean }, userId: string) {
    const reason = String(b?.reason ?? '').trim().slice(0, 500);
    if (!reason) throw new BadRequestException('Escreva o motivo do cancelamento.');
    const { cards, project } = await this.resolve(t);
    if (project?.cancelledAt || cards.some((c) => c.cancelledAt)) throw new BadRequestException('Este projeto já está cancelado.');
    if (await this.pendingFor(cards.map((c) => c.id), project?.id ?? null)) throw new BadRequestException('Já existe um pedido de cancelamento aguardando aprovação para este projeto.');
    const r = await this.prisma.projectCancelRequest.create({
      data: { cardId: cards[0]?.id ?? null, projectId: project?.id ?? null, reason, returnStock: b?.returnStock !== false, requestedById: userId },
      include: reqInclude,
    });
    await this.setPendingLabel(cards.map((c) => c.id), true);
    const actor = await this.events.actor(userId);
    for (const c of cards) {
      await this.prisma.boardComment.create({ data: { cardId: c.id, userId, type: 'producao', text: `PEDIDO DE CANCELAMENTO enviado para aprovação dos chefes. Motivo: ${reason}` } });
    }
    const approvers = await this.approverMembers(userId);
    const notify = cards.length && approvers.length
      ? await this.events.notify(cards[0].id, 'cancelamento', `Pedido de cancelamento para aprovar: "${cards[0].title}". Motivo: ${reason}`, actor, approvers)
      : [];
    await this.audit.log({ userId, action: 'pedir-cancelamento', entity: 'cancel-request', entityId: r.id, details: { motivo: reason, cartoes: cards.map((c) => c.number), projeto: project?.code ?? null } });
    return { request: this.shapeRequest(r), notify, notifyText: `Pedido de cancelamento para aprovar no sistema: "${cards[0]?.title ?? project?.name}". Motivo: ${reason}` };
  }

  /** Passo 2: um chefe (projects.cancel) aprova (aí sim cancela) ou rejeita. Quem pediu não aprova o próprio pedido, salvo regra ligada. */
  async decide(id: string, approve: boolean, note: string | undefined, userId: string) {
    const r = await this.prisma.projectCancelRequest.findUnique({ where: { id }, include: reqInclude });
    if (!r) throw new NotFoundException('Pedido de cancelamento não encontrado.');
    if (r.status !== 'PENDENTE') throw new BadRequestException('Este pedido já foi decidido.');
    if (r.requestedById === userId && !(await this.selfApprove())) {
      throw new ForbiddenException('Quem pediu o cancelamento não pode aprovar ou rejeitar o próprio pedido. Peça para outro chefe.');
    }
    const decisionNote = note ? String(note).trim().slice(0, 500) || null : null;
    if (!approve && !decisionNote) throw new BadRequestException('Escreva por que o cancelamento foi rejeitado.');
    const target: Target = { cardId: r.cardId, projectId: r.projectId };
    // Marca como decidido antes (se dois chefes clicarem juntos, só um passa).
    const lock = await this.prisma.projectCancelRequest.updateMany({
      where: { id, status: 'PENDENTE' },
      data: { status: approve ? 'APROVADO' : 'REJEITADO', decidedById: userId, decidedAt: new Date(), decisionNote },
    });
    if (!lock.count) throw new BadRequestException('Este pedido já foi decidido.');
    const { cards } = await this.resolve(target).catch(() => ({ cards: [] as any[] }));
    await this.setPendingLabel(cards.map((c: any) => c.id), false);
    const actor = await this.events.actor(userId);
    if (approve) {
      try {
        const res = await this.execute(target, { reason: r.reason, returnStock: r.returnStock }, userId);
        await this.prisma.projectCancelRequest.update({ where: { id }, data: { result: res.done } });
        await this.audit.log({ userId, action: 'aprovar-cancelamento', entity: 'cancel-request', entityId: id, details: { pediuPor: r.requestedBy.name, feito: res.done } });
        return { ...res, request: this.shapeRequest((await this.prisma.projectCancelRequest.findUnique({ where: { id }, include: reqInclude }))!) };
      } catch (e) {
        // Não cancelou: o pedido volta a aguardar.
        await this.prisma.projectCancelRequest.update({ where: { id }, data: { status: 'PENDENTE', decidedById: null, decidedAt: null, decisionNote: null } });
        await this.setPendingLabel(cards.map((c: any) => c.id), true);
        throw e;
      }
    }
    for (const c of cards) {
      await this.prisma.boardComment.create({ data: { cardId: c.id, userId, type: 'producao', text: `Pedido de cancelamento REJEITADO por ${actor?.name ?? 'chefe'}: ${decisionNote}. O projeto segue normal.` } });
    }
    const req = await this.prisma.teamMember.findFirst({ where: { userId: r.requestedById }, select: { id: true } });
    const notify = cards.length && req ? await this.events.notify(cards[0].id, 'cancelamento', `Seu pedido de cancelamento de "${cards[0].title}" foi rejeitado: ${decisionNote}`, actor, [req.id]) : [];
    await this.audit.log({ userId, action: 'rejeitar-cancelamento', entity: 'cancel-request', entityId: id, details: { pediuPor: r.requestedBy.name, motivo: decisionNote } });
    return { ok: true, done: [], notify, request: this.shapeRequest((await this.prisma.projectCancelRequest.findUnique({ where: { id }, include: reqInclude }))!) };
  }

  /** Quem pediu (ou um chefe) retira o pedido enquanto ainda aguarda. */
  async withdraw(id: string, userId: string, canApprove: boolean) {
    const r = await this.prisma.projectCancelRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Pedido de cancelamento não encontrado.');
    if (r.status !== 'PENDENTE') throw new BadRequestException('Este pedido já foi decidido.');
    if (r.requestedById !== userId && !canApprove) throw new ForbiddenException('Só quem pediu ou um chefe pode retirar o pedido.');
    await this.prisma.projectCancelRequest.update({ where: { id }, data: { status: 'RETIRADO', decidedById: userId, decidedAt: new Date() } });
    const { cards } = await this.resolve({ cardId: r.cardId, projectId: r.projectId }).catch(() => ({ cards: [] as any[] }));
    await this.setPendingLabel(cards.map((c: any) => c.id), false);
    for (const c of cards) await this.prisma.boardComment.create({ data: { cardId: c.id, userId, type: 'producao', text: 'Pedido de cancelamento retirado. O projeto segue normal.' } });
    await this.audit.log({ userId, action: 'retirar-cancelamento', entity: 'cancel-request', entityId: id, details: {} });
    return { ok: true };
  }

  /** Tela "Cancelamentos": aguardando aprovação e o histórico. */
  async list(status?: string) {
    const where = status && ['PENDENTE', 'APROVADO', 'REJEITADO', 'RETIRADO'].includes(status) ? { status } : {};
    const rows = await this.prisma.projectCancelRequest.findMany({ where, include: reqInclude, orderBy: { requestedAt: 'desc' }, take: 200 });
    return { rows: rows.map((r) => this.shapeRequest(r)), selfApprove: await this.selfApprove(), pending: await this.prisma.projectCancelRequest.count({ where: { status: 'PENDENTE' } }) };
  }

  async pendingCount() {
    return { pending: await this.prisma.projectCancelRequest.count({ where: { status: 'PENDENTE' } }) };
  }
}

const reqInclude = {
  requestedBy: { select: { id: true, name: true } },
  decidedBy: { select: { id: true, name: true } },
  card: { select: { id: true, number: true, title: true, column: { select: { name: true } } } },
  project: { select: { id: true, code: true, name: true } },
} as const;
type ReqRow = Prisma.ProjectCancelRequestGetPayload<{ include: typeof reqInclude }>;
