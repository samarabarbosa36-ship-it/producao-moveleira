import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { Prisma, SecondSideStatus } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { generateOtherSideGcode } from '../cutting/gcode';
import { faceUp } from '../cutting/face-up';
import { loadGcodeMachine } from '../cutting/cut-plans.service';

const include = {
  piece: { select: { id: true, externalId: true, pieceCode: true, name: true, lengthMm: true, widthMm: true, thicknessMm: true, materialRaw: true, furnitureName: true, moduleCode: true, machining: true } },
  lot: { select: { id: true, code: true, client: true, project: { select: { code: true, name: true } } } },
  createdBy: { select: { name: true } },
  doneBy: { select: { name: true } },
} as const;

type Row = Prisma.SecondSideGetPayload<{ include: typeof include }>;

/** Resumo do que tem na face: furos, rasgos e contornos (para a lista). */
function faceSummary(machining: unknown, face: string) {
  const m = machining && typeof machining === 'object' ? (machining as Record<string, unknown>) : {};
  const ops = Array.isArray(m[face]) ? (m[face] as { t?: string }[]) : [];
  const n = (c: string) => ops.filter((o) => String(o.t ?? '').startsWith(c)).length;
  return { holes: n('F'), grooves: n('R'), contours: n('C') };
}

function view(r: Row) {
  const { machining, ...piece } = r.piece;
  return { ...r, piece, faceOps: faceSummary(machining, r.face) };
}

/** Peças que precisam usinar do outro lado: lista, aviso aos gestores de produção e G-code da outra face. */
@Controller('other-side')
export class OtherSideController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** Contador do menu e aviso do painel (só para quem é responsável). */
  @Get('summary')
  @RequirePermissions('lots.view')
  async summary(@CurrentUser() me: AuthUser) {
    const pending = await this.prisma.secondSide.count({ where: { status: 'PENDENTE' } });
    return { pending, responsible: me.permissions.includes('otherside.handle') };
  }

  @Get()
  @RequirePermissions('lots.view')
  async list(@Query('status') status?: string, @Query('lotId') lotId?: string) {
    const where: Prisma.SecondSideWhereInput = {};
    if (status && status !== 'TODOS') {
      if (!(status in SecondSideStatus)) throw new BadRequestException('Status inválido.');
      where.status = status as SecondSideStatus;
    }
    if (lotId) where.lotId = lotId;
    const [rows, responsibles] = await Promise.all([
      this.prisma.secondSide.findMany({ where, include, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 500 }),
      this.prisma.user.findMany({ where: { active: true, OR: [{ role: 'GESTOR' }, { extraPermissions: { has: 'otherside.handle' } }] }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ]);
    return { items: rows.map(view), responsibles };
  }

  /** Enviar uma peça à mão (ex.: prateleira com rasgo de LED embaixo e suporte invisível). */
  @Post()
  @RequirePermissions('lots.view')
  async create(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    const pieceId = str(body, 'pieceId', { required: true })!;
    const notes = str(body, 'notes') ?? null;
    const piece = await this.prisma.piece.findUnique({ where: { id: pieceId }, select: { id: true, lotId: true, machining: true, externalId: true } });
    if (!piece) throw new NotFoundException('Peça não encontrada.');
    // A outra face é a que não vai para cima no plano.
    const face = faceUp(piece.machining) === 'A' ? 'B' : 'A';
    const existing = await this.prisma.secondSide.findUnique({ where: { pieceId_face: { pieceId, face } }, include });
    if (existing && existing.status !== 'CANCELADO') return view(existing);
    const row = existing
      ? await this.prisma.secondSide.update({ where: { id: existing.id }, data: { status: 'PENDENTE', notes, origin: 'manual', createdById: me.id, createdAt: new Date(), doneAt: null, doneById: null }, include })
      : await this.prisma.secondSide.create({ data: { pieceId, lotId: piece.lotId, face, origin: 'manual', notes, createdById: me.id }, include });
    await this.audit.log({ userId: me.id, action: 'enviar_outro_lado', entity: 'piece', entityId: pieceId, details: { face, peca: piece.externalId } });
    return view(row);
  }

  @Post(':id/status')
  @RequirePermissions('otherside.handle')
  async setStatus(@Param('id') id: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    const status = str(body, 'status', { required: true })!;
    if (!(status in SecondSideStatus)) throw new BadRequestException('Status inválido.');
    const r = await this.prisma.secondSide.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Registro não encontrado.');
    const done = status === 'FEITO';
    const row = await this.prisma.secondSide.update({
      where: { id },
      data: { status: status as SecondSideStatus, doneAt: done ? new Date() : null, doneById: done ? me.id : null },
      include,
    });
    await this.audit.log({ userId: me.id, action: 'outro_lado_status', entity: 'piece', entityId: r.pieceId, details: { de: r.status, para: status } });
    return view(row);
  }

  /** G-code só da outra face, com a peça virada no zero da máquina, e os batentes para ela não se mexer. */
  @Get(':id/gcode')
  @RequirePermissions('lots.view')
  async gcode(@Param('id') id: string, @Query('stop') stop?: string) {
    // Tamanho do batente que o pessoal do corte tem à mão: 50 ou 70 mm.
    const stopLen = stop === '50' ? 50 : 70;
    const r = await this.prisma.secondSide.findUnique({ where: { id }, include });
    if (!r) throw new NotFoundException('Registro não encontrado.');
    const { machine, settings } = await loadGcodeMachine(this.prisma);
    const p = r.piece;
    const res = generateOtherSideGcode(
      { label: `Peça ${p.externalId}`, lengthMm: Number(p.lengthMm), widthMm: Number(p.widthMm), thicknessMm: Number(p.thicknessMm), machining: p.machining },
      r.face === 'A' ? 'A' : 'B',
      machine,
      settings,
      stopLen,
    );
    const clean = (v: string) => v.replace(/[\\/:*?"<>|]+/g, '-').trim();
    return {
      fileName: `L${clean(r.lot.code)}_OUTRO_LADO_${clean(p.externalId)}_FACE_${r.face}.nc`,
      content: res.errors.length ? null : res.lines.join('\r\n') + '\r\n',
      errors: res.errors,
      warnings: res.warnings,
      stats: res.stats,
      stops: res.stops,
      stopLenMm: res.stopLenMm,
      piece: res.piece,
      face: r.face,
      table: { x: machine.axisXMm, y: machine.axisYMm },
    };
  }
}
