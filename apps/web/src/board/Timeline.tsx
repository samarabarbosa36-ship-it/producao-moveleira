import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { EventModal, today, useAgendaMeta } from '../agenda/common';
import StageApprove from './StageApprove';
import { stageNeedsApproval, type BoardData } from './common';

/** Linha do tempo do cartão: Medição › Contrato › Produção › Entrega › Montagem (montada pelo sistema). */
export type TlStep = { key: 'medicao' | 'contrato' | 'producao' | 'entrega' | 'montagem'; label: string; state: 'done' | 'doing' | 'todo' | 'skip'; detail: string; at: string | null; eventId?: string };
export type Timeline = { steps: TlStep[]; current: string };

const ICON: Record<TlStep['key'], string> = { medicao: '📐', contrato: '📝', producao: '🏭', entrega: '🚚', montagem: '🔧' };

/** As cinco bolinhas grandes ligadas por uma linha (verde até onde já foi). */
export function TimelineBar({ tl }: { tl: Timeline }) {
  return (
    <ol className="tl-bar" aria-label={`Andamento: ${tl.current}`}>
      {tl.steps.map((s, i) => (
        <li key={s.key} className={`tl-step ${s.state}${i > 0 && ['done', 'doing', 'skip'].includes(s.state) ? ' lit' : ''}`}>
          <span className="tl-dot" aria-hidden>{s.state === 'done' ? '✓' : s.state === 'skip' ? '✓' : s.state === 'doing' ? ICON[s.key] : ''}</span>
          <b>{s.label}</b>
          <small>{s.detail}</small>
        </li>
      ))}
    </ol>
  );
}

/** Versão pequena para o cartão do quadro. Clicar abre a janela rápida. */
export function TimelineDots({ tl, onClick }: { tl: Timeline; onClick?: () => void }) {
  return (
    <button type="button" className="tl-mini" title={`${tl.steps.map((s) => `${s.label}: ${s.detail}`).join('\n')}\n\nClique para ver o resumo`}
      onClick={(e) => { e.stopPropagation(); onClick?.(); }}>
      <span className="tl-mini-dots">{tl.steps.map((s) => <i key={s.key} className={s.state} />)}</span>
      <span className="tl-mini-txt">{tl.current}</span>
    </button>
  );
}

type Quick = {
  id: string; number: number; title: string; clientName: string | null; environments: string[]; dueDate: string | null;
  saleValue: number | null; budgetValue?: number | null; modules: number | null; timeline: Timeline | null; projectId: string | null;
  approval: { deliveryDate?: string | null } | null; column: { name: string };
  quote?: { id: string; number: number; status: string } | null;
  columnId: string; sourceCardId: string | null; cancelledAt: string | null;
  stageApprovedColumnId: string | null; stageApprovedAt: string | null; stageApprovedBy: string | null;
};
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dt = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '—');

