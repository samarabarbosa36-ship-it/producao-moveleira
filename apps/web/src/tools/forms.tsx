import { ReactNode, useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Modal } from '../ui';
import { shrinkPhoto } from './photo';
import { dayBr, type Person, type ShopTool, type Waiting } from './ShopTools';

type Base = { tool: ShopTool; people: Person[]; onClose: () => void; onDone: (r?: any) => void };

/** Janela de uma ação: título, campos e um botão. Clique duplo não envia duas vezes. */
function Ask({ title, ok, disabled, onClose, run, onDone, danger, children }: { title: string; ok: string; disabled?: boolean; onClose: () => void; run: () => Promise<any>; onDone: (r?: any) => void; danger?: boolean; children?: ReactNode }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    setErr(null);
    try { onDone(await run()); } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Modal title={title} onClose={onClose} actions={<><button onClick={onClose}>✕ Cancelar</button><button className={danger ? 'danger' : 'primary'} disabled={disabled || busy} onClick={go}>{busy ? 'Salvando…' : ok}</button></>}>
      <ErrorBox error={err} />
      <div className="sht-form">{children}</div>
    </Modal>
  );
}

type Who = { memberId: string; personName: string };
function WhoField({ people, who, setWho, label }: { people: Person[]; who: Who; setWho: (w: Who) => void; label: string }) {
  const [other, setOther] = useState(!people.length);
  return (
    <>
      <label className="f">{label}
        <select value={other ? '_' : who.memberId} onChange={(e) => { const v = e.target.value; setOther(v === '_'); setWho({ memberId: v === '_' ? '' : v, personName: '' }); }}>
          <option value="">Escolha a pessoa…</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="_">Outra pessoa (escrever o nome)</option>
        </select>
      </label>
      {other && <label className="f">Nome<input value={who.personName} maxLength={120} onChange={(e) => setWho({ memberId: '', personName: e.target.value })} /></label>}
    </>
  );
}
const picked = (w: Who) => !!(w.memberId || w.personName.trim());

const at = (days: number, h = 18) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d; };
const plus = (h: number) => new Date(Date.now() + h * 3600000);
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const TIMES: [string, () => Date | null][] = [
  ['1 hora', () => plus(1)], ['2 horas', () => plus(2)], ['Até o fim do dia', () => at(0)], ['Até amanhã', () => at(1)], ['3 dias', () => at(3)], ['1 semana', () => at(7)], ['Sem prazo', () => null],
];

export function LendForm({ tool, people, waiting, onlyDue, onClose, onDone }: Base & { waiting?: Waiting; onlyDue?: boolean }) {
  const [who, setWho] = useState<Who>({ memberId: '', personName: '' });
  const [time, setTime] = useState('');
  const [custom, setCustom] = useState('');
  const [purpose, setPurpose] = useState('');
  // Depois das 18 h "fim do dia" já passou.
  const times = TIMES.filter(([k, f]) => k !== 'Até o fim do dia' || f()!.getTime() > Date.now());
  const ready = (onlyDue || waiting || picked(who)) && (time === 'outra' ? !!custom : !!time);
  const others = waiting || onlyDue ? [] : tool.queue.filter((w) => w.memberId !== who.memberId || !who.memberId);
  const run = () => {
    const d = time === 'outra' ? new Date(custom) : TIMES.find(([k]) => k === time)![1]();
    const dueAt = d ? d.toISOString() : null;
    return onlyDue ? api.post(`/ferramentas/${tool.id}/prazo`, { dueAt }) : api.post(`/ferramentas/${tool.id}/entregar`, { ...(waiting ? { queueId: waiting.id } : who), dueAt, purpose });
  };
  return (
    <Ask title={onlyDue ? `Mudar prazo · ${tool.name}` : `Entregar · ${tool.name}`} ok={onlyDue ? '💾 Salvar' : '✓ Entregar'} disabled={!ready} onClose={onClose} onDone={onDone} run={run}>
      {waiting && <div>Para <b>{waiting.personName}</b>, que está na lista de espera.</div>}
      {!waiting && !onlyDue && <WhoField people={people} who={who} setWho={setWho} label="Quem vai pegar?" />}
      {others.length > 0 && <div className="alert warn" style={{ margin: 0 }}>Na lista de espera: {others.map((w) => `${w.personName}${w.wantedDate ? ` (${dayBr(w.wantedDate)})` : ''}`).join(', ')}.</div>}
      <div className="f">Por quanto tempo?
        <div className="sht-who-row">
          {times.map(([k]) => <button key={k} type="button" className={time === k ? 'on' : ''} aria-pressed={time === k} onClick={() => setTime(k)}>{k}</button>)}
          <button type="button" className={time === 'outra' ? 'on' : ''} aria-pressed={time === 'outra'} onClick={() => setTime('outra')}>Outra data</button>
        </div>
      </div>
      {time === 'outra' && <label className="f">Devolver em<input type="datetime-local" min={local(new Date())} value={custom} onChange={(e) => setCustom(e.target.value)} /></label>}
      {!onlyDue && <label className="f">Para quê? (se quiser)<input value={purpose} maxLength={300} onChange={(e) => setPurpose(e.target.value)} placeholder={waiting?.purpose ?? 'Ex.: montagem na casa do cliente'} /></label>}
    </Ask>
  );
}

