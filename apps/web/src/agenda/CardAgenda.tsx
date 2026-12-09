import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { Ev, EventModal, KIND_ICON, StatusBadge, today, useAgendaMeta, whenText } from './common';

/** Caixa "Entrega e montagem" no cartão do quadro: o que está agendado e o botão de agendar. */
export function CardAgenda({ card, reloadCard }: { card: { id: string; number: number; title: string; column: { name: string } }; reloadCard: () => void }) {
  const { can } = useAuth();
  const meta = useAgendaMeta();
  const list = useLoad<Ev[]>(() => api.get(`/agenda/cartao/${card.id}`), [card.id]);
  const [open, setOpen] = useState<Ev | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  const m = meta.data;
  return (
    <section>
      <h3>Entrega e montagem</h3>
      {list.data?.map((e) => (
        <div key={e.id} className="small" style={{ marginBottom: 6 }}>
          <button className="link" onClick={() => setOpen(e)}>{KIND_ICON[e.kind]} {m?.kinds[e.kind]} {whenText(e)}</button>{' '}
          {m && <StatusBadge status={e.status} statuses={m.statuses} />}
          {e.members.length > 0 && <div className="muted">{e.members.map((p) => p.name).join(', ')}</div>}
          {e.conflicts.length > 0 && <div className="warn-text">⚠ {e.conflicts[0].member} está em outro compromisso no mesmo dia</div>}
        </div>
      ))}
      {list.data?.length === 0 && <p className="muted small">Nada agendado.</p>}
      {can('agenda.manage') && (
        <div className="row" style={{ gap: 6 }}>
          <button className="small" onClick={() => setKind('ENTREGA')}>🚚 Agendar entrega</button>
          <button className="small" onClick={() => setKind('MONTAGEM')}>🔧 Agendar montagem</button>
        </div>
      )}
      <Link to="/agenda" className="small">Abrir a agenda →</Link>
      {m && (open || kind) && (
        <EventModal
          key={open?.id ?? kind!}
          meta={m} ev={open}
          preset={{ kind: kind ?? undefined, date: today(), cardId: card.id, card: { ...card, dinaboxCode: null } }}
          onClose={() => { setOpen(null); setKind(null); }}
          onSaved={(e) => { list.reload(); reloadCard(); if (e && !open) { setKind(null); setOpen(e); } }}
        />
      )}
    </section>
  );
}
