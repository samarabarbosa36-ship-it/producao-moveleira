import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { BoardService } from './board.service';
import { BoardEventsService } from './board-events.service';
import { TrelloFilesService } from './trello-files.service';
import { dinaboxFromText, doneMonthFor, isDoneList, trelloCreatedAt, isTemplateDesc, labelsToPriority, parseTrello, TrelloBoard, TrelloSnap, trelloSnap } from './trello';

type Result = { at: string; cards: number; moved: number; updated: number; comments: number; attachments: number; checks: number; columns: number; downloaded: number; error?: string };

/**
 * Sincronização com o Trello enquanto a equipe ainda usa os dois: de tempos em tempos o sistema busca o quadro pela API
 * e traz o que mudou LÁ desde a última vez (cartões novos, troca de lista, título, descrição, prazo, etiquetas, checklist,
 * comentários e anexos). Só vai do Trello para o sistema; o que é feito no sistema não volta para o Trello.
 * Para não desfazer o que foi feito aqui, cada campo só é trazido se mudou no Trello (comparando com o que foi visto na última vez).
 */
@Injectable()
export class TrelloSyncService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly log = new Logger('TrelloSync');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly board: BoardService,
    private readonly events: BoardEventsService,
    private readonly files: TrelloFilesService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    try {
      const s = await this.prisma.trelloSettings.findUnique({ where: { id: 1 } });
      if (!s?.syncEnabled || !s.boardId) return;
      if (s.lastSyncAt && Date.now() - s.lastSyncAt.getTime() < s.syncMinutes * 60_000 - 5_000) return;
      await this.sync(null);
    } catch (e) {
      this.log.warn(`Sincronização com o Trello falhou: ${(e as Error).message}`);
    }
  }

  /** Quadros da conta do token, para escolher qual acompanhar. */
  boards() {
    return this.files.get<{ id: string; name: string; url: string; closed: boolean }[]>('/1/members/me/boards?fields=name,url,closed&filter=open');
  }

  async configure(body: { boardId?: string | null; enabled?: boolean; minutes?: number }, userId: string) {
    const { s } = await this.files.creds();
    const data: Prisma.TrelloSettingsUpdateInput = {};
    if (body.boardId !== undefined) {
      if (body.boardId) {
        const b = await this.files.get<{ id: string; name: string }>(`/1/boards/${encodeURIComponent(body.boardId)}?fields=name`);
        data.boardId = b.id;
        data.boardName = b.name;
      } else {
        data.boardId = null;
        data.boardName = null;
        data.syncEnabled = false;
      }
    }
    if (typeof body.enabled === 'boolean') data.syncEnabled = body.enabled;
    if (body.minutes !== undefined) {
      const m = Number(body.minutes);
      if (!Number.isInteger(m) || m < 2 || m > 1440) throw new BadRequestException('Intervalo: de 2 a 1440 minutos.');
      data.syncMinutes = m;
    }
    if (data.syncEnabled && !(data.boardId ?? s.boardId)) throw new BadRequestException('Escolha o quadro do Trello antes de ligar.');
    await this.prisma.trelloSettings.update({ where: { id: 1 }, data: { ...data, updatedById: userId } });
    await this.audit.log({ userId, action: 'configurar-sincronizacao-trello', entity: 'board', details: { quadro: data.boardName, ligado: data.syncEnabled, minutos: data.syncMinutes } });
    return this.files.status();
  }

  async sync(userId: string | null): Promise<Result> {
    if (this.running) throw new BadRequestException('Já está sincronizando, espere um pouco.');
    this.running = true;
    const res: Result = { at: new Date().toISOString(), cards: 0, moved: 0, updated: 0, comments: 0, attachments: 0, checks: 0, columns: 0, downloaded: 0 };
    try {
      const { s } = await this.files.creds();
      if (!s.boardId) throw new BadRequestException('Escolha o quadro do Trello.');
      const raw = await this.files.get<any>(
        `/1/boards/${s.boardId}?fields=name&lists=all&cards=visible&card_attachments=true&checklists=all&labels=all&members=all&actions=commentCard&actions_limit=1000`,
      );
      const b = parseTrello(Buffer.from(JSON.stringify(raw)));
      const imp = await this.board.importBoard(b, 'abertos');
      res.cards = imp.cards;
      res.columns = imp.columns;
      await this.update(b, res);
      try {
        const d = await this.files.downloadBatch(20, userId);
        res.downloaded = d.downloaded;
      } catch {
        /* anexos ficam para a próxima */
      }
    } catch (e) {
      res.error = (e as Error).message;
    } finally {
      this.running = false;
    }
    await this.prisma.trelloSettings.updateMany({ where: { id: 1 }, data: { lastSyncAt: new Date(), lastSync: res as unknown as Prisma.InputJsonValue } });
    if (res.cards || res.moved || res.updated || res.comments || res.attachments || res.checks || res.error) {
      await this.audit.log({ userId, action: 'sincronizar-trello', entity: 'board', details: res });
    }
    if (res.error && userId) throw new BadRequestException(res.error);
    return res;
  }

  /** Cartões que já estão no sistema: traz o que mudou no Trello. */
  private async update(b: TrelloBoard, res: Result) {
    const lists = new Map(b.lists.map((l) => [l.id, l]));
    const columns = await this.prisma.boardColumn.findMany({ where: { archived: false } });
    const colByTrello = new Map(columns.filter((c) => c.trelloId).map((c) => [c.trelloId!, c]));
    const doneCol = columns.filter((c) => c.done).sort((a, z) => a.position - z.position)[0] ?? null;
    const labelName = new Map(b.labels.map((l) => [l.id, (l.name || '').trim()]));
    const comments = new Map<string, TrelloBoard['actions']>();
    for (const a of b.actions) {
      if (a.type !== 'commentCard' || !a.data?.card?.id) continue;
      comments.set(a.data.card.id, [...(comments.get(a.data.card.id) ?? []), a]);
    }
    const ours = await this.prisma.boardCard.findMany({
      where: { trelloId: { in: b.cards.map((c) => c.id) } },
      include: { column: true, attachments: { select: { url: true, sourceUrl: true } }, checklists: { include: { items: true } } },
    });
    const byTrello = new Map(ours.map((c) => [c.trelloId!, c]));
    // Conserta cartões que já tinham ganho o mês de uma lista antiga ("Concluídos 10/2019") sendo de agora:
    // a conclusão passa a ser a hora em que entrou na coluna de concluídos.
    for (const c of ours) {
      const created = trelloCreatedAt(c.trelloId);
      if (c.completedAt && created && c.completedAt.getTime() < Date.UTC(created.getUTCFullYear(), created.getUTCMonth(), 1)) {
        const fixed = c.enteredAt && c.enteredAt > created ? c.enteredAt : created;
        await this.prisma.boardCard.update({ where: { id: c.id }, data: { completedAt: fixed } });
        c.completedAt = fixed;
      }
    }

    for (const t of b.cards) {
      if (t.closed) continue;
      const c = byTrello.get(t.id);
      if (!c) continue;
      const now = trelloSnap(t, b.checklists);
      const prev = c.trelloSnap as unknown as TrelloSnap | null;
      const data: Prisma.BoardCardUpdateInput = { trelloSnap: now as unknown as Prisma.InputJsonValue, trelloListId: t.idList };
      const changes: string[] = [];

      // Lista: só move se a lista mudou no Trello (ou, na primeira vez, se ninguém mexeu no cartão pelo sistema).
      const list = lists.get(t.idList);
      const target = list ? (isDoneList(list.name) ? doneCol : colByTrello.get(list.id) ?? null) : null;
      let moveTo = null as typeof target;
      // Fila separada (ex.: Caderno de montagem) só recebe cópia: o cartão do projeto nunca entra nela pelo Trello.
      if (target && target.id !== c.columnId && !target.queue) {
        if (c.trelloListId ? c.trelloListId !== t.idList : !(await this.prisma.boardComment.findFirst({ where: { cardId: c.id, type: 'movido', userId: { not: null } } }))) {
          moveTo = target;
        }
      }

      if (prev) {
        if (prev.name !== now.name && now.name.trim()) { data.title = now.name.trim().slice(0, 200); changes.push('título'); }
        if (prev.desc !== now.desc) {
          const d = now.desc.trim();
          data.description = d && !isTemplateDesc(d) ? d.slice(0, 20000) : null;
          if (!c.dinaboxCode) data.dinaboxCode = dinaboxFromText(d);
          changes.push('descrição');
        }
        if (prev.due !== now.due) { data.dueDate = now.due ? new Date(`${now.due}T00:00:00Z`) : null; changes.push('prazo'); }
        if (prev.idLabels.join() !== now.idLabels.join()) {
          const { priority, labels } = labelsToPriority(now.idLabels.map((id) => labelName.get(id) ?? '').filter(Boolean));
          data.priority = priority;
          data.labels = labels;
          changes.push('etiquetas');
        }
        // Checklist: item marcado/desmarcado no Trello.
        for (const cl of b.checklists.filter((x) => x.idCard === t.id)) {
          const mine = c.checklists.find((x) => x.name.trim().toLowerCase() === cl.name.trim().toLowerCase());
          for (const it of cl.checkItems) {
            const k = it.id ?? `${cl.name}|${it.name}`;
            if (prev.items[k] === it.state) continue;
            const item = mine?.items.find((x) => x.text.trim() === it.name.trim().slice(0, 500));
            if (mine && !item && prev.items[k] === undefined) {
              await this.prisma.boardChecklistItem.create({ data: { checklistId: mine.id, text: it.name.slice(0, 500), done: it.state === 'complete', position: it.pos } });
              res.checks++;
            } else if (item && item.done !== (it.state === 'complete')) {
              await this.prisma.boardChecklistItem.update({ where: { id: item.id }, data: { done: it.state === 'complete' } });
              res.checks++;
            }
          }
        }
      }
      await this.prisma.boardCard.update({ where: { id: c.id }, data });
      if (changes.length) {
        res.updated++;
        await this.prisma.boardComment.create({ data: { cardId: c.id, type: 'trello', authorName: 'Trello', text: `Alterado no Trello: ${changes.join(', ')}.` } });
      }

      if (moveTo) {
        await this.events.placeCard(c.id, moveTo.id, moveTo.done);
        if (moveTo.done && list) {
          const m = doneMonthFor(list.name, t.id);
          if (m) await this.prisma.boardCard.update({ where: { id: c.id }, data: { completedAt: m } });
        }
        const text = `Movido no Trello de "${c.column.name}" para "${moveTo.name}".`;
        await this.prisma.boardComment.create({ data: { cardId: c.id, type: 'movido', authorName: 'Trello', text } });
        await this.events.notify(c.id, 'movido', `"${c.title}": ${text}`, null);
        res.moved++;
      }

      // Comentários novos (mesmo horário = já trazido).
      for (const a of comments.get(t.id) ?? []) {
        const at = new Date(a.date);
        if (await this.prisma.boardComment.findFirst({ where: { cardId: c.id, type: 'trello', createdAt: at } })) continue;
        const text = String(a.data.text ?? '').slice(0, 20000);
        await this.prisma.boardComment.create({ data: { cardId: c.id, type: 'trello', authorName: a.memberCreator?.fullName ?? null, text, createdAt: at } });
        await this.events.notify(c.id, 'comentario', `${a.memberCreator?.fullName ?? 'Alguém'} comentou no Trello em "${c.title}": ${text.slice(0, 120)}`, null);
        res.comments++;
      }
      // Anexos novos.
      const have = new Set(c.attachments.flatMap((x) => [x.url, x.sourceUrl]).filter(Boolean));
      for (const a of t.attachments ?? []) {
        if (!a.url || have.has(a.url)) continue;
        await this.prisma.boardAttachment.create({
          data: { cardId: c.id, fileName: (a.name || a.url).slice(0, 200), url: a.url, mimeType: a.mimeType ?? null, sizeBytes: a.bytes ?? null, createdAt: a.date ? new Date(a.date) : undefined },
        });
        res.attachments++;
      }
    }
  }
}
