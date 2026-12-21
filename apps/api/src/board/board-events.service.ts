import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { PushService } from '../common/push.service';

/** Eventos da produção que podem trazer o cartão para uma coluna sozinho. */
export const AUTO_STAGES: Record<string, string> = {
  APROVACAO: 'Enviado para a aprovação dos chefes',
  APROVADO: 'Aprovado pelos chefes',
  RECUSADO: 'Recusado pelos chefes',
  LOTE: 'Lote criado',
  CORTE: 'Corte terminado (todas as peças bipadas no Corte)',
  EMBALAGEM: 'Começou a embalagem (primeiro volume)',
  CARREGADO: 'Carregamento completo',
  ENTREGUE: 'Entrega concluída (agenda)',
  MONTADO: 'Montagem concluída sem pendência (agenda)',
};
export type AutoStage = keyof typeof AUTO_STAGES;

const PUSH_TITLE: Record<string, string> = {
  movido: '📋 Projeto mudou de etapa',
  comentario: '💬 Novo comentário',
  atribuido: '🙋 Projeto com você',
  entrega: '📅 Entrega mudou',
  anexo: '📎 Novo anexo',
  producao: '🏭 Produção',
  cancelado: '⛔ Projeto cancelado',
  cancelamento: '⛔ Cancelamento',
};

export interface Recipient {
  id: string;
  name: string;
  phone: string | null;
  role: string;
}

/**
 * Avisos do quadro de projetos: grava o aviso (sino) para vendedor, projetista e pessoas do cartão,
 * e escreve no histórico do cartão o que aconteceu na produção (aprovação, lote, carregamento).
 * Fica separado do BoardService para a aprovação, o Dinabox e a embalagem poderem avisar sem dependência circular.
 */
