import { useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { HowItWorks } from '../HowItWorks';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import Profile from '../pages/Profile';
import Ponto from '../ponto/Ponto';
import { PushBanner } from '../push';
import { addDays, AgendaMeta, dayLabel, Ev, KIND_ICON, mapsUrl, onDay, today, useAgendaMeta } from '../agenda/common';
import { EventPhotos } from '../agenda/photos';
import { fmtPhone, waUrl } from '../crm/common';

type Mine = { linked: boolean; meMemberId?: string; rows: Ev[] };
type Volume = { id: string; number: number; code: string; status: string; description: string | null; items: number };

const VOL_STATUS: Record<string, string> = { ABERTO: 'Embalando', FECHADO: 'Embalado', EXPEDIDO: 'Carregado' };
const OPEN = ['AGENDADO', 'EM_ANDAMENTO'];

/**
 * Tela de celular do montador / motorista: só os compromissos dele, com botões grandes (ligar, WhatsApp, mapa),
 * começar e concluir, fotos pela câmera e os volumes do projeto. Abre sozinha para o perfil Montador; os outros
 * usuários chegam por /celular.
 */
export default function MobileApp() {
  const { me, logout } = useAuth();
  return (
    <div className="m-app">
      <header className="m-head">
        <Link to="/celular" className="m-brand"><img src="/logo.png" alt="" /><span>Minha agenda</span></Link>
        <Link to="/celular/ponto" className="m-user" style={{ whiteSpace: 'nowrap' }}>⏰ Ponto</Link>
        <Link to="/celular/perfil" className="m-user">{me?.name.split(/\s+/)[0]}</Link>
        <button className="m-out" onClick={logout}>Sair</button>
      </header>
      <div className="m-push"><PushBanner /></div>
      <HowItWorks />
      <Routes>
        <Route path="/celular" element={<MobileList />} />
        <Route path="/celular/perfil" element={<div className="m-body"><Profile /></div>} />
        <Route path="/celular/ponto" element={<div className="m-body"><Link to="/celular" className="no-print">← Minha agenda</Link><Ponto /></div>} />
        <Route path="/celular/:id" element={<MobileEvent />} />
        <Route path="*" element={<Navigate to="/celular" replace />} />
      </Routes>
    </div>
  );
}

function MobileList() {
  const meta = useAgendaMeta();
  const { data, error, loading, reload } = useLoad<Mine>(() => api.get('/agenda/minha'), []);
  const t = today();
  const rows = data?.rows ?? [];
  const groups: { key: string; label: string; rows: Ev[] }[] = [];
  const add = (key: string, label: string, r: Ev) => {
    const g = groups.find((x) => x.key === key) ?? groups[groups.push({ key, label, rows: [] }) - 1];
    g.rows.push(r);
  };
  for (const e of rows) {
    const d = e.status === 'EM_ANDAMENTO' || onDay(e, t) ? t : e.date.slice(0, 10);
    if (d < t && !OPEN.includes(e.status)) continue; // ontem, já feito: some da lista
    add(d < t ? 'atrasado' : d, d < t ? 'Ficou para trás' : d === t ? `Hoje, ${dayLabel(d)}` : d === addDays(t, 1) ? `Amanhã, ${dayLabel(d)}` : dayLabel(d), e);
  }
  groups.sort((a, b) => (a.key === 'atrasado' ? -1 : b.key === 'atrasado' ? 1 : a.key.localeCompare(b.key)));
  const todayCount = groups.find((g) => g.key === t)?.rows.filter((e) => OPEN.includes(e.status)).length ?? 0;

  return (
    <div className="m-body">
      <div className="m-hello">
        <b>{todayCount ? `${todayCount} para hoje` : 'Nada pendente hoje'}</b>
        <button className="m-link" onClick={() => reload()} disabled={loading}>{loading ? 'Atualizando…' : '↻ Atualizar'}</button>
      </div>
      {(error || meta.error) && <div className="alert err">{error ?? meta.error}</div>}
      {data && !data.linked && <div className="alert warn">Seu login não está ligado a uma pessoa da equipe. Peça ao escritório para ligar em Quadro de Gestão › Colunas e equipe.</div>}
      {data?.linked && !groups.length && <p className="muted">Nada agendado para você.</p>}
      {groups.map((g) => (
        <section key={g.key}>
          <h2 className={`m-day${g.key === 'atrasado' ? ' late' : ''}`}>{g.label}</h2>
          {g.rows.map((e) => <MobileCard key={e.id} e={e} meta={meta.data} />)}
        </section>
      ))}
    </div>
  );
}

function MobileCard({ e, meta }: { e: Ev; meta: AgendaMeta | null }) {
  return (
    <Link to={`/celular/${e.id}`} className={`m-card k-${e.kind.toLowerCase()} s-${e.status.toLowerCase()}`}>
      <div className="m-card-top">
        <span>{KIND_ICON[e.kind]} {meta?.kinds[e.kind] ?? e.kind}{e.time ? ` · ${e.time}` : ''}</span>
        <span className={`m-st s-${e.status.toLowerCase()}`}>{meta?.statuses[e.status] ?? e.status}</span>
      </div>
      <div className="m-card-title">{e.clientName ?? e.title}</div>
      {(e.address || e.city) && <div className="m-card-sub">📍 {[e.address, e.city].filter(Boolean).join(', ')}</div>}
      {e.members.length > 1 && <div className="m-card-sub">Equipe: {e.members.map((p) => p.name).join(', ')}</div>}
    </Link>
  );
}

function MobileEvent() {
  const { id } = useParams();
  const nav = useNavigate();
  const { me, can } = useAuth();
  const meta = useAgendaMeta();
  const ev = useLoad<Ev>(() => api.get(`/agenda/${id}`), [id]);
  const vols = useLoad<Volume[]>(() => api.get(`/agenda/${id}/volumes`), [id]);
  const [closing, setClosing] = useState<'CONCLUIDO' | 'PENDENCIA' | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const e = ev.data;
  if (ev.error) return <div className="m-body"><div className="alert err">{ev.error}</div><Link to="/celular">← Voltar</Link></div>;
  if (!e || !meta.data) return <div className="m-body"><p className="muted">Carregando…</p></div>;

  const mine = !!(meta.data.meMemberId && e.memberIds.includes(meta.data.meMemberId));
  const canAct = mine || can('agenda.manage');
  const status = async (s: string, n?: string) => {
    setErr(null);
    setBusy(true);
    try {
      ev.setData(await api.post<Ev>(`/agenda/${e.id}/situacao`, { status: s, note: n || null }));
      setClosing(null);
      setNote('');
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const first = e.clientName?.split(/\s+/)[0] ?? '';
  const onTheWay = `Olá${first ? `, ${first}` : ''}! Aqui é ${me?.name.split(/\s+/)[0] ?? ''} da Paracatu Madeiras. Estamos a caminho para a ${(meta.data.kinds[e.kind] ?? '').toLowerCase()}.`;
  const kind = meta.data.kinds[e.kind] ?? e.kind;

  return (
    <div className="m-body m-ev">
      <button className="m-back" onClick={() => nav('/celular')}>← Minha agenda</button>
      <div className="m-ev-kind">{KIND_ICON[e.kind]} {kind} #{e.number} <span className={`m-st s-${e.status.toLowerCase()}`}>{meta.data.statuses[e.status]}</span></div>
      <h1 className="m-ev-title">{e.clientName ?? e.title}</h1>
      <div className="m-ev-when">{dayLabel(e.date)}{e.endDate && e.endDate.slice(0, 10) !== e.date.slice(0, 10) ? ` a ${dayLabel(e.endDate)}` : ''}{e.time ? ` às ${e.time}` : ''}</div>
      {e.clientName && <div className="m-ev-sub">{e.title}</div>}

      <div className="m-actions3">
        {e.phone ? <a className="m-btn" href={`tel:+${e.phone}`}>📞 Ligar</a> : <span className="m-btn off">📞 Sem telefone</span>}
        {e.phone ? <a className="m-btn wa" href={waUrl(e.phone, onTheWay)} target="_blank" rel="noreferrer">WhatsApp</a> : <span className="m-btn off">WhatsApp</span>}
        {(e.address || e.city) ? <a className="m-btn" href={mapsUrl(e)} target="_blank" rel="noreferrer">📍 Mapa</a> : <span className="m-btn off">📍 Sem endereço</span>}
      </div>

      <dl className="m-dl">
        {(e.address || e.city) && <><dt>Endereço</dt><dd>{[e.address, e.city].filter(Boolean).join(', ')}</dd></>}
        {e.phone && <><dt>Telefone</dt><dd>{fmtPhone(e.phone)}</dd></>}
        <dt>Equipe</dt><dd>{e.members.map((m) => m.name).join(', ') || '—'}</dd>
        {e.vehicle && <><dt>Veículo</dt><dd>{e.vehicle}</dd></>}
        {e.notes && <><dt>Obs.</dt><dd className="pre">{e.notes}</dd></>}
        {e.doneNote && <><dt>{e.status === 'PENDENCIA' ? 'Pendência' : 'Conclusão'}</dt><dd className="pre">{e.doneNote}</dd></>}
      </dl>

      {err && <div className="alert err">{err}</div>}
      {canAct && OPEN.includes(e.status) && !closing && (
        <div className="m-main-actions">
          {e.status === 'AGENDADO' && <button className="m-btn big" disabled={busy} onClick={() => status('EM_ANDAMENTO')}>▶ Começar</button>}
          <button className="m-btn big primary" disabled={busy} onClick={() => setClosing('CONCLUIDO')}>✓ Concluir</button>
          <button className="m-btn big warn" disabled={busy} onClick={() => setClosing('PENDENCIA')}>Ficou pendência</button>
        </div>
      )}
      {closing && (
        <div className="m-sheet">
          <label>{closing === 'PENDENCIA' ? 'O que ficou pendente?' : 'Observação (opcional)'}
            <textarea autoFocus rows={3} value={note} onChange={(x) => setNote(x.target.value)} placeholder={closing === 'PENDENCIA' ? 'Ex.: falta 1 porta do aéreo (avariada)' : 'Ex.: cliente conferiu e aprovou'} />
          </label>
          <p className="muted small">Tire as fotos do serviço pronto antes de concluir.</p>
          <div className="m-main-actions">
            <button className="m-btn big" onClick={() => setClosing(null)}>← Voltar</button>
            <button className={`m-btn big ${closing === 'PENDENCIA' ? 'warn' : 'primary'}`} disabled={busy || (closing === 'PENDENCIA' && !note.trim())} onClick={() => status(closing, note)}>
              {closing === 'PENDENCIA' ? 'Concluir com pendência' : 'Concluir'}
            </button>
          </div>
        </div>
      )}

      <section className="m-sec">
        <h2>Fotos{e.files?.length ? ` (${e.files.length})` : ''}</h2>
        <EventPhotos ev={e} canAdd={canAct && e.status !== 'CANCELADO'} onChanged={ev.setData} big />
      </section>

      {e.project && (
        <section className="m-sec">
          <h2>Volumes do projeto{vols.data?.length ? ` (${vols.data.length})` : ''}</h2>
          {vols.data && !vols.data.length && <p className="muted small">Projeto sem volumes embalados no sistema.</p>}
          <ul className="m-vols">
            {vols.data?.map((v) => (
              <li key={v.id} className={`v-${v.status.toLowerCase()}`}>
                <b>{v.code}</b>
                <span>{v.description || `${v.items} item(ns)`}</span>
                <em>{VOL_STATUS[v.status] ?? v.status}</em>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
