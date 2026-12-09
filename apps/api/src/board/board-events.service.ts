import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';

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
  constructor(private readonly prisma: PrismaService) {}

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
    }
    return to;
  }

  /** Algo aconteceu na produção do projeto: entra no histórico dos cartões ligados (nº do Dinabox) e avisa quem acompanha. */
  async projectEvent(projectId: string, text: string, actor: { id: string; name: string } | null) {
    try {
      const p = await this.prisma.project.findUnique({ where: { id: projectId }, select: { code: true } });
      if (!p) return;
      const cards = await this.prisma.boardCard.findMany({ where: { dinaboxCode: p.code }, select: { id: true } });
      for (const c of cards) {
        await this.prisma.boardComment.create({ data: { cardId: c.id, userId: actor?.id ?? null, type: 'producao', text } });
        await this.notify(c.id, 'producao', text, actor);
      }
    } catch {
      // Aviso do quadro nunca impede a produção.
    }
  }

  async actor(userId: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true } });
    return u ?? null;
  }
}
