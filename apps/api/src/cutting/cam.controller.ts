import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { AnchorX, AnchorY, camResults, CamDesign, fitDesign, validateCam } from './cam';
import { loadGcodeMachine } from './cut-plans.service';

const ANCHOR_X: AnchorX[] = ['esquerda', 'direita', 'centro', 'esticar'];
const ANCHOR_Y: AnchorY[] = ['baixo', 'cima', 'centro', 'esticar'];

const n = (v: unknown, what: string, min = 0.01, max = 10000) => {
  const x = Number(v);
  if (!Number.isFinite(x) || x < min || x > max) throw new BadRequestException(`${what} inválido.`);
  return x;
};
const design = (v: unknown): CamDesign => {
  try {
    return validateCam(v);
  } catch (e) {
    throw new BadRequestException((e as Error).message);
  }
};

/** Desenho de usinagem estilo Aspire: prévia dos percursos e modelos salvos. */
@Controller('cam')
export class CamController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** Caminhos que a ferramenta vai fazer (sistema da peça), para desenhar na tela antes de salvar. */
  @Post('preview')
  @RequirePermissions('lots.view')
  async preview(@Body() body: any) {
    const d = design(body?.design);
    const T = n(body?.thicknessMm, 'Espessura', 1, 200);
    const { machine, settings } = await loadGcodeMachine(this.prisma);
    return camResults(d, machine.tools ?? [], T, settings.cutZ).map((r) => ({
      id: r.toolpath.id,
      tool: r.tool ? { id: r.tool.id, number: r.tool.number, name: r.tool.name, diameterMm: r.tool.diameterMm } : null,
      z: r.passes.map((p) => p.z),
      paths: (r.passes[r.passes.length - 1]?.paths ?? []).map((p) => p.pts.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])),
      warnings: r.warnings,
    }));
  }

  @Get('templates')
  @RequirePermissions('lots.view')
  list() {
    return this.prisma.camTemplate.findMany({ orderBy: { name: 'asc' } });
  }

  @Post('templates')
  @RequirePermissions('cutplans.manage')
  async create(@Body() body: any, @CurrentUser() me: AuthUser) {
    const data = this.data(body);
    if (await this.prisma.camTemplate.findUnique({ where: { name: data.name } })) throw new BadRequestException('Já existe um modelo com esse nome.');
    const t = await this.prisma.camTemplate.create({ data: { ...data, updatedById: me.id } });
    await this.audit.log({ userId: me.id, action: 'criar_modelo_desenho', entity: 'camTemplate', entityId: t.id, details: { nome: t.name } });
    return t;
  }

  @Patch('templates/:id')
  @RequirePermissions('cutplans.manage')
  async update(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const old = await this.prisma.camTemplate.findUnique({ where: { id } });
    if (!old) throw new NotFoundException('Modelo não encontrado.');
    const data = this.data(body);
    const clash = await this.prisma.camTemplate.findUnique({ where: { name: data.name } });
    if (clash && clash.id !== id) throw new BadRequestException('Já existe um modelo com esse nome.');
    const t = await this.prisma.camTemplate.update({ where: { id }, data: { ...data, updatedById: me.id } });
    await this.audit.log({ userId: me.id, action: 'alterar_modelo_desenho', entity: 'camTemplate', entityId: id, details: { antes: old.design as Prisma.InputJsonValue } });
    return t;
  }

  @Delete('templates/:id')
  @RequirePermissions('cutplans.manage')
  async remove(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    const old = await this.prisma.camTemplate.findUnique({ where: { id } });
    if (!old) throw new NotFoundException('Modelo não encontrado.');
    await this.prisma.camTemplate.delete({ where: { id } });
    await this.audit.log({ userId: me.id, action: 'excluir_modelo_desenho', entity: 'camTemplate', entityId: id, details: { nome: old.name, desenho: old.design as Prisma.InputJsonValue } });
    return { ok: true };
  }

  /** Modelo ajustado para uma peça (W × L), com ids novos para somar ao desenho que a peça já tem. */
  @Post('templates/:id/fit')
  @RequirePermissions('lots.view')
  async fit(@Param('id') id: string, @Body() body: any) {
    const t = await this.prisma.camTemplate.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Modelo não encontrado.');
    const W = n(body?.widthMm, 'Largura');
    const L = n(body?.lengthMm, 'Comprimento');
    const fitted = fitDesign(t.design as unknown as CamDesign, Number(t.refWidthMm), Number(t.refLengthMm), W, L, t.anchorX as AnchorX, t.anchorY as AnchorY, !!body?.mirror);
    const ids = new Map(fitted.vectors.map((v) => [v.id, randomUUID().slice(0, 8)]));
    return {
      vectors: fitted.vectors.map((v) => ({ ...v, id: ids.get(v.id)! })),
      toolpaths: fitted.toolpaths.map((tp) => ({ ...tp, id: randomUUID().slice(0, 8), vectors: tp.vectors.map((v) => ids.get(v)!).filter(Boolean) })),
    };
  }

  private data(body: any) {
    const name = String(body?.name ?? '').trim().slice(0, 80);
    if (!name) throw new BadRequestException('Dê um nome ao modelo.');
    const d = design(body?.design);
    if (!d.vectors.length) throw new BadRequestException('O modelo não tem nenhum vetor.');
    const anchorX = ANCHOR_X.includes(body?.anchorX) ? body.anchorX : 'esquerda';
    const anchorY = ANCHOR_Y.includes(body?.anchorY) ? body.anchorY : 'baixo';
    return {
      name,
      design: d as unknown as Prisma.InputJsonValue,
      refWidthMm: n(body?.refWidthMm, 'Largura da peça'),
      refLengthMm: n(body?.refLengthMm, 'Comprimento da peça'),
      anchorX,
      anchorY,
      notes: body?.notes ? String(body.notes).slice(0, 500) : null,
    };
  }
}