export function ReturnForm({ tool, onClose, onDone }: Base) {
  const [damaged, setDamaged] = useState(false);
  const [text, setText] = useState('');
  return (
    <Ask title={`Devolveu · ${tool.name}`} ok="✓ Confirmar" disabled={damaged && !text.trim()} onClose={onClose} onDone={onDone}
      run={() => api.post(`/ferramentas/${tool.id}/devolver`, damaged ? { damaged: true, problem: text } : { note: text })}>
      <div>Estava com <b>{tool.use?.personName}</b>.</div>
      <div className="sht-who-row">
        <button type="button" className={damaged ? '' : 'on'} aria-pressed={!damaged} onClick={() => setDamaged(false)}>👍 Voltou boa</button>
        <button type="button" className={damaged ? 'on' : ''} aria-pressed={damaged} onClick={() => setDamaged(true)}>🔧 Voltou com defeito</button>
      </div>
      <label className="f">{damaged ? 'Qual é o defeito?' : 'Observação (se quiser)'}<textarea rows={2} maxLength={damaged ? 1000 : 500} value={text} onChange={(e) => setText(e.target.value)} /></label>
      {damaged && <div className="muted small">Ela vai direto para a lista de manutenção.</div>}
    </Ask>
  );
}

export function ReserveForm({ tool, people, onClose, onDone }: Base) {
  const [who, setWho] = useState<Who>({ memberId: '', personName: '' });
  const [day, setDay] = useState('');
  const [purpose, setPurpose] = useState('');
  return (
    <Ask title={`Reservar · ${tool.name}`} ok="✓ Reservar" disabled={!picked(who)} onClose={onClose} onDone={onDone} run={() => api.post(`/ferramentas/${tool.id}/fila`, { ...who, wantedDate: day || null, purpose })}>
      <WhoField people={people} who={who} setWho={setWho} label="Reservar para quem?" />
      <label className="f">Para que dia? (vazio = assim que ficar livre)<input type="date" min={new Date().toLocaleDateString('sv-SE')} value={day} onChange={(e) => setDay(e.target.value)} /></label>
      <label className="f">Para quê? (se quiser)<input value={purpose} maxLength={300} onChange={(e) => setPurpose(e.target.value)} /></label>
      {tool.queue.length > 0 && <div className="muted small">Já na lista: {tool.queue.map((w) => w.personName).join(', ')}.</div>}
    </Ask>
  );
}

export function DamageForm({ tool, edit, onClose, onDone }: Base & { edit?: boolean }) {
  const r = edit ? tool.repair : null;
  const [f, setF] = useState({ problem: r?.problem ?? '', place: r?.place ?? '', expectedDate: r?.expectedDate ?? '' });
  return (
    <Ask title={`Manutenção · ${tool.name}`} ok="💾 Salvar" disabled={!f.problem.trim()} onClose={onClose} onDone={onDone}
      run={() => (edit ? api.patch(`/ferramentas/${tool.id}/manutencao`, f) : api.post(`/ferramentas/${tool.id}/manutencao`, f))}>
      {!edit && tool.use && <div className="alert warn" style={{ margin: 0 }}>Está com {tool.use.personName}. Ao salvar, conta como devolvida.</div>}
      <label className="f">Qual é o defeito?<textarea rows={2} maxLength={1000} value={f.problem} onChange={(e) => setF({ ...f, problem: e.target.value })} /></label>
      <label className="f">Onde está o conserto? (se já mandou)<input maxLength={200} value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} placeholder="Ex.: assistência, oficina" /></label>
      <label className="f">Previsão de ficar pronta<input type="date" value={f.expectedDate} onChange={(e) => setF({ ...f, expectedDate: e.target.value })} /></label>
    </Ask>
  );
}

export function ReadyForm({ tool, onClose, onDone }: Base) {
  const [f, setF] = useState({ note: '', cost: '' });
  return (
    <Ask title={`Ficou pronta · ${tool.name}`} ok="✓ Confirmar" onClose={onClose} onDone={onDone} run={() => api.post(`/ferramentas/${tool.id}/manutencao/pronta`, { note: f.note, cost: f.cost.includes(',') ? f.cost.replace(/\./g, '') : f.cost })}>
      <label className="f">O que foi feito (se quiser)<textarea rows={2} maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      <label className="f">Quanto custou (R$, se teve)<input inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></label>
    </Ask>
  );
}

