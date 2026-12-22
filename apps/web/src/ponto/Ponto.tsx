import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { addDays, dayLabel } from '../agenda/common';
import { api } from '../api';
import { localMonth, monthName, shift } from '../board/Sales';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { Day, hm, Item, longDay, missing, Month, Punch, punchLabel, PunchTimes } from './common';
import { DaySheet, MonthSheet } from './Print';

/**
 * Ponto e relatório do dia. Sem :userId é a tela da própria pessoa (bate ponto e escreve);
 * com :userId é a consulta de quem tem permissão, só leitura.
 */
export default function Ponto() {
  const { userId } = useParams();
  const [sp, setSp] = useSearchParams();
  const day = sp.get('dia') ?? '';
  const month = sp.get('mes');
  const q = userId ? `&usuario=${userId}` : '';
  return (
    <div className="pto-page">
      {userId && <Link className="no-print" to={`/ponto/equipe${day ? `?dia=${day}` : ''}`}>← Ponto da equipe</Link>}
      <div className="pto-tabs no-print" role="group" aria-label="Ver por">
        <button className={month ? '' : 'primary'} onClick={() => setSp({})}>Dia</button>
        <button className={month ? 'primary' : ''} onClick={() => setSp({ mes: (day || localMonth()).slice(0, 7) })}>Mês</button>
      </div>
      {month
        ? <MonthView key={`${userId}-${month}`} month={month} q={q} onMonth={(m) => setSp({ mes: m })} onDay={(d) => setSp({ dia: d })} />
        : <DayView key={`${userId}-${day}`} day={day} q={q} own={!userId} onDay={(d) => setSp({ dia: d })} />}
    </div>
  );
}

