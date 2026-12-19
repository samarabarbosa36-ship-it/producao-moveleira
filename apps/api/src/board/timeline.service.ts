import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';

/**
 * Linha do tempo do cartão (Medição › Contrato › Produção › Entrega › Montagem), montada só com o que o sistema já sabe:
 * medição feita pelo app ou na agenda, venda/orçamento aprovado, etapas da fábrica (projeto do Dinabox) e a agenda de
 * entregas e montagens. Nada é digitado aqui.
 */
export type TlState = 'done' | 'doing' | 'todo' | 'skip';
export type TlStep = { key: 'medicao' | 'contrato' | 'producao' | 'entrega' | 'montagem'; label: string; state: TlState; detail: string; at: string | null; eventId?: string };
export type Timeline = { steps: TlStep[]; current: string };

export type TlCard = {
  id: string; soldAt?: Date | null; saleValue?: unknown; description?: string | null; completedAt?: Date | null;
  column: { done: boolean }; cancelledAt?: Date | null;
};
export type TlProduction = { current: string; overall: number } | null | undefined;

const ddmm = (d: Date | string | null | undefined) => {
  if (!d) return '';
  const x = typeof d === 'string' ? new Date(d) : d;
  return x.toLocaleDateString('pt-BR', { timeZone: 'UTC', day: '2-digit', month: '2-digit' });
};
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

type Ev = { id: string; cardId: string | null; kind: string; status: string; date: Date; doneAt: Date | null };
type Qt = { cardId: string | null; status: string; sentAt: Date | null; decidedAt: Date | null };

@Injectable()
export class BoardTimelineService {
  constructor(private readonly prisma: PrismaService) {}

  /** Linha do tempo de vários cartões de uma vez (2 consultas). */
  async build(cards: TlCard[], productionOf: (c: TlCard) => TlProduction): Promise<Map<string, Timeline>> {
    const ids = cards.map((c) => c.id);
    const out = new Map<string, Timeline>();
    if (!ids.length) return out;
    const [events, quotes] = await Promise.all([
      this.prisma.scheduleEvent.findMany({
        where: { cardId: { in: ids }, kind: { in: ['MEDICAO', 'ENTREGA', 'MONTAGEM'] }, status: { not: 'CANCELADO' } },
        select: { id: true, cardId: true, kind: true, status: true, date: true, doneAt: true },
        orderBy: { date: 'asc' },
      }),
      this.prisma.quote.findMany({
        where: { cardId: { in: ids }, status: { in: ['ENVIADO', 'APROVADO'] } },
        select: { cardId: true, status: true, sentAt: true, decidedAt: true },
      }),
    ]);
    const evBy = new Map<string, Ev[]>();
    events.forEach((e) => evBy.set(e.cardId!, [...(evBy.get(e.cardId!) ?? []), e]));
    const qBy = new Map<string, Qt[]>();
    quotes.forEach((q) => qBy.set(q.cardId!, [...(qBy.get(q.cardId!) ?? []), q]));
    for (const c of cards) out.set(c.id, this.one(c, evBy.get(c.id) ?? [], qBy.get(c.id) ?? [], productionOf(c)));
    return out;
  }

