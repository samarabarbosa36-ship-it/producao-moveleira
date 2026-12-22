import { MouseEvent as ReactMouseEvent, useState } from 'react';
import { api } from '../api';
import { Modal } from '../ui';
import { Column, Person, waLink } from './common';

/** Texto da mensagem obrigatória para quem aprova a fila (ex.: João -> Samara). */
export function queueWaText(column: Column, card: { title: string; number: number }, reviewers: Person[]) {
  const names = reviewers.map((r) => r.name.split(' ')[0]).join(' ou ');
  return `Olá ${names}! O ${column.name.toLowerCase()} de "${card.title}" (cartão #${card.number}) está concluído. Preciso que você aprove no sistema para eu poder imprimir.`;
}

/**
 * "Concluído" na fila com aprovação: só termina mandando a mensagem no WhatsApp para quem aprova (obrigatório).
 * Abre o WhatsApp com a mensagem pronta e marca o cartão como "aguardando aprovação".
 */
export function QueueConcludeModal({ card, column, team, onClose, onDone }: {
  card: { id: string; title: string; number: number }; column: Column; team: Person[]; onClose: () => void; onDone: () => void;
}) {
  const reviewers = team.filter((p) => (column.reviewerIds ?? []).includes(p.id));
  const text = queueWaText(column, card, reviewers);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function send(p: Person) {
    if (busy || !p.phone) return;
    // Abre o WhatsApp já no clique (o navegador bloqueia janela aberta depois de esperar o servidor).
    window.open(waLink(p.phone, text), '_blank', 'noopener');
    setBusy(true);
    try {
      await api.post(`/board/cards/${card.id}/concluir`, {});
      onDone();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal title={`Concluir: ${column.name}`} onClose={onClose} actions={<button onClick={onClose}>✕ Cancelar</button>}>
      <p>Para concluir <strong>{card.title}</strong>, mande a mensagem no WhatsApp para quem aprova. Depois da aprovação o cartão vai para a pastinha <strong>Prontos</strong>.</p>
      <div className="wa-preview small">{text}</div>
      {err && <div className="alert err">{err}</div>}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
        {reviewers.map((p) => p.phone ? (
          <button key={p.id} className="ok-solid" disabled={busy} onClick={() => send(p)}>📲 Enviar para {p.name.split(' ')[0]} no WhatsApp e concluir</button>
        ) : (
          <div key={p.id} className="alert warn small" style={{ margin: 0 }}>{p.name} está sem WhatsApp cadastrado. Peça ao administrador para cadastrar em Colunas e equipe › Equipe.</div>
        ))}
      </div>
    </Modal>
  );
}

/** Situação do cartão da fila com aprovação + botões (Concluído / Aprovar / Devolver). Usado no quadro e no cartão aberto. */
export function QueueReviewButtons({ c, column, team, canReview, manage, onConclude, onChanged, compact }: {
  c: { id: string; queueSubmittedAt?: string | null; queueSubmittedBy?: string | null; queueDoneAt: string | null };
  column: Column; team: Person[]; canReview: boolean; manage: boolean; onConclude: () => void; onChanged: (r?: unknown) => void; compact?: boolean;
}) {
  const [err, setErr] = useState<string | null>(null);
  const names = team.filter((p) => (column.reviewerIds ?? []).includes(p.id)).map((p) => p.name.split(' ')[0]).join(' ou ') || 'quem aprova';
  const review = async (ok: boolean) => {
    if (!ok && !window.confirm('Devolver para quem fez ajustar?')) return;
    try { onChanged(await api.post(`/board/cards/${c.id}/aprovar-fila`, { ok })); setErr(null); } catch (e) { setErr((e as Error).message); }
  };
  if (c.queueDoneAt) return null;
  const stop = (e: ReactMouseEvent) => e.stopPropagation();
  if (!c.queueSubmittedAt) {
    return manage ? <button className={compact ? 'tile-approve' : 'ok-solid'} onClick={(e) => { stop(e); onConclude(); }}>✓ Concluído</button> : null;
  }
  return (
    <div className="queue-review" onClick={stop}>
      <div className="queue-wait">⏳ Aguardando aprovação de {names}{c.queueSubmittedBy ? ` · concluído por ${c.queueSubmittedBy.split(' ')[0]}` : ''}</div>
      {canReview && (
        <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
          <button className={compact ? 'tile-approve' : 'ok-solid'} style={{ flex: 1 }} onClick={() => review(true)}>✓ Aprovar</button>
          <button className="small" onClick={() => review(false)} title="Devolver para quem fez ajustar">↩ Devolver</button>
        </div>
      )}
      {err && <div className="alert err small" style={{ margin: '4px 0 0' }}>{err}</div>}
    </div>
  );
}
