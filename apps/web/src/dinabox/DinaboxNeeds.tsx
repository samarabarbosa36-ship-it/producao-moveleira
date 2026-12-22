import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { NeedsView } from './NeedsView';

/** O que pedir de vários projetos juntos (ex.: os 3 cômodos de um cliente, antes de montar o lote). */
export default function DinaboxNeeds() {
  const [params] = useSearchParams();
  const ids = (params.get('ids') ?? '').split(',').filter(Boolean);
  const { data, error, loading } = useLoad(() => api.post<any>('/dinabox/needs', { projectIds: ids }), [ids.join(',')]);
  return (
    <>
      <div className="spread">
        <h1>O que pedir · {ids.length} projeto(s)</h1>
        <Link to="/dinabox"><button>← Voltar</button></Link>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading} />
      {data && (
        <>
          <div className="panel small">
            {data.projects.map((p: any) => <div key={p.id}><Link to={`/dinabox/${p.id}`}><b>{p.code}</b></Link> · {p.name}{p.client ? ` · ${p.client}` : ''}</div>)}
          </div>
          <div className="panel"><NeedsView groups={data.groups} showProjects /></div>
        </>
      )}
    </>
  );
}
