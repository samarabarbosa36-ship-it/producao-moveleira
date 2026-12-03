import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { fmtDay, TicketStatus, tkNum, Urgent } from './common';

/** Lista de chamados: os que estão comigo, os que eu pedi e todos. */
export default function Tickets() {
  const { can } = useAuth();
  const nav = useNavigate();
  const handler = can('tickets.handle');
  const [who, setWho] = useState(handler ? 'para-mim' : 'meus-pedidos');
  const [status, setStatus] = useState('ativos');
  const [q, setQ] = useState('');
  const list = useLoad(
    () => api.get<any[]>(`/tickets?who=${who}&status=${status}&q=${encodeURIComponent(q.trim())}`),
    [who, status, q],
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Chamados</h1>
          <p className="muted">Pedidos de peças e desenhos para os projetistas, com fotos e áudios.</p>
        </div>
        {can('tickets.create') && <Link to="/chamados/novo" className="button primary">+ Novo chamado</Link>}
      </div>
      <ErrorBox error={list.error} />
      <div className="row" style={{ marginBottom: 12, alignItems: 'center' }}>
        <div className="seg mini">
          {handler && <button className={who === 'para-mim' ? 'on' : ''} onClick={() => setWho('para-mim')}>Para mim</button>}
          <button className={who === 'meus-pedidos' ? 'on' : ''} onClick={() => setWho('meus-pedidos')}>Que eu pedi</button>
          <button className={who === 'todos' ? 'on' : ''} onClick={() => setWho('todos')}>Todos</button>
        </div>
        <div className="seg mini">
          <button className={status === 'ativos' ? 'on' : ''} onClick={() => setStatus('ativos')}>Pendentes</button>
          <button className={status === 'CONCLUIDO' ? 'on' : ''} onClick={() => setStatus('CONCLUIDO')}>Concluídos</button>
          <button className={status === 'CANCELADO' ? 'on' : ''} onClick={() => setStatus('CANCELADO')}>Cancelados</button>
          <button className={status === '' ? 'on' : ''} onClick={() => setStatus('')}>Todos</button>
        </div>
        <input placeholder="Buscar cliente, projeto, nº…" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 200px' }} />
      </div>
      <Loading show={list.loading && !list.data} />
      {list.data && list.data.length === 0 && <div className="card muted">Nenhum chamado aqui.</div>}
      {list.data && list.data.length > 0 && (
        <div className="table-wrap" style={{ maxHeight: 'none' }}>
          <table>
            <thead><tr><th>Nº</th><th>Cliente / projeto</th><th>Material</th><th>Projetista</th><th>Pedido por</th><th>Prazo</th><th>Status</th><th className="num">Anexos</th></tr></thead>
            <tbody>
              {list.data.map((t) => (
                <tr key={t.id} className="click" onClick={() => nav(`/chamados/${t.id}`)}>
                  <td className="mono"><b>{tkNum(t.number)}</b></td>
                  <td><b>{t.clientName}</b><div className="muted small">{t.projectName}</div>{t.description && <div className="small tk-clip">{t.description}</div>}</td>
                  <td>{t.material}<div className="muted small">{fmtMm(t.thicknessMm)} mm{t.quantity ? ` · ${t.quantity} un.` : ''}</div></td>
                  <td>{t.assignee.name}</td>
                  <td className="small">{t.requestedBy.name}<div className="muted">{fmtDate(t.createdAt)}</div></td>
                  <td className="small">{fmtDay(t.dueDate)}</td>
                  <td><TicketStatus status={t.status} /> <Urgent priority={t.priority} /></td>
                  <td className="num small">{t._count.attachments || ''}{t._count.comments ? <div className="muted">💬 {t._count.comments}</div> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
