import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { PrismaService } from '../common/prisma.service';
import { expectsStage, STAGES } from '../production/scans.service';
import { ProgressService } from '../projects/progress.service';

const KEY = 'tv.key';
const ACTIVE = ['LIBERADO', 'EM_PRODUCAO', 'COM_PENDENCIAS'] as const;
const ORDER: Record<string, number> = { EM_PRODUCAO: 0, COM_PENDENCIAS: 1, LIBERADO: 2 };
const KINDS: Record<string, string> = { ENTREGA: 'Entrega', MONTAGEM: 'Montagem', ASSISTENCIA: 'Assistência', MEDICAO: 'Medição' };

const hash = (s: string) => createHash('sha256').update(s).digest();
/** Meia-noite de hoje (ou de n dias atrás) no fuso do servidor. */
const startOfDay = (minus = 0) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - minus);
  return d;
};
/** Hoje como dia sem hora (colunas @db.Date da agenda). */
const today = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};
/** Tira valores do título (no Trello o valor vai no nome do cartão: "... $69.069,00"). */
const noMoney = (s: string) => s.replace(/(R\$|\$)\s*[\d.,]+/gi, '').replace(/\s{2,}/g, ' ').replace(/[\s\-–]+$/, '').trim();
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Painel da fábrica para a TV: o que foi feito hoje, lotes na fábrica com o andamento de cada etapa, avarias abertas,
 * entregas/montagens do dia e projetos com entrega perto ou atrasada. Só números da produção: nada de valores.
 * A TV abre com um link com chave (gerado pelo administrador), porque o login do sistema vence em 12 horas.
 */
@Injectable()
export class TvService {
  private lateCache: { at: number; rows: unknown[] } | null = null;

  constructor(private readonly prisma: PrismaService, private readonly progress: ProgressService) {}

  async keyInfo() {
    const s = await this.prisma.appSetting.findUnique({ where: { key: KEY } });
    const v = s?.value as { createdAt?: string } | null;
    return { active: !!v, createdAt: v?.createdAt ?? null };
  }

  /** Gera uma chave nova (a anterior para de funcionar). A chave só aparece agora; no banco fica o hash. */
  async newKey() {
    const key = randomBytes(24).toString('base64url');
    const value = { hash: hash(key).toString('hex'), createdAt: new Date().toISOString() };
    await this.prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
    return { key, createdAt: value.createdAt };
  }

  async revokeKey() {
    await this.prisma.appSetting.deleteMany({ where: { key: KEY } });
    return { ok: true };
  }

  async checkKey(key: string | undefined) {
    const s = await this.prisma.appSetting.findUnique({ where: { key: KEY } });
    const stored = (s?.value as { hash?: string } | null)?.hash;
    if (!key || !stored) throw new UnauthorizedException('Link da TV inválido. Gere um link novo em Configurações › Painel da TV.');
    const a = hash(key);
    const b = Buffer.from(stored, 'hex');
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException('Link da TV inválido. Gere um link novo em Configurações › Painel da TV.');
  }

