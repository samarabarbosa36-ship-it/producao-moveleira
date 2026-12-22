import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Modal } from '../ui';
import { Avatar } from '../board/common';
import { fmtPhone, waUrl } from '../crm/common';
import { EventPhotos } from './photos';

/** Agenda de entregas e montagens: tipos, datas e a janela do compromisso. */

export type TeamP = { id: string; name: string; functions: string[]; phone: string | null };
export type AgendaMeta = { kinds: Record<string, string>; statuses: Record<string, string>; team: TeamP[]; meMemberId: string | null };
export type Ev = {
  id: string; number: number; kind: string; status: string; date: string; endDate: string | null; time: string | null; title: string;
  cardId: string | null; projectId: string | null; clientId: string | null; clientName: string | null; phone: string | null; address: string | null; city: string | null;
  memberIds: string[]; vehicle: string | null; notes: string | null; doneNote: string | null; startedAt: string | null; doneAt: string | null;
  card: { id: string; number: number; title: string; dinaboxCode: string | null; column: { name: string } } | null;
  project: { id: string; code: string; name: string } | null;
  client: { id: string; number: number; name: string } | null;
  serviceCaseId?: string | null;
  serviceCase?: { id: string; number: number; title: string; status: string } | null;
  members: { id: string; name: string; phone: string | null }[];
  conflicts: { eventId: string; number: number; title: string; member: string }[];
  volumes: { total: number; closed: number; shipped: number } | null;
  files?: { id: string; fileName: string; mimeType: string; sizeBytes: number; createdAt: string; createdById: string; createdBy: { name: string } }[];
};

export const useAgendaMeta = () => useLoad<AgendaMeta>(() => api.get('/agenda/meta'), []);

