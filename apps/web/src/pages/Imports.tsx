import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';

const LABEL: Record<string, [string, string]> = {
  PREVIEW: ['Em conferência', 'warn'], CONFIRMED: ['Confirmada', 'ok'], CANCELLED: ['Cancelada', ''],
};

export default function Imports() {
  const { data, error, loading } = useLoad(() => api.get<any[]>('/imports'), []);
  const [st, setSt] = useState('');
  const n = (k: string) => (data ?? []).filter((i) => i.status === k).length;
  const rows = (data ?? []).filter((i) => !st || i.status === st);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Importações</h1>
          <p className="muted">Arquivos de corte do Speedy e lotes gerados do Dinabox. Os que estão em conferência esperam alguém confirmar para virar lote.</p>
        </div>
        <Link className="btn primary" to="/importar">+ Nova importação</Link>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading} />
      {data && (
        <div className="ov-kpis stock-kpi-row">
          <button type="button" className={`ov-kpi${st === '' ? ' on' : ''}`} onClick={() => setSt('')}><span className="ov-kpi-v">{data.length}</span><span className="ov-kpi-l">Importações</span><span className="ov-kpi-h">mostrar todas</span></button>
          <button type="button" className={`ov-kpi ${n('PREVIEW') ? 'warn' : 'ok'}${st === 'PREVIEW' ? ' on' : ''}`} onClick={() => setSt(st === 'PREVIEW' ? '' : 'PREVIEW')}><span className="ov-kpi-v">{n('PREVIEW')}</span><span className="ov-kpi-l">Em conferência</span><span className="ov-kpi-h">falta conferir e confirmar</span></button>
          <button type="button" className={`ov-kpi ok${st === 'CONFIRMED' ? ' on' : ''}`} onClick={() => setSt(st === 'CONFIRMED' ? '' : 'CONFIRMED')}><span className="ov-kpi-v">{n('CONFIRMED')}</span><span className="ov-kpi-l">Confirmadas</span><span className="ov-kpi-h">viraram lote</span></button>
          <button type="button" className={`ov-kpi${st === 'CANCELLED' ? ' on' : ''}`} onClick={() => setSt(st === 'CANCELLED' ? '' : 'CANCELLED')}><span className="ov-kpi-v">{n('CANCELLED')}</span><span className="ov-kpi-l">Canceladas</span><span className="ov-kpi-h">não viraram lote</span></button>
        </div>
      )}
      {data && (
        <div className="panel">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Arquivo</th><th>Status</th><th className="num">Linhas</th><th>Lote</th><th>Enviado por</th><th>Data</th></tr></thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.id}>
                  <td><Link to={`/importacoes/${i.id}`}>{i.file.fileName}</Link></td>
                  <td><span className={`badge ${LABEL[i.status][1]}`}>{LABEL[i.status][0]}</span></td>
                  <td className="num">{i._count.rows}</td>
                  <td>{i.lot ? <Link to={`/lotes/${i.lot.id}`}>{i.lot.code}</Link> : ''}</td>
                  <td>{i.createdBy.name}</td>
                  <td>{fmtDate(i.createdAt)}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={6} className="muted">{data.length ? 'Nenhuma importação com esse filtro.' : 'Nenhuma importação ainda.'}</td></tr>}
            </tbody>
          </table>
        </div>
        </div>
      )}
    </>
  );
}
