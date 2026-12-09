import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { CaseRow, CaseStatus, NewCaseModal, TYPE_ICON, useServiceMeta } from './common';

/** Caixa "Assistência" no cartão do quadro e na ficha do cliente: chamados e o botão de abrir. */
export function ServiceBox({ cardId, clientId, label }: { cardId?: string; clientId?: string; label: string }) {
  const { can } = useAuth();
  const meta = useServiceMeta();
  const list = useLoad<CaseRow[]>(() => api.get(cardId ? `/assistencia/cartao/${cardId}` : `/assistencia/cliente/${clientId}`), [cardId, clientId]);
  const [adding, setAdding] = useState(false);
  return (
    <section>
      <h3>Assistência</h3>
      {list.data?.map((r) => (
        <div key={r.id} className="small" style={{ marginBottom: 4 }}>
          <Link to={`/assistencia/${r.id}`}>{TYPE_ICON[r.type]} #{r.number} {r.title}</Link> <CaseStatus s={r.status} meta={meta.data} />
        </div>
      ))}
      {list.data?.length === 0 && <p className="muted small">Nenhum chamado.</p>}
      {can('service.manage') && <button className="small" onClick={() => setAdding(true)}>+ Abrir chamado</button>}
      {adding && meta.data && <NewCaseModal meta={meta.data} preset={{ cardId, clientId: cardId ? undefined : clientId, label }} onClose={() => setAdding(false)} />}
    </section>
  );
}
