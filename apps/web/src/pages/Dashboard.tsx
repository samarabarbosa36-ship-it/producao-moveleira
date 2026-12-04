import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, STATUS_LABEL } from '../ui';

export default function Dashboard() {
  const { data, error, loading } = useLoad(() => api.get('/dashboard'), []);
  const other = useLoad(() => api.get<{ pending: number; responsible: boolean }>('/other-side/summary'), []);
  const s = data as any;
  const by = (k: string) => s?.lotsByStatus?.[k] ?? 0;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Painel</h1>
          <p className="muted">Do arquivo do Speedy até a etiqueta, em quatro passos.</p>
        </div>
      </div>
      <div className="steps">
        <Link className="step" to="/importar"><span className="n">1</span><div><b>Importar o CSV</b><span>Arquivo de corte gerado pelo Speedy</span></div></Link>
        <Link className="step" to="/importacoes"><span className="n">2</span><div><b>Conferir e confirmar</b><span>Materiais novos: só escolher o veio</span></div></Link>
        <Link className="step" to="/lotes"><span className="n">3</span><div><b>Plano de corte</b><span>No lote, ⚡ Otimizar automaticamente e aprovar</span></div></Link>
        <Link className="step" to="/lotes"><span className="n">4</span><div><b>Etiquetas</b><span>No plano, botão 🏷 Etiquetas</span></div></Link>
      </div>
      {other.data?.responsible && other.data.pending > 0 && (
        <Link className="alert warn" to="/outro-lado" style={{ display: 'block' }}>
          <b>Atenção:</b> {other.data.pending} peça(s) precisam usinar do outro lado. Ver a lista →
        </Link>
      )}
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
            <Link className="stat" to="/lotes?tipo=avaria"><div className="v">{s.replacementLots ?? 0}</div><div className="l">Lotes de avaria em andamento</div></Link>
            <Link className="stat" to="/avarias"><div className="v">{s.openDamages ?? 0}</div><div className="l">Avarias aguardando lote de reposição</div></Link>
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
