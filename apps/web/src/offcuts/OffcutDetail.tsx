import { ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { OFFCUT_STATUS, situationDetail } from './status';

export function Situation({ o }: { o: any }) {
  const [label, tone] = OFFCUT_STATUS[o.status];
  const text = situationDetail(o);
  return (
    <div className="off-sit">
      <span className={`badge ${tone}`}>{o.reservedLot ? '🔒 ' : ''}{label}</span>
      {text && <small>{o.reservedLot ? <Link to={`/lotes/${o.reservedLot.id}`}>{text}</Link> : text}</small>}
    </div>
  );
}

const EVENT: Record<string, string> = {
  CADASTRO: '➕ Cadastrado', RESERVA: '🔒 Reservado', LIBERACAO: '🔓 Ficou livre', USO: '✋ Usado', DEVOLUCAO: '↩ Voltou para o estoque', DESCARTE: '🗑 Descartado', ALTERACAO: '✏️ Alterado',
};

type FormProps = { offcut: any; onClose: () => void; onDone: () => void };

function Ask({ title, ok, disabled, danger, onClose, onDone, run, children }: { title: string; ok: string; disabled?: boolean; danger?: boolean; onClose: () => void; onDone: () => void; run: () => Promise<unknown>; children: ReactNode }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try { await run(); onDone(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} actions={<><button onClick={onClose}>✕ Cancelar</button><button className={danger ? 'danger' : 'primary'} disabled={disabled || busy} onClick={go}>{busy ? 'Salvando…' : ok}</button></>}>
      <ErrorBox error={err} />
      <div className="off-form">{children}</div>
    </Modal>
  );
}

const LotWarning = ({ o }: { o: any }) => (o.reservedLot ? (
  <div className="alert err" style={{ margin: 0 }}><b>Este retalho está reservado para o lote {o.reservedLot.code}.</b> Se continuar, o lote é avisado e o plano de corte dele terá que ser gerado de novo.</div>
) : null);

/** Quem pegou, para quê e o pedaço que sobrou. */
export function UseForm({ offcut: o, onClose, onDone }: FormProps) {
  const { me } = useAuth();
  const people = useLoad(() => api.get<{ id: string; name: string }[]>('/offcuts/pessoas'), []);
  const [who, setWho] = useState('');
  const [other, setOther] = useState('');
  const [purpose, setPurpose] = useState('');
  const [rest, setRest] = useState(false);
  const [size, setSize] = useState({ l: '', w: '' });
  const person = who === '_' ? other.trim() : who;
  const names = [...new Set((people.data ?? []).map((p) => p.name))].filter((n) => n !== me?.name);
  return (
    <Ask title={`Usar o retalho ${o.code}`} ok="✓ Registrar uso" danger={!!o.reservedLot} disabled={!person || !purpose.trim() || (rest && (!size.l || !size.w))} onClose={onClose} onDone={onDone}
      run={() => api.post(`/offcuts/${o.id}/usar`, { person, purpose, ...(rest ? { restLengthMm: size.l, restWidthMm: size.w } : {}), ...(o.reservedLot ? { force: true } : {}) })}>
      <div>{o.material.name} · <b>{fmtMm(o.lengthMm)} × {fmtMm(o.widthMm)} mm</b></div>
      <LotWarning o={o} />
      {!o.reservedLot && o.status === 'RESERVADO' && <div className="alert warn" style={{ margin: 0 }}>Reservado para: <b>{o.reservedFor}</b>.</div>}
      <label className="f">Quem pegou?
        <select value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">Escolha a pessoa…</option>
          {me && <option value={me.name}>{me.name} (eu)</option>}
          {names.map((n) => <option key={n} value={n}>{n}</option>)}
          <option value="_">Outra pessoa (escrever o nome)</option>
        </select>
      </label>
      {who === '_' && <label className="f">Nome<input value={other} maxLength={120} onChange={(e) => setOther(e.target.value)} /></label>}
      <label className="f">Para quê?<input value={purpose} maxLength={500} placeholder="Ex.: gaveta da Dona Ana, gabarito, conserto" onChange={(e) => setPurpose(e.target.value)} /></label>
      <label><input type="checkbox" checked={rest} onChange={(e) => setRest(e.target.checked)} /> Sobrou um pedaço que dá para guardar</label>
      {rest && (
        <div className="row">
          <label className="f">Comprimento (mm)<input value={size.l} inputMode="decimal" onChange={(e) => setSize({ ...size, l: e.target.value })} /></label>
          <label className="f">Largura (mm)<input value={size.w} inputMode="decimal" onChange={(e) => setSize({ ...size, w: e.target.value })} /></label>
        </div>
      )}
    </Ask>
  );
}

function TextForm({ offcut: o, kind, onClose, onDone }: FormProps & { kind: 'reservar' | 'liberar' | 'descartar' }) {
  const [text, setText] = useState('');
  const T = {
    reservar: ['Reservar', '🔒 Reservar', 'Para quem ou para quê?', 'Ex.: Marcus, painel da TV'],
    liberar: ['Liberar', '🔓 Liberar', o.reservedLot ? 'Por que vai liberar?' : 'Motivo (se quiser)', ''],
    descartar: ['Descartar', '🗑 Descartar', 'Por que vai descartar?', 'Ex.: quebrou, molhou'],
  }[kind];
  const needed = kind !== 'liberar' || !!o.reservedLot;
  return (
    <Ask title={`${T[0]} o retalho ${o.code}`} ok={T[1]} danger={kind === 'descartar' || !!o.reservedLot} disabled={needed && !text.trim()} onClose={onClose} onDone={onDone}
      run={() => api.post(`/offcuts/${o.id}/${kind}`, kind === 'reservar' ? { person: text } : { reason: text, ...(o.reservedLot ? { force: true } : {}) })}>
      <LotWarning o={o} />
      <label className="f">{T[2]}<input value={text} maxLength={kind === 'reservar' ? 200 : 500} placeholder={T[3]} onChange={(e) => setText(e.target.value)} autoFocus /></label>
    </Ask>
  );
}

function EditForm({ offcut: o, onClose, onDone }: FormProps) {
  const [f, setF] = useState({ location: o.location ?? '', notes: o.notes ?? '', lengthMm: String(Number(o.lengthMm)), widthMm: String(Number(o.widthMm)) });
  return (
    <Ask title={`Editar ${o.code}`} ok="💾 Salvar" onClose={onClose} onDone={onDone} run={() => api.patch(`/offcuts/${o.id}`, f)}>
      <label className="f">Local (colmeia / prateleira)<input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></label>
      <div className="row">
        <label className="f">Comprimento (mm)<input value={f.lengthMm} disabled={!!o.reservedLot} inputMode="decimal" onChange={(e) => setF({ ...f, lengthMm: e.target.value })} /></label>
        <label className="f">Largura (mm)<input value={f.widthMm} disabled={!!o.reservedLot} inputMode="decimal" onChange={(e) => setF({ ...f, widthMm: e.target.value })} /></label>
      </div>
      {o.reservedLot && <p className="muted small" style={{ margin: 0 }}>A medida não muda enquanto está reservado para o lote.</p>}
      <label className="f">Observações<textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
    </Ask>
  );
}

/** Ficha do retalho: situação, o que dá para fazer e o histórico completo. */
export default function OffcutDetail({ id, manage, canRelease, onClose, onChanged }: { id: string; manage: boolean; canRelease: boolean; onClose: () => void; onChanged: () => void }) {
  const { data: o, error, loading, reload } = useLoad(() => api.get<any>(`/offcuts/${id}`), [id]);
  const [act, setAct] = useState<'usar' | 'reservar' | 'liberar' | 'descartar' | 'editar' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const done = () => { setAct(null); reload(); onChanged(); };
  const giveBack = async () => {
    setBusy(true);
    setErr(null);
    try { await api.post(`/offcuts/${id}/devolver`, {}); done(); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  if (o && act) {
    const p = { offcut: o, onClose: () => setAct(null), onDone: done };
    return act === 'usar' ? <UseForm {...p} /> : act === 'editar' ? <EditForm {...p} /> : <TextForm {...p} kind={act} />;
  }
  const inStock = o && (o.status === 'DISPONIVEL' || o.status === 'RESERVADO');
  const free = o && (!o.reservedLot || canRelease);
  return (
    <Modal title={o ? `Retalho ${o.code}` : 'Retalho'} onClose={onClose} actions={<button onClick={onClose}>Fechar</button>}>
      <ErrorBox error={error ?? err} />
      <Loading show={loading && !o} />
      {o && (
        <>
          <div className={`off-big ${o.status}`}>
            <b className="off-t">{o.reservedLot ? '🔒 ' : ''}{OFFCUT_STATUS[o.status][0]}{o.reservedLot ? ': não pode usar' : ''}</b>
            {situationDetail(o) && <div>{o.reservedLot ? <Link to={`/lotes/${o.reservedLot.id}`}>{situationDetail(o)}</Link> : situationDetail(o)}</div>}
            {o.takenFrom && <div className="err-text">O plano do lote {o.takenFrom.code} ia usar este retalho e precisa ser refeito.</div>}
          </div>
          <div>{o.material.name} · <b>{fmtMm(o.lengthMm)} × {fmtMm(o.widthMm)} mm</b></div>
          <div className="small">📍 {o.location || 'sem local anotado'}{o.sourceLotCode && <> · saiu do lote {o.sourceLotCode}, chapa {o.sourceSheet}</>}</div>
          {o.origin === 'NAO_CORTADO' && <div className="off-wait">✂ A chapa de onde ele sai ainda não foi marcada como cortada.</div>}
          {o.origin === 'NAO_EXISTE' && <div className="off-wait err">O plano de onde ele sairia foi refeito. Confira se este retalho existe; se não, descarte.</div>}
          {o.notes && <div className="small">{o.notes}</div>}
          {manage && (
            <div className="off-opts">
              {inStock && free && <button className={o.reservedLot ? 'danger' : 'primary'} onClick={() => setAct('usar')}>✋ {o.reservedLot ? 'Usar mesmo assim' : 'Usar'}</button>}
              {o.status === 'DISPONIVEL' && <button onClick={() => setAct('reservar')}>🔒 Reservar</button>}
              {o.status === 'RESERVADO' && free && <button onClick={() => setAct('liberar')}>🔓 Liberar</button>}
              {!inStock && <button disabled={busy} onClick={giveBack}>↩ Voltou para o estoque</button>}
              {inStock && <button onClick={() => setAct('editar')}>✏️ Local e medidas</button>}
              {inStock && free && <button onClick={() => setAct('descartar')}>🗑 Descartar</button>}
            </div>
          )}
          {manage && o.reservedLot && !canRelease && <p className="muted small">Só o administrador ou o gestor pode liberar um retalho reservado para lote.</p>}
          <h3 style={{ margin: '14px 0 0' }}>Histórico</h3>
          <ul className="off-hist">
            {o.events.map((e: any) => (
              <li key={e.id}>
                <b>{EVENT[e.type] ?? e.type}{e.person ? ` ${e.type === 'RESERVA' ? 'para' : 'por'} ${e.person}` : ''}{e.lotCode && e.type === 'RESERVA' ? ` para o lote ${e.lotCode}` : ''}</b>
                {e.note && <div>{e.note}</div>}
                <div className="muted small">{fmtDate(e.createdAt)} · registrado por {e.userName}</div>
              </li>
            ))}
            <li><b>➕ Entrou no estoque</b><div className="muted small">{fmtDate(o.createdAt)} · {o.sourceLotCode ? `plano do lote ${o.sourceLotCode} aprovado por` : 'cadastrado por'} {o.createdBy.name}</div></li>
          </ul>
        </>
      )}
    </Modal>
  );
}
