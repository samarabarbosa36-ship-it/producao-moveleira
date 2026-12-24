import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { DELETED_TRELLO_KEY } from './card-delete.service';

const norm = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** "Cozinha, Sala de jantar e Closet" -> cozinha | sala de jantar | closet. */
const parts = (s: string) => s.split(/[,;/+&|]|\s[-–]\s|\se\s/i).map(norm).filter(Boolean);

/** Ambientes de um cartão: o campo Ambientes e o que vem no título depois do nome do cliente. */
export function cardProjects(c: { title: string; environments: string[]; clientName: string | null }): string[] {
  const client = norm(c.clientName);
  const fromTitle = parts(c.title).filter((p) => p !== client);
  const whole = norm(c.title);
  // O projeto inteiro também conta ("Sala de TV e painel" não pode virar só pedaços).
  const rest = client && whole.startsWith(`${client} `) ? whole.slice(client.length + 1) : '';
  return [...new Set([...c.environments.flatMap((e) => [norm(e), ...parts(e)]), ...fromTitle, rest].filter(Boolean))];
}

/** Quantos ambientes em comum (0 = outro projeto). */
export function sameProject(c: Parameters<typeof cardProjects>[0], projects: string[]): number {
  const mine = new Set(cardProjects(c));
  const wanted = new Set(projects.flatMap((p) => [norm(p), ...parts(p)]).filter(Boolean));
  return [...wanted].filter((p) => mine.has(p)).length;
}

/** Junta listas escritas com vírgula sem repetir. */
export const joinText = (a: string | null, b: string | null, max = 2000) => {
  const have = new Set((a ?? '').split(',').map(norm));
  const extra = (b ?? '').split(',').map((x) => x.trim()).filter((x) => x && !have.has(norm(x)));
  return [a?.trim(), ...extra].filter(Boolean).join(', ').slice(0, max) || null;
};
export const joinEnvs = (a: string[], b: string[]) => b.reduce((out, x) => (out.some((y) => norm(y) === norm(x)) ? out : [...out, x]), a);

const SELECT = {
  id: true, number: true, title: true, environments: true, clientName: true, clientId: true, dealId: true, dinaboxCode: true,
  createdAt: true, column: { select: { name: true } }, designer: { select: { name: true } },
} satisfies Prisma.BoardCardSelect;
export type MatchCard = Prisma.BoardCardGetPayload<{ select: typeof SELECT }> & { same: boolean };

/**
 * Não deixa o mesmo projeto virar dois cartões (Michael 24/12): antes de criar, procura os cartões em andamento do mesmo
 * cliente; se algum já tem o mesmo ambiente/projeto, é ele. Também junta dois cartões que já ficaram repetidos.
 */
