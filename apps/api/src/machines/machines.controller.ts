import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { OriginCorner, Prisma, ToolAlignment, ToolType } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { bool, num, str } from '../common/http';
import { DEFAULT_MACHINE, DEFAULT_TOOLS } from './machine-defaults';

const CORNERS = Object.values(OriginCorner);
const TOOL_TYPES = Object.values(ToolType);
const ALIGNMENTS = Object.values(ToolAlignment);
const DEFAULT_KINDS: ToolType[] = ['FURO', 'RASGO', 'CORTE', 'CONTORNO'];
export const MACHINE_KINDS = ['NESTING_CNC', 'SECCIONADORA', 'GUILHOTINA', 'COLADEIRA', 'FURADEIRA', 'OUTRA'];

/** Garante que existe uma máquina (a ALCA da fábrica) e devolve a padrão. */
export async function defaultMachine(prisma: PrismaService | Prisma.TransactionClient) {
  const m = await prisma.machine.findFirst({ orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] });
  if (m) return m;
  try {
    return await prisma.machine.create({
      data: {
        ...DEFAULT_MACHINE,
        tools: {
          create: DEFAULT_TOOLS.map((t) => ({
            ...t,
            alignment: /externo/i.test(t.name) ? 'EXTERNO' : /interno/i.test(t.name) ? 'INTERNO' : 'CENTRO',
          })),
        },
      },
    });
  } catch {
    // Outro acesso simultâneo criou primeiro.
    return prisma.machine.findFirstOrThrow({ orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] });
  }
}

function machineData(body: any, partial: boolean) {
  const req = !partial;
  const data: Record<string, unknown> = {};
  const set = (k: string, v: unknown) => {
    if (v !== null && v !== undefined) data[k] = v;
  };
  set('name', str(body, 'name', { required: req, max: 80 }));
  if (body?.kind !== undefined) {
    if (!MACHINE_KINDS.includes(body.kind)) throw new BadRequestException('Tipo de máquina inválido.');
    data.kind = body.kind;
  }
  for (const k of ['manufacturer', 'model', 'notes']) if (body?.[k] !== undefined) data[k] = str(body, k, { max: 1000 });
  for (const k of ['axisXMm', 'axisYMm', 'axisZMm']) if (body?.[k] !== undefined) data[k] = num(body, k, { min: 0 });
  set('sheetLengthMm', num(body, 'sheetLengthMm', { required: req, min: 1 }));
  set('sheetWidthMm', num(body, 'sheetWidthMm', { required: req, min: 1 }));
  set('marginMm', num(body, 'marginMm', { required: req, min: 0 }));
  set('kerfMm', num(body, 'kerfMm', { required: req, min: 0 }));
  set('minOffcutLengthMm', num(body, 'minOffcutLengthMm', { min: 0 }));
  set('minOffcutWidthMm', num(body, 'minOffcutWidthMm', { min: 0 }));
  set('useOffcuts', bool(body, 'useOffcuts'));
  set('isDefault', bool(body, 'isDefault'));
  if (body?.originCorner !== undefined) {
    if (!CORNERS.includes(body.originCorner)) throw new BadRequestException('Ponto de origem inválido.');
    data.originCorner = body.originCorner;
  }
  if (body?.machining !== undefined) {
    const m = body.machining;
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw new BadRequestException('"machining" deve ser um objeto.');
    for (const [k, v] of Object.entries(m)) {
      if (!['string', 'number', 'boolean'].includes(typeof v) || k.length > 60 || String(v).length > 300) {
        throw new BadRequestException(`Configuração de usinagem "${k}" inválida.`);
      }
    }
    data.machining = m;
  }
  return data;
}

export const TOOL_SHAPES = ['RETA', 'ESFERICA', 'V_BIT', 'CHANFRO', 'PERFIL', 'BROCA', 'RASGO', 'INVERTIDA', 'T_SLOT', 'ARREDONDAMENTO'];
const ANGLED = ['V_BIT', 'CHANFRO'];

