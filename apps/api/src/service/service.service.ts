import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { BoardEventsService } from '../board/board-events.service';

/** Tipos de chamado de assistência. */
export const TYPES: Record<string, string> = {
  AJUSTE: 'Ajuste / regulagem',
  PECA_FALTANDO: 'Peça faltando',
  PECA_DANIFICADA: 'Peça danificada',
  DEFEITO: 'Defeito (ferragem, material)',
  POS_VENDA: 'Visita pós-venda',
  OUTRO: 'Outro',
};
export const STATUSES: Record<string, string> = {
  ABERTO: 'Aberto',
  AGENDADO: 'Visita agendada',
  AGUARDANDO_PECA: 'Aguardando peça da fábrica',
  RESOLVIDO: 'Resolvido',
  CANCELADO: 'Cancelado',
};
export const OPEN = ['ABERTO', 'AGENDADO', 'AGUARDANDO_PECA'];
export const SOURCES = ['WhatsApp', 'Ligação', 'Montador', 'Visita', 'Vendedor', 'Outro'];
/** Até quantos dias depois da montagem / conclusão o cartão aparece em "Pós-venda a fazer". */
const POS_VENDA_DAYS = 180;

const MAX_FILE = 25 * 1024 * 1024;
const INLINE = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const kindOf = (mime: string) => (mime.startsWith('image/') ? 'FOTO' : mime.startsWith('audio/') || mime === 'video/webm' ? 'AUDIO' : 'ARQUIVO');
const fileName = (f: Express.Multer.File) => (Buffer.from(f.originalname, 'latin1').toString('utf8') || 'arquivo').replace(/[\r\n"\\/]/g, '_').slice(0, 200);

const txt = (v: unknown, max: number) => {
  if (v === undefined) return undefined;
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};
function phone(v: unknown) {
  if (v === undefined) return undefined;
  const d = String(v ?? '').replace(/\D/g, '');
  if (!d) return null;
  const full = d.length <= 11 ? `55${d}` : d;
  if (full.length < 12 || full.length > 13) throw new BadRequestException('Telefone inválido: use DDD + número, ex.: 38 99999-9999.');
  return full;
}

const listInclude = {
  card: { select: { id: true, number: true, title: true } },
  client: { select: { id: true, number: true, name: true } },
  responsible: { select: { id: true, name: true, phone: true } },
  events: { where: { status: { not: 'CANCELADO' } }, select: { id: true, kind: true, status: true, date: true, endDate: true, time: true }, orderBy: { date: 'asc' as const } },
  _count: { select: { files: true, notes: true } },
} satisfies Prisma.ServiceCaseInclude;

@Injectable()
export class ServiceCaseService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly events: BoardEventsService) {}

  async meta(userId: string) {
    const team = await this.prisma.teamMember.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, functions: true, phone: true } });
    const me = await this.prisma.teamMember.findUnique({ where: { userId } });
    return { types: TYPES, statuses: STATUSES, open: OPEN, sources: SOURCES, team, meMemberId: me?.id ?? null };
  }

  async list(q: { status?: string; tipo?: string; q?: string; responsavel?: string }) {
    const where: Prisma.ServiceCaseWhereInput = {
      ...(q.status === 'abertos' || !q.status ? { status: { in: OPEN } } : q.status === 'todos' ? {} : STATUSES[q.status] ? { status: q.status } : {}),
      ...(q.tipo && TYPES[q.tipo] ? { type: q.tipo } : {}),
      ...(q.responsavel ? { responsibleId: q.responsavel } : {}),
    };
    const s = q.q?.trim();
    if (s) {
      const n = Number(s.replace('#', ''));
      where.OR = [
        { title: { contains: s, mode: 'insensitive' } },
        { clientName: { contains: s, mode: 'insensitive' } },
        { city: { contains: s, mode: 'insensitive' } },
        ...(Number.isInteger(n) && n > 0 ? [{ number: n }] : []),
      ];
    }
    const rows = await this.prisma.serviceCase.findMany({ where, include: listInclude, orderBy: [{ createdAt: 'desc' }], take: 500 });
    const counts = await this.prisma.serviceCase.groupBy({ by: ['status'], _count: true });
    return { rows, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) };
  }

  async openCount() {
    return { open: await this.prisma.serviceCase.count({ where: { status: { in: ['ABERTO', 'AGUARDANDO_PECA'] } } }) };
  }

  async get(id: string) {
    const c = await this.prisma.serviceCase.findUnique({
      where: { id },
      include: {
        ...listInclude,
        card: { select: { id: true, number: true, title: true, dinaboxCode: true, completedAt: true, column: { select: { name: true } } } },
        project: { select: { id: true, code: true, name: true } },
        notes: { orderBy: { createdAt: 'desc' } },
        files: { select: { id: true, kind: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true, createdById: true }, orderBy: { createdAt: 'asc' } },
        damages: { select: { id: true, quantity: true, reason: true, status: true, piece: { select: { externalId: true, name: true, lengthMm: true, widthMm: true, thicknessMm: true, materialRaw: true, moduleCode: true } }, lot: { select: { code: true } }, replacementLot: { select: { id: true, code: true, status: true } } } },
      },
    });
    if (!c) throw new NotFoundException('Chamado não encontrado.');
    // Quando foi montado (para saber se ainda está na garantia): montagem concluída na agenda ou cartão concluído.
    const mont = c.cardId
      ? await this.prisma.scheduleEvent.findFirst({ where: { cardId: c.cardId, kind: 'MONTAGEM', status: { in: ['CONCLUIDO', 'PENDENCIA'] } }, orderBy: { doneAt: 'desc' }, select: { doneAt: true } })
      : null;
    const userIds = [...new Set([...c.notes.map((n) => n.userId), ...c.files.map((f) => f.createdById)].filter(Boolean))] as string[];
    const users = new Map((await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return {
      ...c,
      notes: c.notes.map((n) => ({ ...n, author: n.userId ? users.get(n.userId) ?? '?' : n.authorName ?? 'Sistema' })),
      files: c.files.map((f) => ({ ...f, createdBy: { id: f.createdById, name: users.get(f.createdById) ?? '?' } })),
      assembledAt: mont?.doneAt ?? c.card?.completedAt ?? null,
    };
  }

  forCard(cardId: string) {
    return this.prisma.serviceCase.findMany({ where: { cardId }, include: listInclude, orderBy: { createdAt: 'desc' } });
  }
  forClient(clientId: string) {
    return this.prisma.serviceCase.findMany({ where: { clientId }, include: listInclude, orderBy: { createdAt: 'desc' } });
  }

  /** Busca para abrir chamado: cartões do quadro (título, cliente, nº) e clientes do CRM. */
  async search(q: string) {
    const s = q.trim();
    if (s.length < 2) return { cards: [], clients: [] };
    const n = Number(s.replace('#', ''));
    const cards = await this.prisma.boardCard.findMany({
      where: { sourceCardId: null, OR: [{ title: { contains: s, mode: 'insensitive' } }, { clientName: { contains: s, mode: 'insensitive' } }, ...(Number.isInteger(n) && n > 0 ? [{ number: n }] : [])] },
      select: { id: true, number: true, title: true, clientName: true, city: true, completedAt: true, archived: true, column: { select: { name: true } } },
      orderBy: { updatedAt: 'desc' }, take: 10,
    });
    const clients = await this.prisma.client.findMany({
      where: { archived: false, OR: [{ name: { contains: s, mode: 'insensitive' } }, { phone: { contains: s.replace(/\D/g, '') || '#' } }] },
      select: { id: true, number: true, name: true, phone: true, city: true }, orderBy: { name: 'asc' }, take: 8,
    });
    return { cards, clients };
  }

  private async note(caseId: string, text: string, userId: string | null, type = 'sistema') {
    await this.prisma.serviceNote.create({ data: { caseId, text: text.slice(0, 2000), userId, type, authorName: userId ? null : 'Sistema' } });
  }

  /** Escreve no histórico do cartão (avisa quem acompanha) e no do cliente. */
  private async echo(c: { cardId: string | null; clientId: string | null }, text: string, userId: string | null) {
    if (c.cardId) await this.events.cardEvent(c.cardId, text, userId ? await this.events.actor(userId) : null);
    if (c.clientId) await this.prisma.clientInteraction.create({ data: { clientId: c.clientId, type: 'SISTEMA', text, userId } });
  }

  async create(b: any, userId: string) {
    const type = String(b?.type ?? '');
    if (!TYPES[type]) throw new BadRequestException('Escolha o tipo do chamado.');
    const card = b?.cardId
      ? await this.prisma.boardCard.findUnique({ where: { id: String(b.cardId) }, select: { id: true, title: true, clientName: true, phone: true, city: true, clientId: true, dinaboxCode: true, sellerId: true } })
      : null;
    if (b?.cardId && !card) throw new BadRequestException('Cartão não encontrado.');
    const clientId = b?.clientId ? String(b.clientId) : card?.clientId ?? null;
    const client = clientId ? await this.prisma.client.findUnique({ where: { id: clientId } }) : null;
    if (clientId && !client) throw new BadRequestException('Cliente não encontrado.');
    const project = card?.dinaboxCode ? await this.prisma.project.findUnique({ where: { code: card.dinaboxCode }, select: { id: true } }) : null;
    const who = client?.name ?? card?.clientName ?? card?.title ?? txt(b?.clientName, 120);
    const title = txt(b?.title, 160) ?? (type === 'POS_VENDA' ? `Visita pós-venda${who ? ` - ${who}` : ''}` : null);
    if (!title) throw new BadRequestException('Escreva o que o cliente relatou.');
    if (!card && !client && !txt(b?.clientName, 120)) throw new BadRequestException('Escolha o cartão, o cliente ou escreva o nome do cliente.');
    const responsibleId = b?.responsibleId ? String(b.responsibleId) : null;
    if (responsibleId && !(await this.prisma.teamMember.findUnique({ where: { id: responsibleId } }))) throw new BadRequestException('Responsável não encontrado.');
    const c = await this.prisma.serviceCase.create({
      data: {
        type, title, description: txt(b?.description, 4000) ?? null,
        priority: b?.priority === 'URGENTE' ? 'URGENTE' : 'NORMAL', warranty: !!b?.warranty, source: txt(b?.source, 60) ?? null,
        cardId: card?.id ?? null, projectId: project?.id ?? null, clientId: client?.id ?? null,
        clientName: txt(b?.clientName, 120) ?? client?.name ?? card?.clientName ?? card?.title ?? null,
        phone: phone(b?.phone) ?? card?.phone ?? client?.phone ?? null,
        address: txt(b?.address, 300) ?? client?.address ?? null,
        city: txt(b?.city, 80) ?? card?.city ?? client?.city ?? null,
        responsibleId, createdById: userId,
      },
    });
    await this.note(c.id, `Chamado aberto: ${TYPES[type]}${c.warranty ? ' (garantia)' : ''}.`, userId, 'status');
    await this.echo(c, `Assistência #${c.number} aberta (${TYPES[type].toLowerCase()}): ${title}`, userId);
    await this.audit.log({ userId, action: 'abrir-assistencia', entity: 'serviceCase', entityId: c.id, details: { tipo: type, titulo: title } });
    return this.get(c.id);
  }

  async update(id: string, b: any, userId: string) {
    const c = await this.prisma.serviceCase.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Chamado não encontrado.');
    const data: Prisma.ServiceCaseUncheckedUpdateInput = {};
    if (b?.type !== undefined) {
      if (!TYPES[String(b.type)]) throw new BadRequestException('Tipo inválido.');
      data.type = String(b.type);
    }
    const title = txt(b?.title, 160);
    if (title === null) throw new BadRequestException('Escreva o que o cliente relatou.');
    if (title) data.title = title;
    for (const [k, max] of [['description', 4000], ['clientName', 120], ['address', 300], ['city', 80], ['source', 60]] as const) {
      const v = txt(b?.[k], max);
      if (v !== undefined) (data as any)[k] = v;
    }
    const ph = phone(b?.phone);
    if (ph !== undefined) data.phone = ph;
    if (b?.priority !== undefined) data.priority = b.priority === 'URGENTE' ? 'URGENTE' : 'NORMAL';
    if (b?.warranty !== undefined) data.warranty = !!b.warranty;
    if (b?.responsibleId !== undefined) {
      const r = b.responsibleId ? String(b.responsibleId) : null;
      if (r && !(await this.prisma.teamMember.findUnique({ where: { id: r } }))) throw new BadRequestException('Responsável não encontrado.');
      data.responsibleId = r;
    }
    await this.prisma.serviceCase.update({ where: { id }, data });
    if (data.responsibleId !== undefined && data.responsibleId !== c.responsibleId) {
      const r = data.responsibleId ? await this.prisma.teamMember.findUnique({ where: { id: data.responsibleId as string } }) : null;
      await this.note(id, r ? `Responsável: ${r.name}.` : 'Sem responsável.', userId, 'status');
    }
    if (data.warranty !== undefined && data.warranty !== c.warranty) await this.note(id, data.warranty ? 'Marcado como garantia.' : 'Tirado da garantia.', userId, 'status');
    return this.get(id);
  }

  /** Muda a situação. Resolver pede o que foi feito; cancelar pede o motivo. */
  async setStatus(id: string, b: any, userId: string) {
    const c = await this.prisma.serviceCase.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Chamado não encontrado.');
    const status = String(b?.status ?? '');
    if (!STATUSES[status]) throw new BadRequestException('Situação inválida.');
    if (status === c.status) return this.get(id);
    const note = txt(b?.note, 2000) ?? null;
    if ((status === 'RESOLVIDO' || status === 'CANCELADO') && !note) throw new BadRequestException(status === 'RESOLVIDO' ? 'Escreva o que foi feito.' : 'Escreva o motivo.');
    await this.prisma.serviceCase.update({
      where: { id },
      data: { status, ...(status === 'RESOLVIDO' ? { resolvedAt: new Date(), resolution: note } : OPEN.includes(status) ? { resolvedAt: null } : {}) },
    });
    await this.note(id, `${STATUSES[status]}${note ? `: ${note}` : '.'}`, userId, 'status');
    if (status === 'RESOLVIDO' || status === 'CANCELADO' || (OPEN.includes(status) && !OPEN.includes(c.status))) {
      await this.echo(c, `Assistência #${c.number} ${status === 'RESOLVIDO' ? 'resolvida' : status === 'CANCELADO' ? 'cancelada' : 'reaberta'}${note ? `: ${note}` : '.'}`, userId);
    }
    await this.audit.log({ userId, action: 'situacao-assistencia', entity: 'serviceCase', entityId: id, details: { de: c.status, para: status } });
    return this.get(id);
  }

  async comment(id: string, b: any, userId: string) {
    const text = txt(b?.text, 2000);
    if (!text) throw new BadRequestException('Escreva o comentário.');
    if (!(await this.prisma.serviceCase.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Chamado não encontrado.');
    await this.note(id, text, userId, 'comentario');
    return this.get(id);
  }

  async addFiles(id: string, files: Express.Multer.File[], userId: string) {
    if (!files.length) throw new BadRequestException('Nenhum arquivo enviado.');
    if (!(await this.prisma.serviceCase.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Chamado não encontrado.');
    for (const f of files) if (f.size > MAX_FILE) throw new BadRequestException('Arquivo maior que 25 MB.');
    await this.prisma.serviceFile.createMany({
      data: files.map((f) => ({ caseId: id, kind: kindOf(f.mimetype), fileName: fileName(f), mimeType: f.mimetype || 'application/octet-stream', sizeBytes: f.size, content: new Uint8Array(f.buffer), createdById: userId })),
    });
    await this.note(id, `${files.length} arquivo(s) anexado(s): ${files.map(fileName).join(', ')}`, userId, 'sistema');
    return this.get(id);
  }

  async file(id: string, fid: string) {
    const f = await this.prisma.serviceFile.findFirst({ where: { id: fid, caseId: id } });
    if (!f) throw new NotFoundException('Arquivo não encontrado.');
    return { ...f, inline: INLINE.has(f.mimeType) || f.kind === 'AUDIO' };
  }

  async removeFile(id: string, fid: string, userId: string) {
    const f = await this.prisma.serviceFile.findFirst({ where: { id: fid, caseId: id }, select: { id: true, fileName: true } });
    if (!f) throw new NotFoundException('Arquivo não encontrado.');
    await this.prisma.serviceFile.delete({ where: { id: fid } });
    await this.note(id, `Arquivo apagado: ${f.fileName}`, userId, 'sistema');
    return this.get(id);
  }

  /** Peças do projeto do chamado, para pedir reposição à fábrica (busca pelo código, nome, módulo ou móvel). */
  async pieces(id: string, q: string) {
    const c = await this.prisma.serviceCase.findUnique({ where: { id }, select: { projectId: true } });
    if (!c) throw new NotFoundException('Chamado não encontrado.');
    if (!c.projectId) return [];
    const s = q.trim();
    return this.prisma.piece.findMany({
      where: {
        lot: { projectId: c.projectId, status: { not: 'CANCELADO' }, sourceLotId: null },
        ...(s ? { OR: [{ externalId: { contains: s } }, { name: { contains: s, mode: 'insensitive' } }, { moduleCode: { contains: s, mode: 'insensitive' } }, { furnitureName: { contains: s, mode: 'insensitive' } }] } : {}),
      },
      select: { id: true, externalId: true, name: true, lengthMm: true, widthMm: true, thicknessMm: true, materialRaw: true, moduleCode: true, furnitureName: true, quantity: true, lot: { select: { code: true } } },
      orderBy: [{ moduleCode: 'asc' }, { name: 'asc' }], take: 60,
    });
  }

  /**
   * Pedir peça para a fábrica: vira uma avaria aberta (tela Avarias), e a produção cria o lote de reposição como sempre.
   * O chamado fica "Aguardando peça".
   */
  async requestPiece(id: string, b: any, userId: string) {
    const c = await this.prisma.serviceCase.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Chamado não encontrado.');
    const piece = await this.prisma.piece.findUnique({ where: { id: String(b?.pieceId ?? '') }, include: { lot: true } });
    if (!piece || piece.lot.projectId !== c.projectId) throw new BadRequestException('Peça não encontrada neste projeto.');
    if (piece.lot.status === 'CANCELADO') throw new BadRequestException('O lote desta peça está cancelado.');
    const quantity = Math.max(1, Math.min(piece.quantity, Math.floor(Number(b?.quantity) || 1)));
    if (await this.prisma.damage.findFirst({ where: { pieceId: piece.id, status: 'ABERTA' } })) throw new BadRequestException('Esta peça já está pedida (avaria aberta aguardando reposição).');
    const why = txt(b?.reason, 120) ?? TYPES[c.type];
    await this.prisma.damage.create({
      data: { pieceId: piece.id, lotId: piece.lotId, quantity, reason: `Assistência #${c.number}: ${why}`, notes: txt(b?.notes, 1000) ?? null, reportedById: userId, serviceCaseId: c.id },
    });
    if (c.status === 'ABERTO' || c.status === 'AGENDADO') await this.prisma.serviceCase.update({ where: { id }, data: { status: 'AGUARDANDO_PECA' } });
    await this.note(id, `Peça pedida para a fábrica: ${piece.externalId} ${piece.name} (${quantity}x, lote ${piece.lot.code}). Fica em Produção › Avarias até virar lote de reposição.`, userId, 'status');
    await this.audit.log({ userId, action: 'assistencia-peca', entity: 'serviceCase', entityId: id, details: { peca: piece.externalId, lote: piece.lot.code, quantity } });
    return this.get(id);
  }

  /** Cartões montados/concluídos nos últimos meses que ainda não têm visita pós-venda. */
  async postSaleTodo() {
    const since = new Date(Date.now() - POS_VENDA_DAYS * 86400000);
    const mont = await this.prisma.scheduleEvent.findMany({
      where: { kind: 'MONTAGEM', status: { in: ['CONCLUIDO', 'PENDENCIA'] }, doneAt: { gte: since }, cardId: { not: null } },
      select: { cardId: true, doneAt: true },
    });
    const done = await this.prisma.boardCard.findMany({ where: { completedAt: { gte: since }, cancelledAt: null }, select: { id: true, completedAt: true } });
    const when = new Map<string, Date>();
    for (const m of mont) if (m.cardId && m.doneAt && (!when.has(m.cardId) || when.get(m.cardId)! < m.doneAt)) when.set(m.cardId, m.doneAt);
    for (const d of done) if (d.completedAt && !when.has(d.id)) when.set(d.id, d.completedAt);
    const ids = [...when.keys()];
    if (!ids.length) return [];
    const cards = await this.prisma.boardCard.findMany({
      where: { id: { in: ids }, cancelledAt: null, NOT: { serviceCases: { some: { type: 'POS_VENDA' } } } },
      select: {
        id: true, number: true, title: true, clientName: true, phone: true, city: true, clientId: true,
        seller: { select: { name: true } }, column: { select: { name: true } },
        serviceCases: { where: { status: { in: OPEN } }, select: { id: true, number: true } },
      },
    });
    return cards
      .map((c) => ({ ...c, assembledAt: when.get(c.id)!, days: Math.floor((Date.now() - +when.get(c.id)!) / 86400000) }))
      .sort((a, b) => b.days - a.days);
  }

  /** A visita da agenda mudou de situação: o chamado acompanha (chamado pela agenda). */
  async fromAgenda(ev: { serviceCaseId: string | null; status: string; doneNote: string | null; date: Date }, when: string, userId: string) {
    if (!ev.serviceCaseId) return;
    const c = await this.prisma.serviceCase.findUnique({ where: { id: ev.serviceCaseId } });
    if (!c || c.status === 'RESOLVIDO' || c.status === 'CANCELADO') return;
    if (ev.status === 'AGENDADO') {
      if (c.status === 'ABERTO') await this.prisma.serviceCase.update({ where: { id: c.id }, data: { status: 'AGENDADO' } });
      await this.note(c.id, `Visita agendada: ${when}.`, userId, 'status');
    } else if (ev.status === 'CONCLUIDO') {
      await this.prisma.serviceCase.update({ where: { id: c.id }, data: { status: 'RESOLVIDO', resolvedAt: new Date(), resolution: ev.doneNote ?? 'Resolvido na visita.' } });
      await this.note(c.id, `Resolvido na visita de ${when}${ev.doneNote ? `: ${ev.doneNote}` : '.'}`, userId, 'status');
      await this.echo(c, `Assistência #${c.number} resolvida na visita${ev.doneNote ? `: ${ev.doneNote}` : '.'}`, null);
    } else if (ev.status === 'PENDENCIA') {
      const wait = await this.prisma.damage.count({ where: { serviceCaseId: c.id, status: { in: ['ABERTA', 'EM_REPOSICAO'] } } });
      await this.prisma.serviceCase.update({ where: { id: c.id }, data: { status: wait ? 'AGUARDANDO_PECA' : 'ABERTO' } });
      await this.note(c.id, `Visita de ${when} feita com pendência: ${ev.doneNote}`, userId, 'status');
    } else if (ev.status === 'CANCELADO' && c.status === 'AGENDADO') {
      const other = await this.prisma.scheduleEvent.count({ where: { serviceCaseId: c.id, status: { in: ['AGENDADO', 'EM_ANDAMENTO'] } } });
      if (!other) await this.prisma.serviceCase.update({ where: { id: c.id }, data: { status: 'ABERTO' } });
      await this.note(c.id, `Visita de ${when} cancelada.`, userId, 'status');
    }
  }
}