@Injectable()
export class BoardCardMatchService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** Cartões em andamento do cliente; o do mesmo projeto vem primeiro, com same = true. */
  async open(who: { clientId?: string | null; name?: string | null; companyId?: string | null }, projects: string[]): Promise<MatchCard[]> {
    const name = norm(who.name);
    if (!who.clientId && !name) return [];
    // O nome é conferido aqui (sem acento nem maiúscula), porque cartão antigo só tem o nome escrito.
    const cards = await this.prisma.boardCard.findMany({
      where: {
        archived: false, cancelledAt: null, sourceCardId: null, column: { done: false, lost: false, queue: false },
        ...(who.companyId ? { OR: [{ clientId: null }, { client: { companyId: who.companyId } }] } : {}),
      },
      select: SELECT, orderBy: { createdAt: 'asc' },
    });
    // Nome digitado de um cliente do cadastro vale igual a escolher na lista.
    const ids = new Set(who.clientId ? [who.clientId] : (await this.prisma.client.findMany({
      where: { archived: false, name: { equals: who.name!.trim(), mode: 'insensitive' }, ...(who.companyId ? { companyId: who.companyId } : {}) }, select: { id: true },
    })).map((c) => c.id));
    const n = (c: MatchCard | (typeof cards)[number]) => sameProject(c, projects);
    return cards
      .filter((c) => (c.clientId && ids.has(c.clientId)) || (name && (c.clientName ? norm(c.clientName) === name : norm(c.title).startsWith(`${name} `))))
      .map((c) => ({ ...c, same: n(c) > 0 }))
      .sort((a, b) => n(b) - n(a) || a.createdAt.getTime() - b.createdAt.getTime());
  }

  /** Cartão novo feito à mão: se o projeto já está no quadro, não cria outro. */
  async assertNone(who: { name?: string | null }, projects: string[]) {
    const hit = (await this.open(who, projects)).find((c) => c.same);
    if (hit) {
      throw new ConflictException({
        statusCode: 409, error: 'Cartão repetido', cardId: hit.id, number: hit.number,
        message: `Este projeto já tem cartão: #${hit.number} "${hit.title}", em "${hit.column.name}". Use esse cartão. Se for outro projeto, escreva o ambiente diferente (ex.: "Cozinha 2").`,
      });
    }
  }

  /** Outros cartões que podem ser juntados a este: os do mesmo cliente. */
  async candidates(id: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id }, select: { ...SELECT, client: { select: { companyId: true } } } });
    if (!c) throw new NotFoundException('Cartão não encontrado.');
    const list = await this.open({ clientId: c.clientId, name: c.clientName, companyId: c.client?.companyId }, cardProjects(c));
    return list.filter((x) => x.id !== id).map(({ id: cid, number, title, column, same, createdAt }) => ({ id: cid, number, title, column: column.name, same, createdAt }));
  }

  /** Junta o cartão repetido (otherId) neste (id): tudo vem para cá e o repetido some. */
  async merge(id: string, otherId: string, userId: string) {
    if (id === otherId) throw new BadRequestException('Escolha outro cartão.');
    if (!(await this.candidates(id)).some((c) => c.id === otherId)) throw new BadRequestException('Só dá para juntar cartões em andamento do mesmo cliente.');
    return this.prisma.$transaction(async (tx) => {
      const include = { checklists: { include: { items: true } }, _count: { select: { payments: true, comments: true, attachments: true } } } satisfies Prisma.BoardCardInclude;
      const keep = await tx.boardCard.findUnique({ where: { id }, include });
      const dup = await tx.boardCard.findUnique({ where: { id: otherId }, include });
      if (!keep || !dup) throw new NotFoundException('Cartão não encontrado.');
      if (keep.sourceCardId || dup.sourceCardId) throw new BadRequestException('Cartão de fila separada não pode ser juntado.');
      if (keep.cancelledAt) throw new BadRequestException('Este projeto está cancelado.');
      if (keep.dinaboxCode && dup.dinaboxCode && keep.dinaboxCode !== dup.dinaboxCode) throw new BadRequestException(`Os cartões têm números do Dinabox diferentes (${keep.dinaboxCode} e ${dup.dinaboxCode}): são projetos diferentes.`);
      if (keep._count.payments && dup._count.payments) throw new BadRequestException('Os dois cartões têm pagamentos lançados. Apague os pagamentos repetidos de um deles antes de juntar, para o valor não contar em dobro.');

      const move = { where: { cardId: otherId }, data: { cardId: id } };
      await tx.boardComment.updateMany(move);
      await tx.boardAttachment.updateMany(move);
      await tx.boardNotification.updateMany(move);
      await tx.scheduleEvent.updateMany(move);
      await tx.serviceCase.updateMany(move);
      await tx.cardPayment.updateMany(move);
      await tx.quote.updateMany(move);
      await tx.projectCancelRequest.updateMany(move);
      await tx.portalDocument.updateMany(move);
      await tx.projectCost.updateMany(move);
      await tx.boardCard.updateMany({ where: { sourceCardId: otherId }, data: { sourceCardId: id } });
      // Checklist com o mesmo nome (todo cartão nasce com os dois): vale o que já foi marcado em qualquer um.
      for (const l of dup.checklists) {
        const mine = keep.checklists.find((x) => norm(x.name) === norm(l.name));
        if (!mine) {
          await tx.boardChecklist.update({ where: { id: l.id }, data: { cardId: id } });
          continue;
        }
        for (const it of l.items) {
          const same = mine.items.find((x) => norm(x.text) === norm(it.text));
          if (!same) await tx.boardChecklistItem.update({ where: { id: it.id }, data: { checklistId: mine.id } });
          else if (it.done && !same.done) await tx.boardChecklistItem.update({ where: { id: same.id }, data: { done: true } });
        }
      }

      const data: Record<string, unknown> = {
        environments: joinEnvs(keep.environments, dup.environments),
        labels: joinEnvs(keep.labels, dup.labels),
        memberIds: [...new Set([...keep.memberIds, ...dup.memberIds])],
        materials: joinText(keep.materials, dup.materials),
        description: keep.description && dup.description && !keep.description.includes(dup.description) ? `${keep.description}\n\n${dup.description}`.slice(0, 20000) : keep.description ?? dup.description,
        priority: keep.priority === 'NORMAL' ? dup.priority : keep.priority,
      };
      // Campo vazio aqui é completado pelo repetido; campo preenchido fica como está.
      for (const k of ['clientName', 'phone', 'city', 'sellerId', 'designerId', 'handles', 'hardware', 'dinaboxCode', 'saleValue', 'paidValue', 'budgetValue', 'soldAt', 'paymentTerms', 'dueDate', 'clientId', 'dealId', 'commissionPct'] as const) {
        if (keep[k] == null && dup[k] != null) data[k] = dup[k];
      }
      if (!keep.portalToken && dup.portalToken) Object.assign(data, { portalToken: dup.portalToken, portalAt: dup.portalAt, portalOpts: dup.portalOpts ?? undefined, portalSeenAt: dup.portalSeenAt });
      if (dup.trelloId) {
        if (!keep.trelloId) Object.assign(data, { trelloId: dup.trelloId, trelloUrl: dup.trelloUrl, trelloListId: dup.trelloListId, trelloSnap: dup.trelloSnap ?? undefined });
        else {
          // A sincronização do Trello não pode trazer o repetido de volta.
          const s = await tx.appSetting.findUnique({ where: { key: DELETED_TRELLO_KEY } });
          const value = [...new Set([...(Array.isArray(s?.value) ? (s.value as string[]) : []), dup.trelloId])];
          await tx.appSetting.upsert({ where: { key: DELETED_TRELLO_KEY }, create: { key: DELETED_TRELLO_KEY, value }, update: { value } });
        }
      }
      // Primeiro some o repetido: atendimento, Trello e portal só podem estar em um cartão.
      await tx.boardCard.delete({ where: { id: otherId } });
      await tx.boardCard.update({ where: { id }, data: data as Prisma.BoardCardUncheckedUpdateInput });
      await tx.boardComment.create({ data: { cardId: id, userId, type: 'movido', text: `Cartão repetido #${dup.number} "${dup.title}" foi juntado a este.` } });
      const { checklists: _l, _count, ...old } = dup;
      await this.audit.log({ userId, action: 'juntar-cartao', entity: 'board-card', entityId: id, details: { ficou: keep.number, juntado: dup.number, ...(_count as object), cartao: JSON.parse(JSON.stringify(old)) } }, tx);
      return { ok: true, number: dup.number };
    });
  }
}
