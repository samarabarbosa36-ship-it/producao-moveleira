import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { fmtMoney } from '../board/common';
import { Deal, fmtPhone, useMeta, waUrl } from './common';

/** Meus retornos: atendimentos com retorno atrasado, de hoje e dos próximos dias. */
export default function FollowUps() {
  const meta = useMeta();
  const [all, setAll] = useState(false);
  const { data, error, loading } = useLoad<{ meMemberId: string | null; rows: Deal[] }>(() => api.get(`/crm/retornos${all ? '?todos=1' : ''}`), [all]);
  const now = new Date();
  const endToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const groups: [string, Deal[]][] = data ? [
    ['Atrasados', data.rows.filter((d) => new Date(d.nextAt!) < now && new Date(d.nextAt!).toDateString() !== now.toDateString())],
    ['Hoje', data.rows.filter((d) => new Date(d.nextAt!).toDateString() === now.toDateString())],
    ['Próximos dias', data.rows.filter((d) => new Date(d.nextAt!) >= endToday)],
  ] : [];
  return (
    <div>
      <div className="page-head">
        <div><h1>{all ? 'Retornos de todos' : 'Meus retornos'}</h1><p className="muted">Clientes que ficaram de receber um retorno (ligação, proposta, visita).</p></div>
        <div className="row" style={{ gap: 8 }}>
          <button onClick={() => setAll(!all)}>{all ? 'Ver só os meus' : 'Ver de todos'}</button>
          <Link className="btn" to="/crm">Funil</Link>
        </div>
      </div>
      <ErrorBox error={error ?? meta.error} />
      <Loading show={loading && !data} />
      {data && !all && !data.meMemberId && <div className="alert">Seu login não está ligado a uma pessoa da equipe. Peça para ligar em Comercial › Colunas e equipe.</div>}
      {groups.map(([g, rows]) => (
        <div key={g} className="panel" style={{ padding: 0, marginBottom: 12 }}>
          <h2 style={{ padding: '12px 16px 0', margin: 0 }}>{g} <span className="muted small">({rows.length})</span></h2>
          <table className="tbl">
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td style={{ width: 130 }} className={g === 'Atrasados' ? 'warn-text' : ''}>{new Date(d.nextAt!).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</td>
                  <td><Link to={`/crm/clientes/${d.clientId}?atendimento=${d.id}`}><strong>{d.client?.name}</strong></Link> <span className="muted small">#{d.number} {d.title}</span>
                    {d.nextText && <div className="small">{d.nextText}</div>}</td>
                  <td className="small">{meta.data?.stages[d.stage]}</td>
                  {all && <td className="small">{d.seller?.name}</td>}
                  <td className="num">{d.value != null ? fmtMoney(d.value) : ''}</td>
                  <td style={{ width: 170 }}>{d.client?.phone && <a href={waUrl(d.client.phone)} target="_blank" rel="noreferrer">WhatsApp {fmtPhone(d.client.phone)}</a>}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td className="muted">Nada aqui.</td></tr>}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