@Injectable()
export class BoardEventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  /** Quem acompanha o cartão: vendedor, projetista e outras pessoas. Quem fez a ação não recebe. */
  async recipients(cardId: string, actorUserId: string | null, only?: string[]): Promise<Recipient[]> {
    const card = await this.prisma.boardCard.findUnique({ where: { id: cardId }, select: { sellerId: true, designerId: true, memberIds: true } });
    if (!card) return [];
    const role = new Map<string, string>();
    for (const id of card.memberIds) role.set(id, 'no cartão');
    if (card.designerId) role.set(card.designerId, 'projetista');
    if (card.sellerId) role.set(card.sellerId, 'vendedor');
    const ids = only ?? [...role.keys()];
    const people = await this.prisma.teamMember.findMany({ where: { id: { in: ids }, active: true }, select: { id: true, name: true, phone: true, userId: true } });
    return people
      .filter((p) => !actorUserId || p.userId !== actorUserId)
      .map((p) => ({ id: p.id, name: p.name, phone: p.phone, role: role.get(p.id) ?? 'no cartão' }));
  }

  /** Grava o aviso para quem acompanha o cartão e devolve essas pessoas (a tela oferece o WhatsApp para elas). */
  async notify(cardId: string, kind: string, text: string, actor: { id: string; name: string } | null, only?: string[]) {
    const to = await this.recipients(cardId, actor?.id ?? null, only);
    if (to.length) {
      await this.prisma.boardNotification.createMany({
        data: to.map((p) => ({ memberId: p.id, cardId, kind, text: text.slice(0, 500), actorName: actor?.name ?? null })),
      });
      // Notificação no celular de quem ativou os avisos (não espera os celulares responderem).
      void this.push.toMembers(to.map((p) => p.id), {
        title: PUSH_TITLE[kind] ?? 'Aviso do quadro',
        body: actor?.name ? `${actor.name}: ${text}` : text,
        url: `/quadro?cartao=${cardId}`,
        tag: `cartao-${cardId}`,
      });
    }
    return to;
  }

  /**
   * Algo aconteceu na produção do projeto: entra no histórico dos cartões ligados (nº do Dinabox) e avisa quem acompanha.
   * Com stage, o cartão vai sozinho para a coluna marcada com esse evento — só para a frente (recusado pode voltar),
   * e nunca tira um cartão que já está nos concluídos.
   */
  async projectEvent(projectId: string, text: string, actor: { id: string; name: string } | null, stage?: AutoStage) {
    try {
      const p = await this.prisma.project.findUnique({ where: { id: projectId }, select: { code: true } });
      if (!p) return;
      const cards = await this.prisma.boardCard.findMany({ where: { dinaboxCode: p.code, archived: false, sourceCardId: null }, select: { id: true } });
      for (const c of cards) await this.cardEvent(c.id, text, actor, stage);
    } catch {
      // Aviso do quadro nunca impede a produção.
    }
  }

  /** O mesmo que projectEvent, para um cartão só (a agenda de entregas e montagens escreve direto no cartão). */
  async cardEvent(cardId: string, text: string, actor: { id: string; name: string } | null, stage?: AutoStage) {
    try {
      const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, include: { column: true } });
      if (!c || c.archived || c.sourceCardId) return;
      const target = stage
        ? await this.prisma.boardColumn.findFirst({ where: { archived: false, queue: false, autoStages: { has: stage } }, orderBy: { position: 'asc' } })
        : null;
      await this.prisma.boardComment.create({ data: { cardId: c.id, userId: actor?.id ?? null, type: 'producao', text } });
      let msg = text;
      const forward = target && target.position > c.column.position;
      if (target && target.id !== c.columnId && !c.column.done && (forward || stage === 'RECUSADO')) {
        await this.placeCard(c.id, target.id, target.done);
        if (!c.cancelledAt) await this.copyOnEnter(c.id, target.id, actor);
        await this.prisma.boardComment.create({
          data: { cardId: c.id, userId: null, authorName: 'Sistema', type: 'movido', text: `Movido sozinho de "${c.column.name}" para "${target.name}" (${AUTO_STAGES[stage!].toLowerCase()}).` },
        });
        msg = `${text} O cartão "${c.title}" foi para "${target.name}".`;
        // Quem cuida da nova etapa também fica sabendo.
        const owners = target.ownerIds;
        if (owners.length) await this.notify(c.id, 'movido', `Chegou na sua etapa "${target.name}": "${c.title}".`, actor, owners);
      }
      await this.notify(c.id, 'producao', msg, actor);
      if (stage && !c.cancelledAt) {
        const queues = await this.prisma.boardColumn.findMany({ where: { archived: false, queue: true, autoStages: { has: stage } } });
        for (const q of queues) await this.copyToQueue(c.id, q.id, actor, `${AUTO_STAGES[stage].toLowerCase()}`);
      }
    } catch {
      // Aviso do quadro nunca impede a produção.
    }
  }

  /**
   * Cria a cópia do cartão na fila separada (ex.: Caderno de montagem), uma vez só por fila.
   * A cópia leva os dados do projeto (sem valores) e os responsáveis da fila; o original segue o fluxo normal.
   */
  async copyToQueue(cardId: string, queueId: string, actor: { id: string; name: string } | null, why: string) {
    const [c, q] = await Promise.all([
      this.prisma.boardCard.findUnique({
        where: { id: cardId },
        include: {
          checklists: { orderBy: { position: 'asc' }, include: { items: { orderBy: { position: 'asc' } } } },
          attachments: { orderBy: { createdAt: 'asc' } },
        },
      }),
      this.prisma.boardColumn.findUnique({ where: { id: queueId } }),
    ]);
    if (!c || !q || !q.queue || q.archived || c.sourceCardId) return null;
    const existing = await this.prisma.boardCard.findFirst({ where: { sourceCardId: c.id, columnId: q.id } });
    if (existing) return existing;
    const last = await this.prisma.boardCard.findFirst({ where: { columnId: q.id }, orderBy: { position: 'desc' } });
    const copy = await this.prisma.boardCard.create({
      data: {
        columnId: q.id, position: (last?.position ?? 0) + 1024, sourceCardId: c.id,
        title: c.title, clientName: c.clientName, phone: c.phone, city: c.city, environments: c.environments,
        sellerId: c.sellerId, designerId: c.designerId, memberIds: [...new Set([...c.memberIds, ...q.ownerIds])],
        materials: c.materials, handles: c.handles, hardware: c.hardware, description: c.description,
        dinaboxCode: c.dinaboxCode, dueDate: c.dueDate, priority: c.priority, labels: c.labels,
        budgetValue: c.budgetValue, clientId: c.clientId,
        comments: { create: { userId: null, authorName: 'Sistema', type: 'movido', text: `Cópia do cartão #${c.number} criada em "${q.name}" (${why}).` } },
        // Cópia igual ao cartão do projeto: checklists e anexos também (o arquivo é o mesmo, não duplica no disco).
        checklists: {
          create: c.checklists.map((l) => ({ name: l.name, position: l.position, items: { create: l.items.map((i) => ({ text: i.text, done: i.done, position: i.position })) } })),
        },
        attachments: {
          create: c.attachments.map((a) => ({
            fileName: a.fileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes, content: a.content, storagePath: a.storagePath, url: a.url,
            sourceUrl: a.sourceUrl, fetchError: a.fetchError, createdById: a.createdById, createdAt: a.createdAt,
          })),
        },
      },
    });
    await this.prisma.boardComment.create({ data: { cardId: c.id, userId: null, authorName: 'Sistema', type: 'movido', text: `Entrou na fila "${q.name}" (cartão #${copy.number}).` } });
    if (q.ownerIds.length) await this.notify(copy.id, 'movido', `Chegou na sua fila "${q.name}": "${c.title}".`, actor, q.ownerIds);
    return copy;
  }

  /** O cartão do projeto entrou nesta coluna: cria a cópia nas filas ligadas a ela (ex.: Fila de corte -> Caderno de montagem). */
  async copyOnEnter(cardId: string, columnId: string, actor: { id: string; name: string } | null) {
    const queues = await this.prisma.boardColumn.findMany({ where: { archived: false, queue: true, queueFromColumnId: columnId } });
    if (!queues.length) return;
    const col = await this.prisma.boardColumn.findUnique({ where: { id: columnId }, select: { name: true } });
    for (const q of queues) await this.copyToQueue(cardId, q.id, actor, `entrou em "${col?.name ?? 'outra coluna'}"`);
  }

  /**
   * Fila ligada a uma coluna (ex.: Caderno de montagem <- Fila de corte) só tem cópias: o cartão do projeto que estiver nela
   * (veio do Trello ou de antes da mudança) vai para a próxima coluna do fluxo e deixa a cópia na fila.
   */
  async releaseOriginals() {
    const queues = await this.prisma.boardColumn.findMany({ where: { archived: false, queue: true, queueFromColumnId: { not: null } } });
    let n = 0;
    for (const q of queues) {
      const cards = await this.prisma.boardCard.findMany({ where: { columnId: q.id, sourceCardId: null, archived: false }, orderBy: { position: 'asc' } });
      if (!cards.length) continue;
      const next =
        (await this.prisma.boardColumn.findFirst({ where: { archived: false, queue: false, lost: false, position: { gt: q.position } }, orderBy: { position: 'asc' } })) ??
        (await this.prisma.boardColumn.findUnique({ where: { id: q.queueFromColumnId! } }));
      if (!next || next.archived || next.queue) continue;
      for (const c of cards) {
        await this.placeCard(c.id, next.id, next.done);
        await this.prisma.boardComment.create({
          data: { cardId: c.id, userId: null, authorName: 'Sistema', type: 'movido', text: `Movido sozinho de "${q.name}" para "${next.name}": "${q.name}" agora só tem a cópia do cartão.` },
        });
        if (!c.cancelledAt) await this.copyToQueue(c.id, q.id, null, `o cartão do projeto estava em "${q.name}"`);
        n++;
      }
    }
    return n;
  }

  /** Coloca o cartão no fim da coluna, marcando quando entrou (e a conclusão, se for coluna de concluídos). */
  async placeCard(cardId: string, columnId: string, done: boolean) {
    const last = await this.prisma.boardCard.findFirst({ where: { columnId, id: { not: cardId } }, orderBy: { position: 'desc' } });
    const card = await this.prisma.boardCard.findUnique({ where: { id: cardId }, select: { soldAt: true } });
    const column = await this.prisma.boardColumn.findUnique({ where: { id: columnId } });
    const sold = column && (await this.soldNow(card?.soldAt ?? null, column));
    await this.prisma.boardCard.update({
      where: { id: cardId },
      data: { columnId, position: (last?.position ?? 0) + 1024, enteredAt: new Date(), completedAt: done ? new Date() : null, ...(sold ? { soldAt: new Date() } : {}) },
    });
    await this.syncDeal(cardId);
  }

  /** Cartão que veio de um atendimento do CRM: venda fechada = atendimento ganho; coluna de perdidos = atendimento perdido. */
  async syncDeal(cardId: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, select: { dealId: true, soldAt: true, number: true, column: { select: { name: true, lost: true } } } });
    if (!c?.dealId) return;
    const d = await this.prisma.deal.findUnique({ where: { id: c.dealId } });
    if (!d) return;
    let stage: string | null = null;
    let reason: string | null = null;
    if (c.column.lost && d.stage !== 'PERDIDO') { stage = 'PERDIDO'; reason = `Cartão #${c.number} foi para "${c.column.name}"`; }
    else if (!c.column.lost && c.soldAt && d.stage !== 'GANHO') stage = 'GANHO';
    if (!stage) return;
    await this.prisma.deal.update({ where: { id: d.id }, data: { stage, stageAt: new Date(), closedAt: new Date(), lostReason: reason, nextAt: null } });
    await this.prisma.clientInteraction.create({
      data: { clientId: d.clientId, dealId: d.id, type: 'SISTEMA', text: stage === 'GANHO' ? `Venda fechada: cartão #${c.number} entrou em "${c.column.name}".` : `Atendimento perdido: ${reason}.` },
    });
  }

  /** O cartão entrando nesta coluna fecha a venda agora? (Coluna de venda ou depois dela, ainda sem data da venda.) */
  async soldNow(soldAt: Date | null, column: { position: number; lost: boolean; done: boolean }) {
    if (soldAt || column.lost) return false;
    const sale = await this.prisma.boardColumn.findFirst({ where: { archived: false, sale: true }, orderBy: { position: 'asc' } });
    return sale ? column.position >= sale.position : false;
  }

  async actor(userId: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true } });
    return u ?? null;
  }
}