export function RetireForm({ tool, onClose, onDone }: Base) {
  const [reason, setReason] = useState('');
  return (
    <Ask danger title={`Dar baixa · ${tool.name}`} ok="Dar baixa" disabled={!reason.trim()} onClose={onClose} onDone={onDone} run={() => api.post(`/ferramentas/${tool.id}/baixa`, { reason })}>
      <div>Ela sai da lista e a fila de espera dela acaba. O histórico fica guardado, e dá para voltar atrás na aba Baixas.</div>
      <label className="f">Motivo<input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: perdida, sem conserto, vendida" /></label>
    </Ask>
  );
}

function PhotoPick({ file, setFile, current }: { file: File | null; setFile: (f: File | null) => void; current?: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setSrc(null); return; }
    const u = URL.createObjectURL(file);
    setSrc(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = ''; };
  return (
    <div className="sht-photo">
      <span className="sht-pic">{src ? <img src={src} alt="Foto escolhida" /> : <span aria-hidden="true">📷</span>}</span>
      <div className="sht-who-row">
        <label className="btn">📷 Tirar foto<input type="file" accept="image/*" capture="environment" hidden onChange={pick} /></label>
        <label className="btn">🖼️ Escolher foto<input type="file" accept="image/*" hidden onChange={pick} /></label>
        {current && !file && <span className="muted small">Já tem foto. Escolha outra para trocar.</span>}
      </div>
    </div>
  );
}

async function sendPhoto(id: string, file: File) {
  const form = new FormData();
  form.append('file', await shrinkPhoto(file));
  await api.upload(`/ferramentas/${id}/foto`, form);
}

export function PhotoForm({ tool, onClose, onDone }: Base) {
  const [file, setFile] = useState<File | null>(null);
  const [remove, setRemove] = useState(false);
  return (
    <Ask title={`Foto · ${tool.name}`} ok="💾 Salvar" disabled={!file && !remove} onClose={onClose} onDone={() => onDone()} run={() => (file ? sendPhoto(tool.id, file) : api.del(`/ferramentas/${tool.id}/foto`))}>
      <PhotoPick file={file} setFile={(f) => { setFile(f); setRemove(false); }} current={!!tool.photoAt} />
      {tool.photoAt && !file && <label><input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} /> Tirar a foto atual</label>}
    </Ask>
  );
}

export function ToolForm({ tool, onClose, onDone }: Omit<Base, 'tool'> & { tool?: ShopTool }) {
  const [f, setF] = useState({ name: tool?.name ?? '', details: tool?.details ?? '', location: tool?.location ?? '', notes: tool?.notes ?? '' });
  const [file, setFile] = useState<File | null>(null);
  // Se só a foto falhar, tentar de novo não cria a ferramenta duas vezes.
  const [made, setMade] = useState<string | null>(tool?.id ?? null);
  async function run() {
    let id = made;
    if (id) await api.patch(`/ferramentas/${id}`, f);
    else { id = (await api.post<{ id: string }>('/ferramentas', f)).id; setMade(id); }
    if (file) await sendPhoto(id, file);
  }
  return (
    <Ask title={tool ? `Editar · ${tool.name}` : 'Nova ferramenta'} ok="💾 Salvar" disabled={!f.name.trim()} onClose={() => (made && !tool ? onDone() : onClose())} onDone={() => onDone()} run={run}>
      <PhotoPick file={file} setFile={setFile} current={!!tool?.photoAt} />
      <label className="f">Nome<input value={f.name} maxLength={120} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Parafusadeira 1" /></label>
      <label className="f">Marca, modelo ou nº de série<input value={f.details} maxLength={200} onChange={(e) => setF({ ...f, details: e.target.value })} /></label>
      <label className="f">Onde fica guardada<input value={f.location} maxLength={120} onChange={(e) => setF({ ...f, location: e.target.value })} placeholder="Ex.: armário 2" /></label>
      <label className="f">Observações<textarea rows={2} value={f.notes} maxLength={1000} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
      {tool && <DeleteLink id={tool.id} onDone={onDone} />}
    </Ask>
  );
}

function DeleteLink({ id, onDone }: { id: string; onDone: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    if (!window.confirm('Excluir esta ferramenta?')) return;
    try { await api.del(`/ferramentas/${id}`); onDone(); } catch (x) { setErr((x as Error).message); }
  };
  return <div><button type="button" className="link err-text" onClick={go}>Cadastrei errado, excluir</button>{err && <div className="err-text">{err}</div>}</div>;
}
