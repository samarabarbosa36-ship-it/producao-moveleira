import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { OffcutStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/decorators';
import { num, str } from '../common/http';

type Tx = Prisma.TransactionClient;

export const OFFCUT_STATUSES = Object.values(OffcutStatus);

/** Próximos códigos sequenciais de retalho (R-000001, R-000002...). Chamar dentro de uma transação. */
export async function nextOffcutCodes(tx: Tx, n: number): Promise<string[]> {
  const last = await tx.offcut.findFirst({ where: { code: { startsWith: 'R-' } }, orderBy: { code: 'desc' }, select: { code: true } });
  const start = last ? Number(last.code.slice(2)) + 1 : 1;
  return Array.from({ length: n }, (_, i) => `R-${String(start + i).padStart(6, '0')}`);
}

/**
 * Lança no estoque as sobras de um plano aprovado (as que o otimizador marcou como aproveitáveis,
 * acima do mínimo informado na geração). Cada sobra vira um retalho DISPONIVEL com a origem anotada.
 */
export async function offcutsFromPlan(tx: Tx, planId: string, userId: string): Promise<number> {
  const plan = await tx.cutPlan.findUnique({
    where: { id: planId },
    include: { lot: { select: { code: true } }, sheets: { orderBy: { index: 'asc' }, select: { index: true, materialId: true, offcuts: true } } },
  });
  if (!plan) return 0;
  const rows: { materialId: string; lengthMm: number; widthMm: number; sourceSheet: number }[] = [];
  for (const s of plan.sheets) {
    const list = Array.isArray(s.offcuts) ? (s.offcuts as unknown as { length: number; width: number }[]) : [];
    for (const o of list) rows.push({ materialId: s.materialId, lengthMm: o.length, widthMm: o.width, sourceSheet: s.index });
  }
  if (!rows.length) return 0;
  const codes = await nextOffcutCodes(tx, rows.length);
  await tx.offcut.createMany({
    data: rows.map((r, i) => ({
      ...r,
      code: codes[i],
      sourcePlanId: planId,
      sourceLotCode: plan.lot.code,
      createdById: userId,
    })),
  });
  return rows.length;
}

const include = {
  material: { select: { id: true, code: true, name: true, thicknessMm: true } },
  sourcePlan: { select: { id: true, version: true, lotId: true } },
  createdBy: { select: { name: true } },
  reservedLot: { select: { id: true, code: true, name: true } },
} as const;

@Injectable()
export class OffcutsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  list(q: { materialId?: string; status?: string; minLength?: string; minWidth?: string; search?: string; planId?: string; livresPara?: string }) {
    const where: Prisma.OffcutWhereInput = {};
    if (q.materialId) where.materialId = q.materialId;
    if (q.planId) where.sourcePlanId = q.planId;
    // livresPara=<lotId>: os livres e os já reservados para esse lote (tela de escolher retalhos). livresPara=novo: só livres.
    if (q.livresPara) where.OR = [{ reservedLotId: null }, ...(q.livresPara !== 'novo' ? [{ reservedLotId: q.livresPara }] : [])];
    if (q.status) {
      const list = q.status.split(',').filter((s) => OFFCUT_STATUSES.includes(s as OffcutStatus)) as OffcutStatus[];
      if (list.length) where.status = { in: list };
    }
    const minL = Number(q.minLength);
    const minW = Number(q.minWidth);
    // Um retalho atende se cabe a peça em qualquer orientação.
    if (minL > 0 || minW > 0) {
      const a = Math.max(minL || 0, minW || 0);
      const b = Math.min(minL || 0, minW || 0);
      where.AND = [...((where.AND as Prisma.OffcutWhereInput[]) ?? []), { OR: [
        { lengthMm: { gte: a }, widthMm: { gte: b } },
        { lengthMm: { gte: b }, widthMm: { gte: a } },
      ] }];
    }
    if (q.search) {
      const s = q.search.trim();
      where.AND = [...((where.AND as Prisma.OffcutWhereInput[]) ?? []), { OR: [{ code: { contains: s, mode: 'insensitive' } }, { location: { contains: s, mode: 'insensitive' } }, { sourceLotCode: { contains: s } }] }];
    }
    return this.prisma.offcut.findMany({ where, include, orderBy: [{ code: 'desc' }], take: 2000 });
  }

  async get(id: string) {
    const o = await this.prisma.offcut.findUnique({ where: { id }, include });
    if (!o) throw new NotFoundException('Retalho não encontrado.');
    return o;
  }

  async create(body: any, me: AuthUser) {
    const materialId = str(body, 'materialId', { required: true })!;
    const lengthMm = num(body, 'lengthMm', { required: true, min: 1 })!;
    const widthMm = num(body, 'widthMm', { required: true, min: 1 })!;
    const location = str(body, 'location', { max: 120 });
    const notes = str(body, 'notes', { max: 1000 });
    const qty = num(body, 'quantity', { min: 1, int: true }) ?? 1;
    if (qty > 100) throw new BadRequestException('Cadastre no máximo 100 retalhos de uma vez.');
    const material = await this.prisma.material.findUnique({ where: { id: materialId } });
    if (!material) throw new BadRequestException('Material não encontrado.');
    return this.prisma.$transaction(
      async (tx) => {
        const codes = await nextOffcutCodes(tx, qty);
        const created = [];
        for (const code of codes) {
          created.push(await tx.offcut.create({ data: { code, materialId, lengthMm, widthMm, location, notes, createdById: me.id }, include }));
        }
        await this.audit.log({ userId: me.id, action: 'cadastrar_retalho', entity: 'offcut', entityId: created[0].id, details: { codes, materialId, lengthMm, widthMm, location } }, tx);
        return created;
      },
      { isolationLevel: 'Serializable' },
    );
  }

  async update(id: string, body: any, me: AuthUser) {
    const before = await this.prisma.offcut.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Retalho não encontrado.');
    const data: Prisma.OffcutUpdateInput = {};
    if (body?.status !== undefined) {
      if (!OFFCUT_STATUSES.includes(body.status)) throw new BadRequestException('Status inválido.');
      data.status = body.status;
    }
    if (body?.location !== undefined) data.location = str(body, 'location', { max: 120 });
    if (body?.notes !== undefined) data.notes = str(body, 'notes', { max: 1000 });
    if (body?.usedNote !== undefined) data.usedNote = str(body, 'usedNote', { max: 500 });
    // Medidas podem ser corrigidas (ex.: retalho recortado), mas nunca para zero.
    if (body?.lengthMm !== undefined) data.lengthMm = num(body, 'lengthMm', { required: true, min: 1 })!;
    if (body?.widthMm !== undefined) data.widthMm = num(body, 'widthMm', { required: true, min: 1 })!;
    if (!Object.keys(data).length) throw new BadRequestException('Nada para alterar.');
    const after = await this.prisma.offcut.update({ where: { id }, data, include });
    const changes: Record<string, { de: unknown; para: unknown }> = {};
    for (const k of Object.keys(data) as (keyof typeof before)[]) {
      const de = before[k] instanceof Prisma.Decimal ? Number(before[k]) : before[k];
      const para = after[k as keyof typeof after] instanceof Prisma.Decimal ? Number(after[k as keyof typeof after]) : after[k as keyof typeof after];
      if (String(de) !== String(para)) changes[k] = { de, para };
    }
    await this.audit.log({ userId: me.id, action: 'alterar_retalho', entity: 'offcut', entityId: id, details: { code: before.code, ...changes } });
    return after;
  }
}
