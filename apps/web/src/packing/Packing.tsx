import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { BigIcon, EasyHead } from '../easy';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';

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
  // Botão "Carregar" do Início da fábrica: já mostra só o que está pronto para o caminhão.
  const [params, setParams] = useSearchParams();
  const load = params.get('fazer') === 'carregar';
  const [grp, setGrp] = useState('');
  const go = (carregar: boolean) => { setGrp(''); setParams(carregar ? { fazer: 'carregar' } : {}, { replace: true }); };
  const t = q.trim().toLowerCase();
  const done = (r: Row) => r.volumes.total > 0 && r.volumes.shipped === r.volumes.total;
  const groupOf = (r: Row) => (r.volumes.total === 0 ? 'sem' : done(r) ? 'carregado' : r.volumes.open > 0 ? 'aberto' : 'pronto');
  const n = (g: string) => (data ?? []).filter((r) => groupOf(r) === g).length;
  const rows = (data ?? []).filter((r) => (!t || `${r.code} ${r.name} ${r.client ?? ''}`.toLowerCase().includes(t)) && (grp ? groupOf(r) === grp : load ? r.volumes.closed > 0 : !hideDone || !done(r)));
  const hidden = (data ?? []).filter(done).length;
  const tile = (g: string, label: string, hint: string, tone: string) => (
    <button type="button" className={`ov-kpi ${tone}${grp === g ? ' on' : ''}`} onClick={() => setGrp(grp === g ? '' : g)}>
      <span className="ov-kpi-v">{n(g)}</span><span className="ov-kpi-l">{label}</span><span className="ov-kpi-h">{hint}</span>
    </button>
  );
  return (
    <div>
      <EasyHead icon={load ? 'carregar' : 'embalar'} tone={load ? 'chumbo' : 'marrom'} title={load ? 'Carregar' : 'Embalar'}>
        <div className="ez-pick" role="group" aria-label="O que fazer">
          <button type="button" className={load ? '' : 'on'} aria-pressed={!load} onClick={() => go(false)}><BigIcon name="embalar" />Embalar</button>
          <button type="button" className={load ? 'on' : ''} aria-pressed={load} onClick={() => go(true)}><BigIcon name="carregar" />Carregar</button>
        </div>
      </EasyHead>
      <ErrorBox error={error} />
      <Loading show={loading} />
      {data && !load && (
        <div className="ov-kpis stock-kpi-row">
          {tile('sem', 'Sem volumes', 'ainda não começou a embalar', n('sem') ? 'warn' : 'ok')}
          {tile('aberto', 'Com volume aberto', 'embalagem em andamento', n('aberto') ? 'warn' : 'ok')}
          {tile('pronto', 'Prontos para carregar', 'volumes fechados', '')}
          {tile('carregado', 'Carregados', 'tudo já saiu no caminhão', 'ok')}
        </div>
      )}
      <div className="ez-find">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 Projeto ou cliente" aria-label="Buscar projeto ou cliente" />
        {!grp && !load && hidden > 0 && <label className="row"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> esconder já carregados ({hidden})</label>}
        {(grp || q) && <button onClick={() => { setGrp(''); setQ(''); }}>✕ Mostrar todos</button>}
      </div>
      <div className={`ez-lots ${load ? 't-chumbo' : 't-marrom'}`}>
        {rows.map((r) => {
          const v = r.volumes;
          return (
            <Link key={r.id} className={`ez-lot${done(r) ? ' done' : ''}`} to={`/embalagem/${r.id}${load ? '?fazer=carregar' : ''}`}>
              <div className="ez-lot-n">{r.client ?? r.name}</div>
              <div className="ez-lot-c muted">{r.code}{r.name !== r.client ? ` · ${r.name}` : ''}{r.lots.length > 0 && ` · lote ${r.lots.map((l) => l.code).join(', ')}`}</div>
              <div className="ez-lot-c">
                {v.total === 0 ? 'Nenhum volume ainda' : <><b>{v.total}</b> {v.total === 1 ? 'volume' : 'volumes'}</>}{' '}
                {v.open > 0 && <span className="badge warn">{v.open} embalando</span>}{' '}
                {v.closed > 0 && <span className="badge info">{v.closed} p/ carregar</span>}{' '}
                {v.shipped > 0 && <span className="badge ok">{v.shipped} no caminhão</span>}
              </div>
              <span className={`ez-btn${done(r) ? ' t-verde' : ''}`}><BigIcon name={done(r) ? 'feito' : load ? 'carregar' : 'embalar'} />{done(r) ? 'Carregado' : load ? 'Carregar' : 'Embalar'}</span>
            </Link>
          );
        })}
      </div>
      {!loading && rows.length === 0 && <div className="ez-empty">{load ? 'Nenhum volume pronto para carregar. Feche os volumes em Embalar.' : 'Nenhum projeto. Aparecem aqui os projetos aprovados ou com lote em produção.'}</div>}
    </div>
  );
}