function DayView({ day, q, own, onDay }: { day: string; q: string; own: boolean; onDay: (d: string) => void }) {
  const { data: d, setData, error, loading, reload } = useLoad<Day>(() => api.get(`/ponto/dia?dia=${day}${q}`), [day, q]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [cancelling, setCancelling] = useState<Punch | null>(null);
  const [offset, setOffset] = useState(0);
  const [tick, setTick] = useState(Date.now());
  const flush = useRef<() => Promise<void>>(async () => undefined);
  // O relógio mostra a hora do servidor, que é a que vale na batida.
  useEffect(() => { if (d) setOffset(new Date(d.now).getTime() - Date.now()); }, [d?.now]);
  useEffect(() => { const t = window.setInterval(() => setTick(Date.now()), 1000); return () => window.clearInterval(t); }, []);

  if (!d) return <><ErrorBox error={error} /><Loading show={loading} /></>;
  const isToday = d.day === d.today;
  const now = tick + offset;
  const running = isToday && d.openAt ? Math.max(0, Math.floor((now - new Date(d.openAt).getTime()) / 60000)) : 0;
  const last = d.punches[d.punches.length - 1];

  async function punch() {
    if (last && now - new Date(last.at).getTime() < 5 * 60000 && !window.confirm(`Você já bateu o ponto às ${last.time}. Quer bater de novo?`)) return;
    setErr(null);
    setBusy(true);
    try { await api.post('/ponto/bater', {}); reload(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function print() {
    setErr(null);
    // Grava o que acabou de ser escrito antes de imprimir.
    try { await flush.current(); window.setTimeout(() => window.print(), 50); } catch (x) { setErr((x as Error).message); }
  }

  return (
    <>
      <div className="no-print">
        <div className="page-head">
          <div><h1>{own ? 'Meu ponto e relatório' : d.user.name}</h1><p className="muted">{longDay(d.day)}{!own && ` · ${d.user.role}`}</p></div>
          <div className="row" style={{ gap: 6, alignItems: 'center' }}>
            <button onClick={() => onDay(addDays(d.day, -1))} aria-label="Dia anterior">‹</button>
            <input type="date" aria-label="Dia" value={d.day} max={d.today} onChange={(e) => e.target.value && onDay(e.target.value)} />
            <button disabled={d.day >= d.today} onClick={() => onDay(addDays(d.day, 1))} aria-label="Próximo dia">›</button>
            <button onClick={print}>🖨 Imprimir</button>
          </div>
        </div>
        <ErrorBox error={err || error} />
        <div className="panel pto-clock">
          {own && isToday && (
            <div className="pto-now">
              <div className="pto-hour">{new Date(now).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</div>
              <button className="primary pto-btn" disabled={busy} onClick={punch}>⏰ Bater ponto<small>{punchLabel(d.punches.length)}</small></button>
            </div>
          )}
          <div className="pto-day">
            {d.punches.length ? (
              <ol className="pto-list">
                {d.punches.map((p, i) => (
                  <li key={p.id}>
                    <span>{punchLabel(i)}</span><b>{p.time}</b>
                    {p.manual && <span className="badge warn" title={p.reason ?? ''}>ajuste: {p.reason}</span>}
                    {own && <button className="link small" onClick={() => setCancelling(p)}>cancelar</button>}
                  </li>
                ))}
              </ol>
            ) : <p className="muted">Nenhuma batida neste dia.</p>}
            <div className="pto-total">Total do dia: <b>{hm(d.minutes + running)}</b>{running > 0 && <span className="muted"> (contando agora)</span>}</div>
            {missing(d, d.day, d.today) && <div className="alert warn">Falta uma batida neste dia. O total conta só os pares completos.</div>}
            {d.cancelled.map((p) => <div key={p.id} className="muted small"><s>{p.time}</s> cancelada: {p.cancelReason}</div>)}
            {own && <button className="small-btn" onClick={() => setAdjusting(true)}>+ Esqueci de bater</button>}
          </div>
        </div>
        <Report d={d} own={own} flush={flush} onSaved={(report) => setData((x) => (x ? { ...x, report } : x))} />
      </div>
      <DaySheet d={d} />
      {adjusting && <Adjust day={d.day} onClose={() => setAdjusting(false)} onDone={() => { setAdjusting(false); reload(); }} />}
      {cancelling && <Cancel p={cancelling} onClose={() => setCancelling(null)} onDone={() => { setCancelling(null); reload(); }} />}
    </>
  );
}

const EMPTY: Item = { text: '', ref: null };
const same = (a: Item, b: Item) => a.text === b.text && (a.ref ?? '') === (b.ref ?? '');

/** Relatório do dia: grava sozinho enquanto a pessoa escreve. */
function Report({ d, own, flush, onSaved }: { d: Day; own: boolean; flush: { current: () => Promise<void> }; onSaved: (r: NonNullable<Day['report']>) => void }) {
  const [items, setItems] = useState<Item[]>(d.report?.items.length ? d.report.items : [EMPTY]);
  const [pending, setPending] = useState(d.report?.pending ?? '');
  const [state, setState] = useState<'' | 'saving' | 'saved' | string>('');
  const cur = useRef({ items, pending });
  cur.current = { items, pending };
  const dirty = useRef(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const alive = useRef(true);

  // Uma gravação de cada vez, sempre com o texto mais novo.
  const save = () => {
    const run = async () => {
      if (!dirty.current) return;
      dirty.current = false;
      const body = { items: cur.current.items.filter((i) => i.text.trim() || i.ref?.trim()), pending: cur.current.pending };
      if (alive.current) setState('saving');
      try {
        const r = await api.put<{ updatedAt: string }>('/ponto/relatorio', { day: d.day, ...body });
        if (alive.current) { onSaved({ ...body, updatedAt: r.updatedAt }); setState('saved'); }
      } catch (x) {
        dirty.current = true;
        if (alive.current) setState(`Não gravou: ${(x as Error).message}`);
        throw x;
      }
    };
    queue.current = queue.current.catch(() => undefined).then(run);
    return queue.current;
  };
  flush.current = save;
  const change = (next: Item[], p = pending) => { dirty.current = true; setItems(next); setPending(p); setState(''); };
  useEffect(() => {
    if (!dirty.current) return;
    const t = window.setTimeout(() => save().catch(() => undefined), 1000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, pending]);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; save().catch(() => undefined); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!own) {
    return (
      <div className="panel">
        <h2 style={{ marginTop: 0 }}>O que fez no dia</h2>
        {d.report?.items.length ? <ol className="pto-read">{d.report.items.map((i, k) => <li key={k}>{i.text}{i.ref && <span className="muted"> · {i.ref}</span>}</li>)}</ol> : <p className="muted">Nenhuma atividade escrita.</p>}
        {d.report?.pending && <><h3>Pendências para o próximo dia</h3><p style={{ whiteSpace: 'pre-wrap' }}>{d.report.pending}</p></>}
      </div>
    );
  }
  const left = d.suggestions.filter((s) => !items.some((i) => same(i, s)));
  const add = (list: Item[]) => change([...items.filter((i) => i.text.trim() || i.ref?.trim()), ...list]);
  const set = (k: number, p: Partial<Item>) => change(items.map((i, n) => (n === k ? { ...i, ...p } : i)));
  return (
    <div className="panel">
      <div className="spread"><h2 style={{ margin: 0 }}>O que fiz no dia</h2>
        <span className="muted small" role="status">{state === 'saving' ? 'Gravando…' : state === 'saved' ? '✓ Gravado' : state || 'Grava sozinho'}</span></div>
      {items.map((i, k) => (
        <div className="pto-item" key={k}>
          <textarea rows={2} maxLength={1000} aria-label={`Atividade ${k + 1}`} placeholder="O que você fez?" value={i.text} onChange={(e) => set(k, { text: e.target.value })} />
          <input maxLength={150} aria-label={`Cliente ou projeto da atividade ${k + 1}`} placeholder="Cliente ou projeto (opcional)" value={i.ref ?? ''} onChange={(e) => set(k, { ref: e.target.value || null })} />
          <button aria-label={`Tirar atividade ${k + 1}`} title="Tirar" onClick={() => change(items.length > 1 ? items.filter((_, n) => n !== k) : [EMPTY])}>✕</button>
        </div>
      ))}
      <button onClick={() => change([...items, EMPTY])}>+ Atividade</button>
      {left.length > 0 && (
        <div className="pto-sug">
          <div className="spread"><b>O sistema registrou neste dia no seu nome</b>{left.length > 1 && <button className="link" onClick={() => add(left)}>colocar todas</button>}</div>
          {left.map((s, k) => <button key={k} className="pto-sug-i" onClick={() => add([s])}>+ {s.text}{s.ref && <span className="muted"> · {s.ref}</span>}</button>)}
        </div>
      )}
      <label className="f" style={{ marginTop: 14 }}>Pendências para o próximo dia
        <textarea rows={3} maxLength={3000} value={pending} onChange={(e) => change(items, e.target.value)} />
      </label>
    </div>
  );
}

function Adjust({ day, onClose, onDone }: { day: string; onClose: () => void; onDone: () => void }) {
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try { await api.post('/ponto/ajuste', { day, time, reason }); onDone(); } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Modal title={`Lançar batida esquecida · ${dayLabel(day)}`} onClose={onClose} actions={<><button onClick={onClose}>← Voltar</button><button className="primary" disabled={busy || !time || !reason.trim()} onClick={go}>Lançar</button></>}>
      <ErrorBox error={err} />
      <label className="f">Hora<input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
      <label className="f">Motivo<input value={reason} maxLength={200} placeholder="Ex.: esqueci de bater na volta do almoço" onChange={(e) => setReason(e.target.value)} /></label>
      <p className="muted small">A batida fica marcada como ajuste, com o motivo, para quem consulta o ponto.</p>
    </Modal>
  );
}

function Cancel({ p, onClose, onDone }: { p: Punch; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try { await api.post(`/ponto/batidas/${p.id}/cancelar`, { reason }); onDone(); } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Modal title={`Cancelar a batida das ${p.time}`} onClose={onClose} actions={<><button onClick={onClose}>← Voltar</button><button className="primary" disabled={busy || !reason.trim()} onClick={go}>Cancelar batida</button></>}>
      <ErrorBox error={err} />
      <label className="f">Motivo<input autoFocus value={reason} maxLength={200} placeholder="Ex.: bati duas vezes" onChange={(e) => setReason(e.target.value)} /></label>
      <p className="muted small">Ela sai da conta, mas continua aparecendo riscada com o motivo.</p>
    </Modal>
  );
}

function MonthView({ month, q, onMonth, onDay }: { month: string; q: string; onMonth: (m: string) => void; onDay: (d: string) => void }) {
  const { data: m, error, loading } = useLoad<Month>(() => api.get(`/ponto/mes?mes=${month}${q}`), [month, q]);
  const title = monthName(month);
  return (
    <>
      <div className="no-print">
        <div className="page-head">
          <div><h1>{m && q ? m.user.name : 'Meu ponto'}</h1><p className="muted">{title}</p></div>
          <div className="row" style={{ gap: 6, alignItems: 'center' }}>
            <button onClick={() => onMonth(shift(month, -1))} aria-label="Mês anterior">‹</button>
            <input type="month" aria-label="Mês" value={month} onChange={(e) => e.target.value && onMonth(e.target.value)} />
            <button onClick={() => onMonth(shift(month, 1))} aria-label="Próximo mês">›</button>
            <button disabled={!m} onClick={() => window.print()}>🖨 Imprimir mês</button>
          </div>
        </div>
        <ErrorBox error={error} />
        <Loading show={loading && !m} />
        {m && (
          <>
            <p>Total do mês: <b>{hm(m.minutes)}</b> em {m.worked} dia(s) com ponto.</p>
            <div className="panel" style={{ padding: 0, overflowX: 'auto' }}>
              <table className="tbl">
                <thead><tr><th>Dia</th><th>Horários</th><th className="num">Total</th><th>Relatório</th></tr></thead>
                <tbody>
                  {[...m.days].reverse().map((d) => (
                    <tr key={d.day}>
                      <td><button className="link" onClick={() => onDay(d.day)}>{dayLabel(d.day)}</button></td>
                      <td><PunchTimes s={d} />{missing(d, d.day, m.today) && <span className="badge warn">falta batida</span>}</td>
                      <td className="num">{d.punches.length ? hm(d.minutes) : ''}</td>
                      <td>{d.activities ? `${d.activities} atividade(s)` : <span className="muted">—</span>}</td>
                    </tr>
                  ))}
                  {!m.days.length && <tr><td colSpan={4} className="muted">Este mês ainda não começou.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      {m && <MonthSheet m={m} title={title} />}
    </>
  );
}
