import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, STATUS_LABEL } from '../ui';

export default function Dashboard() {
  const { data, error, loading } = useLoad(() => api.get('/dashboard'), []);
  const other = useLoad(() => api.get<{ pending: number; responsible: boolean }>('/other-side/summary'), []);
  const s = data as any;
  const by = (k: string) => s?.lotsByStatus?.[k] ?? 0;
  const kpi = (to: string, v: number, label: string, hint: string, tone: string) => (
    <Link className={`ov-kpi ${tone}`} to={to}><span className="ov-kpi-v">{v}</span><span className="ov-kpi-l">{label}</span><span className="ov-kpi-h">{hint}</span></Link>
  );
  const statuses = Object.entries(STATUS_LABEL).filter(([k]) => k !== 'CANCELADO');
  const max = Math.max(1, ...statuses.map(([k]) => by(k)));
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Painel da produção</h1>
          <p className="muted">O que está parado, o que está na fábrica e o que precisa de atenção hoje.</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <a className="btn" href="/tv" target="_blank" rel="noreferrer" title="Painel em tela cheia para a TV da fábrica">📺 Painel da TV</a>
          <Link className="btn" to="/lotes">Ver lotes</Link>
          <Link className="btn primary" to="/importar">Importar CSV do Speedy</Link>
        </div>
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
          <div className="ov-kpis stock-kpi-row dash-kpis">
            {kpi('/importacoes', s.pendingImports, 'Importações a conferir', 'esperando confirmar', s.pendingImports ? 'warn' : 'ok')}
            {kpi('/lotes?status=AGUARDANDO_PLANO', by('AGUARDANDO_PLANO'), 'Aguardando plano de corte', 'otimizar e aprovar', by('AGUARDANDO_PLANO') ? 'warn' : 'ok')}
            {kpi('/lotes?fase=fabrica', by('LIBERADO') + by('EM_PRODUCAO'), 'Lotes na fábrica', 'liberados e em produção', '')}
            {kpi('/lotes', s.pieces, 'Peças em lotes ativos', 'tudo que ainda não terminou', '')}
            {kpi('/avarias', s.openDamages ?? 0, 'Avarias sem reposição', 'falta criar o lote', s.openDamages ? 'err' : 'ok')}
            {kpi('/lotes?tipo=avaria', s.replacementLots ?? 0, 'Lotes de avaria', 'em andamento', '')}
          </div>
          {s.unlinkedPieces > 0 && (
            <div className="alert warn">{s.unlinkedPieces} peça(s) em lotes ativos sem material vinculado ao cadastro.</div>
          )}
          <div className="lot-two">
            <div className="panel">
              <h2 style={{ marginTop: 0 }}>Lotes em cada etapa</h2>
              <div className="dash-bars">
                {statuses.map(([k, label]) => (
                  <Link key={k} to={`/lotes?status=${k}`} className={`dash-bar${by(k) ? '' : ' zero'}`}>
                    <span className="dash-bar-l">{label}</span>
                    <span className="dash-bar-t"><span style={{ width: `${(by(k) / max) * 100}%` }} /></span>
                    <span className="dash-bar-v">{by(k)}</span>
                  </Link>
                ))}
              </div>
              <p className="small muted" style={{ marginBottom: 0 }}>{by('CANCELADO')} lote(s) cancelado(s) não aparecem aqui. {s.projects} projeto(s) cadastrados.</p>
            </div>
            <div className="panel">
              <h2 style={{ marginTop: 0 }}>Do arquivo do Speedy até a etiqueta</h2>
              <div className="steps dash-steps">
                <Link className="step" to="/importar"><span className="n">1</span><div><b>Importar o CSV</b><span>Arquivo de corte gerado pelo Speedy</span></div></Link>
                <Link className="step" to="/importacoes"><span className="n">2</span><div><b>Conferir e confirmar</b><span>Materiais novos: só escolher o veio</span></div></Link>
                <Link className="step" to="/lotes"><span className="n">3</span><div><b>Plano de corte</b><span>No lote, ⚡ Otimizar automaticamente e aprovar</span></div></Link>
                <Link className="step" to="/lotes"><span className="n">4</span><div><b>Etiquetas</b><span>No plano, botão 🏷 Etiquetas</span></div></Link>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
