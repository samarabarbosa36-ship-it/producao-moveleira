import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, Req, Res,
  UploadedFiles, UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Prisma, TicketAttachmentKind, TicketPriority, TicketStatus } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser } from '../common/decorators';
import { num, str } from '../common/http';
import { effectivePermissions } from '../common/permissions';
import { PushService } from '../common/push.service';
import { canInline, diskUpload, keepUpload, removeStored, sendStored } from '../common/file-storage';

/** Quantos anexos por envio. O tamanho máximo de cada um vem de file-storage (vídeos grandes). */
const MAX_FILES = 10;
const upload = FilesInterceptor('files', MAX_FILES, diskUpload(MAX_FILES));

export const STATUS_LABEL: Record<TicketStatus, string> = {
  ABERTO: 'Aberto', EM_ANDAMENTO: 'Em andamento', CONCLUIDO: 'Concluído', CANCELADO: 'Cancelado',
};
const STATUSES = Object.keys(STATUS_LABEL) as TicketStatus[];
const PRIORITIES: TicketPriority[] = ['NORMAL', 'URGENTE'];


function kindOf(mime: string): TicketAttachmentKind {
  if (mime.startsWith('image/')) return 'FOTO';
  if (mime.startsWith('audio/') || mime === 'video/webm') return 'AUDIO';
  return 'ARQUIVO';
}

