import { Link } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';

const LABEL: Record<string, [string, string]> = {
  PREVIEW: ['Em conferência', 'warn'], CONFIRMED: ['Confirmada', 'ok'], CANCELLED: ['Cancelada', ''],
};

export default function Imports() {
  const { data, error, loading } = useLoad(() => api.get<any[]>('/imports'), []);
  return (
    <>
      <div className="spread"><h1>Importações</h1><Link to="/importar"><button className="primary">Nova importação</button></Link></div>
      <ErrorBox error={error} />
      <Loading show={loading} />
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Arquivo</th><th>Status</th><th className="num">Linhas</th><th>Lote</th><th>Enviado por</th><th>Data</th></tr></thead>
            <tbody>
              {data.map((i) => (
                <tr key={i.id}>
                  <td><Link to={`/importacoes/${i.id}`}>{i.file.fileName}</Link></td>
                  <td><span className={`badge ${LABEL[i.status][1]}`}>{LABEL[i.status][0]}</span></td>
                  <td className="num">{i._count.rows}</td>
                  <td>{i.lot ? <Link to={`/lotes/${i.lot.id}`}>{i.lot.code}</Link> : ''}</td>
                  <td>{i.createdBy.name}</td>
                  <td>{fmtDate(i.createdAt)}</td>
                </tr>
              ))}
              {data.length === 0 && <tr><td colSpan={6} className="muted">Nenhuma importação ainda.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
