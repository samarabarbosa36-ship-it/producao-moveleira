import { Fragment, useState } from 'react';
import { api, fmtDate } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';

const ENTITIES: Record<string, string> = { '': 'Tudo', user: 'Usuários', material: 'Materiais', project: 'Projetos', import: 'Importações', lot: 'Lotes', import_template: 'Modelos de importação' };

export default function Audit() {
  const [entity, setEntity] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const { data, error, loading } = useLoad(() => api.get<any[]>(`/audit?entity=${entity}`), [entity]);
  return (
    <>
      <div className="spread">
        <h1>Log de auditoria</h1>
        <select value={entity} onChange={(e) => setEntity(e.target.value)}>{Object.entries(ENTITIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading} />
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Data</th><th>Usuário</th><th>Ação</th><th>Registro</th><th></th></tr></thead>
            <tbody>
              {data.map((a) => (
                <Fragment key={a.id}>
                  <tr>
                    <td>{fmtDate(a.at)}</td><td>{a.user?.name ?? '—'}</td><td>{a.action}</td>
                    <td>{ENTITIES[a.entity] ?? a.entity} <span className="mono muted">{a.entityId?.slice(0, 8)}</span></td>
                    <td>{a.details && <button className="link" onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? 'ocultar' : 'detalhes'}</button>}</td>
                  </tr>
                  {open === a.id && <tr><td colSpan={5}><pre className="mono" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{JSON.stringify(a.details, null, 2)}</pre></td></tr>}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