// Multer entrega o nome em latin1; o navegador manda em UTF-8.
const fileName = (f: Express.Multer.File) => {
  const n = Buffer.from(f.originalname, 'latin1').toString('utf8');
  return (n || 'arquivo').replace(/[\r\n"\\/]/g, '_').slice(0, 200);
};

const can = (me: AuthUser, p: string) => (me.permissions as string[]).includes(p);
function mustSee(me: AuthUser) {
  if (!can(me, 'tickets.create') && !can(me, 'tickets.handle')) throw new ForbiddenException('Você não tem permissão para ver chamados.');
}

const user = { select: { id: true, name: true } } as const;
const listSelect = {
  id: true, number: true, clientName: true, projectName: true, material: true, thicknessMm: true, description: true, quantity: true,
  dueDate: true, priority: true, status: true, createdAt: true, updatedAt: true, startedAt: true, finishedAt: true,
  requestedBy: user, assignee: user,
  _count: { select: { attachments: true, comments: true } },
} as const;

function dateOnly(body: any, key: string): Date | null | undefined {
  const v = body?.[key];
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException(`Campo "${key}" deve ser uma data (AAAA-MM-DD).`);
  return new Date(`${v}T00:00:00Z`);
}

@Controller('tickets')
export class TicketsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly push: PushService,
  ) {}

  /** Quem pode receber chamados: usuários ativos com a permissão "tickets.handle". */
  @Get('assignees')
  async assignees(@CurrentUser() me: AuthUser) {
    mustSee(me);
    const users = await this.prisma.user.findMany({ where: { active: true }, orderBy: { name: 'asc' } });
    return users.filter((u) => effectivePermissions(u).includes('tickets.handle')).map((u) => ({ id: u.id, name: u.name, role: u.role }));
  }

  /** Contador do menu: chamados abertos ou em andamento com o usuário. */
  @Get('summary')
  async summary(@CurrentUser() me: AuthUser) {
    const [assignedOpen, assignedNew] = await Promise.all([
      this.prisma.ticket.count({ where: { assigneeId: me.id, status: { in: ['ABERTO', 'EM_ANDAMENTO'] } } }),
      this.prisma.ticket.count({ where: { assigneeId: me.id, status: 'ABERTO' } }),
    ]);
    return { assignedOpen, assignedNew };
  }

  @Get()
  async list(@CurrentUser() me: AuthUser, @Query('status') status?: string, @Query('who') who?: string, @Query('q') q?: string) {
    mustSee(me);
    const where: Prisma.TicketWhereInput = {};
    if (status === 'ativos') where.status = { in: ['ABERTO', 'EM_ANDAMENTO'] };
    else if (status && STATUSES.includes(status as TicketStatus)) where.status = status as TicketStatus;
    if (who === 'para-mim') where.assigneeId = me.id;
    else if (who === 'meus-pedidos') where.requestedById = me.id;
    const t = (q ?? '').trim();
    if (t) {
      const n = Number(t.replace('#', ''));
      where.OR = [
        { clientName: { contains: t, mode: 'insensitive' } },
        { projectName: { contains: t, mode: 'insensitive' } },
        { material: { contains: t, mode: 'insensitive' } },
        { description: { contains: t, mode: 'insensitive' } },
        ...(Number.isInteger(n) && n > 0 ? [{ number: n }] : []),
      ];
    }
    return this.prisma.ticket.findMany({
      where, select: listSelect, take: 500,
      // Urgentes primeiro, depois os mais antigos (fila), concluídos por último.
      orderBy: [{ priority: 'desc' }, { createdAt: status === 'ativos' ? 'asc' : 'desc' }],
    });
  }

  @Get(':id')
  async get(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    mustSee(me);
    const t = await this.prisma.ticket.findUnique({
      where: { id },
      select: {
        ...listSelect,
        attachments: { select: { id: true, kind: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true, createdBy: user }, orderBy: { createdAt: 'asc' } },
        comments: { select: { id: true, type: true, text: true, createdAt: true, user }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!t) throw new NotFoundException('Chamado não encontrado.');
    return t;
  }

  @Post()
  @UseInterceptors(upload)
  async create(@Body() body: any, @UploadedFiles() files: Express.Multer.File[] = [], @CurrentUser() me: AuthUser) {
    if (!can(me, 'tickets.create')) throw new ForbiddenException('Você não tem permissão para abrir chamados.');
    const data = this.fields(body, true) as Prisma.TicketUncheckedCreateInput;
    const assigneeId = str(body, 'assigneeId', { required: true })!;
    await this.checkAssignee(assigneeId);
    const attachments = await Promise.all(files.map((f) => this.attachment(f, me.id)));
    const t = await this.prisma.ticket.create({
      data: {
        ...data, assigneeId, requestedById: me.id,
        attachments: { create: attachments },
      },
      select: { id: true, number: true },
    });
    await this.audit.log({ userId: me.id, action: 'abrir_chamado', entity: 'ticket', entityId: t.id, details: { numero: t.number, cliente: data.clientName, projeto: data.projectName, anexos: files.length } });
    if (assigneeId !== me.id) {
      void this.push.toUsers([assigneeId], { title: `📨 Novo chamado nº ${t.number}`, body: `${me.name}: ${data.clientName} · ${data.projectName}`, url: `/chamados/${t.id}`, tag: `chamado-${t.id}` });
    }
    return t;
  }

  /** Altera dados, projetista, prioridade ou status. */
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    mustSee(me);
    const t = await this.prisma.ticket.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Chamado não encontrado.');
    const handler = can(me, 'tickets.handle');
    const isAssignee = t.assigneeId === me.id;
    const isRequester = t.requestedById === me.id;
    const data: Prisma.TicketUncheckedUpdateInput = {};
    const notes: string[] = [];

    // Dados do pedido: quem pediu (enquanto ninguém começou) ou um projetista.
    const fields = this.fields(body, false);
    if (Object.keys(fields).length) {
      if (!(handler || (isRequester && t.status === 'ABERTO'))) throw new ForbiddenException('Só dá para alterar os dados enquanto o chamado está aberto.');
      Object.assign(data, fields);
      notes.push('Dados do pedido alterados.');
    }

    if (body?.assigneeId !== undefined && body.assigneeId !== t.assigneeId) {
      if (!(handler || isRequester)) throw new ForbiddenException('Você não pode trocar o projetista deste chamado.');
      const a = await this.checkAssignee(String(body.assigneeId));
      data.assigneeId = a.id;
      notes.push(`Projetista trocado para ${a.name}.`);
    }

    if (body?.status !== undefined && body.status !== t.status) {
      const s = body.status as TicketStatus;
      if (!STATUSES.includes(s)) throw new BadRequestException('Status inválido.');
      const requesterCancel = isRequester && s === 'CANCELADO' && t.status === 'ABERTO';
      if (!(handler || isAssignee || requesterCancel)) throw new ForbiddenException('Só o projetista do chamado muda o status.');
      data.status = s;
      if (s === 'EM_ANDAMENTO' && !t.startedAt) data.startedAt = new Date();
      if (s === 'CONCLUIDO' || s === 'CANCELADO') data.finishedAt = new Date();
      else data.finishedAt = null;
      notes.push(`Status: ${STATUS_LABEL[t.status]} → ${STATUS_LABEL[s]}.`);
    }
    if (!notes.length) return { ok: true };

    const extra = str(body, 'comment', { max: 4000 });
    await this.prisma.$transaction([
      this.prisma.ticket.update({ where: { id }, data }),
      this.prisma.ticketComment.create({ data: { ticketId: id, userId: me.id, type: 'status', text: notes.join(' ') + (extra ? `\n${extra}` : '') } }),
    ]);
    await this.audit.log({ userId: me.id, action: 'alterar_chamado', entity: 'ticket', entityId: id, details: { numero: t.number, ...body } });
    // Avisa a outra ponta: quem pediu (status, projetista) e o projetista novo.
    const to = [t.requestedById, typeof data.assigneeId === 'string' ? data.assigneeId : null].filter((u) => u && u !== me.id);
    void this.push.toUsers(to, { title: `📨 Chamado nº ${t.number}`, body: `${me.name}: ${notes.join(' ')}`, url: `/chamados/${id}`, tag: `chamado-${id}` });
    return { ok: true };
  }

  @Post(':id/comments')
  async comment(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    mustSee(me);
    const text = str(body, 'text', { required: true, max: 4000 })!;
    const t = await this.mustExist(id);
    const c = await this.prisma.ticketComment.create({ data: { ticketId: id, userId: me.id, text }, select: { id: true } });
    const to = [t.requestedById, t.assigneeId].filter((u) => u && u !== me.id);
    void this.push.toUsers(to, { title: `💬 Chamado nº ${t.number}`, body: `${me.name}: ${text}`, url: `/chamados/${id}`, tag: `chamado-${id}` });
    return c;
  }

  @Post(':id/attachments')
  @UseInterceptors(upload)
  async addFiles(@Param('id') id: string, @UploadedFiles() files: Express.Multer.File[] = [], @CurrentUser() me: AuthUser) {
    mustSee(me);
    if (!files.length) throw new BadRequestException('Nenhum arquivo enviado.');
    const t = await this.mustExist(id);
    const data = await Promise.all(files.map(async (f) => ({ ...(await this.attachment(f, me.id)), ticketId: id })));
    await this.prisma.ticketAttachment.createMany({ data });
    await this.audit.log({ userId: me.id, action: 'anexar_chamado', entity: 'ticket', entityId: id, details: { numero: t.number, arquivos: files.map(fileName) } });
    return { ok: true, count: files.length };
  }

  @Get(':id/attachments/:aid')
  async file(@Param('id') id: string, @Param('aid') aid: string, @CurrentUser() me: AuthUser, @Req() req: any, @Res() res: any) {
    mustSee(me);
    const a = await this.prisma.ticketAttachment.findFirst({ where: { id: aid, ticketId: id } });
    if (!a) throw new NotFoundException('Anexo não encontrado.');
    sendStored(req, res, a, { inline: canInline(a.mimeType) || a.kind === 'AUDIO' });
  }

  /** Quem enviou o anexo pode apagá-lo; projetistas também. */
  @Delete(':id/attachments/:aid')
  async removeFile(@Param('id') id: string, @Param('aid') aid: string, @CurrentUser() me: AuthUser) {
    mustSee(me);
    const a = await this.prisma.ticketAttachment.findFirst({ where: { id: aid, ticketId: id }, select: { id: true, createdById: true, fileName: true, storagePath: true } });
    if (!a) throw new NotFoundException('Anexo não encontrado.');
    if (a.createdById !== me.id && !can(me, 'tickets.handle')) throw new ForbiddenException('Só quem enviou pode apagar este anexo.');
    await this.prisma.ticketAttachment.delete({ where: { id: aid } });
    await removeStored(a.storagePath);
    await this.audit.log({ userId: me.id, action: 'apagar_anexo_chamado', entity: 'ticket', entityId: id, details: { arquivo: a.fileName } });
    return { ok: true };
  }

  // ---------- auxiliares ----------

  private async mustExist(id: string) {
    const t = await this.prisma.ticket.findUnique({ where: { id }, select: { id: true, number: true, requestedById: true, assigneeId: true } });
    if (!t) throw new NotFoundException('Chamado não encontrado.');
    return t;
  }

  private async checkAssignee(id: string) {
    const u = await this.prisma.user.findUnique({ where: { id } });
    if (!u || !u.active || !effectivePermissions(u).includes('tickets.handle')) throw new BadRequestException('Escolha um projetista válido.');
    return u;
  }

  private async attachment(f: Express.Multer.File, userId: string) {
    const mimeType = (f.mimetype || 'application/octet-stream').split(';')[0].trim().toLowerCase();
    const storagePath = await keepUpload(f, fileName(f));
    return { kind: kindOf(mimeType), fileName: fileName(f), mimeType, sizeBytes: f.size, storagePath, createdById: userId };
  }

  /** Campos do pedido. Na criação os obrigatórios são cliente, projeto, material e espessura. */
  private fields(body: any, creating: boolean) {
    const out: Record<string, unknown> = {};
    const has = (k: string) => creating || body?.[k] !== undefined;
    if (has('clientName')) out.clientName = str(body, 'clientName', { required: true, max: 200 });
    if (has('projectName')) out.projectName = str(body, 'projectName', { required: true, max: 200 });
    if (has('material')) out.material = str(body, 'material', { required: true, max: 200 });
    if (has('thicknessMm')) {
      const mm = num(body, 'thicknessMm', { required: true, min: 0.1 })!;
      if (mm > 200) throw new BadRequestException('Espessura da chapa acima de 200 mm. Confira o valor (em mm).');
      out.thicknessMm = new Prisma.Decimal(mm);
    }
    if (has('description')) out.description = str(body, 'description', { max: 8000 });
    if (has('quantity')) out.quantity = num(body, 'quantity', { min: 1, int: true });
    const due = dateOnly(body, 'dueDate');
    if (due !== undefined) out.dueDate = due;
    if (body?.priority !== undefined && body.priority !== '') {
      if (!PRIORITIES.includes(body.priority)) throw new BadRequestException('Prioridade inválida.');
      out.priority = body.priority;
    }
    return out;
  }
}
