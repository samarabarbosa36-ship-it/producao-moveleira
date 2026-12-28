import { ReactNode, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { waLink } from '../board/common';
import { useLoad, useUrlQuery } from '../hooks';
import { useBlobUrl } from '../tickets/attachments';
import { ErrorBox, Loading, Modal } from '../ui';
import { DamageForm, LendForm, PhotoForm, ReadyForm, ReserveForm, RetireForm, ReturnForm, ToolForm } from './forms';
import './tools.css';

export type Waiting = { id: string; memberId: string | null; personName: string; phone: string | null; purpose: string | null; wantedDate: string | null; createdAt: string };
export type ShopTool = {
  id: string; number: number; name: string; details: string | null; location: string | null; notes: string | null; photoAt: string | null; retiredReason: string | null;
  status: 'LIVRE' | 'USANDO' | 'MANUTENCAO' | 'BAIXA'; late: boolean;
  use: { id: string; memberId: string | null; personName: string; phone: string | null; purpose: string | null; takenAt: string; dueAt: string | null } | null;
  queue: Waiting[];
  repair: { problem: string; personName: string | null; place: string | null; expectedDate: string | null; openedAt: string } | null;
};
export type Person = { id: string; name: string };
type Data = { tools: ShopTool[]; people: Person[] };
type History = {
  uses: { id: string; personName: string; purpose: string | null; takenAt: string; dueAt: string | null; returnedAt: string | null; returnNote: string | null }[];
  repairs: { id: string; problem: string; personName: string | null; place: string | null; openedAt: string; doneAt: string | null; doneNote: string | null; cost: number | null }[];
};
export type Action = { kind: 'novo' | 'editar' | 'foto' | 'entregar' | 'prazo' | 'devolver' | 'reservar' | 'defeito' | 'conserto' | 'pronta' | 'baixa'; tool?: ShopTool; waiting?: Waiting };
type View = 'cartoes' | 'pessoas' | 'espera' | 'manutencao' | 'baixa';

export const dayBr = (s: string) => s.slice(0, 10).split('-').reverse().slice(0, 2).join('/');
/** "hoje 17:00", "amanhã 08:00", "26/12 18:00". */
export function when(iso: string) {
  const d = new Date(iso);
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
  const h = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return `${days === 0 ? 'hoje' : days === 1 ? 'amanhã' : days === -1 ? 'ontem' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${h}`;
}
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const LABEL: Record<ShopTool['status'], string> = { LIVRE: 'Livre', USANDO: 'Com alguém', MANUTENCAO: 'Em manutenção', BAIXA: 'Baixa' };
const todayIso = () => new Date().toLocaleDateString('sv-SE');

function Pic({ t }: { t: ShopTool }) {
  const src = useBlobUrl(t.photoAt ? `/ferramentas/${t.id}/foto?v=${encodeURIComponent(t.photoAt)}` : null);
  return <span className="sht-pic">{t.photoAt && src ? <img src={src} alt="" /> : <span aria-hidden="true">🧰</span>}</span>;
}

function WhatsApp({ phone, text, label }: { phone: string | null; text: string; label: string }) {
  return phone ? <a className="wa-btn" href={waLink(phone, text)} target="_blank" rel="noopener noreferrer">{label}</a> : null;
}

/** Ferramentas do almoxarifado: quem está com cada uma, até quando, lista de espera e manutenção. */
export default function ShopTools() {
  const { can } = useAuth();
  const manage = can('tools.manage');
  const { data, error, loading, reload } = useLoad<Data>(() => api.get('/ferramentas'), []);
  const [view, setView] = useState<View>('cartoes');
  const [filter, setFilter] = useState('');
  const [q, setQ] = useUrlQuery();
  const [open, setOpen] = useState<string | null>(null);
  const [act, setAct] = useState<Action | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [next, setNext] = useState<{ toolId: string; useId: string } | null>(null);
  const [labels, setLabels] = useState(false);
  // QR da etiqueta: /ferramentas?abrir=12 abre a ferramenta nº 12.
  const [sp, setSp] = useSearchParams();
  const abrir = Number(sp.get('abrir'));
  useEffect(() => {
    if (!abrir || !data) return;
    const t = data.tools.find((x) => x.number === abrir);
    if (t) setOpen(t.id);
    else setErr(`Ferramenta nº ${abrir} não encontrada.`);
    setSp((cur) => { const n = new URLSearchParams(cur); n.delete('abrir'); return n; }, { replace: true });
  }, [abrir, data, setSp]);

  // Atrasos e mudanças feitas em outro aparelho aparecem sozinhos.
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') reload(); }, 60_000);
    return () => window.clearInterval(t);
  }, [reload]);

  const all = useMemo(() => (data?.tools ?? []).filter((t) => t.status !== 'BAIXA'), [data]);
  const match = (t: ShopTool) => !q.trim() || norm([t.name, t.details, t.location, `#${t.number}`, t.use?.personName, ...t.queue.map((w) => w.personName)].join(' ')).includes(norm(q.trim()));
  const found = all.filter(match);
  const cards = found.filter((t) => !filter || (filter === 'late' ? t.late : t.status === filter));
  const n = (f: (t: ShopTool) => boolean) => all.filter(f).length;
  const retired = (data?.tools ?? []).filter((t) => t.status === 'BAIXA' && match(t));
  const waiting = found.filter((t) => t.queue.length);
  const repairs = found.filter((t) => t.repair);
  const current = data?.tools.find((t) => t.id === open) ?? null;
  const nextTool = next && all.find((t) => t.id === next.toolId && t.status === 'LIVRE');
  const nextWho = nextTool ? nextTool.queue.find((w) => w.id === next!.useId) : null;

  const byPerson = useMemo(() => {
    const m = new Map<string, ShopTool[]>();
    for (const t of all) if (t.use) m.set(t.use.personName, [...(m.get(t.use.personName) ?? []), t]);
    return [...m].sort((a, b) => a[0].localeCompare(b[0]));
  }, [all]);

  async function call(fn: () => Promise<unknown>) {
    setErr(null);
    try { await fn(); await reload(); } catch (x) { setErr((x as Error).message); }
  }
  function done(r?: { next?: { id: string } | null; id?: string; tool?: string }) {
    const id = act?.tool?.id;
    if (act?.kind === 'baixa') setOpen(null);
    setAct(null);
    setErr(null);
    if (id && r?.next) { setNext({ toolId: id, useId: r.next.id }); setOpen(null); }
    reload();
  }

  const kpi = (key: string, label: string, value: number, cls = '') => (
    <button type="button" className={`ov-kpi ${cls}${view === 'cartoes' && filter === key ? ' on' : ''}`} aria-pressed={view === 'cartoes' && filter === key} onClick={() => { setView('cartoes'); setFilter(key); }}>
      <span className="ov-kpi-v">{value}</span><span className="ov-kpi-l">{label}</span>
    </button>
  );
  const tab = (key: View, label: string, count: number) => (
    <button type="button" className={view === key ? 'on' : ''} onClick={() => setView(key)}>{label} <span className="cm-tab-n">{count}</span></button>
  );
  const acts: ActsProps = { manage, onAct: setAct };

  return (
    <div>
      <div className="page-head">
        <div><h1>Ferramentas</h1><p className="muted">Quem está com cada ferramenta, até quando, quem está esperando e o que foi para o conserto.</p></div>
        <div className="row">
          {data && all.length > 0 && <button onClick={() => setLabels(true)} title="Imprimir etiquetas para colar nas ferramentas">🏷️ Etiquetas</button>}
          {manage && <button className="primary" onClick={() => setAct({ kind: 'novo' })}>＋ Nova ferramenta</button>}
        </div>
      </div>
      <ErrorBox error={error ?? (current ? null : err)} />
      <Loading show={loading && !data} />
      {nextTool && nextWho && (
        <div className="sht-next" role="status">
          <span>🔔 {nextTool.name} está livre. O próximo da fila é {nextWho.personName}.</span>
          {manage && <button className="primary" onClick={() => setAct({ kind: 'entregar', tool: nextTool, waiting: nextWho })}>Entregar para {nextWho.personName.split(' ')[0]}</button>}
          <WhatsApp phone={nextWho.phone} text={`Olá, ${nextWho.personName.split(' ')[0]}! A ferramenta "${nextTool.name}" está livre. Pode pegar no almoxarifado.`} label="Avisar no WhatsApp" />
          <button onClick={() => setNext(null)} aria-label="Fechar o aviso">✕</button>
        </div>
      )}
      {data && (
        <>
          <div className="ov-kpis stock-kpi-row">
            {kpi('', 'Todas', all.length)}
            {kpi('LIVRE', 'Livres', n((t) => t.status === 'LIVRE'), 'ok')}
            {kpi('USANDO', 'Com alguém', n((t) => t.status === 'USANDO'))}
            {kpi('late', 'Atrasadas', n((t) => t.late), n((t) => t.late) ? 'err' : 'ok')}
            {kpi('MANUTENCAO', 'Em manutenção', n((t) => t.status === 'MANUTENCAO'), n((t) => t.status === 'MANUTENCAO') ? 'warn' : 'ok')}
          </div>
          <div className="panel stock-panel">
            <nav className="cm-tabs stock-tabs" aria-label="Visão das ferramentas">
              {tab('cartoes', 'Ferramentas', all.length)}
              {tab('pessoas', 'Por pessoa', byPerson.length)}
              {tab('espera', 'Lista de espera', all.reduce((s, t) => s + t.queue.length, 0))}
              {tab('manutencao', 'Manutenção', n((t) => !!t.repair))}
              {tab('baixa', 'Baixas', data.tools.length - all.length)}
            </nav>
            <div className="row" style={{ marginBottom: 12 }}>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar ferramenta, pessoa ou lugar" aria-label="Buscar" style={{ width: 320 }} />
            </div>
            {view === 'cartoes' && (cards.length ? <div className="sht-grid">{cards.map((t) => <Card key={t.id} t={t} onOpen={() => { setErr(null); setOpen(t.id); }} {...acts} />)}</div>
              : <Empty>{all.length ? 'Nenhuma ferramenta aqui.' : manage ? 'Nenhuma ferramenta cadastrada. Clique em "Nova ferramenta" para começar.' : 'Nenhuma ferramenta cadastrada.'}</Empty>)}
            {view === 'pessoas' && (byPerson.length ? byPerson.filter(([p, ts]) => ts.some(match) || norm(p).includes(norm(q))).map(([p, ts]) => (
              <section key={p} className="sht-person">
                <h3>👤 {p} <span className="badge">{ts.length}</span></h3>
                <div className="sht-list">{ts.map((t) => (
                  <div key={t.id} className="sht-line">
                    <Pic t={t} />
                    <div className="sht-line-t"><b>{t.name}</b><Due t={t} />{t.use!.purpose && <div className="muted small">{t.use!.purpose}</div>}</div>
                    <Late t={t} />
                    {manage && <button onClick={() => setAct({ kind: 'devolver', tool: t })}>Devolveu</button>}
                    <button onClick={() => setOpen(t.id)}>Ver</button>
                  </div>
                ))}</div>
              </section>
            )) : <Empty>Ninguém está com ferramenta agora.</Empty>)}
            {view === 'espera' && (waiting.length ? waiting.map((t) => (
              <section key={t.id} className="sht-person">
                <h3>{t.name} <span className="badge">{t.status === 'USANDO' ? `com ${t.use!.personName}` : LABEL[t.status]}</span></h3>
                <Queue t={t} manage={manage} call={call} onAct={setAct} />
              </section>
            )) : <Empty>Ninguém na lista de espera.</Empty>)}
            {view === 'manutencao' && (repairs.length ? <div className="sht-list">{repairs.map((t) => (
              <div key={t.id} className="sht-line">
                <Pic t={t} />
                <div className="sht-line-t"><b>{t.name}</b><Repair t={t} /></div>
                {manage && <button onClick={() => setAct({ kind: 'conserto', tool: t })}>✏️ Editar</button>}
                {manage && <button className="primary" onClick={() => setAct({ kind: 'pronta', tool: t })}>✓ Ficou pronta</button>}
              </div>
            ))}</div> : <Empty>Nenhuma ferramenta em manutenção.</Empty>)}
            {view === 'baixa' && (retired.length ? <div className="sht-list">{retired.map((t) => (
              <div key={t.id} className="sht-line">
                <Pic t={t} />
                <div className="sht-line-t"><b>{t.name}</b><div className="muted small">Motivo: {t.retiredReason}</div></div>
                {manage && <button onClick={() => call(() => api.post(`/ferramentas/${t.id}/reativar`))}>Voltar para a lista</button>}
              </div>
            ))}</div> : <Empty>Nenhuma ferramenta teve baixa.</Empty>)}
          </div>
        </>
      )}
      {current && !act && <Detail t={current} manage={manage} err={err} call={call} onAct={setAct} onClose={() => { setOpen(null); setErr(null); }} />}
      {labels && <LabelPick tools={all} onClose={() => setLabels(false)} />}
      {act && data && <Forms act={act} people={data.people} onClose={() => setAct(null)} onDone={done} />}
    </div>
  );
}