// ---------- Datas sem hora ("2026-12-14") ----------
const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => ymd(new Date());
export const parse = (s: string) => new Date(`${s.slice(0, 10)}T12:00:00`);
export const addDays = (s: string, n: number) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
/** Segunda-feira da semana do dia. */
export const weekStart = (s: string) => addDays(s, -((parse(s).getDay() + 6) % 7));
export const monthStart = (s: string) => `${s.slice(0, 7)}-01`;
export const dayLabel = (s: string) => { const d = parse(s); return `${WD[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; };
export const whenText = (e: Pick<Ev, 'date' | 'endDate' | 'time'>) =>
  `${dayLabel(e.date)}${e.endDate && e.endDate.slice(0, 10) !== e.date.slice(0, 10) ? ` a ${dayLabel(e.endDate)}` : ''}${e.time ? ` ${e.time}` : ''}`;
/** O compromisso ocupa este dia? */
export const onDay = (e: Ev, s: string) => e.date.slice(0, 10) <= s && (e.endDate ?? e.date).slice(0, 10) >= s;

export const KIND_ICON: Record<string, string> = { ENTREGA: '🚚', MONTAGEM: '🔧', ASSISTENCIA: '🛠', MEDICAO: '📐' };
export const STATUS_TONE: Record<string, string> = { AGENDADO: '', EM_ANDAMENTO: 'info', CONCLUIDO: 'ok', PENDENCIA: 'warn', CANCELADO: 'err' };
export const mapsUrl = (e: Pick<Ev, 'address' | 'city'>) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([e.address, e.city].filter(Boolean).join(', '))}`;

/** Mensagem pronta para o montador / motorista. */
export function teamMessage(e: Ev, kinds: Record<string, string>) {
  return [
    `*Paracatu Madeiras - ${kinds[e.kind] ?? e.kind}*`,
    `*${e.title}*`,
    `Quando: ${whenText(e)}`,
    e.clientName ? `Cliente: ${e.clientName}${e.phone ? ` - ${fmtPhone(e.phone)}` : ''}` : null,
    e.address || e.city ? `Endereço: ${[e.address, e.city].filter(Boolean).join(', ')}` : null,
    e.address || e.city ? `Mapa: ${mapsUrl(e)}` : null,
    e.members.length ? `Equipe: ${e.members.map((m) => m.name).join(', ')}` : null,
    e.vehicle ? `Veículo: ${e.vehicle}` : null,
    e.volumes ? `Volumes: ${e.volumes.total}` : null,
    e.notes ? `Obs.: ${e.notes}` : null,
    `${window.location.origin}/agenda/minha`,
  ].filter(Boolean).join('\n');
}
/** Mensagem para confirmar com o cliente. */
export function clientMessage(e: Ev, kinds: Record<string, string>) {
  const first = e.clientName?.split(/\s+/)[0] ?? '';
  return `Olá${first ? `, ${first}` : ''}! Aqui é da Paracatu Madeiras. Sua ${(kinds[e.kind] ?? '').toLowerCase()} está agendada para ${whenText(e).replace(/ (\d{2}:\d{2})$/, ' às $1')}. Podemos confirmar?`;
}

export function StatusBadge({ status, statuses }: { status: string; statuses: Record<string, string> }) {
  return <span className={`badge ${STATUS_TONE[status] ?? ''}`}>{statuses[status] ?? status}</span>;
}

/** Equipe do compromisso: montadores primeiro. */
function TeamPicker({ ids, team, onChange }: { ids: string[]; team: TeamP[]; onChange: (v: string[]) => void }) {
  const isField = (p: TeamP) => p.functions.some((f) => ['MONTADOR', 'ELETRICISTA', 'PINTOR'].includes(f));
  const free = team.filter((p) => !ids.includes(p.id));
  const main = free.filter(isField);
  const rest = free.filter((p) => !isField(p));
  return (
    <div className="cm-people">
      {ids.map((pid) => {
        const p = team.find((x) => x.id === pid);
        return p ? <span key={pid} className="person-chip"><Avatar name={p.name} size={18} />{p.name}<button type="button" className="lbl-x" onClick={() => onChange(ids.filter((x) => x !== pid))} aria-label={`Tirar ${p.name}`}>×</button></span> : null;
      })}
      <select value="" onChange={(e) => e.target.value && onChange([...ids, e.target.value])} style={{ width: 'auto' }}>
        <option value="">+ pessoa</option>
        {main.length > 0 && <optgroup label="Montadores">{main.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
        {rest.length > 0 && <optgroup label={main.length ? 'Outras pessoas' : 'Equipe'}>{rest.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
      </select>
    </div>
  );
}

type Draft = { kind: string; title: string; date: string; endDate: string; time: string; memberIds: string[]; vehicle: string; clientName: string; phone: string; address: string; city: string; notes: string };
const draftOf = (e: Partial<Ev>): Draft => ({
  kind: e.kind ?? 'MONTAGEM', title: e.title ?? '', date: e.date?.slice(0, 10) ?? today(), endDate: e.endDate?.slice(0, 10) ?? '', time: e.time ?? '',
  memberIds: e.memberIds ?? [], vehicle: e.vehicle ?? '', clientName: e.clientName ?? '', phone: e.phone ? fmtPhone(e.phone) : '', address: e.address ?? '', city: e.city ?? '', notes: e.notes ?? '',
});

/**
 * Janela do compromisso: novo (com cartão ou não), ver, editar, mudar a situação e avisar a equipe / o cliente no WhatsApp.
 */
export function EventModal({ meta, ev, preset, onClose, onSaved }: {
  meta: AgendaMeta; ev?: Ev | null; preset?: Partial<Ev> & { cardId?: string | null }; onClose: () => void; onSaved: (e: Ev | null) => void;
}) {
  const { can } = useAuth();
  const manage = can('agenda.manage');
  const [cur, setCur] = useState<Ev | null>(ev ?? null);
  const [editing, setEditing] = useState(!ev);
  const [f, setF] = useState<Draft>(draftOf(ev ?? preset ?? {}));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState<'CONCLUIDO' | 'PENDENCIA' | 'CANCELADO' | null>(null);
  const [note, setNote] = useState('');
  const [sent, setSent] = useState<string[]>([]);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF({ ...f, [k]: v });
  const mine = !!(cur && meta.meMemberId && cur.memberIds.includes(meta.meMemberId));

  async function run(fn: () => Promise<Ev | null>) {
    setErr(null);
    setBusy(true);
    try {
      const r = await fn();
      if (r) setCur(r);
      onSaved(r);
      return r;
    } catch (x) {
      setErr((x as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  const save = () => run(async () => {
    const body = { ...f, endDate: f.endDate || null, time: f.time || null };
    const r = cur ? await api.patch<Ev>(`/agenda/${cur.id}`, body) : await api.post<Ev>('/agenda', { ...body, cardId: preset?.cardId ?? null, clientId: preset?.clientId ?? null, serviceCaseId: preset?.serviceCaseId ?? null });
    setEditing(false);
    return r;
  });
  const status = (s: string, n?: string) => run(async () => {
    const r = await api.post<Ev>(`/agenda/${cur!.id}/situacao`, { status: s, note: n || null });
    setClosing(null);
    setNote('');
    return r;
  });
  const remove = async () => {
    if (!cur || !window.confirm('Apagar este compromisso da agenda?')) return;
    await run(async () => { await api.del(`/agenda/${cur.id}`); return null; });
    onClose();
  };

  const title = cur ? `${KIND_ICON[cur.kind] ?? ''} ${meta.kinds[cur.kind]} #${cur.number}` : 'Agendar';
  const card = cur?.card ?? (preset?.card as Ev['card'] | undefined) ?? null;
  return (
    <Modal title={title} onClose={onClose} wide>
      <ErrorBox error={err} />
      {cur?.serviceCase && <p className="small" style={{ marginTop: 0 }}>Chamado de assistência: <Link to={`/assistencia/${cur.serviceCase.id}`}>#{cur.serviceCase.number} {cur.serviceCase.title}</Link></p>}
      {!cur && preset?.serviceCaseId && <p className="muted small" style={{ marginTop: 0 }}>Visita do chamado de assistência: cliente, telefone e endereço em branco vêm do chamado. Concluir a visita resolve o chamado.</p>}
      {card && <p className="small" style={{ marginTop: 0 }}>Cartão do quadro: <Link to={`/quadro?cartao=${card.id}`}>#{card.number} {card.title}</Link> <span className="muted">({card.column.name})</span></p>}

      {editing ? (
        <div className="ag-form">
          <div className="seg" role="radiogroup" aria-label="Tipo">
            {Object.entries(meta.kinds).map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={f.kind === k} className={f.kind === k ? 'on' : ''} onClick={() => set('kind', k)}>{KIND_ICON[k]} {l}</button>
            ))}
          </div>
          <label className="f">O que é<input value={f.title} onChange={(e) => set('title', e.target.value)} placeholder={card ? card.title : 'Ex.: Cozinha - Carla Souza'} /></label>
          <div className="row" style={{ gap: 10 }}>
            <label className="f">Dia<input type="date" value={f.date} onChange={(e) => set('date', e.target.value)} /></label>
            <label className="f">Até (se levar mais de um dia)<input type="date" value={f.endDate} min={f.date} onChange={(e) => set('endDate', e.target.value)} /></label>
            <label className="f">Hora<input type="time" value={f.time} onChange={(e) => set('time', e.target.value)} /></label>
            <label className="f">Veículo<input value={f.vehicle} onChange={(e) => set('vehicle', e.target.value)} placeholder="Ex.: caminhão" style={{ width: 140 }} /></label>
          </div>
          <div className="f"><span>Equipe (montadores, motorista)</span><TeamPicker ids={f.memberIds} team={meta.team} onChange={(v) => set('memberIds', v)} /></div>
          <div className="row" style={{ gap: 10 }}>
            <label className="f" style={{ flex: 1 }}>Cliente<input value={f.clientName} onChange={(e) => set('clientName', e.target.value)} /></label>
            <label className="f">Telefone<input value={f.phone} onChange={(e) => set('phone', e.target.value)} placeholder="(38) 99999-9999" style={{ width: 160 }} /></label>
          </div>
          <div className="row" style={{ gap: 10 }}>
            <label className="f" style={{ flex: 2 }}>Endereço<input value={f.address} onChange={(e) => set('address', e.target.value)} placeholder="Rua, número, bairro" /></label>
            <label className="f" style={{ flex: 1 }}>Cidade<input value={f.city} onChange={(e) => set('city', e.target.value)} /></label>
          </div>
          <label className="f">Observações<textarea rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Ex.: levar escada grande; cliente só está depois das 9h" /></label>
          {!cur && card && <p className="muted small">Cliente, telefone, endereço e cidade em branco vêm do cartão e do cadastro do cliente.</p>}
          <div className="actions">
            {cur && <button onClick={() => { setEditing(false); setF(draftOf(cur)); }}>✕ Cancelar</button>}
            <button className="primary" disabled={busy} onClick={save}>{cur ? 'Salvar' : 'Agendar'}</button>
          </div>
        </div>
      ) : cur && (
        <div>
          <div className="ag-head">
            <div>
              <div className="ag-when">{whenText(cur).replace(/^./, (c) => c.toUpperCase())}</div>
              <div><b>{cur.title}</b></div>
            </div>
            <StatusBadge status={cur.status} statuses={meta.statuses} />
          </div>
          {cur.conflicts.length > 0 && (
            <div className="alert warn">⚠ {cur.conflicts.map((c) => `${c.member} também está em #${c.number} (${c.title})`).join('; ')} no mesmo dia.</div>
          )}
          <dl className="ag-dl">
            {cur.clientName && <><dt>Cliente</dt><dd>{cur.client ? <Link to={`/crm/clientes/${cur.client.id}`}>{cur.clientName}</Link> : cur.clientName}{cur.phone && <> · <a href={waUrl(cur.phone)} target="_blank" rel="noreferrer">{fmtPhone(cur.phone)}</a></>}</dd></>}
            {(cur.address || cur.city) && <><dt>Endereço</dt><dd>{[cur.address, cur.city].filter(Boolean).join(', ')} · <a href={mapsUrl(cur)} target="_blank" rel="noreferrer">abrir no mapa</a></dd></>}
            <dt>Equipe</dt><dd>{cur.members.length ? cur.members.map((m) => m.name).join(', ') : <span className="muted">ninguém ainda</span>}</dd>
            {cur.vehicle && <><dt>Veículo</dt><dd>{cur.vehicle}</dd></>}
            {cur.project && <><dt>Projeto</dt><dd><Link to={`/embalagem/${cur.project.id}`}>{cur.project.code} {cur.project.name}</Link>{cur.volumes && <span className="muted"> · {cur.volumes.total} volume(s), {cur.volumes.shipped} carregado(s)</span>}</dd></>}
            {cur.notes && <><dt>Obs.</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{cur.notes}</dd></>}
            {cur.doneNote && <><dt>{cur.status === 'PENDENCIA' ? 'Pendência' : 'Conclusão'}</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{cur.doneNote}</dd></>}
          </dl>

          {(manage || mine) && cur.status !== 'CANCELADO' && (
            <div className="row" style={{ gap: 8, margin: '12px 0' }}>
              {cur.status === 'AGENDADO' && <button disabled={busy} onClick={() => status('EM_ANDAMENTO')}>▶ Começar</button>}
              {(cur.status === 'AGENDADO' || cur.status === 'EM_ANDAMENTO') && <>
                <button className="primary" disabled={busy} onClick={() => setClosing('CONCLUIDO')}>✓ Concluir</button>
                <button disabled={busy} onClick={() => setClosing('PENDENCIA')}>Concluir com pendência</button>
              </>}
              {manage && (cur.status === 'CONCLUIDO' || cur.status === 'PENDENCIA') && <button disabled={busy} onClick={() => status('AGENDADO')}>Reabrir</button>}
              {manage && !['CONCLUIDO', 'PENDENCIA'].includes(cur.status) && <>
                <button disabled={busy} onClick={() => setEditing(true)}>Editar / remarcar</button>
                <button className="danger" disabled={busy} onClick={() => setClosing('CANCELADO')}>✕ Cancelar</button>
              </>}
            </div>
          )}
          {cur.status !== 'CANCELADO' && ((cur.files?.length ?? 0) > 0 || manage || mine) && (
            <div style={{ marginTop: 12 }}>
              <h3>Fotos{cur.files?.length ? ` (${cur.files.length})` : ''}</h3>
              <EventPhotos ev={cur} canAdd={manage || mine} onChanged={(e) => { setCur(e); onSaved(e); }} />
            </div>
          )}
          {manage && cur.status === 'CANCELADO' && <div className="row" style={{ gap: 8, margin: '12px 0' }}><button onClick={() => status('AGENDADO')}>Reabrir</button><button className="link" onClick={remove}>Apagar da agenda</button></div>}
          {closing && (
            <div className="panel" style={{ marginTop: 8 }}>
              <label className="f">{closing === 'PENDENCIA' ? 'O que ficou pendente?' : closing === 'CANCELADO' ? 'Motivo (opcional)' : 'Observação (opcional)'}
                <textarea autoFocus rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={closing === 'PENDENCIA' ? 'Ex.: falta 1 porta do aéreo (avariada)' : ''} />
              </label>
              <div className="actions">
                <button onClick={() => setClosing(null)}>← Voltar</button>
                <button className={closing === 'CANCELADO' ? 'danger' : 'primary'} disabled={busy || (closing === 'PENDENCIA' && !note.trim())} onClick={() => status(closing, note)}>
                  {closing === 'CONCLUIDO' ? 'Concluir' : closing === 'PENDENCIA' ? 'Concluir com pendência' : 'Cancelar compromisso'}
                </button>
              </div>
              {closing !== 'CANCELADO' && cur.card && <p className="muted small">Fica no histórico do cartão #{cur.card.number}.{closing === 'CONCLUIDO' ? ' O cartão anda para a coluna marcada com "entrega/montagem concluída", se houver.' : ''}</p>}
            </div>
          )}

          {cur.status !== 'CANCELADO' && (
            <div className="wa-bar" style={{ marginTop: 12 }}>
              <span className="wa-bar-title">WhatsApp:</span>
              {cur.members.map((m) => m.phone ? (
                <a key={m.id} className={`wa-btn${sent.includes(m.id) ? ' done' : ''}`} href={waUrl(m.phone, teamMessage(cur, meta.kinds))} target="_blank" rel="noreferrer" onClick={() => setSent([...sent, m.id])}>
                  {sent.includes(m.id) ? '✓ ' : ''}{m.name}
                </a>
              ) : <span key={m.id} className="muted small" title="Cadastre o WhatsApp em Comercial › Colunas e equipe">{m.name}: sem WhatsApp</span>)}
              {cur.phone && <a className={`wa-btn${sent.includes('cli') ? ' done' : ''}`} href={waUrl(cur.phone, clientMessage(cur, meta.kinds))} target="_blank" rel="noreferrer" onClick={() => setSent([...sent, 'cli'])}>{sent.includes('cli') ? '✓ ' : ''}Confirmar com o cliente</a>}
            </div>
          )}
          {manage && cur.status === 'AGENDADO' && <p style={{ marginTop: 12 }}><button className="link small" onClick={remove}>Apagar da agenda</button></p>}
        </div>
      )}
    </Modal>
  );
}
