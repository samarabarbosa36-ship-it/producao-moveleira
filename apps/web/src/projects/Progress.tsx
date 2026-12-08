import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';

export type Step = { key: string; label: string; state: 'done' | 'doing' | 'todo' | 'skip'; done: number; total: number; detail: string; at: string | null };
export type Progress = {
  project: { id: string; code: string; name: string; client: string | null };
  steps: Step[]; current: string; overall: number; delivery: string | null; daysLeft: number | null; late: boolean;
  openDamages: number; replacementLots: { id: string; code: string; status: string }[]; lots: { id: string; code: string; status: string }[];
};

const STATE_LABEL = { done: 'concluído', doing: 'em andamento', todo: 'não começou', skip: 'não se aplica' } as const;
const LINKS: Record<string, (p: Progress) => string | null> = {
  dinabox: (p) => `/dinabox/${p.project.id}`,
  aprovacao: () => '/aprovacoes',
  lote: (p) => (p.lots[0] ? `/lotes/${p.lots[0].id}` : `/dinabox/${p.project.id}`),
  plano: (p) => (p.lots[0] ? `/lotes/${p.lots[0].id}/plano` : null),
  corte: (p) => (p.lots[0] ? `/lotes/${p.lots[0].id}` : null),
  duplagem: (p) => (p.lots[0] ? `/lotes/${p.lots[0].id}` : null),
  fitagem: (p) => (p.lots[0] ? `/lotes/${p.lots[0].id}` : null),
  embalagem: (p) => `/embalagem/${p.project.id}`,
  carregamento: (p) => `/embalagem/${p.project.id}`,
};

export function DeliveryBadge({ p }: { p: Progress }) {
  if (!p.delivery) return <span className="muted small">sem data</span>;
  const d = new Date(p.delivery).toLocaleDateString('pt-BR', { timeZone: 'UTC' });
  if (p.current === 'Concluído') return <span className="small">{d} <span className="badge ok">entregue</span></span>;
  const n = p.daysLeft ?? 0;
  const cls = n < 0 ? 'err' : n <= 3 ? 'warn' : 'info';
  return <span className="small">{d} <span className={`badge ${cls}`}>{n < 0 ? `atrasado ${-n} dia(s)` : n === 0 ? 'hoje' : `faltam ${n} dia(s)`}</span></span>;
}

/** Bolinhas das etapas (lista). */
export function StepDots({ steps }: { steps: Step[] }) {
  return (
    <span className="step-dots">
      {steps.map((s) => <span key={s.key} className={`dot ${s.state}`} title={`${s.label}: ${STATE_LABEL[s.state]} · ${s.detail}`} />)}
    </span>
  );
}

/** Linha do tempo do projeto (tela do projeto). */
export function ProjectSteps({ p }: { p: Progress }) {
  return (
    <div className="panel">
      <div className="spread">
        <h2 style={{ margin: 0 }}>Acompanhamento</h2>
        <div className="row small">
          <span>Etapa atual: <b>{p.current}</b></span>
          <span>· Entrega: <DeliveryBadge p={p} /></span>
          {p.openDamages > 0 && <Link to="/avarias" className="badge err">{p.openDamages} avaria(s) aberta(s)</Link>}
        </div>
      </div>
      <div className="overall"><div style={{ width: `${p.overall}%` }} /><span>{p.overall}%</span></div>
      <div className="steps">
        {p.steps.map((s, i) => {
          const to = LINKS[s.key]?.(p);
          const pc = s.total ? Math.round((s.done / s.total) * 100) : 0;
          const body = (
            <>
              <div className="step-n">{i + 1}</div>
              <div className="step-label">{s.label}</div>
              <div className={`step-state ${s.state}`}>{STATE_LABEL[s.state]}</div>
              {s.total > 1 && <div className="step-bar"><div style={{ width: `${pc}%` }} /></div>}
              <div className="step-detail">{s.detail}</div>
              {s.at && <div className="step-at">{fmtDate(s.at)}</div>}
            </>
          );
          return to ? <Link key={s.key} to={to} className={`step ${s.state}`}>{body}</Link> : <div key={s.key} className={`step ${s.state}`}>{body}</div>;
        })}
      </div>
      {p.replacementLots.length > 0 && (
        <p className="small" style={{ marginBottom: 0 }}>Lotes de reposição: {p.replacementLots.map((l) => <Link key={l.id} to={`/lotes/${l.id}`} style={{ marginRight: 8 }}>{l.code}</Link>)}</p>
      )}
    </div>
  );
}

/** Lista: projetos em andamento, entrega mais próxima primeiro. */
export default function ProgressList() {
  const { data, error, loading } = useLoad<Progress[]>(() => api.get('/projects/progress'), []);
  const [q, setQ] = useState('');
  const [hideDone, setHideDone] = useState(true);
  const t = q.trim().toLowerCase();
  const rows = (data ?? []).filter((p) => (!t || `${p.project.code} ${p.project.name} ${p.project.client ?? ''}`.toLowerCase().includes(t)) && (!hideDone || p.current !== 'Concluído'));
  const late = (data ?? []).filter((p) => p.late).length;
  return (
    <div>
      <h1>Acompanhamento dos projetos</h1>
      <p className="muted">Onde está cada projeto, da aprovação ao carregamento. Entrega mais próxima primeiro. Clique no projeto para ver as etapas.</p>
      <ErrorBox error={error} />
      <Loading show={loading} />
      {late > 0 && <p className="badge err">{late} projeto(s) atrasado(s)</p>}
      <div className="panel">
        <div className="row" style={{ marginBottom: 8 }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar projeto ou cliente" style={{ maxWidth: 320 }} />
          <label className="row small"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> ocultar concluídos</label>
          <span className="step-legend small"><span className="dot done" /> concluído <span className="dot doing" /> em andamento <span className="dot todo" /> não começou <span className="dot skip" /> não se aplica</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Projeto</th><th>Cliente</th><th>Entrega</th><th>Etapa atual</th><th>Etapas</th><th style={{ width: 140 }}>Geral</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.project.id} className={p.late ? 'row-missing' : ''}>
                  <td><Link to={`/projetos/${p.project.id}`}><b>{p.project.code}</b> {p.project.name}</Link></td>
                  <td>{p.project.client}</td>
                  <td><DeliveryBadge p={p} /></td>
                  <td><b>{p.current}</b>{p.openDamages > 0 && <div><span className="badge err">{p.openDamages} avaria(s)</span></div>}</td>
                  <td><StepDots steps={p.steps} /></td>
                  <td><div className="overall small-bar"><div style={{ width: `${p.overall}%` }} /><span>{p.overall}%</span></div></td>
                </tr>
              ))}
              {!loading && rows.length === 0 && <tr><td colSpan={6} className="muted">Nenhum projeto em andamento.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
