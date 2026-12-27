import { useState } from 'react';
import { api } from '../api';
import { type BoardData, type Column, fmtDate } from './common';
import { stageDate } from './stageDate';

const flowOf = (cols: Column[]) => cols.filter((c) => !c.queue && !c.lost && !c.done);
const isoToday = () => new Date().toLocaleDateString('sv-SE');

/** Configuração: quantos dias antes da entrega o projeto precisa sair de cada etapa. */
export function StageDays({ data, act }: { data: BoardData; act: (fn: () => Promise<unknown>, ok?: string) => Promise<void> }) {
  const cols = flowOf(data.columns);
  const [days, setDays] = useState<Record<string, string>>(() => Object.fromEntries(cols.map((c) => [c.id, c.daysBefore != null ? String(c.daysBefore) : ''])));
  const [total, setTotal] = useState('');
  // Exemplo com uma entrega de verdade: daqui ao maior prazo digitado.
  const max = Math.max(0, ...Object.values(days).map((v) => Number(v) || 0));
  const example = new Date(Date.parse(`${isoToday()}T00:00:00Z`) + max * 86400000).toISOString().slice(0, 10);
  const fill = () => {
    const n = Number(total);
    const from = Math.max(0, cols.findIndex((c) => c.sale));
    const k = cols.length - from;
    setDays(Object.fromEntries(cols.map((c, i) => [c.id, i < from ? '' : String(Math.round((n * (k - 1 - (i - from))) / k))])));
  };
  return (
    <div className="panel" id="prazos">
      <h2 style={{ marginTop: 0 }}>Prazos das etapas</h2>
      <p className="muted small">Diga quantos dias antes da entrega o projeto precisa <b>sair</b> de cada etapa. O sistema calcula a data de cada projeto e avisa quando está chegando ou passou. Vazio = sem prazo.</p>
      <div className="row stage-fill">
        <label className="f">Da venda até a entrega leva quantos dias?<input type="number" min={1} max={365} value={total} onChange={(e) => setTotal(e.target.value)} placeholder="ex.: 45" /></label>
        <button type="button" disabled={!(Number(total) >= 1 && Number(total) <= 365)} onClick={fill}>Preencher para mim</button>
      </div>
      <p className="muted small">“Preencher para mim” só divide os dias por igual. Ajuste cada etapa do jeito que é na fábrica antes de salvar.</p>
      <div className="stage-days">
        {cols.map((c) => (
          <label key={c.id}>
            <span><b>{c.name}</b>{days[c.id] !== '' && <small>Ex.: entrega {fmtDate(example)}, sair até {fmtDate(stageDate(example, Number(days[c.id])))}</small>}</span>
            <input type="number" min={0} max={365} value={days[c.id] ?? ''} onChange={(e) => setDays({ ...days, [c.id]: e.target.value })} aria-label={`Dias antes da entrega: ${c.name}`} />
            <small>dias antes</small>
          </label>
        ))}
      </div>
      <button type="button" className="primary" onClick={() => act(() => api.put('/board/prazos', { rows: cols.map((c) => ({ id: c.id, daysBefore: days[c.id] === '' || days[c.id] == null ? null : Number(days[c.id]) })) }), 'Prazos das etapas salvos.')}>Salvar prazos</button>
    </div>
  );
}

/** Selo no cartão do quadro: só aparece a 3 dias do prazo da etapa ou depois dele (entrega já atrasada tem selo próprio). */
export function StageBadge({ due, daysBefore }: { due: string | null; daysBefore?: number | null }) {
  const until = stageDate(due, daysBefore);
  if (!until || due!.slice(0, 10) < isoToday()) return null;
  const left = Math.round((Date.parse(until) - Date.parse(isoToday())) / 86400000);
  if (left > 3) return null;
  return <span className={`badge ${left < 0 ? 'err' : 'warn'}`} title={`Para entregar em ${fmtDate(due)}, precisa sair desta etapa até ${fmtDate(until)}`}>{left < 0 ? 'Etapa atrasada' : 'Etapa até'} · {fmtDate(until).slice(0, 5)}</span>;
}

/** Datas de todas as etapas deste projeto, contadas a partir da entrega. */
export function StagePlan({ columns, columnId, due }: { columns: Column[]; columnId: string; due: string | null }) {
  const flow = flowOf(columns);
  const rows = flow.map((c) => ({ c, until: stageDate(due, c.daysBefore) }));
  if (!rows.some((r) => r.until)) return null;
  const at = flow.findIndex((c) => c.id === columnId);
  const cur = rows[at];
  const late = !!cur?.until && cur.until < isoToday();
  return (
    <details className="stage-plan" open={late}>
      <summary>📅 Datas das etapas{cur?.until && <span className={`badge ${late ? 'err' : ''}`}>{late ? 'etapa atrasada: era até' : 'sair desta etapa até'} {fmtDate(cur.until)}</span>}</summary>
      <ol>
        {rows.filter((r) => r.until).map((r) => {
          const i = flow.indexOf(r.c);
          return <li key={r.c.id} className={i < at ? 'done' : i === at ? 'now' : ''}><span>{i < at ? '✓ ' : ''}{r.c.name}</span><b>{fmtDate(r.until)}</b></li>;
        })}
        <li><span>🚚 Entrega</span><b>{fmtDate(due)}</b></li>
      </ol>
    </details>
  );
}
