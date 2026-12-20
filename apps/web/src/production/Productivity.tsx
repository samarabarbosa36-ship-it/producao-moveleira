import { useState } from 'react';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';

type Data = {
  from: string; to: string; sectorsList: string[];
  sectors: { stage: string; pieces: number; m2: number; daysWorked: number; perDay: number; best: { day: string; pieces: number } | null }[];
  sheets: { total: number; perDay: number; m2: number; usage: number | null };
  byDay: { day: string; weekday: number; sheets: number; stages: Record<string, number>; m2: Record<string, number> }[];
  people: { name: string; stages: Record<string, number>; total: number }[];
  flow: { from: string; to: string; pieces: number; medianHours: number | null; p90Hours: number | null }[];
};

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const br = (s: string) => s.split('-').reverse().slice(0, 2).join('/');
const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const n = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
/** Horas em texto simples: "3 h", "1 dia e 4 h". */
const hours = (h: number | null) => {
  if (h == null) return '—';
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 24) return `${n(h)} h`;
  const d = Math.floor(h / 24);
  const r = Math.round(h - d * 24);
  return `${d} dia${d > 1 ? 's' : ''}${r ? ` e ${r} h` : ''}`;
};

/** Produtividade da fábrica: peças por setor e por dia, por pessoa, e quanto tempo a peça leva de uma etapa à outra. */
export default function Productivity() {
  const today = new Date();
  const [de, setDe] = useState(iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29)));
  const [ate, setAte] = useState(iso(today));
  const { data, error, loading } = useLoad<Data>(() => api.get(`/produtividade?de=${de}&ate=${ate}`), [de, ate]);
  const quick = (days: number) => { const t = new Date(); setAte(iso(t)); setDe(iso(new Date(t.getFullYear(), t.getMonth(), t.getDate() - days + 1))); };
  const max = Math.max(1, ...(data?.byDay ?? []).flatMap((d) => Object.values(d.stages)));
  const COLORS: Record<string, string> = { Corte: '#2563eb', Duplagem: '#9333ea', Fitagem: '#ea580c', Embalagem: '#16a34a' };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Produtividade da fábrica</h1>
          <p className="muted">Contado pelas bipagens de cada etapa, chapas marcadas como cortadas e peças embaladas. Peça que não foi bipada não aparece.</p>
        </div>
        <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <button onClick={() => quick(7)}>7 dias</button>
          <button onClick={() => quick(30)}>30 dias</button>
          <input type="date" value={de} onChange={(e) => e.target.value && setDe(e.target.value)} />
          <span className="muted">até</span>
          <input type="date" value={ate} onChange={(e) => e.target.value && setAte(e.target.value)} />
        </div>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      {data && (
        <>
          <div className="ov-kpis stock-kpi-row">
            <div className="ov-kpi"><span className="ov-kpi-v">{data.sheets.total}</span><span className="ov-kpi-l">Chapas cortadas</span><span className="ov-kpi-h">{n(data.sheets.perDay)} por dia trabalhado{data.sheets.usage != null ? ` · aproveitamento ${n(data.sheets.usage)}%` : ''}</span></div>
            {data.sectors.map((s) => (
              <div key={s.stage} className="ov-kpi" style={{ borderLeftColor: COLORS[s.stage] }}>
                <span className="ov-kpi-v">{s.pieces}</span><span className="ov-kpi-l">{s.stage}</span>
                <span className="ov-kpi-h">{n(s.perDay)} peças/dia · {n(s.m2)} m²{s.best ? ` · recorde ${s.best.pieces} em ${br(s.best.day)}` : ''}</span>
              </div>
            ))}
          </div>

          <div className="lot-two">
            <div className="panel">
              <h2 style={{ marginTop: 0 }}>Tempo entre etapas</h2>
              <p className="muted small">Metade das peças leva até este tempo (mediana). "9 em 10" mostra o tempo das mais demoradas.</p>
              <table className="tbl">
                <thead><tr><th>De → para</th><th className="num">Peças</th><th className="num">Normal</th><th className="num">9 em 10 até</th></tr></thead>
                <tbody>
                  {data.flow.map((f) => <tr key={f.from + f.to}><td>{f.from} → {f.to}</td><td className="num">{f.pieces}</td><td className="num"><strong>{hours(f.medianHours)}</strong></td><td className="num">{hours(f.p90Hours)}</td></tr>)}
                  {!data.flow.length && <tr><td colSpan={4} className="muted">Ainda não há peças bipadas em duas etapas neste período.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="panel">
              <h2 style={{ marginTop: 0 }}>Por pessoa</h2>
              <table className="tbl">
                <thead><tr><th>Pessoa</th><th className="num">Chapas</th>{data.sectorsList.map((s) => <th key={s} className="num">{s}</th>)}</tr></thead>
                <tbody>
                  {data.people.map((p) => <tr key={p.name}><td>{p.name}</td><td className="num">{p.stages.Chapas ?? '—'}</td>{data.sectorsList.map((s) => <td key={s} className="num">{p.stages[s] ?? '—'}</td>)}</tr>)}
                  {!data.people.length && <tr><td colSpan={2 + data.sectorsList.length} className="muted">Ninguém bipou neste período.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel" style={{ padding: 0 }}>
            <div className="row" style={{ padding: '12px 16px 4px', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0 }}>Peças por dia</h2>
              {data.sectorsList.map((s) => <span key={s} className="small"><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: COLORS[s], marginRight: 4 }} />{s}</span>)}
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="tbl">
                <thead><tr><th>Dia</th><th className="num">Chapas</th>{data.sectorsList.map((s) => <th key={s} className="num">{s}</th>)}<th style={{ width: '30%' }}></th></tr></thead>
                <tbody>
                  {[...data.byDay].reverse().map((d) => {
                    const empty = !d.sheets && !Object.values(d.stages).some(Boolean);
                    if (empty && (d.weekday === 0 || d.weekday === 6)) return null;
                    return (
                      <tr key={d.day} className={empty ? 'muted' : ''}>
                        <td>{WD[d.weekday]} {br(d.day)}</td>
                        <td className="num">{d.sheets || '—'}</td>
                        {data.sectorsList.map((s) => <td key={s} className="num" title={`${n(d.m2[s])} m²`}>{d.stages[s] || '—'}</td>)}
                        <td>{data.sectorsList.map((s) => <div key={s} style={{ height: 5, borderRadius: 3, background: COLORS[s], width: `${(d.stages[s] / max) * 100}%`, minWidth: d.stages[s] ? 2 : 0, marginBottom: 2 }} />)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
