/** Tipos e pedacinhos visuais do quadro de projetos. */

export type Person = { id: string; name: string; functions: string[]; active: boolean };
export type Column = { id: string; name: string; position: number; ownerIds: string[]; color: string | null; done: boolean };
export type CardSummary = {
  id: string; number: number; columnId: string; position: number; title: string; clientName: string | null; city: string | null;
  environments: string[]; sellerId: string | null; designerId: string | null; memberIds: string[]; materials: string | null; handles: string | null;
  dinaboxCode: string | null; saleValue: number | null; dueDate: string | null; priority: Priority; labels: string[];
  completedAt: string | null; archived: boolean; updatedAt: string;
  seller: { id: string; name: string } | null; designer: { id: string; name: string } | null;
  checkDone: number; checkTotal: number; _count: { comments: number; attachments: number };
};
export type Priority = 'BAIXA' | 'NORMAL' | 'ALTA' | 'URGENTE';
export type BoardData = {
  columns: Column[]; cards: CardSummary[]; team: Person[]; labels: string[]; functions: Record<string, string>; canValues: boolean; doneDays: number;
};

export const PRIORITY_LABEL: Record<Priority, string> = { BAIXA: 'Baixa', NORMAL: 'Normal', ALTA: 'Alta', URGENTE: 'Urgente' };

const HUES = [18, 200, 145, 280, 330, 45, 100, 230, 0, 170];
export function hueOf(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

export function Avatar({ name, title, size = 24 }: { name: string; title?: string; size?: number }) {
  const h = hueOf(name);
  return (
    <span className="avatar" title={title ?? name} style={{ width: size, height: size, fontSize: size * 0.42, background: `hsl(${h} 70% 92%)`, color: `hsl(${h} 60% 32%)` }}>
      {initials(name)}
    </span>
  );
}

/** Cor fixa de cada etiqueta pelo nome. */
export function LabelChip({ name, onRemove }: { name: string; onRemove?: () => void }) {
  const h = hueOf(name);
  return (
    <span className="lbl" style={{ background: `hsl(${h} 75% 93%)`, color: `hsl(${h} 55% 30%)` }}>
      {name}
      {onRemove && <button type="button" className="lbl-x" onClick={onRemove} aria-label={`Tirar ${name}`}>×</button>}
    </span>
  );
}

const DAY = 86400000;
export function todayUtc() {
  const n = new Date();
  return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
}
/** Prazo: atrasado, prazo próximo (até 3 dias) ou normal. Cartão concluído não atrasa. */
export function dueState(due: string | null, done: boolean): 'late' | 'near' | 'ok' | null {
  if (!due) return null;
  if (done) return 'ok';
  const d = new Date(due).getTime() - todayUtc();
  return d < 0 ? 'late' : d <= 3 * DAY ? 'near' : 'ok';
}
export const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '');
export const fmtMoney = (v: number | null | undefined) => (v == null ? '' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

export function DueBadge({ due, done }: { due: string | null; done: boolean }) {
  const st = dueState(due, done);
  if (!st) return null;
  const cls = st === 'late' ? 'err' : st === 'near' ? 'warn' : '';
  const txt = st === 'late' ? 'Atrasado' : st === 'near' ? 'Prazo próximo' : 'Entrega';
  return <span className={`badge ${cls}`} title={`Entrega ${fmtDate(due)}`}>{txt} · {fmtDate(due).slice(0, 5)}</span>;
}

export const fnLabel = (fns: Record<string, string>, p: Person) => p.functions.map((f) => fns[f] ?? f).join(', ');
