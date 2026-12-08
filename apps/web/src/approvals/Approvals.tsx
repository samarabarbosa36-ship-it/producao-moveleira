import { Link, useSearchParams } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { ApprovalBadge, money } from './common';

const TABS: [string, string][] = [['PENDENTE', 'Aguardando'], ['APROVADO', 'Aprovados'], ['RECUSADO', 'Recusados'], ['ESTORNADO', 'Estornados'], ['', 'Todos']];

export default function Approvals() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'PENDENTE';
  const { data, error, loading } = useLoad(() => api.get<any[]>(`/approvals?status=${status}`), [status]);
  return (
    <>
      <div className="spread">
        <h1>Aprovação de projetos</h1>
        <div className="lot-kind-filter" role="group" aria-label="Situação">
          {TABS.map(([k, l]) => <button key={k} type="button" className={status === k ? 'on' : ''} onClick={() => setParams(k === 'PENDENTE' ? {} : { status: k })}>{l}</button>)}
        </div>
      </div>
      <p className="muted small">Projetos enviados da tela do Dinabox. Os chefes aprovam (pode produzir); ao aprovar, chapas, fitas e ferragens saem do estoque. O que não houver fica em falta (vermelho).</p>
      <ErrorBox error={error} />
      <Loading show={loading} />
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Projeto</th><th>Cliente</th><th>Situação</th><th className="num">Preço de fábrica</th><th className="num">Custo dos materiais</th><th>Entrega</th><th>Enviado por</th><th>Decidido por</th></tr></thead>
            <tbody>
              {data.map((a) => (
                <tr key={a.id}>
                  <td><Link to={`/aprovacoes/${a.id}`}><b>{a.project.code}</b></Link> <span className="muted">{a.project.name}</span></td>
                  <td>{a.project.client}</td>
                  <td><ApprovalBadge status={a.status} missing={a.missingItems} /></td>
                  <td className="num">{money(a.price)}</td>
                  <td className="num">{money(a.materialCost)}</td>
                  <td>{a.deliveryDate ? new Date(a.deliveryDate).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : ''}</td>
                  <td>{a.requestedBy.name}<div className="muted small">{fmtDate(a.requestedAt)}</div></td>
                  <td>{a.decidedBy?.name}<div className="muted small">{fmtDate(a.decidedAt)}</div></td>
                </tr>
              ))}
              {data.length === 0 && <tr><td colSpan={8} className="muted">Nenhum projeto aqui.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
