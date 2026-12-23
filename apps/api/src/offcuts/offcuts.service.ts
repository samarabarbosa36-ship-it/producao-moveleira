import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { OffcutStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/decorators';
import { num, str } from '../common/http';
import { PushService } from '../common/push.service';
import { cutNote, describeTaken, FREE, logOffcuts, offcutsInPlan, reserveForLot, UNRESERVED } from './reservations';

type Tx = Prisma.TransactionClient;
type Row = Prisma.OffcutGetPayload<{ include: { reservedLot: { select: { id: true; code: true } } } }>;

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
  sourcePlan: { select: { id: true, version: true, lotId: true, status: true, lot: { select: { status: true } } } },
  createdBy: { select: { name: true } },
  reservedLot: { select: { id: true, code: true, name: true, status: true } },
  // Chapa do plano vigente que usa este retalho (para mostrar "chapa 3 do lote 90").
  usedInSheets: {
    where: { plan: { status: { in: ['RASCUNHO', 'APROVADO'] } } },
    select: { index: true, cutAt: true, plan: { select: { id: true, version: true, status: true, lotId: true, lot: { select: { code: true } } } } },
  },
} satisfies Prisma.OffcutInclude;
type Loaded = Prisma.OffcutGetPayload<{ include: typeof include }>;