/** Quadros (valor, módulos, previsão) + linhas de entrega e montagem com o botão de agendar. */
export function TimelineDetails({ c, canValues, onChanged }: { c: Quick; canValues: boolean; onChanged: () => void }) {
  const { can } = useAuth();
  const meta = useAgendaMeta();
  const [kind, setKind] = useState<string | null>(null);
  if (!c.timeline) return null;
  const val = canValues && c.saleValue != null ? { t: 'Valor', v: brl(c.saleValue) } : c.budgetValue != null ? { t: 'Quer investir', v: brl(c.budgetValue) } : null;
  const prev = c.approval?.deliveryDate ?? c.dueDate;
  const step = (k: 'entrega' | 'montagem') => c.timeline!.steps.find((s) => s.key === k)!;
  const row = (k: 'entrega' | 'montagem', icon: string, kd: string) => {
    const s = step(k);
    const tone = s.state === 'done' ? 'ok' : s.detail.startsWith('agendada') || s.state === 'doing' ? 'info' : 'warn';
    const txt = s.state === 'done' ? 'Feita' : s.state === 'doing' ? 'Em andamento' : s.detail.startsWith('agendada') ? 'Na agenda' : s.state === 'skip' ? 'Sem registro' : 'A agendar';
    return (
      <div className="tl-row">
        <span className={`tl-ico ${k}`}>{icon}</span>
        <div><b>{s.label}</b><small>{s.detail}</small></div>
        <span className={`tl-st ${tone}`}>{txt}</span>
        {can('agenda.manage') && s.state === 'todo' && !s.detail.startsWith('agendada') && <button className="small" onClick={() => setKind(kd)}>Agendar</button>}
        {s.eventId && <Link className="small" to={`/agenda?id=${s.eventId}`}>ver</Link>}
      </div>
    );
  };
  return (
    <div className="tl-details">
      <div className="tl-boxes">
        {val && <div><small>{val.t}</small><b>{val.v}</b></div>}
        <div><small>Módulos</small><b>{c.modules ?? '—'}</b></div>
        <div><small>{c.approval?.deliveryDate ? 'Previsão da produção' : 'Entrega combinada'}</small><b>{dt(prev)}</b></div>
      </div>
      {row('entrega', '🚚', 'ENTREGA')}
      {row('montagem', '🔧', 'MONTAGEM')}
      {meta.data && kind && (
        <EventModal key={kind} meta={meta.data} ev={null}
          preset={{ kind, date: today(), cardId: c.id, card: { id: c.id, number: c.number, title: c.title, column: c.column, dinaboxCode: null } as any }}
          onClose={() => setKind(null)} onSaved={() => { setKind(null); onChanged(); }} />
      )}
    </div>
  );
}

/** Janela rápida do quadro (estilo resumo): linha do tempo, números e atalhos. */
export function QuickCard({ id, canValues, board, onClose, onOpenFull, onChanged }: { id: string; canValues: boolean; board?: BoardData; onClose: () => void; onOpenFull: () => void; onChanged: () => void }) {
  const { can } = useAuth();
  const [err, setErr] = useState<string | null>(null);
  const { data: c, error, reload } = useLoad<Quick>(() => api.get(`/board/cards/${id}`), [id]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal tl-quick" role="dialog" aria-label="Resumo do projeto">
        <ErrorBox error={error ?? err} />
        <Loading show={!c && !error} />
        {c && (
          <>
            <div className="tl-q-head">
              <div>
                <h3>#{c.number} {c.clientName || c.title}</h3>
                <div className="muted small">{[c.clientName ? c.title : '', c.environments.join(', ')].filter(Boolean).join(' · ')}</div>
              </div>
              <span className="tl-q-badge">{c.timeline?.current ?? c.column.name}</span>
              <button onClick={onClose} aria-label="Fechar">✕</button>
            </div>
            {c.timeline ? <TimelineBar tl={c.timeline} /> : <p className="muted">Este cartão é de uma fila: abra o cartão do projeto para ver o andamento.</p>}
            <TimelineDetails c={c} canValues={canValues} onChanged={() => { reload(); onChanged(); }} />
            {board && stageNeedsApproval(board, c.columnId) && can('board.manage') && !c.sourceCardId && !c.cancelledAt && (
              <div className="tl-q-approve">
                <StageApprove inline c={c} board={board} onApproved={() => { reload(); onChanged(); }}
                  onMove={async (columnId) => { try { await api.post(`/board/cards/${c.id}/move`, { columnId }); setErr(null); } catch (e) { setErr((e as Error).message); } reload(); onChanged(); }} />
              </div>
            )}
            <div className="tl-q-foot">
              <span className="muted small">Etapa no quadro: <b>{c.column.name}</b></span>
              {can('crm.view') && (c.quote
                ? <Link className="btn" to={`/orcamentos/${c.quote.id}`}>Ver orçamento #{c.quote.number}</Link>
                : can('crm.manage') && <Link className="btn" to={`/orcamentos?cartao=${c.id}`}>Fazer orçamento</Link>)}
              <button className="primary" onClick={onOpenFull}>Abrir cartão completo</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
