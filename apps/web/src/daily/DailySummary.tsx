import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { PushCard } from '../push';
import { ErrorBox, Loading } from '../ui';

type Item = { text: string; note: string; url: string };
type Section = { key: string; title: string; short: string; tone: 'err' | 'warn' | 'info'; items: Item[] };
type Config = { enabled: boolean; time: string; days: number[] };
type Person = { id: string; name: string; phone: string | null; devices: number; login: boolean; sections: Section[] };
type Data = { day: string; linked: boolean; sections: Section[]; team?: Person[]; devices?: number; config?: Config };

const SHOW = 6;
const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function SectionBox({ s }: { s: Section }) {
  const [all, setAll] = useState(false);
  return (
    <section className={`day-sec ${s.tone}`}>
      <h2><span className="day-n">{s.items.length}</span>{s.title}</h2>
      <ul>
        {(all ? s.items : s.items.slice(0, SHOW)).map((i, n) => <li key={n}><Link to={i.url}><b>{i.text}</b>{i.note && <span>{i.note}</span>}</Link></li>)}
      </ul>
      {s.items.length > SHOW && <button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'mostrar menos' : `ver todos (${s.items.length})`}</button>}
    </section>
  );
}

/** Cobrança pronta para o WhatsApp da pessoa (abre a conversa; quem envia é o chefe). */
function chargeLink(p: Person) {
  const lines = p.sections.flatMap((s) => [`*${s.title}*`, ...s.items.slice(0, SHOW).map((i) => `• ${i.text}${i.note ? ` (${i.note})` : ''}`), ...(s.items.length > SHOW ? [`• e mais ${s.items.length - SHOW}`] : []), '']);
  const digits = (p.phone ?? '').replace(/\D/g, '');
  const to = digits.length <= 11 ? `55${digits}` : digits;
  return `https://wa.me/${to}?text=${encodeURIComponent(`Oi, ${p.name.split(' ')[0]}! O que está com você no sistema hoje:\n\n${lines.join('\n')}`.trim())}`;
}

function TeamRow({ p }: { p: Person }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="day-person">
      <button type="button" className="day-person-h" aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>{open ? '▾' : '▸'} {p.name}</b>
        <span className="day-tags">{p.sections.map((s) => <span key={s.key} className={`badge ${s.tone === 'info' ? '' : s.tone}`}>{s.short}</span>)}</span>
      </button>
      <span className="muted small">{!p.login ? 'sem login no sistema' : p.devices ? 'recebe no aparelho' : 'não ativou os avisos'}</span>
      {p.phone && <a className="btn small" href={chargeLink(p)} target="_blank" rel="noreferrer">💬 Cobrar no WhatsApp</a>}
      {open && <div className="day-grid">{p.sections.map((s) => <SectionBox key={s.key} s={s} />)}</div>}
    </div>
  );
}

function ConfigBox({ value, onSaved }: { value: Config; onSaved: () => void }) {
  const [c, setC] = useState(value);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<string>) => {
    setErr(null);
    setMsg(null);
    try { setMsg(await fn()); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="panel day-config">
      <h2>Quando mandar o resumo</h2>
      <ErrorBox error={err} />
      {msg && <div className="alert ok">{msg}</div>}
      <label className="row small" style={{ alignItems: 'center', gap: 8 }}><input type="checkbox" checked={c.enabled} onChange={(e) => setC({ ...c, enabled: e.target.checked })} /> Mandar sozinho para toda a equipe</label>
      <div className="row" style={{ gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label className="f">Hora<input type="time" value={c.time} onChange={(e) => setC({ ...c, time: e.target.value })} /></label>
        <div className="day-days" role="group" aria-label="Dias da semana">
          {DAYS.map((d, i) => { const on = c.days.includes(i); return <button key={d} type="button" className={on ? 'primary' : ''} aria-pressed={on} onClick={() => setC({ ...c, days: on ? c.days.filter((x) => x !== i) : [...c.days, i] })}>{d}</button>; })}
        </div>
      </div>
      <div className="row" style={{ gap: 8, marginTop: 10 }}>
        <button type="button" className="primary" onClick={() => run(async () => { await api.put('/resumo/config', c); onSaved(); return 'Salvo.'; })}>Salvar</button>
        <button type="button" onClick={() => run(async () => {
          const r = await api.post<{ devices: number; items: number }>('/resumo/testar');
          return !r.items ? 'Você não tem nada pendente, então não há o que mandar.' : r.devices ? 'Mandei para o seu aparelho.' : 'Nenhum aparelho seu recebeu. Ative os avisos acima e tente de novo.';
        })}>Mandar o meu agora</button>
      </div>
    </div>
  );
}

/** Resumo do dia: o que a pessoa tem para resolver; os chefes veem também o de cada um. */
export default function DailySummary() {
  const { data, error, loading, reload } = useLoad<Data>(() => api.get('/resumo'), []);
  const day = data ? new Date(`${data.day}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
  return (
    <div className="day">
      <div className="page-head">
        <div>
          <h1>Resumo do dia</h1>
          <p className="muted">{day ? `${day[0].toUpperCase()}${day.slice(1)}. ` : ''}O que está com você e precisa andar.</p>
        </div>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      {data && !data.devices && <PushCard />}
      {data && !data.linked && <div className="alert warn">Seu login ainda não está ligado a uma pessoa da equipe, então seus projetos não aparecem aqui. Peça para ligar em Colunas e equipe.</div>}
      {data && !data.sections.length && <div className="panel day-ok">✅ Nada pendente com você hoje.</div>}
      <div className="day-grid">{data?.sections.map((s) => <SectionBox key={s.key} s={s} />)}</div>
      {!!data?.team?.length && (
        <div className="panel">
          <h2>Pendências da equipe</h2>
          <p className="muted small">Toque no nome para ver a lista.</p>
          {data.team.map((p) => <TeamRow key={p.id} p={p} />)}
        </div>
      )}
      {data?.config && <ConfigBox value={data.config} onSaved={reload} />}
    </div>
  );
}
