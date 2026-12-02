import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Patch, Post,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { bool, str } from '../common/http';
import { FIELDS, SPEEDY_DEFAULT_MAPPING } from '../import/fields';
import { ImportsService, MAX_FILE_BYTES } from './imports.service';

const FIELD_KEYS = new Set<string>(FIELDS.map((f) => f.key));

@Controller('imports')
@RequirePermissions('imports.manage')
export class ImportsController {
  constructor(private readonly svc: ImportsService) {}

  @Get('fields')
  fields() {
    return { fields: FIELDS, speedyDefault: SPEEDY_DEFAULT_MAPPING };
  }

  @Get()
  list() {
    return this.svc.list();
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES } }))
  upload(@UploadedFile() file: Express.Multer.File, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.createPreview(
      file,
      { templateId: body?.templateId || null, delimiter: body?.delimiter || null, encoding: body?.encoding || null },
      me.id,
    );
  }

  @Get(':id')
  preview(@Param('id') id: string) {
    return this.svc.getPreview(id);
  }

  @Post(':id/reparse')
  async reparse(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    await this.svc.reparse(id, { delimiter: body?.delimiter, encoding: body?.encoding }, me.id);
    return this.svc.getPreview(id);
  }

  @Patch(':id/mapping')
  async mapping(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    await this.svc.setMapping(id, body?.mapping, me.id);
    return this.svc.getPreview(id);
  }

  @Patch(':id/rows/:rowId')
  async row(@Param('id') id: string, @Param('rowId') rowId: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    await this.svc.patchRow(id, rowId, body, me.id);
    return { ok: true };
  }

  @Post(':id/confirm')
  async confirm(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    try {
      return await this.svc.confirm(id, body ?? {}, me.id);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2034' || e.code === 'P2002')) {
        throw new ConflictException('Outra importação foi gravada ao mesmo tempo. Revise a prévia e tente de novo.');
      }
      throw e;
    }
  }

  @Post(':id/cancel')
  async cancel(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    await this.svc.cancel(id, me.id);
    return { ok: true };
  }
}

function templateMapping(body: any): Record<string, string[]> {
  const m = body?.mapping;
  if (!m || typeof m !== 'object') throw new BadRequestException('Mapeamento obrigatório.');
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(m)) {
    if (!FIELD_KEYS.has(k)) throw new BadRequestException(`Campo desconhecido: ${k}.`);
    const list = Array.isArray(v) ? v : v === null || v === '' ? [] : [v];
    if (list.some((c) => typeof c !== 'string')) throw new BadRequestException(`Coluna inválida para ${k}.`);
    out[k] = (list as string[]).map((c) => c.trim()).filter(Boolean);
  }
  return out;
}

@Controller('import-templates')
@RequirePermissions('imports.manage')
export class ImportTemplatesController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get()
  list() {
    return this.prisma.importTemplate.findMany({ orderBy: { name: 'asc' } });
  }

  @Post()
  async create(@Body() body: any, @CurrentUser() me: AuthUser) {
    const data = {
      name: str(body, 'name', { required: true, max: 120 })!,
      delimiter: str(body, 'delimiter', { max: 2 }) ?? ';',
      encoding: str(body, 'encoding'),
      mapping: templateMapping(body),
      isDefault: bool(body, 'isDefault') ?? false,
    };
    if (data.encoding && !['utf-8', 'windows-1252'].includes(data.encoding)) throw new BadRequestException('Codificação inválida.');
    try {
      const t = await this.prisma.$transaction(async (tx) => {
        if (data.isDefault) await tx.importTemplate.updateMany({ data: { isDefault: false } });
        return tx.importTemplate.create({ data });
      });
      await this.audit.log({ userId: me.id, action: 'criar', entity: 'import_template', entityId: t.id, details: data });
      return t;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BadRequestException('Já existe um modelo com este nome.');
      throw e;
    }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const current = await this.prisma.importTemplate.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Modelo não encontrado.');
    const data: Prisma.ImportTemplateUpdateInput = {};
    if (body?.name !== undefined) data.name = str(body, 'name', { required: true, max: 120 })!;
    if (body?.delimiter !== undefined) data.delimiter = str(body, 'delimiter', { required: true, max: 2 })!;
    if (body?.encoding !== undefined) data.encoding = str(body, 'encoding');
    if (body?.mapping !== undefined) data.mapping = templateMapping(body);
    const isDefault = bool(body, 'isDefault');
    await this.prisma.$transaction(async (tx) => {
      if (isDefault) await tx.importTemplate.updateMany({ data: { isDefault: false } });
      await tx.importTemplate.update({ where: { id }, data: { ...data, ...(isDefault !== null ? { isDefault } : {}) } });
    });
    await this.audit.log({ userId: me.id, action: 'alterar', entity: 'import_template', entityId: id, details: { antes: current, mudancas: body } });
    return { ok: true };
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    const t = await this.prisma.importTemplate.findUnique({ where: { id }, include: { _count: { select: { imports: true } } } });
    if (!t) throw new NotFoundException('Modelo não encontrado.');
    if (t._count.imports > 0) throw new BadRequestException('Modelo já usado em importações: não pode ser excluído (renomeie se precisar).');
    await this.prisma.importTemplate.delete({ where: { id } });
    await this.audit.log({ userId: me.id, action: 'excluir', entity: 'import_template', entityId: id, details: t });
    return { ok: true };
  }
}
