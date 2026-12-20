import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';

type Plan = {
  id: string; machine: { id: string; name: string } | null; equipment: string; task: string; every: number; unit: string; unitLabel: string; notes: string | null; active: boolean;
  lastDoneAt: string | null; used: number; left: number; pct: number; status: 'EM_DIA' | 'PROXIMA' | 'VENCIDA' | 'PAUSADA'; dueInDays: number | null;
  logs: { id: string; doneAt: string; userName: string; note: string | null; cost: number | null }[];
};
type Data = { plans: Plan[]; machines: { id: string; name: string; kind: string }[]; units: Record<string, string> };

const ST: Record<Plan['status'], [string, string]> = { EM_DIA: ['Em dia', 'ok'], PROXIMA: ['Vence logo', 'warn'], VENCIDA: ['Vencida', 'err'], PAUSADA: ['Pausada', ''] };
const dt = (s: string) => new Date(s).toLocaleDateString('pt-BR');
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** Sugestões comuns para começar (a fábrica ajusta os intervalos pelo manual de cada máquina). */
const SUGGEST: [string, string, number, string][] = [
  ['CNC', 'Lubrificar fusos e guias lineares', 7, 'DIAS'],
  ['CNC', 'Limpar o spindle e o cone das ferramentas', 7, 'DIAS'],
  ['CNC', 'Trocar/planificar a mesa de sacrifício', 400, 'CHAPAS'],
  ['CNC', 'Verificar bomba de vácuo e filtros', 30, 'DIAS'],
  ['Coladeira de borda', 'Limpar o reservatório de cola', 7, 'DIAS'],
  ['Coladeira de borda', 'Afiar/trocar facas refiladoras', 5000, 'PECAS_FITAGEM'],
  ['Compressor', 'Drenar a água do reservatório', 1, 'DIAS'],
  ['Exaustor', 'Esvaziar e limpar os sacos/filtros', 7, 'DIAS'],
];