/** Abre a impressão das etiquetas (modelos em Configurações › Modelos de etiqueta, tipo Ferramentas). */
export const printToolLabels = (ids: string[]) => window.open(`/etiquetas/imprimir?tipo=FERRAMENTA&ids=${ids.join(',')}`, '_blank');

/** Escolher as ferramentas para imprimir etiqueta (uma por ferramenta, para colar nela). */
function LabelPick({ tools, onClose }: { tools: ShopTool[]; onClose: () => void }) {
  const [sel, setSel] = useState<Set<string>>(() => new Set(tools.map((t) => t.id)));
  const [q, setQ] = useState('');
  const shown = tools.filter((t) => !q.trim() || norm(`${t.name} ${t.details ?? ''} ${t.location ?? ''} #${t.number}`).includes(norm(q.trim())));
  const toggle = (id: string) => setSel((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const ids = tools.filter((t) => sel.has(t.id)).map((t) => t.id);
  return (
    <Modal title="🏷️ Etiquetas das ferramentas" onClose={onClose}
      actions={<><button onClick={onClose}>Cancelar</button><button className="primary" disabled={!ids.length} onClick={() => { printToolLabels(ids); onClose(); }}>Imprimir {ids.length} etiqueta{ids.length === 1 ? '' : 's'}</button></>}>
      <p className="muted small">Cada etiqueta tem a logo, o número, o nome, onde guardar, código de barras e um QR: apontando a câmera do celular, abre a ferramenta no sistema (quem está com ela, fila e conserto). Sai na impressora de etiquetas, papel 100 × 50.</p>
      <div className="row" style={{ gap: 8, margin: '8px 0' }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar" aria-label="Buscar ferramenta" style={{ flex: 1 }} />
        <button onClick={() => setSel(new Set([...sel, ...shown.map((t) => t.id)]))}>Marcar todas</button>
        <button onClick={() => setSel(new Set([...sel].filter((id) => !shown.some((t) => t.id === id))))}>Desmarcar</button>
      </div>
      <div className="sht-pick">
        {shown.map((t) => (
          <label key={t.id} className="sht-pick-row">
            <input type="checkbox" checked={sel.has(t.id)} onChange={() => toggle(t.id)} />
            <span className="muted small" style={{ width: 44 }}>nº {t.number}</span>
            <b>{t.name}</b>
            {t.location && <span className="muted small">📍 {t.location}</span>}
          </label>
        ))}
        {!shown.length && <p className="muted">Nenhuma ferramenta com esse nome.</p>}
      </div>
    </Modal>
  );
}

function Forms({ act, people, onClose, onDone }: { act: Action; people: Person[]; onClose: () => void; onDone: (r?: any) => void }) {
  const p = { tool: act.tool!, people, onClose, onDone };
  switch (act.kind) {
    case 'novo': case 'editar': return <ToolForm {...p} tool={act.tool} />;
    case 'foto': return <PhotoForm {...p} />;
    case 'entregar': return <LendForm {...p} waiting={act.waiting} />;
    case 'prazo': return <LendForm {...p} onlyDue />;
    case 'devolver': return <ReturnForm {...p} />;
    case 'reservar': return <ReserveForm {...p} />;
    case 'defeito': return <DamageForm {...p} />;
    case 'conserto': return <DamageForm {...p} edit />;
    case 'pronta': return <ReadyForm {...p} />;
    case 'baixa': return <RetireForm {...p} />;
  }
}

const Empty = ({ children }: { children: ReactNode }) => <div className="ez-empty">{children}</div>;
type ActsProps = { manage: boolean; onAct: (a: Action) => void };

function Due({ t }: { t: ShopTool }) {
  if (!t.use) return null;
  return <div className={t.late ? 'err-text' : 'muted small'}>{t.use.dueAt ? <>{t.late ? 'Era para devolver' : 'Até'} <b>{when(t.use.dueAt)}</b></> : 'Sem prazo'}</div>;
}
function Late({ t }: { t: ShopTool }) {
  if (!t.late || !t.use) return null;
  return <WhatsApp phone={t.use.phone} text={`Olá, ${t.use.personName.split(' ')[0]}! A ferramenta "${t.name}" era para ser devolvida ${when(t.use.dueAt!)}. Pode trazer no almoxarifado?`} label="Cobrar no WhatsApp" />;
}
function Repair({ t }: { t: ShopTool }) {
  const r = t.repair!;
  return (
    <>
      <div>{r.problem}</div>
      <div className="muted small">
        Desde {new Date(r.openedAt).toLocaleDateString('pt-BR')}{r.personName && ` · estava com ${r.personName}`}{r.place ? ` · em ${r.place}` : ' · ainda não foi para o conserto'}
        {r.expectedDate && <span className={r.expectedDate < todayIso() ? 'err-text' : ''}> · previsto {dayBr(r.expectedDate)}</span>}
      </div>
    </>
  );
}

function Card({ t, onOpen, manage, onAct }: { t: ShopTool; onOpen: () => void } & ActsProps) {
  const first = t.queue[0];
  return (
    <article className={`sht ${t.status}${t.late ? ' late' : ''}`}>
      <div className="sht-st"><span>{t.late ? 'Atrasada' : LABEL[t.status]}</span>{t.queue.length > 0 && <span title="Pessoas na lista de espera">⏳ {t.queue.length}</span>}</div>
      <button type="button" className="sht-open" onClick={onOpen} aria-label={`Abrir ${t.name}`}>
        <Pic t={t} />
        <span className="sht-b">
          <span className="sht-n">{t.name}</span>
          {t.use && <><span className="sht-who">👤 {t.use.personName}</span><Due t={t} /></>}
          {t.repair && <span className="small">🔧 {t.repair.problem}</span>}
          {t.status === 'LIVRE' && <span className="muted small">{t.location ? `📍 ${t.location}` : `nº ${t.number}`}</span>}
          {first && t.status !== 'USANDO' && <span className="small">⏳ {first.personName}{first.wantedDate ? ` · ${dayBr(first.wantedDate)}` : ''}</span>}
        </span>
      </button>
      {manage && (
        <div className="sht-acts">
          {t.status === 'LIVRE' && <button className="ez-btn t-azul" onClick={() => onAct({ kind: 'entregar', tool: t })}>Entregar</button>}
          {t.status === 'USANDO' && <button className="ez-btn t-verde" onClick={() => onAct({ kind: 'devolver', tool: t })}>Devolveu</button>}
          {t.status === 'MANUTENCAO' && <button className="ez-btn t-verde" onClick={() => onAct({ kind: 'pronta', tool: t })}>Ficou pronta</button>}
          <button onClick={() => onAct({ kind: 'reservar', tool: t })}>Reservar</button>
        </div>
      )}
    </article>
  );
}

function Queue({ t, manage, call, onAct }: { t: ShopTool; manage: boolean; call: (fn: () => Promise<unknown>) => void; onAct: (a: Action) => void }) {
  return (
    <div className="sht-list">
      {t.queue.map((w, i) => (
        <div key={w.id} className="sht-line">
          <span className="sht-pos">{i + 1}</span>
          <div className="sht-line-t"><b>{w.personName}</b><div className="muted small">{w.wantedDate ? `Reservou para ${dayBr(w.wantedDate)}` : 'Assim que ficar livre'}{w.purpose && ` · ${w.purpose}`}</div></div>
          {manage && t.status === 'LIVRE' && <button className="primary" onClick={() => onAct({ kind: 'entregar', tool: t, waiting: w })}>Entregar</button>}
          {manage && i > 0 && <button onClick={() => call(() => api.post(`/ferramentas/${t.id}/fila/${w.id}/subir`))} aria-label={`Passar ${w.personName} para a frente`} title="Passar para a frente">↑</button>}
          {manage && <button onClick={() => call(() => api.del(`/ferramentas/${t.id}/fila/${w.id}`))} aria-label={`Tirar ${w.personName} da lista`} title="Tirar da lista">✕</button>}
        </div>
      ))}
    </div>
  );
}

function Detail({ t, manage, err, call, onAct, onClose }: { t: ShopTool; manage: boolean; err: string | null; call: (fn: () => Promise<unknown>) => void; onAct: (a: Action) => void; onClose: () => void }) {
  const h = useLoad<History>(() => api.get(`/ferramentas/${t.id}/historico`), [t.id, t.status]);
  const go = (kind: Action['kind']) => onAct({ kind, tool: t });
  const br = (s: string) => new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return (
    <Modal wide title={t.name} onClose={onClose} actions={<button onClick={onClose}>✕ Fechar</button>}>
      <ErrorBox error={err} />
      <div className="sht-top">
        <Pic t={t} />
        <div>
          <span className={`badge ${t.late ? 'err' : t.status === 'LIVRE' ? 'ok' : t.status === 'MANUTENCAO' ? 'warn' : 'info'}`}>{t.late ? 'Atrasada' : LABEL[t.status]}</span> <span className="muted small">nº {t.number}</span>
          {t.details && <div>{t.details}</div>}
          {t.location && <div>📍 {t.location}</div>}
          {t.notes && <div className="muted small">{t.notes}</div>}
          {t.use && <div style={{ marginTop: 6 }}><b>👤 {t.use.personName}</b> <span className="muted small">pegou {when(t.use.takenAt)}{t.use.purpose && ` · ${t.use.purpose}`}</span><Due t={t} /><Late t={t} /></div>}
          {t.repair && <div style={{ marginTop: 6 }}><Repair t={t} /></div>}
        </div>
      </div>
      {manage && (
        <div className="sht-opts">
          {t.status === 'LIVRE' && <button className="primary" onClick={() => go('entregar')}>Entregar</button>}
          {t.status === 'USANDO' && <button className="primary" onClick={() => go('devolver')}>Devolveu</button>}
          {t.status === 'USANDO' && <button onClick={() => go('prazo')}>Mudar prazo</button>}
          {t.repair ? <><button className="primary" onClick={() => go('pronta')}>✓ Ficou pronta</button><button onClick={() => go('conserto')}>Editar conserto</button></> : <button onClick={() => go('defeito')}>🔧 Está com defeito</button>}
          <button onClick={() => go('reservar')}>⏳ Reservar</button>
          <button onClick={() => go('foto')}>📷 Foto</button>
          <button onClick={() => go('editar')}>✏️ Editar</button>
          <button onClick={() => printToolLabels([t.id])}>🏷️ Etiqueta</button>
          <button className="danger" onClick={() => go('baixa')}>Dar baixa</button>
        </div>
      )}
      {!manage && <div className="sht-opts"><button onClick={() => printToolLabels([t.id])}>🏷️ Imprimir etiqueta</button></div>}
      {t.queue.length > 0 && <section className="sht-sec"><h3>Lista de espera</h3><Queue t={t} manage={manage} call={call} onAct={onAct} /></section>}
      <section className="sht-sec">
        <h3>Histórico</h3>
        <ErrorBox error={h.error} />
        {h.data && !h.data.uses.length && !h.data.repairs.length && <p className="muted">Ainda não foi usada.</p>}
        <div className="sht-list">
          {h.data?.uses.map((u) => <div key={u.id} className="sht-line"><div className="sht-line-t"><b>👤 {u.personName}</b><div className="muted small">{br(u.takenAt)} até {u.returnedAt ? br(u.returnedAt) : 'agora'}{u.purpose && ` · ${u.purpose}`}{u.returnNote && ` · ${u.returnNote}`}</div></div>
            {u.dueAt && u.returnedAt && u.returnedAt > u.dueAt && <span className="badge err">devolveu atrasado</span>}</div>)}
          {h.data?.repairs.map((r) => <div key={r.id} className="sht-line"><div className="sht-line-t"><b>🔧 {r.problem}</b><div className="muted small">{br(r.openedAt)} até {r.doneAt ? br(r.doneAt) : 'agora'}{r.personName && ` · estava com ${r.personName}`}{r.place && ` · ${r.place}`}{r.doneNote && ` · ${r.doneNote}`}</div></div>
            {r.cost != null && <b>{r.cost.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</b>}</div>)}
        </div>
      </section>
    </Modal>
  );
}
