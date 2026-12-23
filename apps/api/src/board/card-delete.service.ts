import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { removeStored } from '../common/file-storage';

/** Cartões do Trello excluídos aqui: a sincronização não traz de volta. */
export const DELETED_TRELLO_KEY = 'board.deletedTrello';
const MAX_TRIES = 5;
const LOCK_MS = 15 * 60 * 1000;

/**
 * Exclui um cartão do quadro de vez (Michael 23/12: "apagar um cartão, mas precisa de senha do administrador").
 * A senha é a de login de um administrador (a do botão APROVAR não serve: outras pessoas sabem). Quem está usando o
 * sistema pode ser outra pessoa: o administrador digita a senha dele na hora e fica registrado quem pediu e quem liberou.
 * O projeto do Dinabox, os lotes, a agenda, o cliente e os orçamentos continuam, só perdem a ligação.
 */
@Injectable()
export class BoardCardDeleteService {
  private tries = new Map<string, { n: number; until: number }>();

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** O que some junto, para a tela mostrar antes de confirmar. */
  async preview(id: string) {
    const c = await this.prisma.boardCard.findUnique({
      where: { id },
      select: {
        number: true, title: true, sourceCardId: true,
        _count: { select: { comments: true, attachments: true, payments: true, costs: true, portalDocs: true, queueCopies: true } },
        payments: { where: { receivedAt: { not: null } }, select: { id: true } },
        portalDocs: { where: { signedAt: { not: null } }, select: { id: true } },
      },
    });
    if (!c) throw new NotFoundException('Cartão não encontrado.');
    const n = c._count;
    return {
      number: c.number, title: c.title, isCopy: !!c.sourceCardId, comments: n.comments, attachments: n.attachments, payments: n.payments,
      received: c.payments.length, costs: n.costs, documents: n.portalDocs, signed: c.portalDocs.length, copies: n.queueCopies,
    };
  }

  /** Confere a senha com a dos administradores ativos e devolve quem liberou. */
  private async checkAdmin(password: unknown, userId: string, cardId: string) {
    const t = this.tries.get(userId);
    if (t && t.n >= MAX_TRIES && t.until > Date.now()) {
      throw new HttpException(`Senha errada ${MAX_TRIES} vezes. Tente de novo em ${Math.ceil((t.until - Date.now()) / 60000)} min.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const p = typeof password === 'string' ? password : '';
    if (!p) throw new BadRequestException('Digite a senha do administrador.');
    // Conta a tentativa antes de conferir: pedidos ao mesmo tempo não passam do limite.
    const cur = t && t.until > Date.now() ? t : { n: 0, until: 0 };
    this.tries.set(userId, { n: cur.n + 1, until: Date.now() + LOCK_MS });
    // Senha provisória (criada por outra pessoa) não vale.
    const admins = await this.prisma.user.findMany({ where: { role: 'ADMIN', active: true, mustChangePassword: false }, select: { id: true, name: true, passwordHash: true } });
    for (const a of admins) {
      if (await bcrypt.compare(p, a.passwordHash)) {
        this.tries.delete(userId);
        return a;
      }
    }
    await this.audit.log({ userId, action: 'excluir-cartao-senha-errada', entity: 'board-card', entityId: cardId, details: {} });
    throw new ForbiddenException('Senha errada. Precisa ser a senha de login de um administrador.');
  }

  async remove(id: string, b: { password: unknown; reason?: string | null }, userId: string) {
    const reason = b.reason?.trim();
    if (!reason || reason.length < 3) throw new BadRequestException('Escreva o motivo da exclusão.');
    const info = await this.preview(id);
    const admin = await this.checkAdmin(b.password, userId, id);

    const files = await this.prisma.$transaction(async (tx) => {
      const cards = await tx.boardCard.findMany({ where: { OR: [{ id }, { sourceCardId: id }] }, select: { id: true, trelloId: true, clientName: true, dinaboxCode: true } });
      const ids = cards.map((c) => c.id);
      const stored = [
        ...(await tx.boardAttachment.findMany({ where: { cardId: { in: ids }, storagePath: { not: null } }, select: { storagePath: true } })),
        ...(await tx.portalDocument.findMany({ where: { cardId: { in: ids } }, select: { storagePath: true } })),
      ].map((f) => f.storagePath!);
      const trello = cards.map((c) => c.trelloId).filter((x): x is string => !!x);
      if (trello.length) {
        const s = await tx.appSetting.findUnique({ where: { key: DELETED_TRELLO_KEY } });
        const value = [...new Set([...(Array.isArray(s?.value) ? (s.value as string[]) : []), ...trello])];
        await tx.appSetting.upsert({ where: { key: DELETED_TRELLO_KEY }, create: { key: DELETED_TRELLO_KEY, value }, update: { value } });
      }
      const main = cards.find((c) => c.id === id);
      // Pedido de cancelamento em aberto deste cartão perde o sentido.
      await tx.projectCancelRequest.updateMany({
        where: { cardId: { in: ids }, status: 'PENDENTE' },
        data: { status: 'RETIRADO', decidedById: userId, decidedAt: new Date(), decisionNote: `Cartão excluído: ${reason}` },
      });
      // Conversa, checklists, anexos, pagamentos, custos, documentos do portal e cópias de fila vão junto (cascade).
      await tx.boardCard.delete({ where: { id } });
      await this.audit.log({
        userId, action: 'excluir-cartao', entity: 'board-card', entityId: id,
        details: { ...info, cliente: main?.clientName ?? null, dinabox: main?.dinaboxCode ?? null, motivo: reason, liberadoPor: admin.name, liberadoPorId: admin.id },
      }, tx);
      return [...new Set(stored)];
    });
    // Só apaga do disco o arquivo que nenhum outro cartão usa.
    for (const f of files) {
      if (!(await this.prisma.boardAttachment.count({ where: { storagePath: f } })) && !(await this.prisma.portalDocument.count({ where: { storagePath: f } }))) await removeStored(f);
    }
    return { ok: true, number: info.number };
  }
}
