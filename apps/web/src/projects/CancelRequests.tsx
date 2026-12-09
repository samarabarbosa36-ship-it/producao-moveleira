import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { CancelRequest, PendingRequest } from './CancelProject';

const STATUS: Record<string, [string, string]> = { PENDENTE: ['Aguardando', 'warn'], APROVADO: ['Aprovado (cancelado)', 'err'], REJEITADO: ['Rejeitado', 'ok'], RETIRADO: ['Retirado', ''] };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

/** Pedidos de cancelamento: os que aguardam aprovação e o histórico de quem pediu e quem decidiu. */
export default function CancelRequests() {
  const { can } = useAuth();
  const [status, setStatus] = useState('');
  const list = useLoad<{ rows: CancelRequest[]; selfApprove: boolean; pending: number }>(() => api.get(`/cancelamento/pedidos${status ? `?status=${status}` : ''}`), [status]);
  const [err, setErr] = useState<string | null>(null);
  const d = list.data;
  const pending = (d?.rows ?? []).filter((r) => r.status === 'PENDENTE');
  const rest = (d?.rows ?? []).filter((r) => r.status !== 'PENDENTE');
  async function rule(on: boolean) {
    try { await api.put('/cancelamento/regra', { selfApprove: on }); list.reload(); } catch (e) { setErr((e as Error).message); }
  }
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Cancelamentos</h1>
          <p className="muted">Cancelar um projeto tem dois passos: alguém pede com o motivo, e um chefe aprova ou rejeita. Só depois da aprovação o projeto é cancelado.</p>
        </div>
      </div>
      <ErrorBox error={list.error ?? err} />
      <Loading show={list.loading && !d} />
      {d && (
        <>
          <div className="panel">
            <h2>Aguardando aprovação {pending.length > 0 && <span className="badge warn">{pending.length}</span>}</h2>
            {pending.length === 0 ? <p className="muted">Nenhum pedido aguardando.</p> : pending.map((r) => <PendingRequest key={r.id} r={r} compact onChanged={list.reload} />)}
            {!can('projects.cancel') && pending.length > 0 && <p className="muted small">Só os chefes (permissão "Aprovar ou rejeitar pedidos de cancelamento") podem decidir.</p>}
          </div>
          <div className="panel" style={{ padding: 0 }}>
            <div className="panel-head">
              <b>Histórico</b>
              <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
                <option value="">Todos</option>
                {Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </div>
            {rest.length === 0 ? <p className="muted" style={{ padding: 16 }}>Nada por aqui.</p> : (
              <table className="tbl">
                <thead><tr><th>Projeto</th><th>Motivo</th><th>Pedido por</th><th>Situação</th><th>Decidido por</th><th>O que foi feito</th></tr></thead>
                <tbody>
                  {rest.map((r) => (
                    <tr key={r.id}>
                      <td>{r.card ? <a href={`/quadro?cartao=${r.card.id}`}>#{r.card.number} {r.card.title}</a> : r.project ? `Projeto ${r.project.code}` : '—'}</td>
                      <td>{r.reason}</td>
                      <td>{r.requestedBy.name}<div className="muted small">{when(r.requestedAt)}</div></td>
                      <td><span className={`badge ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span>{r.decisionNote && <div className="small">“{r.decisionNote}”</div>}</td>
                      <td>{r.decidedBy?.name ?? '—'}<div className="muted small">{when(r.decidedAt)}</div></td>
                      <td className="small">{r.result.length ? r.result.join('; ') : <span className="muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {can('users.manage') && (
            <div className="panel">
              <h2>Regra administrativa</h2>
              <label className="row" style={{ gap: 8 }}>
                <input type="checkbox" checked={d.selfApprove} onChange={(e) => rule(e.target.checked)} style={{ width: 'auto' }} />
                Quem pediu o cancelamento pode aprovar o próprio pedido (desligado = precisa de outro chefe)
              </label>
            </div>
          )}
        </>
      )}
    </div>
  );
}
