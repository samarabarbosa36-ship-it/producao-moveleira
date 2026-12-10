import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, StatusBadge } from '../ui';

type Row = {
  id: string; code: string; name: string; client: string | null;
  lots: { code: string; status: string }[];
  volumes: { total: number; open: number; closed: number; shipped: number };
};

/** Embalagem e carregamento: escolhe o projeto. */
export default function Packing() {
  const { data, error, loading } = useLoad<Row[]>(() => api.get('/packing/projects'), []);
  const [q, setQ] = useState('');
  const [hideDone, setHideDone] = useState(true);
  const [grp, setGrp] = useState('');
  const t = q.trim().toLowerCase();
  const done = (r: Row) => r.volumes.total > 0 && r.volumes.shipped === r.volumes.total;
  const groupOf = (r: Row) => (r.volumes.total === 0 ? 'sem' : done(r) ? 'carregado' : r.volumes.open > 0 ? 'aberto' : 'pronto');
  const n = (g: string) => (data ?? []).filter((r) => groupOf(r) === g).length;
  const rows = (data ?? []).filter((r) => (!t || `${r.code} ${r.name} ${r.client ?? ''}`.toLowerCase().includes(t)) && (grp ? groupOf(r) === grp : !hideDone || !done(r)));
  const hidden = (data ?? []).filter(done).length;
  const tile = (g: string, label: string, hint: string, tone: string) => (
    <button type="button" className={`ov-kpi ${tone}${grp === g ? ' on' : ''}`} onClick={() => setGrp(grp === g ? '' : g)}>
      <span className="ov-kpi-v">{n(g)}</span><span className="ov-kpi-l">{label}</span><span className="ov-kpi-h">{hint}</span>
    </button>
  );
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Embalagem e carregamento</h1>
          <p className="muted">Escolha o projeto para montar os volumes, imprimir as etiquetas, tirar o romaneio e conferir o carregamento. Clique num quadro para filtrar.</p>
        </div>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading} />
      {data && (
        <div className="ov-kpis stock-kpi-row">
          {tile('sem', 'Sem volumes', 'ainda não começou a embalar', n('sem') ? 'warn' : 'ok')}
          {tile('aberto', 'Com volume aberto', 'embalagem em andamento', n('aberto') ? 'warn' : 'ok')}
          {tile('pronto', 'Prontos para carregar', 'volumes fechados', '')}
          {tile('carregado', 'Carregados', 'tudo já saiu no caminhão', 'ok')}
        </div>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 8 }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar projeto ou cliente" style={{ maxWidth: 320 }} />
          {!grp && <label className="row small"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> ocultar projetos já carregados{hidden ? ` (${hidden})` : ''}</label>}
          {(grp || q) && <button className="link small" onClick={() => { setGrp(''); setQ(''); }}>limpar filtros</button>}
          <span className="small muted" style={{ marginLeft: 'auto' }}>{rows.length} projeto(s)</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Projeto</th><th>Cliente</th><th>Lotes</th><th>Volumes</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><Link to={`/embalagem/${r.id}`}><b>{r.code}</b> {r.name}</Link></td>
                  <td>{r.client}</td>
                  <td className="small">{r.lots.map((l) => <span key={l.code} style={{ marginRight: 6 }}>{l.code} <StatusBadge status={l.status} /></span>)}</td>
                  <td>
                    {r.volumes.total === 0 ? <span className="muted">nenhum</span> : (
                      <span className="small">
                        {r.volumes.total} volume(s)
                        {r.volumes.open > 0 && <> · <span className="badge warn">{r.volumes.open} aberto(s)</span></>}
                        {r.volumes.closed > 0 && <> · <span className="badge info">{r.volumes.closed} p/ carregar</span></>}
                        {r.volumes.shipped > 0 && <> · <span className="badge ok">{r.volumes.shipped} carregado(s)</span></>}
                      </span>
                    )}
                  </td>
                  <td><Link className="btn" to={`/embalagem/${r.id}`}>Abrir</Link></td>
                </tr>
              ))}
              {!loading && rows.length === 0 && <tr><td colSpan={5} className="muted">Nenhum projeto. Aparecem aqui os projetos aprovados ou com lote em produção.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
