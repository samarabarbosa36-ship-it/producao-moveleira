import ProductionLine from '../ProductionLine';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useLoad, useSearchAsYouType } from '../hooks';
import { useAuth } from '../auth';
import { BigIcon, EasyHead } from '../easy';
import { ErrorBox, isAvariaLot, Loading, LotKindBadge, STATUS_LABEL, StatusBadge } from '../ui';

const KINDS: [string, string][] = [['', 'Todos'], ['normal', 'Produção'], ['manual', 'Manuais'], ['avaria', 'Avarias']];

const PHASES: { key: string; label: string; hint: string; tone: string; statuses: string[] }[] = [
  { key: 'preparo', label: 'Em preparação', hint: 'conferência e plano de corte', tone: '', statuses: ['AGUARDANDO_IMPORTACAO', 'IMPORTADO', 'EM_CONFERENCIA', 'AGUARDANDO_PLANO', 'PLANO_GERADO'] },
  { key: 'liberar', label: 'Aguardando liberação', hint: 'plano pronto, falta liberar', tone: 'warn', statuses: ['AGUARDANDO_LIBERACAO'] },
  { key: 'fabrica', label: 'Na fábrica', hint: 'liberados e em produção', tone: 'ok', statuses: ['LIBERADO', 'EM_PRODUCAO'] },
  { key: 'pendencia', label: 'Com pendências', hint: 'precisam de atenção', tone: 'err', statuses: ['COM_PENDENCIAS'] },
  { key: 'finalizado', label: 'Finalizados', hint: 'produção concluída', tone: '', statuses: ['FINALIZADO'] },
];

const dueText = (d: string) => {
  const n = Math.round((new Date(d).getTime() - Date.now()) / 86400000);
  return n < 0 ? `${-n} dia(s) atrasado` : n === 0 ? 'hoje' : `em ${n} dia(s)`;
};

