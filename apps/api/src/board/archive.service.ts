import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { BoardEventsService } from './board-events.service';

/** Dias que o projeto fica nos concluídos antes de ser arquivado sozinho. */
export const ARCHIVE_AFTER_DAYS = 30;

/**
 * Arquivamento automático: o projeto que está na coluna de concluídos há 30 dias (contados de quando entrou nela;
 * se saiu antes, a contagem para) sai do quadro e vai para "Projetos arquivados". Nada é apagado: só marca
 * archived/archivedAt, uma vez (quem já tem archivedAt não é arquivado de novo).
 */
@Injectable()
export class BoardArchiveService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Arquivamento');
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: BoardEventsService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    // Logo depois de ligar e depois de hora em hora.
    setTimeout(() => void this.safeRun(), 30_000).unref();
    this.timer = setInterval(() => void this.safeRun(), 3600_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async safeRun() {
    try {
      const moved = await this.events.releaseOriginals();
      if (moved) this.log.log(`${moved} cartão(ões) do projeto saíram da fila separada (fica só a cópia).`);
    } catch (e) {
      this.log.warn(`Arrumar fila separada falhou: ${(e as Error).message}`);
    }
    try {
      const n = await this.run();
      if (n) this.log.log(`${n} projeto(s) concluído(s) há mais de ${ARCHIVE_AFTER_DAYS} dias arquivado(s).`);
    } catch (e) {
      this.log.warn(`Arquivamento automático falhou: ${(e as Error).message}`);
    }
  }

  async run(now = new Date()) {
    const limit = new Date(now.getTime() - ARCHIVE_AFTER_DAYS * 86400000);
    const due = await this.prisma.boardCard.findMany({
      where: { archived: false, archivedAt: null, sourceCardId: null, column: { done: true }, completedAt: { not: null, lte: limit } },
      select: { id: true },
      take: 5000,
    });
    // Pastinha "Prontos" das filas separadas (ex.: Caderno de montagem): some depois de 30 dias também.
    const queueDone = await this.prisma.boardCard.findMany({
      where: { archived: false, archivedAt: null, sourceCardId: { not: null }, queueDoneAt: { not: null, lte: limit } },
      select: { id: true },
      take: 5000,
    });
    if (queueDone.length) {
      const qids = queueDone.map((c) => c.id);
      await this.prisma.boardCard.updateMany({ where: { id: { in: qids }, archived: false }, data: { archived: true, archivedAt: now } });
      await this.prisma.boardComment.createMany({
        data: qids.map((cardId) => ({ cardId, userId: null, authorName: 'Sistema', type: 'movido', text: `Arquivado sozinho: ${ARCHIVE_AFTER_DAYS} dias na pastinha "Prontos".` })),
      });
    }
    if (!due.length) return queueDone.length;
    const ids = due.map((c) => c.id);
    // Só os que ainda estão nas mesmas condições (evita arquivar duas vezes se rodar junto).
    const r = await this.prisma.boardCard.updateMany({ where: { id: { in: ids }, archived: false, archivedAt: null }, data: { archived: true, archivedAt: now } });
    await this.prisma.boardComment.createMany({
      data: ids.map((cardId) => ({ cardId, userId: null, authorName: 'Sistema', type: 'movido', text: `Arquivado sozinho: ${ARCHIVE_AFTER_DAYS} dias nos concluídos. Continua em "Projetos arquivados".` })),
    });
    return r.count + queueDone.length;
  }

  /** Projetos arquivados, com busca por nome, cliente, número ou data (de conclusão ou do arquivamento). */
  async list(q: { q?: string; de?: string; ate?: string; page?: string }, values: boolean) {
    const where: Prisma.BoardCardWhereInput = { archived: true, sourceCardId: null };
    const and: Prisma.BoardCardWhereInput[] = [];
    const term = (q.q ?? '').trim().slice(0, 100);
    if (term) {
      const n = Number(term.replace(/^#/, ''));
      and.push({
        OR: [
          { title: { contains: term, mode: 'insensitive' } },
          { clientName: { contains: term, mode: 'insensitive' } },
          { dinaboxCode: { contains: term } },
          { city: { contains: term, mode: 'insensitive' } },
          ...(Number.isInteger(n) && n > 0 ? [{ number: n }] : []),
        ],
      });
    }
    const d = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : null);
    const from = d(q.de);
    const to = d(q.ate);
    if (from || to) {
      const range = { ...(from ? { gte: from } : {}), ...(to ? { lt: new Date(to.getTime() + 86400000) } : {}) };
      and.push({ OR: [{ completedAt: range }, { archivedAt: range }] });
    }
    if (and.length) where.AND = and;
    const page = Math.max(1, Math.min(1000, Number(q.page) || 1));
    const [total, rows] = await Promise.all([
      this.prisma.boardCard.count({ where }),
      this.prisma.boardCard.findMany({
        where,
        orderBy: [{ archivedAt: { sort: 'desc', nulls: 'last' } }, { completedAt: { sort: 'desc', nulls: 'last' } }],
        skip: (page - 1) * 50,
        take: 50,
        select: {
          id: true, number: true, title: true, clientName: true, city: true, dinaboxCode: true, completedAt: true, archivedAt: true, cancelledAt: true,
          saleValue: true, column: { select: { name: true } }, seller: { select: { name: true } }, designer: { select: { name: true } },
          _count: { select: { attachments: true, payments: true, comments: true } },
        },
      }),
    ]);
    return {
      total, page, pages: Math.max(1, Math.ceil(total / 50)), days: ARCHIVE_AFTER_DAYS,
      rows: rows.map((r) => ({ ...r, saleValue: values && r.saleValue != null ? Number(r.saleValue) : null })),
    };
  }
}
