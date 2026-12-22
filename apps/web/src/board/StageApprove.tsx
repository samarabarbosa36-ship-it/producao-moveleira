import { useState } from 'react';
import { api } from '../api';
import { BoardData } from './common';

/** O que o botão precisa do cartão (vem de GET /board/cards/:id). */
export type ApproveCard = {
  id: string; title: string; columnId: string; column: { name: string };
  stageApprovedColumnId: string | null; stageApprovedAt: string | null; stageApprovedBy: string | null;
};

/**
 * Botão verde APROVAR: pede a senha do quadro (o administrador cria e troca em Colunas e equipe).
 * Aprovado, aparece "Mover para frente". O cartão não volta para etapas anteriores.
 */
export default function StageApprove({ c, board, onApproved, onMove, inline }: {
  c: ApproveCard; board: Pick<BoardData, 'columns'>; onApproved: (next: ApproveCard) => void; onMove: (columnId: string) => void; inline?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pwd, setPwd] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const order = board.columns.filter((col) => !col.queue && !col.lost);
  const next = order[order.findIndex((col) => col.id === c.columnId) + 1] ?? null;
  const approved = c.stageApprovedColumnId === c.columnId;
  async function confirm() {
    if (!pwd || busy) return;
    setBusy(true);
    try {
      const r = await api.post<ApproveCard>(`/board/cards/${c.id}/aprovar`, { password: pwd });
      setOpen(false);
      setPwd('');
      setErr(null);
      onApproved(r);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (approved) {
    return (
      <div className="approve-wrap" style={{ gap: 6, alignItems: 'center' }}>
        <span className="badge ok" title={c.stageApprovedAt ? `Aprovado em ${new Date(c.stageApprovedAt).toLocaleString('pt-BR')}` : undefined}>✓ Aprovado{c.stageApprovedBy ? ` por ${c.stageApprovedBy.split(' ')[0]}` : ''}</span>
        {next && (
          <button className="ok-solid" onClick={() => window.confirm(`Mover "${c.title}" para "${next.name}"?\n\nDepois de mover, o cartão não volta para "${c.column.name}".`) && onMove(next.id)}>
            Mover para frente ➜ {next.name}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className={`approve-wrap${inline ? ' inline' : ''}`}>
      <button className="ok-solid approve-btn" onClick={() => { setOpen((o) => !o); setErr(null); }}>✓ APROVAR</button>
      {open && (
        <div className={`approve-pop${inline ? ' inline' : ''}`} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }}>
          <label className="f">Senha de aprovação
            <input type="password" autoFocus value={pwd} onChange={(e) => setPwd(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && confirm()} autoComplete="off" />
          </label>
          {err && <div className="alert err small" style={{ margin: '6px 0 0' }}>{err}</div>}
          <div className="row" style={{ gap: 6, marginTop: 8 }}>
            <button className="ok-solid" disabled={!pwd || busy} onClick={confirm}>{busy ? 'Conferindo…' : 'Aprovar'}</button>
            <button onClick={() => setOpen(false)}>✕ Cancelar</button>
          </div>
          <p className="muted small" style={{ margin: '6px 0 0' }}>Depois de aprovar, o cartão pode ir para frente. Ele não volta para etapas anteriores.</p>
        </div>
      )}
    </div>
  );
}

