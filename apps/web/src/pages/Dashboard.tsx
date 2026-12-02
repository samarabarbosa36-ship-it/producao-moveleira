import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, STATUS_LABEL } from '../ui';

export default function Dashboard() {
  const { data, error, loading } = useLoad(() => api.get('/dashboard'), []);
  const s = data as any;
  const by = (k: string) => s?.lotsByStatus?.[k] ?? 0;
  return (
    <>
      <h1>Painel</h1>
      <p className="muted small">Indicadores da Fase 1. Consumo de chapas, sobras e avarias entram nas próximas fases.</p>
      <ErrorBox error={error} />
      <Loading show={loading} />
      {s && (
        <>
          <div className="grid" style={{ marginBottom: 16 }}>
            <Link className="stat" to="/projetos"><div className="v">{s.projects}</div><div className="l">Projetos cadastrados</div></Link>
            <Link className="stat" to="/importacoes"><div className="v">{s.pendingImports}</div><div className="l">Importações aguardando conferência</div></Link>
            <Link className="stat" to="/lotes"><div className="v">{s.pieces}</div><div className="l">Peças em lotes ativos</div></Link>
            <Link className="stat" to="/lotes?status=AGUARDANDO_PLANO"><div className="v">{by('AGUARDANDO_PLANO')}</div><div className="l">Lotes aguardando plano de corte</div></Link>
            <Link className="stat" to="/lotes?status=EM_PRODUCAO"><div className="v">{by('EM_PRODUCAO')}</div><div className="l">Lotes em produção</div></Link>
            <Link className="stat" to="/lotes?status=FINALIZADO"><div className="v">{by('FINALIZADO')}</div><div className="l">Lotes finalizados</div></Link>
          </div>
          <div className="panel">
            <h2>Lotes por status</h2>
            <table>
              <tbody>
                {Object.entries(STATUS_LABEL).map(([k, label]) => (
                  <tr key={k}><td><Link to={`/lotes?status=${k}`}>{label}</Link></td><td className="num">{by(k)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {s.unlinkedPieces > 0 && (
            <div className="alert warn">{s.unlinkedPieces} peça(s) em lotes ativos sem material vinculado ao cadastro.</div>
          )}
        </>
      )}
    </>
  );
}