  private one(c: TlCard, evs: Ev[], qs: Qt[], prod: TlProduction): Timeline {
    const finished = c.column.done && !c.cancelledAt;
    /** Agenda: concluído > em andamento > o próximo agendado. */
    const agenda = (kind: string, label: string, key: TlStep['key']): TlStep => {
      const list = evs.filter((e) => e.kind === kind);
      const done = [...list].reverse().find((e) => e.status === 'CONCLUIDO');
      if (done) return { key, label, state: 'done', detail: `feita ${ddmm(done.doneAt ?? done.date)}`, at: iso(done.doneAt ?? done.date), eventId: done.id };
      const going = list.find((e) => e.status === 'EM_ANDAMENTO' || e.status === 'PENDENCIA');
      if (going) return { key, label, state: 'doing', detail: going.status === 'PENDENCIA' ? `com pendência` : 'em andamento', at: iso(going.date), eventId: going.id };
      const next = list.find((e) => e.status === 'AGENDADO');
      if (next) return { key, label, state: 'todo', detail: `agendada ${ddmm(next.date)}`, at: iso(next.date), eventId: next.id };
      return { key, label, state: finished ? 'skip' : 'todo', detail: finished ? 'sem registro' : 'a agendar', at: null };
    };

    // 1. Medição: feita pelo app de medição, ou concluída na agenda.
    let med = agenda('MEDICAO', 'Medição', 'medicao');
    if (med.state !== 'done' && /Medição feita por /.test(c.description ?? '')) {
      const m = (c.description ?? '').match(/Medição feita por .+? em (\d{2}\/\d{2})\/\d{4}/);
      med = { key: 'medicao', label: 'Medição', state: 'done', detail: m ? `feita ${m[1]}` : 'feita', at: null };
    }
    if (med.state === 'todo' && med.detail === 'a agendar') med.detail = 'a fazer';

    // 2. Contrato: venda marcada no cartão ou orçamento aprovado; orçamento enviado = em andamento.
    const aprov = qs.find((q) => q.status === 'APROVADO');
    const env = qs.find((q) => q.status === 'ENVIADO');
    let con: TlStep;
    if (c.soldAt || c.saleValue != null || aprov) {
      const at = c.soldAt ?? aprov?.decidedAt ?? null;
      con = { key: 'contrato', label: 'Contrato', state: 'done', detail: at ? `fechado ${ddmm(at)}` : 'fechado', at: iso(at) };
    } else if (env) con = { key: 'contrato', label: 'Contrato', state: 'doing', detail: 'orçamento enviado', at: iso(env.sentAt) };
    else con = { key: 'contrato', label: 'Contrato', state: 'todo', detail: 'a negociar', at: null };

    // 3. Produção: etapas da fábrica do projeto do Dinabox ligado ao cartão.
    let pro: TlStep;
    if (prod && (prod.current === 'Concluído' || prod.overall >= 100)) pro = { key: 'producao', label: 'Produção', state: 'done', detail: 'concluída', at: null };
    else if (prod && prod.overall > 0) pro = { key: 'producao', label: 'Produção', state: 'doing', detail: `${prod.current.toLowerCase()} · ${Math.round(prod.overall)}%`, at: null };
    else if (prod) pro = { key: 'producao', label: 'Produção', state: 'todo', detail: prod.current ? prod.current.toLowerCase() : 'aguardando', at: null };
    else pro = { key: 'producao', label: 'Produção', state: finished ? 'skip' : 'todo', detail: finished ? 'sem registro' : 'sem projeto ligado', at: null };

    const ent = agenda('ENTREGA', 'Entrega', 'entrega');
    const mon = agenda('MONTAGEM', 'Montagem', 'montagem');
    const steps = [med, con, pro, ent, mon];
    // Uma etapa depois de outra já feita mostra que a anterior aconteceu, mesmo sem registro.
    const lastDone = steps.map((s) => s.state === 'done' || s.state === 'doing').lastIndexOf(true);
    steps.forEach((s, i) => { if (i < lastDone && s.state === 'todo') { s.state = 'skip'; s.detail = 'sem registro'; } });
    if (finished) steps.forEach((s) => { if (s.state === 'todo' || s.state === 'doing') { s.state = 'done'; } });
    const cur = steps.find((s) => s.state === 'doing') ?? steps.find((s) => s.state === 'todo');
    return { steps, current: c.cancelledAt ? 'Cancelado' : cur ? cur.label : 'Concluído' };
  }

  /** Quantos módulos tem o projeto do Dinabox (última busca). */
  async modules(projectId: string): Promise<number | null> {
    const r = await this.prisma.$queryRaw<{ n: number | null }[]>`
      SELECT jsonb_array_length(CASE WHEN jsonb_typeof(raw->'woodwork') = 'array' THEN raw->'woodwork' ELSE '[]'::jsonb END)::int AS n
      FROM "DinaboxImport" WHERE "projectId" = ${projectId} ORDER BY "createdAt" DESC LIMIT 1`;
    return r[0]?.n ?? null;
  }
}
