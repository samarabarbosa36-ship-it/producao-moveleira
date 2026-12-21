import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { STAGES } from './scans.service';

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const median = (l: number[]) => {
  if (!l.length) return null;
  const s = [...l].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const MAINT_UNITS: Record<string, string> = { DIAS: 'dias', CHAPAS: 'chapas cortadas', PECAS_FITAGEM: 'peças fitadas' };
const SECTORS = [...STAGES, 'Embalagem'] as const;

/**
 * Produtividade da fábrica, só com o que já é registrado: bipagens das etapas (Corte, Duplagem, Fitagem), chapas marcadas
 * como cortadas e peças embaladas. E a manutenção preventiva das máquinas (a cada N dias, chapas ou peças fitadas).
 */
@Injectable()
export class ProductivityService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private range(de?: string, ate?: string) {
    const ok = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
    const now = new Date();
    const to = ok(ate) ? new Date(`${ate}T00:00:00`) : new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const from = ok(de) ? new Date(`${de}T00:00:00`) : new Date(to.getFullYear(), to.getMonth(), to.getDate() - 29);
    const end = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1);
    if (from >= end) throw new BadRequestException('Período inválido.');
    if (end.getTime() - from.getTime() > 370 * 86400000) throw new BadRequestException('Escolha no máximo um ano.');
    return { from, end };
  }

  async report(de?: string, ate?: string) {
    const { from, end } = this.range(de, ate);
    const [scans, packs, sheets] = await Promise.all([
      this.prisma.pieceScan.findMany({
        where: { createdAt: { gte: from, lt: end } },
        select: { pieceId: true, stage: true, createdAt: true, user: { select: { id: true, name: true } }, piece: { select: { lengthMm: true, widthMm: true, quantity: true } } },
      }),
      this.prisma.packItem.findMany({
        where: { createdAt: { gte: from, lt: end }, kind: 'PECA' },
        select: { pieceId: true, createdAt: true, user: { select: { id: true, name: true } }, piece: { select: { lengthMm: true, widthMm: true, quantity: true } } },
      }),
      this.prisma.cutPlanSheet.findMany({
        where: { cutAt: { gte: from, lt: end } },
        select: { cutAt: true, lengthMm: true, widthMm: true, usedAreaMm2: true, cutBy: { select: { id: true, name: true } } },
      }),
    ]);
    type Ev = { stage: string; day: string; at: Date; pieceId: string | null; user: { id: string; name: string }; m2: number; qty: number };
    const area = (p: { lengthMm: unknown; widthMm: unknown; quantity: number } | null) => (p ? (Number(p.lengthMm) * Number(p.widthMm)) / 1e6 : 0);
    const evs: Ev[] = [
      ...scans.map((s) => ({ stage: s.stage, day: localDay(s.createdAt), at: s.createdAt, pieceId: s.pieceId, user: s.user, m2: area(s.piece), qty: 1 })),
      ...packs.map((p) => ({ stage: 'Embalagem', day: localDay(p.createdAt), at: p.createdAt, pieceId: p.pieceId, user: p.user, m2: area(p.piece), qty: 1 })),
    ];

    // Dias do período (para a tabela por dia, inclusive os sem produção).
    const days: string[] = [];
    for (let d = new Date(from); d < end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) days.push(localDay(d));
    const byDay = days.map((day) => {
      const e = evs.filter((x) => x.day === day);
      const sh = sheets.filter((x) => localDay(x.cutAt!) === day);
      return {
        day, weekday: new Date(`${day}T12:00:00`).getDay(),
        sheets: sh.length,
        stages: Object.fromEntries(SECTORS.map((st) => [st, e.filter((x) => x.stage === st).length])),
        m2: Object.fromEntries(SECTORS.map((st) => [st, r1(e.filter((x) => x.stage === st).reduce((a, x) => a + x.m2, 0))])),
      };
    });
    const worked = (st: string) => byDay.filter((d) => d.stages[st] > 0).length;
    const sectors = SECTORS.map((st) => {
      const e = evs.filter((x) => x.stage === st);
      const w = worked(st);
      const best = byDay.reduce((b, d) => (d.stages[st] > (b?.stages[st] ?? 0) ? d : b), null as (typeof byDay)[number] | null);
      return { stage: st, pieces: e.length, m2: r1(e.reduce((a, x) => a + x.m2, 0)), daysWorked: w, perDay: w ? r1(e.length / w) : 0, best: best && best.stages[st] ? { day: best.day, pieces: best.stages[st] } : null };
    });
    const sheetDays = byDay.filter((d) => d.sheets > 0).length;

    // Por pessoa e etapa.
    const people = new Map<string, { name: string; stages: Record<string, number>; total: number }>();
    for (const e of evs) {
      const p = people.get(e.user.id) ?? { name: e.user.name, stages: {}, total: 0 };
      p.stages[e.stage] = (p.stages[e.stage] ?? 0) + 1;
      p.total++;
      people.set(e.user.id, p);
    }
    for (const s of sheets) if (s.cutBy) {
      const p = people.get(s.cutBy.id) ?? { name: s.cutBy.name, stages: {}, total: 0 };
      p.stages.Chapas = (p.stages.Chapas ?? 0) + 1;
      people.set(s.cutBy.id, p);
    }

    // Tempo entre etapas: das peças que passaram pelas duas no período (mediana em horas).
    const ids = [...new Set(evs.map((e) => e.pieceId).filter((x): x is string => !!x))];
    const [allScans, allPacks] = ids.length
      ? await Promise.all([
          this.prisma.pieceScan.findMany({ where: { pieceId: { in: ids } }, select: { pieceId: true, stage: true, createdAt: true } }),
          this.prisma.packItem.findMany({ where: { pieceId: { in: ids } }, select: { pieceId: true, createdAt: true } }),
        ])
      : [[], []];
    const at = new Map<string, Record<string, number>>();
    for (const s of allScans) at.set(s.pieceId, { ...(at.get(s.pieceId) ?? {}), [s.stage]: s.createdAt.getTime() });
    for (const p of allPacks) if (p.pieceId) at.set(p.pieceId, { ...(at.get(p.pieceId) ?? {}), Embalagem: p.createdAt.getTime() });
    const pairs: [string, string][] = [['Corte', 'Duplagem'], ['Corte', 'Fitagem'], ['Duplagem', 'Fitagem'], ['Fitagem', 'Embalagem'], ['Corte', 'Embalagem']];
    const flow = pairs.map(([a, b]) => {
      const hrs: number[] = [];
      for (const t of at.values()) if (t[a] && t[b] && t[b] >= t[a] && t[b] >= from.getTime() && t[b] < end.getTime()) hrs.push((t[b] - t[a]) / 3600000);
      const med = median(hrs);
      return { from: a, to: b, pieces: hrs.length, medianHours: med == null ? null : r1(med), p90Hours: hrs.length ? r1([...hrs].sort((x, y) => x - y)[Math.floor(hrs.length * 0.9)]) : null };
    }).filter((f) => f.pieces > 0);

    return {
      from: localDay(from), to: localDay(new Date(end.getTime() - 86400000)),
      sectors,
      sheets: { total: sheets.length, perDay: sheetDays ? r1(sheets.length / sheetDays) : 0, m2: r1(sheets.reduce((a, s) => a + (Number(s.lengthMm) * Number(s.widthMm)) / 1e6, 0)), usage: sheets.length ? r2((sheets.reduce((a, s) => a + Number(s.usedAreaMm2), 0) / sheets.reduce((a, s) => a + Number(s.lengthMm) * Number(s.widthMm), 0)) * 100) : null },
      byDay,
      people: [...people.values()].sort((a, b) => b.total - a.total),
      flow,
      sectorsList: SECTORS,
    };
  }

  // ---------- Manutenção preventiva ----------

  private async usageSince(unit: string, since: Date) {
    if (unit === 'CHAPAS') return this.prisma.cutPlanSheet.count({ where: { cutAt: { gt: since } } });
    if (unit === 'PECAS_FITAGEM') return this.prisma.pieceScan.count({ where: { stage: 'Fitagem', createdAt: { gt: since } } });
    return Math.floor((Date.now() - since.getTime()) / 86400000);
  }

  /** Ritmo dos últimos 30 dias (chapas ou peças por dia) para estimar quando vence. */
  private async ratePerDay(unit: string) {
    if (unit === 'DIAS') return 1;
    const since = new Date(Date.now() - 30 * 86400000);
    return (await this.usageSince(unit, since)) / 30;
  }

  async plans() {
    const rows = await this.prisma.maintenancePlan.findMany({
      orderBy: [{ active: 'desc' }, { equipment: 'asc' }, { task: 'asc' }],
      include: { machine: { select: { id: true, name: true } }, logs: { orderBy: { doneAt: 'desc' }, take: 5 } },
    });
    const rate: Record<string, number> = {};
    const out = [];
    for (const p of rows) {
      const since = p.lastDoneAt ?? p.createdAt;
      const used = await this.usageSince(p.unit, since);
      rate[p.unit] ??= await this.ratePerDay(p.unit);
      const left = p.every - used;
      const daysLeft = rate[p.unit] > 0 ? Math.round(left / rate[p.unit]) : null;
      const pct = p.every > 0 ? used / p.every : 0;
      out.push({
        id: p.id, machine: p.machine, equipment: p.equipment, task: p.task, every: p.every, unit: p.unit, unitLabel: MAINT_UNITS[p.unit] ?? p.unit,
        notes: p.notes, active: p.active, lastDoneAt: p.lastDoneAt, used, left, pct: r2(pct * 100),
        status: !p.active ? 'PAUSADA' : pct >= 1 ? 'VENCIDA' : pct >= 0.8 ? 'PROXIMA' : 'EM_DIA',
        dueInDays: p.active ? daysLeft : null,
        logs: p.logs.map((l) => ({ id: l.id, doneAt: l.doneAt, userName: l.userName, note: l.note, cost: l.cost == null ? null : Number(l.cost) })),
      });
    }
    const machines = await this.prisma.machine.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true } });
    return { plans: out, machines, units: MAINT_UNITS };
  }

  async savePlan(id: string | null, b: { machineId: string | null; equipment: string | null; task: string; every: number; unit: string; notes: string | null; active?: boolean; lastDoneAt?: string | null }, userId: string) {
    if (!MAINT_UNITS[b.unit]) throw new BadRequestException('Escolha de quanto em quanto tempo.');
    if (!Number.isInteger(b.every) || b.every < 1 || b.every > 100000) throw new BadRequestException('Intervalo inválido.');
    const m = b.machineId ? await this.prisma.machine.findUnique({ where: { id: b.machineId } }) : null;
    if (b.machineId && !m) throw new BadRequestException('Máquina não encontrada.');
    const equipment = (b.equipment?.trim() || m?.name || '').slice(0, 80);
    if (!equipment) throw new BadRequestException('Escolha a máquina ou escreva o equipamento.');
    if (b.lastDoneAt && !/^\d{4}-\d{2}-\d{2}$/.test(b.lastDoneAt)) throw new BadRequestException('Data inválida.');
    const data = {
      machineId: m?.id ?? null, equipment, task: b.task, every: b.every, unit: b.unit, notes: b.notes,
      ...(b.active !== undefined ? { active: b.active } : {}),
      ...(b.lastDoneAt !== undefined ? { lastDoneAt: b.lastDoneAt ? new Date(`${b.lastDoneAt}T12:00:00`) : null } : {}),
    };
    const r = id ? await this.prisma.maintenancePlan.update({ where: { id }, data }) : await this.prisma.maintenancePlan.create({ data });
    await this.audit.log({ userId, action: id ? 'manutencao-alterar' : 'manutencao-criar', entity: 'maintenance', entityId: r.id, details: { equipamento: equipment, tarefa: b.task, a_cada: `${b.every} ${MAINT_UNITS[b.unit]}` } });
    return { id: r.id };
  }

  async done(id: string, b: { doneAt: string | null; note: string | null; cost: number | null }, userId: string) {
    const p = await this.prisma.maintenancePlan.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Manutenção não encontrada.');
    if (b.doneAt && !/^\d{4}-\d{2}-\d{2}$/.test(b.doneAt)) throw new BadRequestException('Data inválida.');
    if (b.cost != null && (!Number.isFinite(b.cost) || b.cost < 0)) throw new BadRequestException('Custo inválido.');
    const doneAt = b.doneAt && b.doneAt !== localDay(new Date()) ? new Date(`${b.doneAt}T12:00:00`) : new Date();
    if (doneAt.getTime() > Date.now() + 60000) throw new BadRequestException('A data não pode ser no futuro.');
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    await this.prisma.$transaction([
      this.prisma.maintenanceLog.create({ data: { planId: id, doneAt, userId, userName: u?.name ?? '', note: b.note, cost: b.cost } }),
      ...(!p.lastDoneAt || doneAt > p.lastDoneAt ? [this.prisma.maintenancePlan.update({ where: { id }, data: { lastDoneAt: doneAt } })] : []),
    ]);
    await this.audit.log({ userId, action: 'manutencao-feita', entity: 'maintenance', entityId: id, details: { tarefa: p.task, data: localDay(doneAt) } });
    return { ok: true };
  }

  async remove(id: string, userId: string) {
    const p = await this.prisma.maintenancePlan.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Manutenção não encontrada.');
    await this.prisma.maintenancePlan.delete({ where: { id } });
    await this.audit.log({ userId, action: 'manutencao-excluir', entity: 'maintenance', entityId: id, details: { equipamento: p.equipment, tarefa: p.task } });
    return { ok: true };
  }
}