@Injectable()
export class OffcutsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly push: PushService) {}

  async list(q: { materialId?: string; status?: string; minLength?: string; minWidth?: string; search?: string; planId?: string; livresPara?: string }) {
    const where: Prisma.OffcutWhereInput = {};
    if (q.materialId) where.materialId = q.materialId;
    if (q.planId) where.sourcePlanId = q.planId;
    if (q.livresPara) {
      // livresPara=<lotId>: os livres e os já reservados para esse lote (tela de escolher retalhos). livresPara=novo: só livres.
      where.OR = [FREE, ...(q.livresPara !== 'novo' ? [{ status: 'RESERVADO' as const, reservedLotId: q.livresPara }] : [])];
    } else if (q.status) {
      const list = q.status.split(',').filter((s) => OFFCUT_STATUSES.includes(s as OffcutStatus)) as OffcutStatus[];
      if (list.length) where.status = { in: list };
    }
    const and: Prisma.OffcutWhereInput[] = [];
    const minL = Number(q.minLength);
    const minW = Number(q.minWidth);
    // Um retalho atende se cabe a peça em qualquer orientação.
    if (minL > 0 || minW > 0) {
      const a = Math.max(minL || 0, minW || 0);
      const b = Math.min(minL || 0, minW || 0);
      and.push({ OR: [{ lengthMm: { gte: a }, widthMm: { gte: b } }, { lengthMm: { gte: b }, widthMm: { gte: a } }] });
    }
    if (q.search?.trim()) {
      const s = q.search.trim();
      const has = { contains: s, mode: 'insensitive' as const };
      and.push({ OR: [{ code: has }, { location: has }, { sourceLotCode: { contains: s } }, { reservedLot: { code: { contains: s } } }, { reservedFor: has }, { usedBy: has }, { usedNote: has }] });
    }
    if (and.length) where.AND = and;
    // Usados e descartados: os últimos primeiro.
    const orderBy: Prisma.OffcutOrderByWithRelationInput[] = q.status === 'USADO' ? [{ usedAt: { sort: 'desc', nulls: 'last' } }, { code: 'desc' }] : [{ code: 'desc' }];
    return this.shape(await this.prisma.offcut.findMany({ where, include, orderBy, take: 2000 }));
  }

  /** Quantos em cada situação (números do topo da tela). */
  async summary() {
    const [by, taken] = await Promise.all([
      this.prisma.offcut.groupBy({ by: ['status'], _count: true }),
      this.prisma.offcut.count({ where: { takenFromLotId: { not: null } } }),
    ]);
    const n = (s: OffcutStatus) => by.find((x) => x.status === s)?._count ?? 0;
    return { DISPONIVEL: n('DISPONIVEL'), RESERVADO: n('RESERVADO'), USADO: n('USADO'), DESCARTADO: n('DESCARTADO'), faltando: taken };
  }

  /** Nomes para "quem pegou". */
  people() {
    return this.prisma.teamMember.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
  }

  async get(id: string) {
    const o = await this.prisma.offcut.findUnique({ where: { id }, include });
    if (!o) throw new NotFoundException('Retalho não encontrado.');
    const events = await this.prisma.offcutEvent.findMany({ where: { offcutId: id }, orderBy: { createdAt: 'desc' }, take: 200 });
    return { ...(await this.shape([o]))[0], events };
  }

  /** Acrescenta se a sobra ainda está na chapa: "ainda não cortada" ou, se o plano foi refeito, "não existe". */
  private async shape(list: Loaded[]) {
    const lots = new Map((await this.prisma.lot.findMany({
      where: { id: { in: [...new Set(list.flatMap((o) => (o.takenFromLotId ? [o.takenFromLotId] : [])))] } }, select: { id: true, code: true },
    })).map((l) => [l.id, l]));
    const planIds = [...new Set(list.flatMap((o) => (o.sourcePlanId && o.status !== 'USADO' ? [o.sourcePlanId] : [])))];
    const uncut = planIds.length ? await this.prisma.cutPlanSheet.findMany({ where: { planId: { in: planIds }, cutAt: null }, select: { planId: true, index: true } }) : [];
    const pending = new Set(uncut.map((s) => `${s.planId}:${s.index}`));
    return list.map((o) => {
      const waiting = o.status !== 'USADO' && !!o.sourcePlan && pending.has(`${o.sourcePlanId}:${o.sourceSheet}`);
      const sheet = o.usedInSheets.find((s) => s.plan.lotId === (o.reservedLotId ?? s.plan.lotId));
      return {
        ...o, usedInSheets: undefined,
        sheet: sheet ? { index: sheet.index, cut: !!sheet.cutAt, planStatus: sheet.plan.status, lotId: sheet.plan.lotId, lotCode: sheet.plan.lot.code } : null,
        takenFrom: o.takenFromLotId ? lots.get(o.takenFromLotId) ?? null : null,
        // Lote antigo, terminado sem marcar chapa por chapa, conta como cortado.
        origin: !waiting || o.sourcePlan!.lot.status === 'FINALIZADO' ? 'OK' : o.sourcePlan!.status === 'SUBSTITUIDO' ? 'NAO_EXISTE' : 'NAO_CORTADO',
      };
    });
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
    const before = await this.prisma.offcut.findUnique({ where: { id }, include: { reservedLot: { select: { code: true } } } });
    if (!before) throw new NotFoundException('Retalho não encontrado.');
    // Situação só muda pelas ações (usar, reservar, liberar, descartar, devolver), que têm as travas e o histórico.
    if (body?.status !== undefined && body.status !== before.status) {
      if (!OFFCUT_STATUSES.includes(body.status)) throw new BadRequestException('Status inválido.');
      const note = str(body, 'usedNote', { max: 500 }) || undefined;
      if (body.status === 'USADO') await this.use(id, { purpose: note, person: me.name }, me);
      else if (body.status === 'RESERVADO') await this.reserve(id, { person: note }, me);
      else if (body.status === 'DESCARTADO') await this.discard(id, { reason: note }, me);
      else if (before.status === 'RESERVADO') await this.release(id, { reason: note }, me);
      else await this.giveBack(id, me);
    }
    const data: Prisma.OffcutUpdateInput = {};
    if (body?.location !== undefined) data.location = str(body, 'location', { max: 120 });
    if (body?.notes !== undefined) data.notes = str(body, 'notes', { max: 1000 });
    // Medidas podem ser corrigidas (ex.: retalho recortado), mas nunca para zero.
    if (body?.lengthMm !== undefined) data.lengthMm = num(body, 'lengthMm', { required: true, min: 1 })!;
    if (body?.widthMm !== undefined) data.widthMm = num(body, 'widthMm', { required: true, min: 1 })!;
    const resized = (data.lengthMm !== undefined && Number(data.lengthMm) !== Number(before.lengthMm)) || (data.widthMm !== undefined && Number(data.widthMm) !== Number(before.widthMm));
    if (resized && before.reservedLot) {
      throw new BadRequestException(`O retalho ${before.code} está reservado para o lote ${before.reservedLot.code} e o plano usa estas medidas. Libere o retalho antes de mudar o tamanho.`);
    }
    if (!Object.keys(data).length) {
      if (body?.status === undefined) throw new BadRequestException('Nada para alterar.');
      return this.get(id);
    }
    const after = await this.prisma.offcut.update({ where: { id }, data });
    const changes: Record<string, { de: unknown; para: unknown }> = {};
    const plain = (v: unknown) => (v instanceof Prisma.Decimal ? Number(v) : v);
    for (const k of Object.keys(data) as ('location' | 'notes' | 'lengthMm' | 'widthMm')[]) {
      const de = plain(before[k]), para = plain(after[k]);
      if (String(de) !== String(para)) changes[k] = { de, para };
    }
    const LABEL: Record<string, string> = { location: 'local', notes: 'observações', lengthMm: 'comprimento', widthMm: 'largura' };
    const note = Object.entries(changes).map(([k, c]) => `${LABEL[k]}: ${c.de ?? '—'} → ${c.para ?? '—'}`).join('; ');
    if (note) await logOffcuts(this.prisma, [id], 'ALTERACAO', me.name, { note: note.slice(0, 500) });
    if (body?.status === undefined || note) await this.audit.log({ userId: me.id, action: 'alterar_retalho', entity: 'offcut', entityId: id, details: { code: before.code, ...changes } });
    return this.get(id);
  }

  /**
   * Trava o retalho durante a ação (duas pessoas ao mesmo tempo: a segunda vê o resultado da primeira) e aplica a regra
   * dos reservados: quem está num lote só sai com force + permissão "offcuts.release" + motivo.
   */
  private async locked<T>(id: string, fn: (tx: Tx, o: Row) => Promise<T>) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Offcut" WHERE id = ${id} FOR UPDATE`;
      const o = await tx.offcut.findUnique({ where: { id }, include: { reservedLot: { select: { id: true, code: true } } } });
      if (!o) throw new NotFoundException('Retalho não encontrado.');
      return fn(tx, o);
    });
  }

  private lotGuard(o: Row, force: boolean, me: AuthUser) {
    if (!o.reservedLot) return;
    if (!force) throw new BadRequestException(`O retalho ${o.code} está reservado para o lote ${o.reservedLot.code} e não pode ser usado para outra coisa.`);
    if (!me.permissions.includes('offcuts.release')) throw new ForbiddenException('Só o administrador ou o gestor pode mexer em retalho reservado para um lote.');
  }

  /** O lote perdeu um retalho que o plano ia usar: marca, escreve no histórico do lote e devolve quem avisar. */
  private async tellLot(tx: Tx, o: Row, me: AuthUser, text: string) {
    const lot = o.reservedLot;
    if (!lot || !(await offcutsInPlan(tx, lot.id)).has(o.id)) return null;
    await tx.offcut.update({ where: { id: o.id }, data: { takenFromLotId: lot.id } });
    await tx.lotEvent.create({ data: { lotId: lot.id, userId: me.id, type: 'retalho', note: `${text} O plano de corte precisa ser gerado de novo.` } });
    const plan = await tx.cutPlan.findFirst({ where: { lotId: lot.id, status: { in: ['RASCUNHO', 'APROVADO'] } }, orderBy: { version: 'desc' }, select: { createdById: true, approvedById: true } });
    return { lot, users: [plan?.createdById, plan?.approvedById].filter((u) => u && u !== me.id), text };
  }

  private notify(w: Awaited<ReturnType<OffcutsService['tellLot']>>) {
    if (w) void this.push.toUsers(w.users, { title: `Lote ${w.lot.code} ficou sem um retalho`, body: `${w.text} Gere o plano de corte de novo.`, url: `/lotes/${w.lot.id}`, tag: `retalho-${w.lot.id}` });
  }

  /** Alguém usou o retalho: quem, para quê e, se sobrou pedaço, o pedaço entra como retalho novo. */
  async use(id: string, body: any, me: AuthUser) {
    const person = str(body, 'person', { max: 120 })?.trim() || me.name;
    const purpose = str(body, 'purpose', { max: 500 })?.trim();
    if (!purpose) throw new BadRequestException('Escreva para que o retalho foi usado.');
    const restL = num(body, 'restLengthMm', { min: 1 }), restW = num(body, 'restWidthMm', { min: 1 });
    if ((restL == null) !== (restW == null)) throw new BadRequestException('Informe o comprimento e a largura do pedaço que sobrou.');
    const r = await this.locked(id, async (tx, o) => {
      if (o.status === 'USADO' || o.status === 'DESCARTADO') throw new BadRequestException(`O retalho já saiu do estoque: ${await describeTaken(tx, [id])}.`);
      this.lotGuard(o, body?.force === true, me);
      const warn = await this.tellLot(tx, o, me, `Retalho ${o.code} foi usado por ${person} para: ${purpose}.`);
      await tx.offcut.update({ where: { id }, data: { ...UNRESERVED, status: 'USADO', usedBy: person, usedAt: new Date(), usedNote: purpose } });
      await logOffcuts(tx, [id], 'USO', me.name, { person, note: purpose, lotCode: o.reservedLot?.code ?? null });
      let rest: string | null = null;
      if (restL && restW) {
        const big = [Number(o.lengthMm), Number(o.widthMm)].sort((a, b) => b - a), small = [restL, restW].sort((a, b) => b - a);
        if (small[0] > big[0] || small[1] > big[1] || (small[0] === big[0] && small[1] === big[1])) throw new BadRequestException('O pedaço que sobrou tem que ser menor que o retalho.');
        // Uma pessoa de cada vez cria código novo, para não repetir o número.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('offcut-code'))`;
        [rest] = await nextOffcutCodes(tx, 1);
        const n = await tx.offcut.create({ data: { code: rest, materialId: o.materialId, lengthMm: restL, widthMm: restW, location: o.location, notes: `Sobra do ${o.code}`, createdById: me.id } });
        await logOffcuts(tx, [n.id], 'CADASTRO', me.name, { note: `Sobrou do ${o.code}` });
      }
      await this.audit.log({ userId: me.id, action: 'usar_retalho', entity: 'offcut', entityId: id, details: { code: o.code, quem: person, para: purpose, tiradoDoLote: o.reservedLot?.code ?? null, sobra: rest } }, tx);
      return { warn, rest };
    });
    this.notify(r.warn);
    return { ...(await this.get(id)), restCode: r.rest };
  }

  /** Reserva à mão, para uma pessoa ou serviço sem lote. */
  async reserve(id: string, body: any, me: AuthUser) {
    const person = str(body, 'person', { max: 200 })?.trim();
    if (!person) throw new BadRequestException('Escreva para quem ou para que é a reserva.');
    await this.locked(id, async (tx, o) => {
      if (o.status !== 'DISPONIVEL' || o.reservedLot) throw new BadRequestException(`Não dá para reservar: ${await describeTaken(tx, [id])}.`);
      await tx.offcut.update({ where: { id }, data: { status: 'RESERVADO', reservedFor: person, reservedAt: new Date(), reservedAuto: false } });
      await logOffcuts(tx, [id], 'RESERVA', me.name, { person });
      await this.audit.log({ userId: me.id, action: 'reservar_retalho', entity: 'offcut', entityId: id, details: { code: o.code, para: person } }, tx);
    });
    return this.get(id);
  }

  async release(id: string, body: any, me: AuthUser) {
    const reason = str(body, 'reason', { max: 500 })?.trim() || null;
    const warn = await this.locked(id, async (tx, o) => {
      if (o.status !== 'RESERVADO') throw new BadRequestException('Este retalho não está reservado.');
      this.lotGuard(o, true, me);
      if (o.reservedLot && !reason) throw new BadRequestException('Escreva o motivo para liberar o retalho do lote.');
      const w = await this.tellLot(tx, o, me, `Retalho ${o.code} foi liberado por ${me.name}: ${reason}.`);
      await tx.offcut.update({ where: { id }, data: { ...UNRESERVED, status: 'DISPONIVEL' } });
      await logOffcuts(tx, [id], 'LIBERACAO', me.name, { lotCode: o.reservedLot?.code ?? null, note: reason ?? (o.reservedFor ? `Era de ${o.reservedFor}` : null) });
      await this.audit.log({ userId: me.id, action: 'liberar_retalho', entity: 'offcut', entityId: id, details: { code: o.code, lote: o.reservedLot?.code ?? null, motivo: reason } }, tx);
      return w;
    });
    this.notify(warn);
    return this.get(id);
  }

  async discard(id: string, body: any, me: AuthUser) {
    const reason = str(body, 'reason', { max: 500 })?.trim();
    if (!reason) throw new BadRequestException('Escreva por que o retalho foi descartado.');
    const warn = await this.locked(id, async (tx, o) => {
      if (o.status === 'USADO' || o.status === 'DESCARTADO') throw new BadRequestException(`O retalho já saiu do estoque: ${await describeTaken(tx, [id])}.`);
      this.lotGuard(o, body?.force === true, me);
      const w = await this.tellLot(tx, o, me, `Retalho ${o.code} foi descartado por ${me.name}: ${reason}.`);
      await tx.offcut.update({ where: { id }, data: { ...UNRESERVED, status: 'DESCARTADO', usedBy: me.name, usedAt: new Date(), usedNote: reason } });
      await logOffcuts(tx, [id], 'DESCARTE', me.name, { note: reason, lotCode: o.reservedLot?.code ?? null });
      await this.audit.log({ userId: me.id, action: 'descartar_retalho', entity: 'offcut', entityId: id, details: { code: o.code, motivo: reason, tiradoDoLote: o.reservedLot?.code ?? null } }, tx);
      return w;
    });
    this.notify(warn);
    return this.get(id);
  }

  /** Não foi usado, ou voltou inteiro: retorna ao estoque. Se um lote ainda espera por ele, volta reservado para o lote. */
  async giveBack(id: string, me: AuthUser) {
    await this.locked(id, async (tx, o) => {
      if (o.status !== 'USADO' && o.status !== 'DESCARTADO') throw new BadRequestException('Este retalho já está no estoque.');
      const sheets = await tx.cutPlanSheet.findMany({ where: { offcutId: id, plan: { status: { in: ['RASCUNHO', 'APROVADO'] } } }, select: { index: true, cutAt: true, plan: { select: { version: true, lotId: true, lot: { select: { code: true } } } } } });
      const cut = sheets.find((s) => o.usedNote === cutNote(s.plan.lot.code, s.plan.version, s.index));
      if (cut) throw new BadRequestException(`Este retalho é a chapa ${cut.index} do lote ${cut.plan.lot.code}. Desmarque o corte da chapa ou refaça o plano para ele voltar.`);
      const lotId = o.takenFromLotId && sheets.some((s) => !s.cutAt && s.plan.lotId === o.takenFromLotId) ? o.takenFromLotId : null;
      const lot = lotId ? await tx.lot.findUnique({ where: { id: lotId }, select: { id: true, code: true } }) : null;
      await tx.offcut.update({ where: { id }, data: { ...UNRESERVED, status: 'DISPONIVEL', usedBy: null, usedAt: null, usedNote: null, takenFromLotId: null } });
      await logOffcuts(tx, [id], 'DEVOLUCAO', me.name, { note: 'Voltou para o estoque' });
      if (lot) {
        await reserveForLot(tx, lot, [id], me, { auto: true, strict: true, note: 'Voltou para o plano do lote' });
        await tx.lotEvent.create({ data: { lotId: lot.id, userId: me.id, type: 'retalho', note: `Retalho ${o.code} voltou e está guardado para este lote de novo.` } });
      }
      await this.audit.log({ userId: me.id, action: 'devolver_retalho', entity: 'offcut', entityId: id, details: { code: o.code, lote: lot?.code ?? null } }, tx);
    });
    return this.get(id);
  }
}