function toolData(body: any, partial: boolean) {
  const req = !partial;
  const data: Record<string, unknown> = {};
  const name = str(body, 'name', { required: req, max: 80 });
  if (name) data.name = name;
  if (body?.type !== undefined || req) {
    if (!TOOL_TYPES.includes(body?.type)) throw new BadRequestException('Tipo de ferramenta inválido.');
    data.type = body.type;
  }
  const d = num(body, 'diameterMm', { required: req, min: 0.1 });
  if (d !== null) data.diameterMm = d;
  for (const k of ['position', 'rpm', 'rapid', 'feed', 'plunge']) if (body?.[k] !== undefined) data[k] = num(body, k, { min: 0, int: true });
  if (body?.passes !== undefined) data.passes = num(body, 'passes', { required: true, min: 1, int: true });
  if (body?.alignmentOffsetMm !== undefined) data.alignmentOffsetMm = num(body, 'alignmentOffsetMm', { required: true }) ?? 0;
  if (body?.zEndMm !== undefined) data.zEndMm = num(body, 'zEndMm', { required: true }) ?? 0;
  for (const k of ['notes', 'code', 'condition']) if (body?.[k] !== undefined) data[k] = str(body, k, { max: 500 });
  if (body?.alignment !== undefined) {
    if (!ALIGNMENTS.includes(body.alignment)) throw new BadRequestException('Alinhamento inválido (interno, centro ou externo).');
    data.alignment = body.alignment;
  }
  const a = bool(body, 'active');
  if (a !== null) data.active = a;
  if (body?.shape !== undefined) {
    if (body.shape !== null && body.shape !== '' && !TOOL_SHAPES.includes(body.shape)) throw new BadRequestException('Formato de ferramenta inválido.');
    data.shape = body.shape || null;
  }
  if (body?.defaultFor !== undefined) {
    if (body.defaultFor !== null && !DEFAULT_KINDS.includes(body.defaultFor)) throw new BadRequestException('Padrão inválido (furo, rasgo, corte ou contorno).');
    data.defaultFor = body.defaultFor;
  }
  return data;
}

