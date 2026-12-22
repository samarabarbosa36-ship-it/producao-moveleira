import { parse } from '../agenda/common';

export type Punch = { id: string; at: string; time: string; manual: boolean; reason: string | null; createdAt: string };
export type Sum = { punches: Punch[]; cancelled: (Punch & { cancelReason: string | null })[]; minutes: number; openAt: string | null };
export type Item = { text: string; ref: string | null };
export type Person = { id: string; name: string; role: string };
export type Day = Sum & { user: Person; day: string; today: string; now: string; suggestions: Item[]; report: { items: Item[]; pending: string | null; updatedAt: string } | null };
export type Month = { user: Person; month: string; today: string; days: (Sum & { day: string; activities: number })[]; minutes: number; worked: number };
export type Team = { day: string; today: string; now: string; rows: (Sum & { user: Person; activities: number })[] };

/** 528 -> "8h48" */
export const hm = (min: number) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
export const longDay = (d: string) => parse(d).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
export const punchLabel = (i: number) => (i === 0 ? 'Entrada' : i % 2 ? 'Saída' : 'Volta');
/** Dia que já passou com batida sem par: esqueceu de bater. */
export const missing = (s: Sum, day: string, today: string) => !!s.openAt && day < today;

export function PunchTimes({ s }: { s: Sum }) {
  if (!s.punches.length) return <span className="muted">—</span>;
  return (
    <span className="pto-times">
      {s.punches.map((p, i) => <span key={p.id} className={`pto-time${p.manual ? ' manual' : ''}`} title={`${punchLabel(i)}${p.manual ? ` · ajuste: ${p.reason}` : ''}`}>{p.time}{p.manual && ' *'}</span>)}
    </span>
  );
}