  async data() {
    const day0 = startOfDay();
    const week0 = startOfDay(6);
    const [sheetsToday, scansToday, closedToday, shippedToday, weekSheets, weekScans, waitingPlan, lots, damages, openDamages, agenda] = await Promise.all([
      this.prisma.cutPlanSheet.count({ where: { cutAt: { gte: day0 } } }),
      this.prisma.pieceScan.groupBy({ by: ['stage'], where: { createdAt: { gte: day0 } }, _count: true }),
      this.prisma.packVolume.count({ where: { closedAt: { gte: day0 } } }),
      this.prisma.packVolume.count({ where: { shippedAt: { gte: day0 } } }),
      this.prisma.cutPlanSheet.findMany({ where: { cutAt: { gte: week0 } }, select: { cutAt: true } }),
      this.prisma.pieceScan.findMany({ where: { createdAt: { gte: week0 }, stage: 'Corte' }, select: { createdAt: true } }),
      this.prisma.lot.count({ where: { status: 'AGUARDANDO_PLANO' } }),
      this.prisma.lot.findMany({
        where: { status: { in: [...ACTIVE] } },
        select: {
          id: true, code: true, status: true, client: true, sourceLotId: true, createdAt: true,
          project: { select: { code: true, name: true, client: true } },
          pieces: { select: { id: true, edgeTop: true, edgeLeft: true, edgeRight: true, edgeBottom: true, notes: true } },
          cutPlans: { where: { status: 'APROVADO' }, select: { sheets: { select: { cutAt: true } } } },
        },
      }),
      this.prisma.damage.findMany({
        where: { status: 'ABERTA' }, orderBy: { createdAt: 'desc' }, take: 6,
        select: { id: true, quantity: true, reason: true, createdAt: true, lot: { select: { code: true } }, piece: { select: { name: true } } },
      }),
      this.prisma.damage.count({ where: { status: 'ABERTA' } }),
      this.prisma.scheduleEvent.findMany({
        where: {
          status: { not: 'CANCELADO' }, date: { lte: today() },
          OR: [{ endDate: null, date: { gte: today() } }, { endDate: { gte: today() } }],
        },
        orderBy: [{ time: 'asc' }, { number: 'asc' }],
        select: { id: true, kind: true, status: true, time: true, title: true, clientName: true, city: true, memberIds: true, endDate: true, date: true },
      }),
    ]);

    // Andamento de cada lote: peças bipadas em cada etapa (só as que passam por ela) e chapas cortadas.
    const scans = lots.length
      ? await this.prisma.pieceScan.findMany({ where: { lotId: { in: lots.map((l) => l.id) } }, select: { lotId: true, pieceId: true, stage: true } })
      : [];
    const done = new Map<string, Set<string>>();
    for (const s of scans) {
      const k = `${s.lotId}|${s.stage}`;
      if (!done.has(k)) done.set(k, new Set());
      done.get(k)!.add(s.pieceId);
    }
    const lotRows = lots
      .map((l) => {
        const sheets = l.cutPlans.flatMap((p) => p.sheets);
        return {
          id: l.id,
          code: l.code,
          status: l.status,
          replacement: !!l.sourceLotId,
          client: l.project.client ?? l.client ?? null,
          project: l.project.name,
          pieces: l.pieces.length,
          sheets: { total: sheets.length, cut: sheets.filter((s) => s.cutAt).length },
          stages: STAGES.map((stage) => {
            const exp = l.pieces.filter((p) => expectsStage(stage, p));
            const set = done.get(`${l.id}|${stage}`) ?? new Set<string>();
            return { stage, expected: exp.length, done: exp.filter((p) => set.has(p.id)).length };
          }).filter((s) => s.expected > 0),
          createdAt: l.createdAt,
        };
      })
      .sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || +a.createdAt - +b.createdAt);

    // Últimos 7 dias: chapas cortadas e peças com Corte por dia.
    const week = Array.from({ length: 7 }, (_, i) => {
      const d = startOfDay(6 - i);
      return { day: ymd(d), weekday: d.getDay(), sheets: 0, pieces: 0 };
    });
    const idx = new Map(week.map((w, i) => [w.day, i]));
    for (const s of weekSheets) if (s.cutAt) { const i = idx.get(ymd(s.cutAt)); if (i !== undefined) week[i].sheets++; }
    for (const s of weekScans) { const i = idx.get(ymd(s.createdAt)); if (i !== undefined) week[i].pieces++; }

    const people = new Map(
      (await this.prisma.teamMember.findMany({ where: { id: { in: [...new Set(agenda.flatMap((e) => e.memberIds))] } }, select: { id: true, name: true } }))
        .map((p) => [p.id, p.name]),
    );

    return {
      now: new Date(),
      today: {
        sheetsCut: sheetsToday,
        scans: Object.fromEntries(STAGES.map((s) => [s, scansToday.find((x) => x.stage === s)?._count ?? 0])),
        volumesClosed: closedToday,
        volumesShipped: shippedToday,
      },
      week,
      waitingPlan,
      lots: lotRows,
      damages: { open: openDamages, list: damages.map((d) => ({ id: d.id, lot: d.lot.code, piece: d.piece.name, quantity: d.quantity, reason: d.reason, createdAt: d.createdAt })) },
      agenda: agenda.map((e) => ({
        id: e.id, kind: KINDS[e.kind] ?? e.kind, status: e.status, time: e.time, title: noMoney(e.title), client: e.clientName, city: e.city,
        multiDay: !!e.endDate && +e.endDate !== +e.date,
        people: e.memberIds.map((m) => people.get(m)).filter(Boolean),
      })),
      deliveries: await this.late(),
    };
  }

  /** Projetos com entrega atrasada ou nos próximos 7 dias (cálculo pesado: guarda por 5 minutos). */
  private async late() {
    if (this.lateCache && Date.now() - this.lateCache.at < 5 * 60_000) return this.lateCache.rows;
    const all = await this.progress.list();
    const rows = all
      .filter((p) => p.current !== 'Concluído' && p.daysLeft !== null && p.daysLeft <= 7)
      .slice(0, 12)
      .map((p) => ({ code: p.project.code, name: noMoney(p.project.name), client: p.project.client, delivery: p.delivery, daysLeft: p.daysLeft, late: p.late, current: p.current, overall: p.overall }));
    this.lateCache = { at: Date.now(), rows };
    return rows;
  }
}