@Controller('machines')
export class MachinesController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get()
  @RequirePermissions('materials.view')
  async list() {
    await defaultMachine(this.prisma);
    return this.prisma.machine.findMany({ orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], include: { _count: { select: { tools: true } } } });
  }

  @Get('default')
  @RequirePermissions('materials.view')
  async getDefault() {
    return defaultMachine(this.prisma);
  }

  @Get(':id')
  @RequirePermissions('materials.view')
  async get(@Param('id') id: string) {
    const m = await this.prisma.machine.findUnique({
      where: { id },
      include: { tools: { orderBy: [{ defaultFor: { sort: 'asc', nulls: 'last' } }, { position: 'asc' }, { name: 'asc' }] } },
    });
    if (!m) throw new NotFoundException('Máquina não encontrada.');
    return m;
  }

  /**
   * Máquina nova. Chapa, refilo, fresa e retalho vêm da máquina padrão quando não vierem; com copyToolsFrom,
   * copia as ferramentas de outra máquina (ex.: segunda CNC igual).
   */
  @Post()
  @RequirePermissions('machines.manage')
  async create(@Body() body: any, @CurrentUser() me: AuthUser) {
    const base = await defaultMachine(this.prisma);
    const filled = {
      sheetLengthMm: Number(base.sheetLengthMm), sheetWidthMm: Number(base.sheetWidthMm), marginMm: Number(base.marginMm), kerfMm: Number(base.kerfMm),
      minOffcutLengthMm: Number(base.minOffcutLengthMm), minOffcutWidthMm: Number(base.minOffcutWidthMm), ...body, isDefault: false,
    };
    const data = machineData(filled, false) as Prisma.MachineCreateInput;
    const m = await this.save(null, data, me);
    if (typeof body?.copyToolsFrom === 'string' && body.copyToolsFrom) {
      const src = await this.prisma.tool.findMany({ where: { machineId: body.copyToolsFrom } });
      if (src.length) await this.prisma.tool.createMany({ data: src.map(({ id: _id, machineId: _m, createdAt: _c, updatedAt: _u, ...t }) => ({ ...t, machineId: m.id })) });
    }
    return m;
  }

  /** Tira a máquina do cadastro (não pode ser a padrão nem a única). */
  @Delete(':id')
  @RequirePermissions('machines.manage')
  async remove(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    const m = await this.prisma.machine.findUnique({ where: { id } });
    if (!m) throw new NotFoundException('Máquina não encontrada.');
    if (m.isDefault) throw new BadRequestException('Esta é a máquina padrão. Defina outra como padrão antes de excluir.');
    if ((await this.prisma.machine.count()) <= 1) throw new BadRequestException('É preciso ter pelo menos uma máquina.');
    await this.prisma.machine.delete({ where: { id } });
    await this.audit.log({ userId: me.id, action: 'excluir', entity: 'machine', entityId: id, details: { name: m.name } });
    return { ok: true };
  }

  @Patch(':id')
  @RequirePermissions('machines.manage')
  async update(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    if (!(await this.prisma.machine.findUnique({ where: { id } }))) throw new NotFoundException('Máquina não encontrada.');
    const m = await this.save(id, machineData(body, true), me);
    if (body?.applyToMaterials === true) return { ...m, materialsUpdated: await this.applyToMaterials(m, me) };
    return m;
  }

  /**
   * Copia refilo e fresa da máquina para todos os materiais ativos, e a chapa para os que já têm chapa
   * cadastrada (materiais sem chapa, como "Retalho", continuam sem). Fica na auditoria.
   */
  private async applyToMaterials(m: { id: string; name: string; marginMm: Prisma.Decimal; kerfMm: Prisma.Decimal; sheetLengthMm: Prisma.Decimal; sheetWidthMm: Prisma.Decimal }, me: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const mats = await tx.material.findMany({ where: { active: true }, include: { sheetFormats: true } });
      for (const mat of mats) {
        await tx.material.update({ where: { id: mat.id }, data: { marginMm: m.marginMm, kerfMm: m.kerfMm } });
        if (mat.sheetFormats.length) {
          await tx.sheetFormat.deleteMany({ where: { materialId: mat.id } });
          await tx.sheetFormat.create({ data: { materialId: mat.id, lengthMm: m.sheetLengthMm, widthMm: m.sheetWidthMm } });
        }
      }
      await this.audit.log({
        userId: me.id, action: 'aplicar_padroes_materiais', entity: 'machine', entityId: m.id,
        details: { maquina: m.name, materiais: mats.length, refilo: Number(m.marginMm), fresa: Number(m.kerfMm), chapa: `${Number(m.sheetLengthMm)}x${Number(m.sheetWidthMm)}` },
      }, tx);
      return mats.length;
    });
  }

  private async save(id: string | null, data: Record<string, unknown>, me: AuthUser) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const m = id
          ? await tx.machine.update({ where: { id }, data })
          : await tx.machine.create({ data: data as Prisma.MachineCreateInput });
        if (m.isDefault) await tx.machine.updateMany({ where: { id: { not: m.id } }, data: { isDefault: false } });
        // Sempre fica uma padrão: se tiraram a marca da única padrão, ela volta.
        else if (!(await tx.machine.count({ where: { isDefault: true } }))) await tx.machine.update({ where: { id: m.id }, data: { isDefault: true } });
        await this.audit.log({ userId: me.id, action: id ? 'alterar' : 'criar', entity: 'machine', entityId: m.id, details: data }, tx);
        return m;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BadRequestException('Já existe uma máquina com esse nome.');
      throw e;
    }
  }

  @Post(':id/tools')
  @RequirePermissions('machines.manage')
  async addTool(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    if (!(await this.prisma.machine.findUnique({ where: { id } }))) throw new NotFoundException('Máquina não encontrada.');
    return this.saveTool(id, null, toolData(body, false), me);
  }

  @Patch(':id/tools/:toolId')
  @RequirePermissions('machines.manage')
  async updateTool(@Param('id') id: string, @Param('toolId') toolId: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const t = await this.prisma.tool.findUnique({ where: { id: toolId } });
    if (!t || t.machineId !== id) throw new NotFoundException('Ferramenta não encontrada.');
    return this.saveTool(id, toolId, toolData(body, true), me);
  }

  @Delete(':id/tools/:toolId')
  @RequirePermissions('machines.manage')
  async deleteTool(@Param('id') id: string, @Param('toolId') toolId: string, @CurrentUser() me: AuthUser) {
    const t = await this.prisma.tool.findUnique({ where: { id: toolId } });
    if (!t || t.machineId !== id) throw new NotFoundException('Ferramenta não encontrada.');
    await this.prisma.tool.delete({ where: { id: toolId } });
    await this.audit.log({ userId: me.id, action: 'excluir', entity: 'tool', entityId: toolId, details: { name: t.name, type: t.type, diametro: Number(t.diameterMm) } });
    return { ok: true };
  }

  private async saveTool(machineId: string, toolId: string | null, data: Record<string, unknown>, me: AuthUser) {
    // V-Bit / Chanfro não podem ser padrão de Corte, Contorno ou Rasgo: cortariam a peça em ângulo.
    const before = toolId ? await this.prisma.tool.findUnique({ where: { id: toolId } }) : null;
    const shape = (data.shape !== undefined ? data.shape : before?.shape) as string | null | undefined;
    const def = (data.defaultFor !== undefined ? data.defaultFor : before?.defaultFor) as ToolType | null | undefined;
    if (shape && ANGLED.includes(shape) && def && ['CORTE', 'CONTORNO', 'RASGO'].includes(def)) {
      throw new BadRequestException('Ferramenta V-Bit ou Chanfro não pode ser a padrão de Corte, Contorno ou Rasgo: ela cortaria em ângulo. Use só quando a usinagem pedir essa ferramenta.');
    }
    return this.prisma.$transaction(async (tx) => {
      // Ao marcar como padrão de um tipo, tira a marca da ferramenta que era padrão.
      if (data.defaultFor) {
        await tx.tool.updateMany({ where: { machineId, defaultFor: data.defaultFor as ToolType, id: toolId ? { not: toolId } : undefined }, data: { defaultFor: null } });
      }
      const t = toolId
        ? await tx.tool.update({ where: { id: toolId }, data })
        : await tx.tool.create({ data: { ...(data as Prisma.ToolUncheckedCreateInput), machineId } });
      await this.audit.log({ userId: me.id, action: toolId ? 'alterar' : 'criar', entity: 'tool', entityId: t.id, details: data }, tx);
      return t;
    });
  }
}
