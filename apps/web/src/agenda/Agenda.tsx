import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { Avatar, fmtDate } from '../board/common';
import { waUrl } from '../crm/common';
import {
  addDays, AgendaMeta, dayLabel, Ev, EventModal, KIND_ICON, monthStart, onDay, parse, STATUS_TONE, today, useAgendaMeta, weekStart, whenText, ymd,
} from './common';

type ToSchedule = {
  column: string | null;
  rows: {
    id: string; number: number; title: string; clientName: string | null; city: string | null; dueDate: string | null; column: { name: string };
    schedules: { id: string; kind: string; date: string; status: string }[]; volumes: { total: number; closed: number; shipped: number } | null;
  }[];
};

/** Agenda de entregas e montagens: semana ou mês, filtros por pessoa e tipo, e os cartões prontos para agendar. */
export default function Agenda() {
  const meta = useAgendaMeta();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<'semana' | 'mes'>(() => (localStorage.getItem('agenda.view') === 'mes' ? 'mes' : 'semana'));
  const [ref, setRef] = useState(params.get('dia') ?? today());
  const [person, setPerson] = useState('');
  const [kind, setKind] = useState('');
  const [open, setOpen] = useState<Ev | null>(null);
  const [preset, setPreset] = useState<Partial<Ev> | null>(null);
  const [dayMsg, setDayMsg] = useState<string | null>(null);

  const from = view === 'semana' ? weekStart(ref) : weekStart(monthStart(ref));
  const to = view === 'semana' ? addDays(from, 6) : addDays(from, 41);
  const { data, error, loading, reload } = useLoad<Ev[]>(
    () => api.get(`/agenda?de=${from}&ate=${to}${person ? `&pessoa=${person}` : ''}${kind ? `&tipo=${kind}` : ''}`), [from, to, person, kind]);
  const todo = useLoad<ToSchedule>(() => (can('agenda.manage') ? api.get('/agenda/para-agendar') : Promise.resolve({ column: null, rows: [] })), []);

  // Link direto para um compromisso (?id=) — vindo do cartão ou da Minha agenda.
  const linkId = params.get('id');
  useEffect(() => {
    if (!linkId) return;
    api.get<Ev>(`/agenda/${linkId}`).then((e) => { setOpen(e); setRef(e.date.slice(0, 10)); }).catch(() => undefined);
  }, [linkId]);
  const closeModal = () => {
    setOpen(null);
    setPreset(null);
    if (linkId) { params.delete('id'); setParams(params, { replace: true }); }
  };

  const days = useMemo(() => Array.from({ length: view === 'semana' ? 7 : 42 }, (_, i) => addDays(from, i)), [from, view]);
  const evs = data ?? [];
  const m = meta.data;
  const step = (n: number) => {
    if (view === 'semana') return setRef(addDays(ref, 7 * n));
    const d = parse(monthStart(ref));
    d.setMonth(d.getMonth() + n);
    setRef(ymd(d));
  };
  const setV = (v: 'semana' | 'mes') => { setView(v); localStorage.setItem('agenda.view', v); };
  const title = view === 'semana'
    ? `${dayLabel(from)} a ${dayLabel(to)}`
    : parse(monthStart(ref)).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).replace(/^./, (c) => c.toUpperCase());
  const newOn = (date: string, extra?: Partial<Ev>) => can('agenda.manage') && setPreset({ date, ...extra });
  const t = today();
  const live = evs.filter((e) => e.status !== 'CANCELADO');
  const todayN = live.filter((e) => onDay(e, t)).length;
  const conflicts = live.filter((e) => e.conflicts.length > 0).length;
  const pending = live.filter((e) => e.status === 'PENDENCIA').length;
  const doneN = live.filter((e) => e.status === 'CONCLUIDO').length;

  return (
    <div>
      <div className="page-head">
        <div><h1>Agenda de entregas e montagens</h1><p className="muted">Clique num dia para agendar; clique no compromisso para ver, remarcar, concluir ou avisar no WhatsApp.</p></div>
        <div className="row" style={{ gap: 8 }}>
          <Link className="btn" to="/agenda/minha">Minha agenda</Link>
          {can('agenda.manage') && <button className="primary" onClick={() => newOn(ref < t ? t : ref)}>+ Agendar</button>}
        </div>
      </div>
      <ErrorBox error={error ?? meta.error} />
      {data && (
        <div className="ov-kpis funnel-kpis">
          <button type="button" className="ov-kpi" onClick={() => setRef(t)}><span className="ov-kpi-v">{todayN}</span><span className="ov-kpi-l">Hoje</span><span className="ov-kpi-h">{todayN ? 'compromissos do dia' : 'nada marcado hoje'}</span></button>
          <div className="ov-kpi"><span className="ov-kpi-v">{live.length}</span><span className="ov-kpi-l">{view === 'semana' ? 'Nesta semana' : 'No calendário do mês'}</span><span className="ov-kpi-h">{doneN} concluído(s)</span></div>
          <div className={`ov-kpi ${conflicts ? 'err' : 'ok'}`}><span className="ov-kpi-v">{conflicts}</span><span className="ov-kpi-l">Em conflito</span><span className="ov-kpi-h">compromissos com a mesma pessoa no mesmo dia</span></div>
          <div className={`ov-kpi ${pending ? 'warn' : 'ok'}`}><span className="ov-kpi-v">{pending}</span><span className="ov-kpi-l">Com pendência</span><span className="ov-kpi-h">voltar para terminar</span></div>
          {can('agenda.manage') && todo.data && <div className={`ov-kpi ${todo.data.rows.length ? 'warn' : 'ok'}`}><span className="ov-kpi-v">{todo.data.rows.length}</span><span className="ov-kpi-l">Para agendar</span><span className="ov-kpi-h">prontos, sem montagem marcada</span></div>}
        </div>
      )}

      <div className="ag-toolbar">
        <div className="row" style={{ gap: 6 }}>
          <button onClick={() => step(-1)} aria-label="Anterior">◀</button>
          <button onClick={() => setRef(t)}>Hoje</button>
          <button onClick={() => step(1)} aria-label="Próximo">▶</button>
          <b className="ag-title">{title}</b>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {m && (
            <select value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Pessoa">
              <option value="">Toda a equipe</option>
              {m.team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          {m && (
            <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Tipo">
              <option value="">Todos os tipos</option>
              {Object.entries(m.kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          )}
          <div className="seg mini">
            <button className={view === 'semana' ? 'on' : ''} onClick={() => setV('semana')}>Semana</button>
            <button className={view === 'mes' ? 'on' : ''} onClick={() => setV('mes')}>Mês</button>
          </div>
        </div>
      </div>
      <Loading show={loading && !data} />

      <div className="ag-layout">
        {view === 'semana' ? (
          <div className="ag-week">
            {days.map((d) => {
              const list = evs.filter((e) => onDay(e, d));
              return (
                <div key={d} className={`ag-day${d === t ? ' today' : ''}${d < t ? ' past' : ''}`}>
                  <div className="ag-day-head">
                    <span>{dayLabel(d)}</span>
                    {list.length > 0 && m && <button className="link small" title="Mandar o dia para cada pessoa no WhatsApp" onClick={() => setDayMsg(d)}>📲</button>}
                  </div>
                  <div className="ag-day-body" onClick={(e) => e.target === e.currentTarget && newOn(d)}>
                    {list.map((e) => <EvTile key={e.id} e={e} meta={m} day={d} onOpen={() => setOpen(e)} />)}
                    {list.length === 0 && can('agenda.manage') && <button className="ag-add" onClick={() => newOn(d)}>+</button>}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="ag-month">
            {['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((w) => <div key={w} className="ag-wd">{w}</div>)}
            {days.map((d) => {
              const list = evs.filter((e) => onDay(e, d));
              const other = d.slice(0, 7) !== monthStart(ref).slice(0, 7);
              return (
                <div key={d} className={`ag-cell${d === t ? ' today' : ''}${other ? ' other' : ''}`} onClick={(e) => e.target === e.currentTarget && newOn(d)}>
                  <div className="ag-cell-n">{parse(d).getDate()}</div>
                  {list.slice(0, 4).map((e) => (
                    <button key={e.id} className={`ag-chip k-${e.kind.toLowerCase()} s-${e.status.toLowerCase()}`} onClick={() => setOpen(e)} title={`${m?.kinds[e.kind]}: ${e.title}`}>
                      {e.conflicts.length > 0 && '⚠ '}{e.time && <b>{e.time} </b>}{KIND_ICON[e.kind]} {e.clientName ?? e.title}
                    </button>
                  ))}
                  {list.length > 4 && <button className="link small" onClick={() => { setRef(d); setV('semana'); }}>+{list.length - 4} mais</button>}
                </div>
              );
            })}
          </div>
        )}

        {can('agenda.manage') && (
          <aside className="panel ag-side">
            <h2 style={{ marginTop: 0 }}>Para agendar</h2>
            <p className="muted small">{todo.data?.column ? `Cartões de "${todo.data.column}" em diante, ainda sem montagem marcada.` : 'Marque em Colunas e equipe a coluna de Embalagem (evento automático) para os cartões aparecerem aqui.'}</p>
            <ErrorBox error={todo.error} />
            {todo.data?.rows.map((c) => (
              <div key={c.id} className="ag-todo">
                <div><Link to={`/quadro?cartao=${c.id}`}><b>#{c.number}</b> {c.title}</Link></div>
                <div className="small muted">
                  {c.column.name}{c.city ? ` · ${c.city}` : ''}{c.dueDate ? ` · prazo ${fmtDate(c.dueDate)}` : ''}
                  {c.volumes && ` · ${c.volumes.closed}/${c.volumes.total} vol. fechado(s)`}
                </div>
                {c.schedules.map((s) => <div key={s.id} className="small">{KIND_ICON[s.kind]} {m?.kinds[s.kind]} {dayLabel(s.date.slice(0, 10))} <span className={`badge ${STATUS_TONE[s.status]}`}>{m?.statuses[s.status]}</span></div>)}
                <div className="row" style={{ gap: 6, marginTop: 4 }}>
                  {!c.schedules.some((s) => s.kind === 'ENTREGA') && <button className="small" onClick={() => setPreset({ kind: 'ENTREGA', date: ref < t ? t : ref, cardId: c.id, card: { ...c, dinaboxCode: null } })}>🚚 Entrega</button>}
                  <button className="small" onClick={() => setPreset({ kind: 'MONTAGEM', date: ref < t ? t : ref, cardId: c.id, card: { ...c, dinaboxCode: null } })}>🔧 Montagem</button>
                </div>
              </div>
            ))}
            {todo.data && todo.data.column && todo.data.rows.length === 0 && <p className="muted small">Nada esperando agenda.</p>}
          </aside>
        )}
      </div>

      {m && (open || preset) && (
        <EventModal
          key={open?.id ?? 'novo'}
          meta={m} ev={open} preset={preset ?? undefined}
          onClose={closeModal}
          onSaved={(e) => { reload(); todo.reload(); if (e && !open) { setPreset(null); setOpen(e); } }}
        />
      )}
      {m && dayMsg && <DayMessages day={dayMsg} evs={evs.filter((e) => onDay(e, dayMsg) && e.status !== 'CANCELADO')} meta={m} onClose={() => setDayMsg(null)} />}
    </div>
  );
}

function EvTile({ e, meta, day, onOpen }: { e: Ev; meta: AgendaMeta | null; day: string; onOpen: () => void }) {
  const multi = e.endDate && e.endDate.slice(0, 10) !== e.date.slice(0, 10);
  const dayN = multi ? Math.round((+parse(day) - +parse(e.date)) / 86400000) + 1 : 0;
  const total = multi ? Math.round((+parse(e.endDate!) - +parse(e.date)) / 86400000) + 1 : 0;
  return (
    <button className={`ag-ev k-${e.kind.toLowerCase()} s-${e.status.toLowerCase()}`} onClick={onOpen}>
      <div className="ag-ev-top"><span>{KIND_ICON[e.kind]} {meta?.kinds[e.kind]}{e.time && dayN <= 1 ? ` · ${e.time}` : ''}{multi ? ` · dia ${dayN}/${total}` : ''}</span></div>
      {e.status !== 'AGENDADO' && <span className={`badge ag-st ${STATUS_TONE[e.status]}`}>{meta?.statuses[e.status]}</span>}
      <div className="ag-ev-title">{e.clientName ?? e.title}</div>
      {e.clientName && e.title !== e.clientName && <div className="ag-ev-sub">{e.title}</div>}
      {e.city && <div className="ag-ev-sub">📍 {e.city}</div>}
      <div className="ag-ev-people">
        {e.members.map((p) => <Avatar key={p.id} name={p.name} size={20} />)}
        {e.members.length === 0 && <span className="ag-ev-sub warn-text">sem equipe</span>}
        {e.conflicts.length > 0 && <span className="badge warn" title={e.conflicts.map((c) => `${c.member} também está em #${c.number} (${c.title}) no mesmo dia`).join('\n')}>⚠ {[...new Set(e.conflicts.map((c) => c.member))].join(', ')}</span>}
      </div>
    </button>
  );
}

/** "Mandar o dia": para cada pessoa, uma mensagem com todos os compromissos dela naquele dia. */
function DayMessages({ day, evs, meta, onClose }: { day: string; evs: Ev[]; meta: AgendaMeta; onClose: () => void }) {
  const [sent, setSent] = useState<string[]>([]);
  const people = [...new Map(evs.flatMap((e) => e.members).map((p) => [p.id, p])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const textFor = (pid: string) => {
    const mine = evs.filter((e) => e.memberIds.includes(pid)).sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99'));
    return [`*Paracatu Madeiras - Agenda de ${dayLabel(day)}*`, ...mine.map((e, i) => [
      `\n*${i + 1}. ${KIND_ICON[e.kind]} ${meta.kinds[e.kind]}${e.time ? ` ${e.time}` : ''}* - ${e.title}`,
      e.clientName ? `Cliente: ${e.clientName}${e.phone ? ` (${e.phone.replace(/^55/, '')})` : ''}` : null,
      e.address || e.city ? `Endereço: ${[e.address, e.city].filter(Boolean).join(', ')}` : null,
      e.memberIds.length > 1 ? `Junto com: ${e.members.filter((x) => x.id !== pid).map((x) => x.name).join(', ')}` : null,
      e.notes ? `Obs.: ${e.notes}` : null,
    ].filter(Boolean).join('\n')), `\n${window.location.origin}/agenda/minha`].join('\n');
  };
  return (
    <Modal title={`Mandar o dia ${dayLabel(day)}`} onClose={onClose}>
      <p className="muted small">Cada pessoa recebe só os compromissos dela, com endereço e telefone do cliente.</p>
      {people.map((p) => (
        <div key={p.id} className="wa-row">
          <span><Avatar name={p.name} size={20} /> {p.name} <span className="muted small">({evs.filter((e) => e.memberIds.includes(p.id)).length})</span></span>
          {p.phone
            ? <a className={`wa-btn${sent.includes(p.id) ? ' done' : ''}`} href={waUrl(p.phone, textFor(p.id))} target="_blank" rel="noreferrer" onClick={() => setSent([...sent, p.id])}>{sent.includes(p.id) ? '✓ Enviado' : 'WhatsApp'}</a>
            : <span className="muted small">sem WhatsApp</span>}
        </div>
      ))}
      {people.length === 0 && <p className="muted">Ninguém na equipe destes compromissos.</p>}
    </Modal>
  );
}

/** Minha agenda: o que o montador / motorista logado tem de hoje em diante, com Começar / Concluir. */
export function MyAgenda() {
  const meta = useAgendaMeta();
  const { data, error, loading, reload } = useLoad<{ linked: boolean; rows: Ev[] }>(() => api.get('/agenda/minha'), []);
  const [open, setOpen] = useState<Ev | null>(null);
  const t = today();
  const byDay = new Map<string, Ev[]>();
  for (const e of data?.rows ?? []) {
    // Em andamento ou ocupando hoje (montagem de vários dias) fica em "Hoje".
    const d = e.status === 'EM_ANDAMENTO' || onDay(e, t) ? t : e.date.slice(0, 10);
    byDay.set(d, [...(byDay.get(d) ?? []), e]);
  }
  const days = [...byDay.keys()].sort();
  return (
    <div>
      <div className="page-head">
        <div><h1>Minha agenda</h1><p className="muted">Suas entregas, montagens e assistências.</p></div>
        <div className="row" style={{ gap: 8 }}>
          <Link className="btn" to="/celular" title="Tela com botões grandes para usar no celular">📱 Versão de celular</Link>
          <Link className="btn" to="/agenda">Agenda de todos</Link>
        </div>
      </div>
      <ErrorBox error={error ?? meta.error} />
      <Loading show={loading && !data} />
      {data && !data.linked && <div className="alert">Seu login não está ligado a uma pessoa da equipe. Peça para ligar em Comercial › Colunas e equipe.</div>}
      {data?.linked && days.length === 0 && <p className="muted">Nada agendado para você.</p>}
      {days.map((d) => (
        <div key={d} className="panel">
          <h2 style={{ marginTop: 0 }}>{d === t ? 'Hoje, ' : d === addDays(t, 1) ? 'Amanhã, ' : d < t ? 'Atrasado: ' : ''}{dayLabel(d)}</h2>
          {byDay.get(d)!.map((e) => (
            <button key={e.id} className={`ag-ev big k-${e.kind.toLowerCase()} s-${e.status.toLowerCase()}`} onClick={() => setOpen(e)}>
              <div className="ag-ev-top"><span>{KIND_ICON[e.kind]} {meta.data?.kinds[e.kind]} · {whenText(e)}</span>
                <span className={`badge ${STATUS_TONE[e.status]}`}>{meta.data?.statuses[e.status]}</span></div>
              <div className="ag-ev-title">{e.clientName ?? e.title}</div>
              {e.clientName && <div className="ag-ev-sub">{e.title}</div>}
              {(e.address || e.city) && <div className="ag-ev-sub">📍 {[e.address, e.city].filter(Boolean).join(', ')}</div>}
              {e.members.length > 1 && <div className="ag-ev-sub">Equipe: {e.members.map((p) => p.name).join(', ')}</div>}
            </button>
          ))}
        </div>
      ))}
      {open && meta.data && <EventModal key={open.id} meta={meta.data} ev={open} onClose={() => setOpen(null)} onSaved={() => reload()} />}
    </div>
  );
}
