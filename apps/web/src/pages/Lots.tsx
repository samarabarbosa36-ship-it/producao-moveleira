import ProductionLine from '../ProductionLine';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, isAvariaLot, Loading, LotKindBadge, STATUS_LABEL, StatusBadge } from '../ui';

const KINDS: [string, string][] = [['', 'Todos'], ['normal', 'Produção'], ['avaria', '⚠ Avarias']];

export default function Lots() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const tipo = params.get('tipo') ?? '';
  const [q, setQ] = useState(params.get('q') ?? '');
  const { data, error, loading } = useLoad(
    () => api.get<any[]>(`/lots?status=${encodeURIComponent(status)}&tipo=${encodeURIComponent(tipo)}&q=${encodeURIComponent(params.get('q') ?? '')}`),
    [status, tipo, params.get('q')],
  );
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v); else p.delete(k);
    setParams(p);
  };
  return (
    <>
      <div className="spread">
        <h1>Lotes de produção</h1>
        <div className="row">
          <div className="lot-kind-filter" role="group" aria-label="Tipo de lote">
            {KINDS.map(([k, l]) => <button key={k} type="button" className={tipo === k ? 'on' : ''} onClick={() => set('tipo', k)}>{l}</button>)}
          </div>
          <select value={status} onChange={(e) => set('status', e.target.value)}>
            <option value="">Todos os status</option>
            {Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <form onSubmit={(e) => { e.preventDefault(); set('q', q); }}>
            <input placeholder="Lote, projeto ou cliente" value={q} onChange={(e) => setQ(e.target.value)} />
          </form>
        </div>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading} />
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Lote</th><th>Tipo</th><th>Projeto</th><th>Cliente</th><th>Status</th><th className="num">Peças</th><th>Materiais</th><th>Importado por</th><th>Data</th></tr></thead>
            <tbody>
              {data.map((l) => (
                <tr key={l.id} className={isAvariaLot(l) ? 'lot-avaria' : ''}>
                  <td><Link to={`/lotes/${l.id}`}><b>{l.code}</b></Link></td>
                  <td>
                    <LotKindBadge lot={l} short />
                    {l.sourceLot && <div className="small muted">repõe o <Link to={`/lotes/${l.sourceLot.id}`}>lote {l.sourceLot.code}</Link></div>}
                  </td>
                  <td><Link to={`/projetos/${l.project.id}`}>{l.project.code}</Link> <span className="muted">{l.project.name}</span></td>
                  <td>{l.client}</td>
                  <td><StatusBadge status={l.status} /><ProductionLine status={l.status} events={[]} mini /></td>
                  <td className="num">{l._count.pieces}</td>
                  <td className="small">{l.materials.map((m: any) => `${m.name} (${m.pieces})`).join(', ')}</td>
                  <td>{l.import.createdBy.name}</td>
                  <td>{fmtDate(l.createdAt)}</td>
                </tr>
              ))}
              {data.length === 0 && <tr><td colSpan={9} className="muted">{tipo === 'avaria' ? 'Nenhum lote de avaria.' : 'Nenhum lote encontrado.'}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
