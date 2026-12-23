import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { ProgressService } from './progress.service';
import { ProjectDeleteService } from './delete.service';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly progress: ProgressService, private readonly deletion: ProjectDeleteService) {}

  /** Acompanhamento: projetos em andamento, com a etapa de cada um. */
  @Get('progress')
  @RequirePermissions('projects.view')
  progressList() {
    return this.progress.list();
  }

  @Get(':id/progress')
  @RequirePermissions('projects.view')
  progressOne(@Param('id') id: string) {
    return this.progress.progress(id);
  }

  @Get()
  @RequirePermissions('projects.view')
  list(@Query('q') q?: string) {
    return this.prisma.project.findMany({
      where: q
        ? { OR: ['code', 'name', 'client'].map((f) => ({ [f]: { contains: q, mode: 'insensitive' } })) }
        : undefined,
      include: { _count: { select: { lots: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Get(':id')
  @RequirePermissions('projects.view')
  async get(@Param('id') id: string) {
    const p = await this.prisma.project.findUnique({
      where: { id },
      include: { lots: { include: { sourceLot: { select: { id: true, code: true } }, _count: { select: { pieces: true } } }, orderBy: { createdAt: 'desc' } } },
    });
    if (!p) throw new NotFoundException('Projeto não encontrado.');
    // Lotes com vários projetos: este projeto aparece também nos lotes em que não é o principal.
    const extra = await this.prisma.lot.findMany({
      where: { projectId: { not: id }, projects: { some: { projectId: id } } },
      include: { sourceLot: { select: { id: true, code: true } }, _count: { select: { pieces: true } } },
      orderBy: { createdAt: 'desc' },
    });
    if (!extra.length) return p;
    const lots = [...p.lots, ...extra].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return { ...p, lots };
  }

  /** O que some e o que trava a exclusão, para a tela mostrar antes de confirmar. */
  @Get(':id/exclusao')
  @RequirePermissions('projects.delete')
  deletePreview(@Param('id') id: string) {
    return this.deletion.preview(id);
  }

  /** Excluir o projeto de vez: pede o código digitado (confirmação) e o motivo, como no lote. */
  @Delete(':id')
  @RequirePermissions('projects.delete')
  remove(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.deletion.remove(id, { confirm: str(body, 'confirm', { max: 80 }), reason: str(body, 'reason', { max: 500 }), returnStock: body?.returnStock !== false }, me.id);
  }

  @Post()
  @RequirePermissions('projects.manage')
  async create(@Body() body: any, @CurrentUser() me: AuthUser) {
    const data = {
      code: str(body, 'code', { required: true, max: 80 })!,
      name: str(body, 'name', { required: true, max: 200 })!,
      client: str(body, 'client', { max: 200 }),
      notes: str(body, 'notes', { max: 2000 }),
    };
    try {
      const p = await this.prisma.project.create({ data });
      await this.audit.log({ userId: me.id, action: 'criar', entity: 'project', entityId: p.id, details: data });
      return p;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BadRequestException(`Já existe um projeto com o código ${data.code}.`);
      }
      throw e;
    }
  }

  @Patch(':id')
  @RequirePermissions('projects.manage')
  async update(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const current = await this.prisma.project.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Projeto não encontrado.');
    if (body?.code !== undefined && body.code !== current.code) {
      // O código é o identificador original: não muda depois de ter lotes.
      const lots = await this.prisma.lot.count({ where: { projectId: id } });
      if (lots) throw new BadRequestException('O código não pode ser alterado: o projeto já tem lotes.');
    }
    const data: Record<string, unknown> = {};
    for (const [k, max] of [['code', 80], ['name', 200], ['client', 200], ['notes', 2000]] as const) {
      if (body?.[k] !== undefined) data[k] = str(body, k, { max, required: k === 'code' || k === 'name' });
    }
    await this.prisma.project.update({ where: { id }, data });
    await this.audit.log({ userId: me.id, action: 'alterar', entity: 'project', entityId: id, details: { antes: current, mudancas: data } });
    return { ok: true };
  }
}
