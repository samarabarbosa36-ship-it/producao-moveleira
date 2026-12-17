import { Controller, ForbiddenException, Get } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AuthUser, CurrentUser } from '../common/decorators';

/** De onde veio o arquivo. Cada origem só aparece para quem pode ver aquela tela. */
export type DocSource = 'quadro' | 'chamado' | 'posvenda' | 'agenda';

export interface DocItem {
  id: string;
  source: DocSource;
  fileName: string;
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: Date;
  by: string | null;
  /** Endereço para abrir/baixar pelo sistema (null = só link externo). */
  path: string | null;
  /** Link externo (anexo do Trello ainda não baixado, Google Drive...). */
  link: string | null;
  clientKey: string;
  clientName: string;
  /** Onde o arquivo está: cartão, chamado, compromisso. */
  context: string;
  /** Tela do sistema onde o arquivo foi enviado. */
  to: string;
}

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const can = (me: AuthUser, p: string) => (me.permissions as string[]).includes(p);
const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Documentos dos projetos: junta num lugar só todos os arquivos já enviados ao sistema
 * (quadro de projetos, chamados, pós-venda, fotos da agenda), separados por cliente.
 * O cliente é o do CRM quando o registro está ligado a ele; senão, o nome digitado.
 */
@Controller('documentos')
export class DocumentsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() me: AuthUser): Promise<{ items: DocItem[]; sources: DocSource[] }> {
    const sources: DocSource[] = [];
    if (can(me, 'board.view')) sources.push('quadro');
    if (can(me, 'tickets.create') || can(me, 'tickets.handle')) sources.push('chamado');
    if (can(me, 'service.view')) sources.push('posvenda');
    if (can(me, 'agenda.view')) sources.push('agenda');
    if (!sources.length) throw new ForbiddenException('Você não tem permissão para ver documentos.');

    const who = { select: { name: true } } as const;
    const client = { select: { id: true, name: true } } as const;
    const items: DocItem[] = [];
    const key = (clientId: string | null | undefined, name: string | null | undefined) =>
      clientId ? `c:${clientId}` : name?.trim() ? `n:${norm(name)}` : 'sem-cliente';
    const push = (it: Omit<DocItem, 'clientKey' | 'clientName'>, clientId: string | null | undefined, name: string | null | undefined) =>
      items.push({ ...it, clientKey: key(clientId, name), clientName: name?.trim() || 'Sem cliente' });

    if (sources.includes('quadro')) {
      const rows = await this.prisma.boardAttachment.findMany({
        where: { card: { sourceCardId: null } },
        select: {
          id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true, url: true, storagePath: true,
          createdBy: who, card: { select: { id: true, title: true, clientName: true, client } },
        },
      });
      for (const a of rows) {
        const c = a.card;
        push({
          id: a.id, source: 'quadro', fileName: a.fileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes, createdAt: a.createdAt, by: a.createdBy?.name ?? null,
          path: a.url ? null : `/board/attachments/${a.id}`, link: a.url, context: c.title, to: `/quadro?cartao=${c.id}`,
        }, c.client?.id, c.client?.name ?? c.clientName ?? c.title);
      }
    }
    if (sources.includes('chamado')) {
      const rows = await this.prisma.ticketAttachment.findMany({
        select: { id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true, createdBy: who, ticket: { select: { id: true, number: true, clientName: true, projectName: true } } },
      });
      for (const a of rows) {
        const t = a.ticket;
        push({
          id: a.id, source: 'chamado', fileName: a.fileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes, createdAt: a.createdAt, by: a.createdBy.name,
          path: `/tickets/${t.id}/attachments/${a.id}`, link: null, context: `Chamado #${String(t.number).padStart(4, '0')} · ${t.projectName}`, to: `/chamados/${t.id}`,
        }, null, t.clientName);
      }
    }
    if (sources.includes('posvenda')) {
      const rows = await this.prisma.serviceFile.findMany({
        select: {
          id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true, createdById: true,
          case: { select: { id: true, title: true, clientName: true, client, card: { select: { clientName: true, client } } } },
        },
      });
      const names = await this.userNames(rows.map((r) => r.createdById));
      for (const f of rows) {
        const c = f.case;
        const cl = c.client ?? c.card?.client;
        push({
          id: f.id, source: 'posvenda', fileName: f.fileName, mimeType: f.mimeType, sizeBytes: f.sizeBytes, createdAt: f.createdAt, by: names.get(f.createdById) ?? null,
          path: `/assistencia/${c.id}/arquivos/${f.id}`, link: null, context: `Assistência · ${c.title}`, to: `/assistencia/${c.id}`,
        }, cl?.id, cl?.name ?? c.clientName ?? c.card?.clientName);
      }
    }
    if (sources.includes('agenda')) {
      const rows = await this.prisma.scheduleFile.findMany({
        select: {
          id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true, createdBy: who,
          event: { select: { id: true, title: true, date: true, clientName: true, client, card: { select: { clientName: true, client } } } },
        },
      });
      for (const f of rows) {
        const e = f.event;
        const cl = e.client ?? e.card?.client;
        push({
          id: f.id, source: 'agenda', fileName: f.fileName, mimeType: f.mimeType, sizeBytes: f.sizeBytes, createdAt: f.createdAt, by: f.createdBy.name,
          path: `/agenda/${e.id}/fotos/${f.id}`, link: null, context: `Agenda · ${e.title}`, to: `/agenda?dia=${day(e.date)}`,
        }, cl?.id, cl?.name ?? e.clientName ?? e.card?.clientName);
      }
    }
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return { items, sources };
  }

  private async userNames(ids: string[]) {
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }
}