/** Manutenção preventiva das máquinas: a cada N dias, N chapas cortadas ou N peças fitadas. */
export default function Maintenance() {
  const { can } = useAuth();
  const manage = can('maintenance.manage');
  const { data, error, loading, reload } = useLoad<Data>(() => api.get('/manutencao'), []);
  const [form, setForm] = useState<Partial<Plan> | null>(null);
  const [doing, setDoing] = useState<Plan | null>(null);
  const [hist, setHist] = useState<Plan | null>(null);
  const counts = (s: Plan['status']) => data?.plans.filter((p) => p.status === s).length ?? 0;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Manutenção preventiva</h1>
          <p className="muted">Cada tarefa vence pelo tempo ou pelo uso: chapas marcadas como cortadas e peças bipadas na Fitagem contam sozinhas.</p>
        </div>
        {manage && <button className="primary" onClick={() => setForm({})}>Nova manutenção</button>}
      </div>
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      {data && (
        <>
          <div className="ov-kpis stock-kpi-row">
            <div className={`ov-kpi ${counts('VENCIDA') ? 'err' : 'ok'}`}><span className="ov-kpi-v">{counts('VENCIDA')}</span><span className="ov-kpi-l">Vencidas</span><span className="ov-kpi-h">fazer agora</span></div>
            <div className={`ov-kpi${counts('PROXIMA') ? ' warn' : ''}`}><span className="ov-kpi-v">{counts('PROXIMA')}</span><span className="ov-kpi-l">Vencem logo</span><span className="ov-kpi-h">já passou de 80%</span></div>
            <div className="ov-kpi ok"><span className="ov-kpi-v">{counts('EM_DIA')}</span><span className="ov-kpi-l">Em dia</span><span className="ov-kpi-h">{data.plans.length} tarefa(s) cadastrada(s)</span></div>
          </div>
          <div className="panel" style={{ padding: 0 }}>
            <table className="tbl">
              <thead><tr><th>Máquina e tarefa</th><th>A cada</th><th style={{ width: '24%' }}>Uso desde a última</th><th>Situação</th><th></th></tr></thead>
              <tbody>
                {data.plans.map((p) => (
                  <tr key={p.id} className={p.active ? '' : 'muted'}>
                    <td><strong>{p.task}</strong><div className="muted small">{p.equipment}{p.lastDoneAt ? ` · última ${dt(p.lastDoneAt)}${p.logs[0] ? ` por ${p.logs[0].userName}` : ''}` : ' · nunca registrada'}</div>{p.notes && <div className="muted small">{p.notes}</div>}</td>
                    <td className="small">{p.every.toLocaleString('pt-BR')} {p.unitLabel}</td>
                    <td>
                      <div style={{ height: 8, borderRadius: 4, background: 'var(--border, #e2e8f0)', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${Math.min(100, p.pct)}%`, background: p.status === 'VENCIDA' ? '#dc2626' : p.status === 'PROXIMA' ? '#f59e0b' : '#16a34a' }} />
                      </div>
                      <div className="muted small">{p.used.toLocaleString('pt-BR')} de {p.every.toLocaleString('pt-BR')} {p.unitLabel}</div>
                    </td>
                    <td>
                      <span className={`badge ${ST[p.status][1]}`}>{ST[p.status][0]}</span>
                      {p.active && <div className="muted small">{p.left <= 0 ? `passou ${Math.abs(p.left).toLocaleString('pt-BR')} ${p.unitLabel}` : p.dueInDays != null ? `vence em ~${p.dueInDays} dia(s)` : `faltam ${p.left.toLocaleString('pt-BR')} ${p.unitLabel}`}</div>}
                    </td>
                    <td><div className="row" style={{ gap: 4, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                      {can('maintenance.done') && p.active && <button className="primary small-btn" onClick={() => setDoing(p)}>Feita</button>}
                      <button className="small-btn" onClick={() => setHist(p)}>Histórico</button>
                      {manage && <button className="small-btn" onClick={() => setForm(p)}>Editar</button>}
                    </div></td>
                  </tr>
                ))}
                {!data.plans.length && <tr><td colSpan={5} className="muted">Nenhuma manutenção cadastrada.{manage ? ' Clique em "Nova manutenção" (tem sugestões para começar).' : ''}</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      {form && data && <PlanModal p={form} data={data} onClose={() => setForm(null)} onDone={() => { setForm(null); reload(); }} />}
      {doing && <DoneModal p={doing} onClose={() => setDoing(null)} onDone={() => { setDoing(null); reload(); }} />}
      {hist && (
        <Modal title={`Histórico · ${hist.task}`} onClose={() => setHist(null)}>
          <table className="tbl"><tbody>
            {hist.logs.map((l) => <tr key={l.id}><td className="small">{dt(l.doneAt)}</td><td>{l.userName}{l.note && <div className="muted small">{l.note}</div>}</td><td className="num">{l.cost != null ? l.cost.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : ''}</td></tr>)}
            {!hist.logs.length && <tr><td className="muted">Ainda não foi registrada.</td></tr>}
          </tbody></table>
          <p className="muted small">Mostra as últimas 5 vezes.</p>
        </Modal>
      )}
    </div>
  );
}

function PlanModal({ p, data, onClose, onDone }: { p: Partial<Plan>; data: Data; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    machineId: p.machine?.id ?? '', equipment: p.machine ? '' : p.equipment ?? '', task: p.task ?? '', every: String(p.every ?? ''), unit: p.unit ?? 'DIAS', notes: p.notes ?? '', active: p.active ?? true,
    lastDoneAt: p.lastDoneAt ? p.lastDoneAt.slice(0, 10) : '',
  });
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setErr(null);
    try {
      const body = { ...f, every: Number(f.every), machineId: f.machineId || null, lastDoneAt: f.lastDoneAt || null };
      if (p.id) await api.patch(`/manutencao/${p.id}`, body); else await api.post('/manutencao', body);
      onDone();
    } catch (x) { setErr((x as Error).message); }
  }
  async function remove() {
    if (!window.confirm('Excluir esta manutenção e o histórico dela?')) return;
    try { await api.del(`/manutencao/${p.id}`); onDone(); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <Modal title={p.id ? 'Editar manutenção' : 'Nova manutenção'} onClose={onClose}
      actions={<>{p.id && <button className="danger" onClick={remove}>Excluir</button>}<button onClick={onClose}>Cancelar</button><button className="primary" disabled={!f.task.trim() || !f.every} onClick={save}>Salvar</button></>}>
      <ErrorBox error={err} />
      {!p.id && (
        <div style={{ marginBottom: 10 }}>
          <div className="muted small">Sugestões para começar (confira no manual da máquina):</div>
          <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
            {SUGGEST.map(([eq, task, every, unit]) => (
              <button key={task} className="small-btn" onClick={() => {
                const m = eq === 'CNC' ? data.machines.find((x) => x.kind === 'NESTING_CNC') : data.machines.find((x) => x.kind === 'COLADEIRA' && eq.startsWith('Coladeira'));
                setF({ ...f, machineId: m?.id ?? '', equipment: m ? '' : eq, task, every: String(every), unit });
              }}>{task}</button>
            ))}
          </div>
        </div>
      )}
      <label className="f">Máquina
        <select value={f.machineId} onChange={(e) => setF({ ...f, machineId: e.target.value })}>
          <option value="">Outro equipamento (escrever abaixo)</option>
          {data.machines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      {!f.machineId && <label className="f">Equipamento<input value={f.equipment} onChange={(e) => setF({ ...f, equipment: e.target.value })} placeholder="Ex.: Coladeira de borda, compressor" /></label>}
      <label className="f">O que fazer<input value={f.task} onChange={(e) => setF({ ...f, task: e.target.value })} /></label>
      <div className="row" style={{ gap: 8 }}>
        <label className="f" style={{ flex: 1 }}>A cada<input value={f.every} inputMode="numeric" onChange={(e) => setF({ ...f, every: e.target.value.replace(/\D/g, '') })} /></label>
        <label className="f" style={{ flex: 2 }}>&nbsp;
          <select value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>{Object.entries(data.units).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
      </div>
      <label className="f">Última vez que foi feita (se souber)<input type="date" max={todayIso()} value={f.lastDoneAt} onChange={(e) => setF({ ...f, lastDoneAt: e.target.value })} /></label>
      <label className="f">Observações<textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Óleo usado, peça, onde fica o filtro..." /></label>
      {p.id && <label><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Ativa (desmarque para pausar)</label>}
    </Modal>
  );
}

function DoneModal({ p, onClose, onDone }: { p: Plan; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ doneAt: todayIso(), note: '', cost: '' });
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setErr(null);
    try { await api.post(`/manutencao/${p.id}/feita`, f); onDone(); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <Modal title={`Manutenção feita · ${p.task}`} onClose={onClose} actions={<><button onClick={onClose}>Cancelar</button><button className="primary" onClick={save}>Registrar</button></>}>
      <ErrorBox error={err} />
      <p className="muted">{p.equipment}</p>
      <label className="f">Data<input type="date" max={todayIso()} value={f.doneAt} onChange={(e) => setF({ ...f, doneAt: e.target.value })} /></label>
      <label className="f">O que foi feito / observação<textarea rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      <label className="f">Custo (R$, se teve)<input value={f.cost} inputMode="decimal" onChange={(e) => setF({ ...f, cost: e.target.value })} /></label>
    </Modal>
  );
}
