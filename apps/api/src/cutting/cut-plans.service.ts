import { BadRequestException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { GrainDirection, LotStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/decorators';
import { num, str } from '../common/http';
import { LOT_STATUS_LABELS } from '../lots/lot-status';
import { checkLayout, optimize, OptItem, Rotation } from './optimizer';

/** Status do lote em que um plano novo pode ser gerado. Depois de aprovado/liberado, o plano fica travado. */
export const CAN_GENERATE: LotStatus[] = ['IMPORTADO', 'EM_CONFERENCIA', 'AGUARDANDO_PLANO', 'PLANO_GERADO', 'COM_PENDENCIAS'];

export interface UnplacedEntry {
  pieceId: string;
  copy: number;
  reason: string;
}

/** Veio do material + bandeira de rotação do CSV → regra de rotação da peça. */
export function rotationFor(grain: GrainDirection, csvRotation: boolean | null): Rotation {
  if (grain === 'LENGTH') return 'none';
  if (grain === 'WIDTH') return 'forced';
  // Sem veio: gira livremente, a não ser que o CSV diga que a rotação não é permitida.
  return csvRotation === false ? 'none' : 'free';
}

@Injectable()
export class CutPlansService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async list(lotId: string) {
    const plans = await this.prisma.cutPlan.findMany({
      where: { lotId },
      orderBy: { version: 'desc' },
      include: {
        createdBy: { select: { name: true } },
        approvedBy: { select: { name: true } },
        sheets: { select: { lengthMm: true, widthMm: true, marginMm: true, usedAreaMm2: true } },
      },
    });
    return plans.map(({ sheets, ...p }) => ({
      ...p,
      sheetCount: sheets.length,
      unplacedCount: Array.isArray(p.unplaced) ? p.unplaced.length : 0,
      utilization: utilization(sheets),
    }));
  }

  async get(planId: string) {
    const plan = await this.prisma.cutPlan.findUnique({
      where: { id: planId },
      include: {
        lot: { select: { id: true, code: true, status: true, client: true, project: { select: { code: true, name: true } } } },
        createdBy: { select: { name: true } },
        approvedBy: { select: { name: true } },
        sheets: {
          orderBy: { index: 'asc' },
          include: {
            material: { select: { id: true, code: true, name: true, grain: true, thicknessMm: true } },
            placements: {
              orderBy: [{ yMm: 'asc' }, { xMm: 'asc' }],
              include: {
                piece: {
                  select: {
                    id: true, externalId: true, pieceCode: true, name: true, lengthMm: true, widthMm: true,
                    moduleCode: true, furnitureName: true, edgeTop: true, edgeLeft: true, edgeRight: true, edgeBottom: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!plan) throw new NotFoundException('Plano de corte não encontrado.');
    const unplaced = (plan.unplaced as unknown as UnplacedEntry[]) ?? [];
    const pieces = await this.prisma.piece.findMany({
      where: { id: { in: unplaced.map((u) => u.pieceId) } },
      select: { id: true, externalId: true, pieceCode: true, name: true, lengthMm: true, widthMm: true, materialRaw: true },
    });
    const byId = new Map(pieces.map((p) => [p.id, p]));
    return {
      ...plan,
      utilization: utilization(plan.sheets),
      unplaced: unplaced.map((u) => ({ ...u, piece: byId.get(u.pieceId) ?? null })),
    };
  }

  async generate(lotId: string, body: any, me: AuthUser) {
    const minOffcutLength = num(body, 'minOffcutLengthMm', { min: 0 }) ?? 0;
    const minOffcutWidth = num(body, 'minOffcutWidthMm', { min: 0 }) ?? 0;
    const notes = str(body, 'notes', { max: 1000 });

    const lot = await this.prisma.lot.findUnique({ where: { id: lotId } });
    if (!lot) throw new NotFoundException('Lote não encontrado.');
    if (!CAN_GENERATE.includes(lot.status)) {
      throw new BadRequestException(
        `Não é possível gerar plano com o lote em "${LOT_STATUS_LABELS[lot.status]}". Volte o lote para "Plano de corte gerado" ou "Aguardando plano" antes.`,
      );
    }

    const pieces = await this.prisma.piece.findMany({
      where: { lotId },
      select: {
        id: true, lengthMm: true, widthMm: true, quantity: true, rotation90: true, materialId: true,
        material: { include: { sheetFormats: { where: { active: true } } } },
      },
      orderBy: { importRow: { rowNumber: 'asc' } },
    });
    if (!pieces.length) throw new BadRequestException('O lote não tem peças.');

    const unplaced: UnplacedEntry[] = [];
    const groups = new Map<string, { material: NonNullable<(typeof pieces)[number]['material']>; items: OptItem[] }>();
    for (const p of pieces) {
      const copies = Array.from({ length: Math.max(1, p.quantity) }, (_, i) => i + 1);
      if (!p.material) {
        copies.forEach((copy) => unplaced.push({ pieceId: p.id, copy, reason: 'Peça sem material cadastrado.' }));
        continue;
      }
      if (!p.material.sheetFormats.length) {
        copies.forEach((copy) =>
          unplaced.push({ pieceId: p.id, copy, reason: `Material ${p.material!.code} sem tamanho de chapa cadastrado.` }),
        );
        continue;
      }
      const g = groups.get(p.material.id) ?? { material: p.material, items: [] };
      const rotation = rotationFor(p.material.grain, p.rotation90);
      for (const copy of copies) {
        g.items.push({ key: `${p.id}#${copy}`, length: Number(p.lengthMm), width: Number(p.widthMm), rotation });
      }
      groups.set(p.material.id, g);
    }

    const params: Record<string, unknown> = { minOffcutLengthMm: minOffcutLength, minOffcutWidthMm: minOffcutWidth, materials: [] as unknown[] };
    const sheets: Prisma.CutPlanSheetCreateWithoutPlanInput[] = [];
    let index = 0;
    for (const { material, items } of groups.values()) {
      // Com mais de um tamanho cadastrado, usa a maior chapa.
      const fmt = [...material.sheetFormats].sort((a, b) => Number(b.lengthMm) * Number(b.widthMm) - Number(a.lengthMm) * Number(a.widthMm))[0];
      const sheet = { length: Number(fmt.lengthMm), width: Number(fmt.widthMm), margin: Number(material.marginMm), kerf: Number(material.kerfMm) };
      (params.materials as unknown[]).push({ materialId: material.id, code: material.code, grain: material.grain, ...sheet });
      const r = optimize(items, sheet, { minOffcutLength, minOffcutWidth });
      for (const u of r.unplaced) {
        const [pieceId, copy] = u.key.split('#');
        unplaced.push({ pieceId, copy: Number(copy), reason: u.reason });
      }
      for (const s of r.sheets) {
        const problems = checkLayout(s.placements, sheet);
        if (problems.length) throw new InternalServerErrorException(`Falha interna no otimizador: ${problems[0]}`);
        index++;
        sheets.push({
          index,
          material: { connect: { id: material.id } },
          lengthMm: sheet.length,
          widthMm: sheet.width,
          marginMm: sheet.margin,
          kerfMm: sheet.kerf,
          usedAreaMm2: s.usedArea,
          offcuts: s.offcuts as unknown as Prisma.InputJsonValue,
          placements: {
            create: s.placements.map((pl) => {
              const [pieceId, copy] = pl.key.split('#');
              return {
                piece: { connect: { id: pieceId } },
                copy: Number(copy),
                xMm: pl.x, yMm: pl.y, lengthMm: pl.length, widthMm: pl.width, rotated: pl.rotated,
              };
            }),
          },
        });
      }
    }

    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.lot.findUnique({ where: { id: lotId } });
        if (!current || current.status !== lot.status) {
          throw new BadRequestException('O lote foi alterado por outro usuário. Recarregue a página.');
        }
        const last = await tx.cutPlan.findFirst({ where: { lotId }, orderBy: { version: 'desc' } });
        const version = (last?.version ?? 0) + 1;
        await tx.cutPlan.updateMany({ where: { lotId, status: { not: 'SUBSTITUIDO' } }, data: { status: 'SUBSTITUIDO' } });
        const plan = await tx.cutPlan.create({
          data: {
            lot: { connect: { id: lotId } },
            version,
            params: params as Prisma.InputJsonValue,
            unplaced: unplaced as unknown as Prisma.InputJsonValue,
            notes,
            createdBy: { connect: { id: me.id } },
          },
        });
        // Cria chapa por chapa (com as posições aninhadas) para manter a ordem dos índices.
        for (const s of sheets) await tx.cutPlanSheet.create({ data: { ...s, plan: { connect: { id: plan.id } } } });

        if (lot.status !== 'PLANO_GERADO') {
          await tx.lot.update({ where: { id: lotId }, data: { status: 'PLANO_GERADO' } });
        }
        await tx.lotEvent.create({
          data: {
            lotId, userId: me.id, type: 'plano',
            fromStatus: lot.status, toStatus: 'PLANO_GERADO',
            note: `Plano de corte v${version} gerado: ${sheets.length} chapa(s)${unplaced.length ? `, ${unplaced.length} peça(s) fora do plano` : ''}.`,
          },
        });
        await this.audit.log(
          { userId: me.id, action: 'gerar_plano', entity: 'cut_plan', entityId: plan.id, details: { lotId, version, chapas: sheets.length, foraDoPlano: unplaced.length, params } },
          tx,
        );
        return { id: plan.id, version, sheetCount: sheets.length, unplacedCount: unplaced.length };
      },
      { isolationLevel: 'Serializable', timeout: 60_000 },
    );
  }

  async approve(planId: string, body: any, me: AuthUser) {
    const acceptUnplaced = body?.acceptUnplaced === true;
    return this.prisma.$transaction(
      async (tx) => {
        const plan = await tx.cutPlan.findUnique({ where: { id: planId }, include: { lot: true } });
        if (!plan) throw new NotFoundException('Plano de corte não encontrado.');
        if (plan.status !== 'RASCUNHO') throw new BadRequestException('Só a versão mais recente, ainda não aprovada, pode ser aprovada.');
        const unplaced = Array.isArray(plan.unplaced) ? plan.unplaced.length : 0;
        if (unplaced && !acceptUnplaced) {
          throw new BadRequestException(`Há ${unplaced} peça(s) fora do plano. Confirme que elas serão cortadas por fora (ex.: de retalho) para aprovar.`);
        }
        if (plan.lot.status !== 'PLANO_GERADO') {
          throw new BadRequestException(`O lote está em "${LOT_STATUS_LABELS[plan.lot.status]}"; aprove quando estiver em "Plano de corte gerado".`);
        }
        const r = await tx.cutPlan.updateMany({ where: { id: planId, status: 'RASCUNHO' }, data: { status: 'APROVADO', approvedById: me.id, approvedAt: new Date() } });
        if (r.count !== 1) throw new BadRequestException('O plano foi alterado por outro usuário. Recarregue a página.');
        const l = await tx.lot.updateMany({ where: { id: plan.lotId, status: 'PLANO_GERADO' }, data: { status: 'AGUARDANDO_LIBERACAO' } });
        if (l.count !== 1) throw new BadRequestException('O lote foi alterado por outro usuário. Recarregue a página.');
        await tx.lotEvent.create({
          data: { lotId: plan.lotId, userId: me.id, type: 'plano', fromStatus: 'PLANO_GERADO', toStatus: 'AGUARDANDO_LIBERACAO', note: `Plano de corte v${plan.version} aprovado${unplaced ? ` com ${unplaced} peça(s) fora do plano` : ''}.` },
        });
        await this.audit.log({ userId: me.id, action: 'aprovar_plano', entity: 'cut_plan', entityId: planId, details: { lotId: plan.lotId, version: plan.version, foraDoPlano: unplaced } }, tx);
        return { ok: true };
      },
      { isolationLevel: 'Serializable' },
    );
  }
}

function utilization(sheets: { lengthMm: Prisma.Decimal; widthMm: Prisma.Decimal; marginMm: Prisma.Decimal; usedAreaMm2: Prisma.Decimal }[]) {
  const total = sheets.reduce((s, sh) => s + Number(sh.lengthMm) * Number(sh.widthMm), 0);
  const used = sheets.reduce((s, sh) => s + Number(sh.usedAreaMm2), 0);
  return total ? used / total : 0;
}
