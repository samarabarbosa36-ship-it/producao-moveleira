import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { num, str } from '../common/http';

/** Motivos oferecidos na tela (o operador também pode escrever outro). */
export const DAMAGE_REASONS = ['Lascou / quebrou', 'Medida errada', 'Usinagem errada', 'Fita de borda', 'Riscado / manchado', 'Material com defeito', 'Outro'];

const csvCell = (v: unknown, d: string) => {
  const s = v === null || v === undefined ? '' : String(v);
  return s.includes(d) || s.includes('"') || /[\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const include = {
  piece: { select: { id: true, externalId: true, pieceCode: true, name: true, lengthMm: true, widthMm: true, thicknessMm: true, materialRaw: true, moduleCode: true, furnitureName: true } },
  lot: { select: { id: true, code: true, client: true, project: { select: { code: true, name: true } } } },
  replacementLot: { select: { id: true, code: true, status: true } },
  reportedBy: { select: { name: true } },
} as const;

@Controller('damages')
export class DamagesController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get('reasons')
  @RequirePermissions('lots.view')
  reasons() {
    return DAMAGE_REASONS;
  }

  /** Procura a peça pelo código (Nome do Ficheiro) ou IdPeca nos lotes que não estão cancelados. */
  @Get('find-piece')
  @RequirePermissions('lots.view')
  async find(@Query('code') code?: string) {
    const c = (code ?? '').trim();
    if (!c) return [];
    return this.prisma.piece.findMany({
      where: { lot: { status: { not: 'CANCELADO' } }, OR: [{ externalId: c }, { qrcode: c }] },
      select: {
        id: true, externalId: true, pieceCode: true, name: true, lengthMm: true, widthMm: true, thicknessMm: true, materialRaw: true, moduleCode: true, quantity: true,
        lot: { select: { id: true, code: true, client: true, status: true, sourceLotId: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
  }

  @Get()
  @RequirePermissions('lots.view')
  list(@Query('status') status?: string) {
    return this.prisma.damage.findMany({
      where: status === 'ABERTA' || status === 'EM_REPOSICAO' ? { status } : {},
      include,
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });
  }

  @Post()
  @RequirePermissions('damages.manage')
  async create(@Body() body: any, @CurrentUser() me: AuthUser) {
    const pieceId = str(body, 'pieceId', { required: true })!;
    const reason = str(body, 'reason', { required: true, max: 120 })!;
    const notes = str(body, 'notes', { max: 1000 });
    const quantity = num(body, 'quantity', { min: 1, int: true }) ?? 1;
    const piece = await this.prisma.piece.findUnique({ where: { id: pieceId }, include: { lot: true } });
    if (!piece) throw new NotFoundException('Peça não encontrada.');
    if (piece.lot.status === 'CANCELADO') throw new BadRequestException('O lote desta peça está cancelado.');
    if (quantity > piece.quantity) throw new BadRequestException(`A peça tem quantidade ${piece.quantity}.`);
    // Evita registrar a mesma peça duas vezes enquanto a primeira avaria está aberta.
    const open = await this.prisma.damage.findFirst({ where: { pieceId, status: 'ABERTA' } });
    if (open) throw new BadRequestException('Esta peça já tem uma avaria aberta, aguardando reposição.');
    const d = await this.prisma.damage.create({ data: { pieceId, lotId: piece.lotId, quantity, reason, notes, reportedById: me.id }, include });
    await this.audit.log({ userId: me.id, action: 'registrar_avaria', entity: 'damage', entityId: d.id, details: { lote: piece.lot.code, peca: piece.externalId, quantity, reason, notes } });
    return d;
  }

  @Delete(':id')
  @RequirePermissions('damages.manage')
  async remove(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    const d = await this.prisma.damage.findUnique({ where: { id }, include: { piece: true } });
    if (!d) throw new NotFoundException('Avaria não encontrada.');
    if (d.status !== 'ABERTA') throw new BadRequestException('A avaria já entrou num lote de reposição.');
    await this.prisma.damage.delete({ where: { id } });
    await this.audit.log({ userId: me.id, action: 'excluir_avaria', entity: 'damage', entityId: id, details: { peca: d.piece.externalId, reason: d.reason } });
    return { ok: true };
  }

  /**
   * Cria um lote de reposição com as peças avariadas (todas do mesmo lote de origem).
   * O lote novo guarda um CSV montado com as linhas originais dessas peças, no mesmo formato do arquivo
   * de origem, e segue o fluxo normal (plano de corte, etiquetas, liberação).
   */
  @Post('replacement-lot')
  @RequirePermissions('damages.manage')
  async replacement(@Body() body: any, @CurrentUser() me: AuthUser) {
    const ids = Array.isArray(body?.damageIds) ? body.damageIds.filter((x: unknown) => typeof x === 'string') : [];
    if (!ids.length) throw new BadRequestException('Escolha as avarias.');
    return this.prisma.$transaction(
      async (tx) => {
        const damages = await tx.damage.findMany({
          where: { id: { in: ids } },
          include: { piece: { include: { importRow: true } }, lot: { include: { import: { include: { file: { select: { fileName: true } } } } } } },
        });
        if (damages.length !== ids.length) throw new BadRequestException('Alguma avaria não foi encontrada. Recarregue a página.');
        if (damages.some((d) => d.status !== 'ABERTA')) throw new BadRequestException('Alguma avaria já entrou em outro lote de reposição. Recarregue a página.');
        const lotIds = new Set(damages.map((d) => d.lotId));
        if (lotIds.size > 1) throw new BadRequestException('Escolha avarias de um lote de origem só (cada lote de reposição pertence a um lote).');
        const src = damages[0].lot;
        const imp = src.import;

        // Código: <lote>-R1, -R2...
        const prev = await tx.lot.count({ where: { sourceLotId: src.id } });
        const code = `${src.code}-R${prev + 1}`;

        // CSV com as linhas originais das peças avariadas.
        const d = imp.delimiter;
        const lines = [imp.headers.map((h) => csvCell(h, d)).join(d)];
        for (const dm of damages) {
          const orig = dm.piece.importRow.original as Record<string, unknown>;
          lines.push(imp.headers.map((h) => csvCell(orig[h], d)).join(d));
        }
        const buf = Buffer.from(lines.join('\r\n') + '\r\n', 'utf8');
        const file = await tx.importFile.create({
          data: { fileName: `Reposição ${code} (avarias de ${imp.file.fileName})`, sizeBytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), content: new Uint8Array(buf) },
        });
        const now = new Date();
        const newImp = await tx.import.create({
          data: {
            status: 'CONFIRMED', fileId: file.id, templateId: imp.templateId, delimiter: d, encoding: 'utf-8', headers: imp.headers,
            mapping: imp.mapping as Prisma.InputJsonValue, createdById: me.id, confirmedAt: now,
          },
        });
        // Reposição leva os mesmos projetos do lote de origem.
        const srcProjects = (await tx.lotProject.findMany({ where: { lotId: src.id }, select: { projectId: true } })).map((x) => x.projectId);
        const lot = await tx.lot.create({
          data: {
            code, projectId: src.projectId, client: src.client, status: 'IMPORTADO', importId: newImp.id, sourceLotId: src.id,
            projects: { create: [...new Set([src.projectId, ...srcProjects])].map((projectId) => ({ projectId })) },
          },
        });
        let row = 2;
        for (const dm of damages) {
          const ir = await tx.importRow.create({
            data: { importId: newImp.id, rowNumber: row++, original: dm.piece.importRow.original as Prisma.InputJsonValue, overrides: dm.piece.importRow.overrides as Prisma.InputJsonValue },
          });
          const { id: _id, lotId: _l, importRowId: _r, createdAt: _c, importRow: _ir, machining, ...rest } = dm.piece;
          await tx.piece.create({
            data: { ...rest, machining: machining === null ? Prisma.JsonNull : (machining as Prisma.InputJsonValue), quantity: dm.quantity, lotId: lot.id, importRowId: ir.id },
          });
        }
        await tx.damage.updateMany({ where: { id: { in: ids } }, data: { status: 'EM_REPOSICAO', replacementLotId: lot.id } });
        const note = `Lote de reposição de ${damages.length} peça(s) avariada(s) do lote ${src.code}.`;
        await tx.lotEvent.create({ data: { lotId: lot.id, userId: me.id, type: 'reposicao', toStatus: 'IMPORTADO', note } });
        await tx.lotEvent.create({ data: { lotId: src.id, userId: me.id, type: 'avaria', note: `${damages.length} peça(s) avariada(s) foram para o lote de reposição ${code}.` } });
        await this.audit.log({ userId: me.id, action: 'criar_lote_reposicao', entity: 'lot', entityId: lot.id, details: { origem: src.code, code, avarias: ids } }, tx);
        return { id: lot.id, code };
      },
      { isolationLevel: 'Serializable' },
    );
  }
}
