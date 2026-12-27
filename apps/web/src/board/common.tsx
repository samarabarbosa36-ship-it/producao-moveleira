import { createContext, useContext, useState } from 'react';
/** Tipos e pedacinhos visuais do quadro de projetos. */

export type Person = { id: string; name: string; functions: string[]; active: boolean; phone: string | null; userId: string | null; user: { id: string; name: string; email: string } | null };
export type Column = { id: string; name: string; position: number; ownerIds: string[]; color: string | null; done: boolean; autoStages: string[]; required: string[]; maxDays: number | null; daysBefore?: number | null; sale: boolean; lost: boolean; queue: boolean; approval?: boolean; phase?: string | null; queueFromColumnId?: string | null; reviewerIds?: string[] };
export type CardSummary = {
  id: string; number: number; columnId: string; position: number; title: string; clientName: string | null; city: string | null;
  environments: string[]; sellerId: string | null; designerId: string | null; memberIds: string[]; materials: string | null; handles: string | null;
  dinaboxCode: string | null; saleValue: number | null; dueDate: string | null; priority: Priority; labels: string[];
  completedAt: string | null; archived: boolean; updatedAt: string; enteredAt: string;
  sourceCardId: string | null; queueDoneAt: string | null; cancelledAt?: string | null; financeMissing?: string[] | null;
  seller: { id: string; name: string } | null; designer: { id: string; name: string } | null;
  checkDone: number; checkTotal: number; _count: { comments: number; attachments: number };
  timeline?: import('./Timeline').Timeline | null;
  stageApprovedColumnId?: string | null; stageApprovedAt?: string | null; stageApprovedBy?: string | null;
  queueSubmittedAt?: string | null; queueSubmittedBy?: string | null;
};
export type Priority = 'BAIXA' | 'NORMAL' | 'ALTA' | 'URGENTE';
export type BoardData = {
  columns: Column[]; cards: CardSummary[]; team: Person[]; labels: string[]; labelColors: Record<string, string>; functions: Record<string, string>; canValues: boolean; doneDays: number;
  production: Record<string, { current: string; overall: number; late: boolean; projectId: string }>; meMemberId: string | null;
  autoStages: Record<string, string>; requiredFields: Record<string, string>;
  queueDone: Record<string, number>;
  /** Senha de aprovação criada: o cartão só anda para frente depois do botão APROVAR, e não volta. */
  approveRule?: boolean;
};

/**
 * Pode mover o cartão para esta coluna? Com a regra de aprovação ligada: para frente só aprovado na etapa atual,
 * para trás ninguém. Mesma conta da API (colunas em ordem, sem filas separadas).
 * askApproval: arrastar no quadro pode ir para a direita mesmo sem aprovar (a senha é pedida ao soltar).
 */
export function moveAllowed(board: Pick<BoardData, 'columns' | 'approveRule'>, card: { columnId: string; sourceCardId: string | null; stageApprovedColumnId?: string | null }, toColumnId: string, askApproval = false) {
  if (card.columnId === toColumnId || !board.approveRule || card.sourceCardId) return true;
  const order = board.columns.filter((c) => !c.queue).map((c) => c.id);
  const from = order.indexOf(card.columnId);
  const to = order.indexOf(toColumnId);
  if (from < 0 || to < 0) return true;
  if (to < from) return false;
  if (!board.columns.find((c) => c.id === card.columnId)?.approval) return true;
  return askApproval || card.stageApprovedColumnId === card.columnId;
}

/** A etapa atual do cartão exige o botão APROVAR para sair (senha ligada e coluna marcada). */
export function stageNeedsApproval(board: Pick<BoardData, 'columns' | 'approveRule'>, columnId: string) {
  return !!board.approveRule && !!board.columns.find((c) => c.id === columnId)?.approval;
}

/** Vai para a direita sem estar aprovado: precisa da senha antes de mover. */
export function needsApproval(board: Pick<BoardData, 'columns' | 'approveRule'>, card: { columnId: string; sourceCardId: string | null; stageApprovedColumnId?: string | null }, toColumnId: string) {
  return card.columnId !== toColumnId && moveAllowed(board, card, toColumnId, true) && !moveAllowed(board, card, toColumnId);
}

export type NotifyTarget = { id: string; name: string; phone: string | null; role: string };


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

/** Cores escolhidas pelo administrador (nome da etiqueta -> cor). */
export const LabelColors = createContext<Record<string, string>>({});

/** Fundo cheio e letra que dá para ler em cima. Etiqueta sem cor cadastrada (veio do Trello) ganha uma cor fixa pelo nome. */
export function labelStyle(name: string, color?: string | null) {
  if (!color) return { background: `hsl(${hueOf(name)} 65% 34%)`, color: '#fff' };
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return { background: color, color: r * 0.299 + g * 0.587 + b * 0.114 > 160 ? '#111827' : '#fff' };
}

export function LabelChip({ name, onRemove }: { name: string; onRemove?: () => void }) {
  const colors = useContext(LabelColors);
  return (
    <span className="lbl" style={labelStyle(name, colors[name])}>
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

/**
 * Escolha de pessoa: quem tem a função (vendedor, projetista) aparece primeiro; o resto da equipe vem embaixo,
 * para nunca ficar sem opção (ex.: equipe ainda sem funções marcadas).
 */
export function PersonSelect({ value, onChange, team, fn, fnLabel, disabled }: {
  value: string; onChange: (v: string) => void; team: Person[]; fn: string; fnLabel: string; disabled?: boolean;
}) {
  const active = team.filter((p) => p.active || p.id === value);
  const main = active.filter((p) => p.functions.includes(fn));
  const rest = active.filter((p) => !p.functions.includes(fn));
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
      <option value="">— escolher —</option>
      {main.length > 0 && <optgroup label={fnLabel}>{main.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
      {rest.length > 0 && <optgroup label={main.length ? 'Outras pessoas da equipe' : 'Equipe'}>{rest.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
    </select>
  );
}

export const waLink = (phone: string, text: string) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;

/** Depois de mover, comentar ou atribuir: botões para avisar cada pessoa no WhatsApp com a mensagem pronta. */
export function WhatsAppNotify({ people, text, cardId, onClose }: { people: NotifyTarget[]; text: string; cardId: string; onClose: () => void }) {
  const [sent, setSent] = useState<string[]>([]);
  if (!people.length) return null;
  const msg = `*Paracatu Madeiras - Quadro de projetos*\n${text}\n${window.location.origin}/quadro?cartao=${cardId}`;
  return (
    <div className="wa-bar" role="status">
      <span className="wa-bar-title">Avisar no WhatsApp:</span>
      {people.map((p) => p.phone ? (
        <a key={p.id} className={`wa-btn${sent.includes(p.id) ? ' done' : ''}`} href={waLink(p.phone, msg)} target="_blank" rel="noreferrer" onClick={() => setSent([...sent, p.id])}>
          {sent.includes(p.id) ? '✓ ' : ''}{p.name} <span className="small">({p.role})</span>
        </a>
      ) : (
        <span key={p.id} className="muted small" title="Cadastre o WhatsApp em Colunas e equipe">{p.name}: sem WhatsApp</span>
      ))}
      <button className="link small" onClick={onClose}>fechar</button>
    </div>
  );
}

/** Dias inteiros desde que o cartão entrou na etapa. */
export function daysIn(enteredAt: string) {
  return Math.floor((Date.now() - new Date(enteredAt).getTime()) / 86400000);
}