export default function Lots() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const fase = params.get('fase') ?? '';
  const tipo = params.get('tipo') ?? '';
  const [q, setQ] = useState(params.get('q') ?? '');
  // Ocultar cancelados: ligado por padrão, fica guardado neste navegador.
  const [hideCanceled, setHideCanceled] = useState(() => localStorage.getItem('lots.hideCanceled') !== '0');
  const toggleCanceled = (v: boolean) => { setHideCanceled(v); localStorage.setItem('lots.hideCanceled', v ? '1' : '0'); };
  // Busca todos os status do tipo escolhido: os quadros do topo contam por fase e filtram aqui mesmo.
  const { data, error, loading } = useLoad(
    () => api.get<any[]>(`/lots?tipo=${encodeURIComponent(tipo)}&q=${encodeURIComponent(params.get('q') ?? '')}`),
    [tipo, params.get('q')],
  );
  const set = (changes: Record<string, string>, replace = false) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) { if (v) p.set(k, v); else p.delete(k); }
    setParams(p, { replace });
  };
  useSearchAsYouType(q, (v) => { if (v.trim() !== (params.get('q') ?? '')) set({ q: v.trim() }, true); });
  const phase = PHASES.find((x) => x.key === fase);
  const count = (sts: string[]) => data?.filter((l) => sts.includes(l.status)).length ?? 0;
  const byFilter = data?.filter((l) => (status ? l.status === status : phase ? phase.statuses.includes(l.status) : true));
  const shown = byFilter?.filter((l) => !(hideCanceled && status !== 'CANCELADO' && l.status === 'CANCELADO'));
  const hidden = (byFilter?.length ?? 0) - (shown?.length ?? 0);
  const pieces = shown?.reduce((a, l) => a + (l._count?.pieces ?? 0), 0) ?? 0;
  return (
    <>
      <EasyHead icon="lotes" tone="azul" title="Lotes">
        {can('lots.manual') && <Link className="btn" to="/lotes/manual">✍️ Lote manual</Link>}
        {can('imports.manage') && <Link className="ez-btn t-verde" to="/lotes/novo">＋ Criar lote</Link>}
      </EasyHead>
      <ErrorBox error={error} />
      {data && (
        <div className="ov-kpis stock-kpi-row">
          {PHASES.map((x) => {
            const n = count(x.statuses);
            const tone = x.key === 'pendencia' || x.key === 'liberar' ? (n ? x.tone : 'ok') : x.tone;
            return (
              <button key={x.key} className={`ov-kpi ${tone}${fase === x.key && !status ? ' on' : ''}`} onClick={() => set({ fase: fase === x.key ? '' : x.key, status: '' })}>
                <span className="ov-kpi-v">{n}</span><span className="ov-kpi-l">{x.label}</span><span className="ov-kpi-h">{x.hint}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="panel stock-panel">
        <nav className="cm-tabs stock-tabs" aria-label="Tipo de lote">
          {KINDS.map(([k, l]) => <button key={k} type="button" className={tipo === k ? 'on' : ''} onClick={() => set({ tipo: k })}>{l}</button>)}
        </nav>
        <div className="row" style={{ gap: 8, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <form onSubmit={(e) => { e.preventDefault(); set({ q }); }}>
            <input placeholder="Lote, projeto ou cliente" value={q} onChange={(e) => setQ(e.target.value)} />
          </form>
          <select value={status} onChange={(e) => set({ status: e.target.value, fase: '' })}>
            <option value="">{phase ? `Fase: ${phase.label}` : 'Todos os status'}</option>
            {Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <label className="small" style={{ whiteSpace: 'nowrap' }}>
            <input type="checkbox" checked={hideCanceled} disabled={status === 'CANCELADO'} onChange={(e) => toggleCanceled(e.target.checked)} /> ocultar cancelados
          </label>
          {(fase || status || params.get('q')) && <button className="link small" onClick={() => { setQ(''); set({ fase: '', status: '', q: '' }); }}>limpar filtros</button>}
          {shown && <span className="small muted" style={{ marginLeft: 'auto' }}>{shown.length} lote(s) · {pieces} peça(s)</span>}
        </div>
        <Loading show={loading} />
        {data && (
          <>
            <div className="ez-lots t-azul">
              {shown!.map((l) => (
                <div key={l.id} className={`ez-lot${isAvariaLot(l) ? ' avaria' : ''}`}>
                  <div className="ez-lot-top"><Link className="ez-lot-n" to={`/lotes/${l.id}`}>Lote {l.code}</Link><LotKindBadge lot={l} short /></div>
                  <div className="ez-lot-c">
                    <b>{l.client}</b>{l.name && <div>{l.name}</div>}
                    <div className="muted">{(l.projects?.length ? l.projects.map((x: any) => x.project) : [l.project]).map((pr: any, i: number) => <span key={pr.id}>{i > 0 && ', '}<Link to={`/projetos/${pr.id}`}>{pr.code}</Link> {pr.name !== l.client && pr.name}</span>)}</div>
                    {l.sourceLot && <div>repõe o <Link to={`/lotes/${l.sourceLot.id}`}>lote {l.sourceLot.code}</Link></div>}
                  </div>
                  <div><StatusBadge status={l.status} /><ProductionLine status={l.status} events={[]} mini /></div>
                  <div className="ez-lot-c" title={l.materials.map((m: any) => `${m.name} (${m.pieces})`).join(', ')}>
                    <b>{l._count.pieces}</b> peças · {l.materials.length} {l.materials.length === 1 ? 'material' : 'materiais'}
                    {l._count?.reservedOffcuts > 0 && ` · ♻ ${l._count.reservedOffcuts} retalho(s)`}
                    <div>{l.dueDate ? <>📅 <b>{new Date(l.dueDate).toLocaleDateString('pt-BR')}</b> <span className={new Date(l.dueDate).getTime() < Date.now() - 43200000 && l.status !== 'FINALIZADO' && l.status !== 'CANCELADO' ? 'badge err' : 'muted'}>{dueText(l.dueDate)}</span></> : <span className="muted">criado {fmtDate(l.createdAt).slice(0, 10)}</span>}</div>
                  </div>
                  <div className="ez-lot-acts">
                    <Link className="ez-btn" to={`/lotes/${l.id}`}><BigIcon name="lotes" />Abrir</Link>
                    <Link className="ez-btn t-petroleo" to={`/lotes/${l.id}/plano`}><BigIcon name="corte" />Plano</Link>
                  </div>
                </div>
              ))}
            </div>
            {shown!.length === 0 && <div className="ez-empty">{tipo === 'avaria' ? 'Nenhum lote de avaria.' : 'Nenhum lote encontrado.'}</div>}
            {hidden > 0 && <p className="muted small" style={{ padding: '6px 10px' }}>{hidden} lote(s) cancelado(s) ocultos. <button className="link" onClick={() => toggleCanceled(false)}>mostrar</button></p>}
          </>
        )}
      </div>
    </>
  );
}
