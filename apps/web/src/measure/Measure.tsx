import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, MAX_UPLOAD_MB } from '../api';
import BigAlert from '../BigAlert';
import { PRIORITY_LABEL } from '../board/common';
import { useAuth } from '../auth';
import { ErrorBox, Modal } from '../ui';
import { fmtSize } from '../tickets/attachments';
import SheetEditor from './SheetEditor';
import { clearDraft, loadDraft, saveDraft } from './draft';
import { onReading } from './laser';
import LaserBar from './LaserBar';
import { exportSheet, fmtMm, measuresOf, newCroqui, photoToSheet, Sheet, uid } from './sheet';

type Draft = { envs: string[]; env: string; sheets: Sheet[] };
type Options = { designers: { id: string; name: string; column: string | null }[]; sellers: { id: string; name: string }[]; meMemberId: string | null; hasColumn: boolean };
type ClientHit = { id: string; name: string; phone: string | null; city: string | null };
type CardHit = { id: string; number: number; title: string; column: string; same: boolean };
type Saved = { cardId: string; number?: number; title: string; column: string; designer: string | null; existing?: boolean };
const DRAFT_KEY = 'atual';
const ENV_SUGGESTIONS = ['Cozinha', 'Lavanderia', 'Banheiro', 'Suíte', 'Quarto', 'Closet', 'Sala', 'Home theater', 'Escritório', 'Área gourmet'];

function Thumb({ s }: { s: Sheet }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (s.kind === 'arquivo') return;
    let url: string | null = null;
    let alive = true;
    exportSheet(s).then((b) => {
      if (!alive) return;
      url = URL.createObjectURL(b);
      setSrc(url);
    }).catch(() => undefined);
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [s]);
  if (s.kind === 'arquivo') return <span className="doc-ico">{s.mime?.startsWith('video/') ? '🎬' : '📎'}</span>;
  return src ? <img src={src} alt="" /> : <span className="muted small">…</span>;
}

/** Medição: ambientes, croquis e fotos com cotas; ao salvar entra no cartão do projeto (ou cria um, se ainda não existir). */
export default function Measure() {
  const { me } = useAuth();
  const [d, setD] = useState<Draft>({ envs: [], env: '', sheets: [] });
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [last, setLast] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<Saved | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    loadDraft<Draft>(DRAFT_KEY).then((r) => { if (r?.sheets) setD(r); setLoaded(true); });
  }, []);
  useEffect(() => { if (loaded) void saveDraft(DRAFT_KEY, d); }, [d, loaded]);
  const [pending, setPending] = useState<number | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  // Medida feita com a lista aberta: espera a próxima cota.
  useEffect(() => onReading((mm) => { setLast(mm); if (!editingRef.current) setPending(mm); }), []);

  const sheets = d.sheets.filter((s) => s.env === d.env);
  const cur = d.sheets.find((s) => s.id === editing) ?? null;
  const countIn = (env: string) => d.sheets.filter((s) => s.env === env).length;
  const allCotas = useMemo(() => d.sheets.flatMap((s) => measuresOf(s).map((m) => ({ s, m }))), [d.sheets]);
  const missing = allCotas.filter((c) => c.m.mm == null).length;

  const update = (sh: Sheet) => setD((x) => ({ ...x, sheets: x.sheets.map((s) => (s.id === sh.id ? sh : s)) }));
  const addEnv = (name: string) => {
    const n = name.trim().slice(0, 40);
    if (!n) return;
    setD((x) => (x.envs.some((e) => e.toLowerCase() === n.toLowerCase()) ? { ...x, env: x.envs.find((e) => e.toLowerCase() === n.toLowerCase())! } : { ...x, envs: [...x.envs, n], env: n }));
  };
  const removeEnv = (env: string) => {
    if (countIn(env) && !window.confirm(`Apagar o ambiente "${env}" com ${countIn(env)} folha(s)?`)) return;
    setD((x) => { const envs = x.envs.filter((e) => e !== env); return { envs, env: x.env === env ? envs[0] ?? '' : x.env, sheets: x.sheets.filter((s) => s.env !== env) }; });
  };
  const needEnv = () => {
    if (d.env) return true;
    setErr('Escolha ou crie o ambiente primeiro (Cozinha, Lavanderia…).');
    return false;
  };
  const addCroqui = () => {
    if (!needEnv()) return;
    const s = newCroqui(d.env, sheets.filter((x) => x.kind === 'croqui').length + 1);
    setD((x) => ({ ...x, sheets: [...x.sheets, s] }));
    setEditing(s.id);
  };
  const addPhotos = async (list: FileList | null) => {
    if (!list?.length || !needEnv()) return;
    setErr(null);
    let n = sheets.filter((x) => x.kind === 'foto').length;
    const out: Sheet[] = [];
    for (const f of [...list]) {
      try {
        out.push(await photoToSheet(f, d.env, ++n));
      } catch {
        setErr(`Não consegui abrir a foto ${f.name}.`);
      }
    }
    setD((x) => ({ ...x, sheets: [...x.sheets, ...out] }));
    if (out.length === 1) setEditing(out[0].id);
  };
  const addFiles = (list: FileList | null) => {
    if (!list?.length || !needEnv()) return;
    const big = [...list].filter((f) => f.size > MAX_UPLOAD_MB * 1024 * 1024);
    if (big.length) setErr(`Arquivo acima de ${MAX_UPLOAD_MB} MB: ${big.map((f) => f.name).join(', ')}`);
    const out: Sheet[] = [...list].filter((f) => !big.includes(f)).map((f) => ({ id: uid(), env: d.env, kind: 'arquivo', name: f.name, w: 0, h: 0, blob: f, mime: f.type || 'application/octet-stream', anns: [] }));
    setD((x) => ({ ...x, sheets: [...x.sheets, ...out] }));
  };
  const reset = async () => {
    if (!window.confirm('Começar uma medição nova? Esta será apagada do aparelho.')) return;
    await clearDraft(DRAFT_KEY);
    setD({ envs: [], env: '', sheets: [] });
    setDone(null);
  };

  if (cur) return <SheetEditor sheet={cur} onChange={update} onClose={() => setEditing(null)} initialPending={pending} onPendingUsed={() => setPending(null)} last={last} />;

  if (done) {
    return (
      <div className="ms-page">
        <div className="panel ms-done">
          <h1>✅ Medição salva</h1>
          {done.existing
            ? <p>As medidas entraram no cartão que já existia: <b>#{done.number} {done.title}</b>, em <b>{done.column}</b>{done.designer && <>, com {done.designer}</>}.</p>
            : <p>O cartão <b>{done.title}</b> foi criado em <b>{done.column}</b>, com {done.designer}.</p>}
          <div className="row" style={{ gap: 8 }}>
            <Link className="button primary" to={`/quadro?cartao=${done.cardId}`}>Abrir o cartão</Link>
            <button onClick={() => { setDone(null); setD({ envs: [], env: '', sheets: [] }); }}>Nova medição</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ms-page">
      <div className="page-head">
        <div>
          <h1>📏 Medição</h1>
          <p className="muted">Crie os ambientes, faça o croqui ou tire fotos e puxe as cotas. A medida da trena entra direto na cota. Fica salvo no aparelho até você salvar.</p>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {d.sheets.length > 0 && <button onClick={reset}>Nova medição</button>}
          <button className="primary" disabled={!d.sheets.length} onClick={() => setSaving(true)}>Salvar e enviar ao projetista</button>
        </div>
      </div>
      <ErrorBox error={err} />
      <LaserBar last={last} />

      <div className="panel">
        <h3 style={{ marginTop: 0 }}>Ambientes</h3>
        <div className="ms-envs">
          {d.envs.map((e) => (
            <span key={e} className={`ms-env${e === d.env ? ' on' : ''}`}>
              <button onClick={() => setD((x) => ({ ...x, env: e }))}>{e} <span className="muted small">{countIn(e)}</span></button>
              <button className="lbl-x" onClick={() => removeEnv(e)} aria-label={`Tirar ${e}`}>×</button>
            </span>
          ))}
          <form onSubmit={(e) => { e.preventDefault(); const i = (e.currentTarget.elements.namedItem('env') as HTMLInputElement); addEnv(i.value); i.value = ''; }} className="row" style={{ gap: 4 }}>
            <input name="env" placeholder="Novo ambiente" list="ms-env-list" style={{ width: 160 }} />
            <datalist id="ms-env-list">{ENV_SUGGESTIONS.map((x) => <option key={x} value={x} />)}</datalist>
            <button type="submit">+ Ambiente</button>
          </form>
        </div>
        {!d.envs.length && <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}>{ENV_SUGGESTIONS.slice(0, 6).map((x) => <button key={x} className="small-btn" onClick={() => addEnv(x)}>+ {x}</button>)}</div>}
      </div>

      {d.env && (
        <div className="panel">
          <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}>{d.env}</h3>
            <button onClick={addCroqui}>✏️ Croqui</button>
            <button onClick={() => photoRef.current?.click()}>📷 Foto</button>
            <button onClick={() => fileRef.current?.click()}>📎 Vídeo / arquivo</button>
            <input ref={photoRef} type="file" accept="image/*" multiple hidden onChange={(e) => { addPhotos(e.target.files); e.target.value = ''; }} />
            <input ref={fileRef} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          </div>
          <div className="docs-grid" style={{ marginTop: 10 }}>
            {sheets.map((s) => {
              const cotas = measuresOf(s);
              return (
                <div key={s.id} className="docs-file">
                  <button className="docs-thumb" onClick={() => s.kind !== 'arquivo' && setEditing(s.id)}><Thumb s={s} /></button>
                  <div className="docs-name">{s.name}</div>
                  <div className="muted small">{s.kind === 'arquivo' ? fmtSize(s.blob?.size ?? 0) : `${cotas.length} medida(s)`}</div>
                  <div className="row" style={{ gap: 8 }}>
                    {s.kind !== 'arquivo' && <button className="link small" onClick={() => setEditing(s.id)}>abrir</button>}
                    <button className="link small err-text" onClick={() => window.confirm(`Apagar "${s.name}"?`) && setD((x) => ({ ...x, sheets: x.sheets.filter((y) => y.id !== s.id) }))}>apagar</button>
                  </div>
                </div>
              );
            })}
            {!sheets.length && <p className="muted small">Nada neste ambiente ainda.</p>}
          </div>
        </div>
      )}

      {allCotas.length > 0 && (
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>Medidas <span className="muted small">{allCotas.length}{missing ? ` · ${missing} sem medida` : ''}</span></h3>
          {d.envs.filter((e) => allCotas.some((c) => c.s.env === e)).map((e) => (
            <p key={e} style={{ margin: '4px 0' }}><b>{e}:</b> {allCotas.filter((c) => c.s.env === e).map((c) => <span key={`${c.m.annId}-${c.m.seg}`} className={c.m.mm == null ? 'err-text' : ''}>{c.m.label}: {fmtMm(c.m.mm)}{c.m.mm != null ? ' mm' : ''}; </span>)}</p>
          ))}
        </div>
      )}

      {saving && <SaveModal draft={d} meName={me?.name ?? ''} onClose={() => setSaving(false)} onSaved={async (r) => { setSaving(false); await clearDraft(DRAFT_KEY); setDone(r); }} />}
    </div>
  );
}

/** Dados obrigatórios: cliente, ambientes, materiais e projetista. Valor que o cliente quer investir é opcional. */
function SaveModal({ draft, onClose, onSaved }: { draft: Draft; meName: string; onClose: () => void; onSaved: (r: Saved) => void }) {
  const [opt, setOpt] = useState<Options | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<ClientHit[]>([]);
  const [client, setClient] = useState<ClientHit | null>(null);
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [envs, setEnvs] = useState(draft.envs.filter((e) => draft.sheets.some((s) => s.env === e)).join(', '));
  const [materials, setMaterials] = useState('');
  const [budget, setBudget] = useState('');
  const [sellerId, setSellerId] = useState('');
  const [designerId, setDesignerId] = useState('');
  const [notes, setNotes] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState('');
  const [alert, setAlert] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api.get<Options>('/medicao/opcoes').then((o) => { setOpt(o); if (o.meMemberId && o.sellers.some((s) => s.id === o.meMemberId)) setSellerId(o.meMemberId); }).catch((e) => setErr(e.message));
  }, []);
  useEffect(() => {
    if (client || q.trim().length < 2) return setHits([]);
    const t = setTimeout(() => api.get<ClientHit[]>(`/medicao/clientes?q=${encodeURIComponent(q.trim())}`).then(setHits).catch(() => undefined), 250);
    return () => clearTimeout(t);
  }, [q, client]);

  // Cartões que este cliente já tem: as medidas entram no do mesmo projeto, para não repetir cartão.
  const [cards, setCards] = useState<CardHit[]>([]);
  const [pick, setPick] = useState('');
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    const nome = q.trim();
    if (!client && nome.length < 2) { setCards([]); setChecking(false); return; }
    let live = true;
    setChecking(true);
    const t = setTimeout(() => {
      const p = new URLSearchParams({ ambientes: envs, ...(client ? { cliente: client.id } : { nome }) });
      api.get<CardHit[]>(`/medicao/cartoes?${p}`).then((r) => { if (live) setCards(r); }).catch((e) => { if (live) setErr(e.message); }).finally(() => { if (live) setChecking(false); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [client, q, envs]);
  const same = cards.filter((c) => c.same);
  // Mesmo projeto: já vem marcado e não dá para criar outro. Sem igual: a pessoa escolhe.
  const chosen = cards.some((c) => c.id === pick) ? pick : pick === 'novo' && !same.length ? 'novo' : same[0]?.id ?? '';
  const target = cards.find((c) => c.id === chosen) ?? null;

  const MATS = ['MDF Branco', 'MDF Amadeirado', 'MDF Cinza', 'Laca', 'Vidro', 'Espelho', 'Granito/Pedra'];
  const toggleMat = (m: string) => {
    const l = materials.split(',').map((x) => x.trim()).filter(Boolean);
    setMaterials((l.includes(m) ? l.filter((x) => x !== m) : [...l, m]).join(', '));
  };
  const name = client?.name ?? q.trim();
  const missing = (target ? [!envs.trim() && 'Ambiente'] : [
    !name && 'Cliente', cards.length > 0 && !chosen && 'De qual projeto são as medidas', !envs.trim() && 'Ambiente', !materials.trim() && 'Materiais', !sellerId && 'Vendedor',
    !dueDate && 'Data de entrega', !priority && 'Prioridade', !designerId && 'Projetista',
  ]).filter(Boolean) as string[];

  async function save() {
    setErr(null);
    if (missing.length) return setAlert(missing);
    setBusy(true);
    try {
      const form = new FormData();
      for (const s of draft.sheets) {
        if (s.kind === 'arquivo' && s.blob) form.append('files', s.blob, s.name);
        else form.append('files', await exportSheet(s), `${s.env} - ${s.name}.jpg`);
      }
      const measures = draft.sheets.flatMap((s) => measuresOf(s).filter((m) => m.mm != null).map((m) => ({ env: s.env, label: m.label || s.name, mm: m.mm })));
      form.append('dados', JSON.stringify({
        clientId: client?.id ?? null, clientName: name, phone: client ? undefined : phone, city: client ? undefined : city,
        environments: envs.split(/[,;]/).map((x) => x.trim()).filter(Boolean), materials, budget, sellerId: sellerId || null, designerId, dueDate, priority, notes, measures,
        cardId: target?.id ?? null, newCard: chosen === 'novo',
      }));
      onSaved(await api.upload('/medicao', form));
    } catch (e) {
      const miss = (e as ApiError).data?.missing;
      if (Array.isArray(miss) && miss.length) setAlert(miss);
      else setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Salvar medição" onClose={onClose} wide actions={<><button onClick={onClose}>← Voltar</button><button className="primary" disabled={busy || checking} onClick={save}>{busy ? 'Enviando…' : target ? `Salvar no cartão #${target.number}` : 'Salvar e criar cartão'}</button></>}>
      <ErrorBox error={err} />
      {opt && !opt.hasColumn && <div className="alert err">Não existe a lista "Projeto de venda" no Quadro de projetos. Crie a coluna antes de salvar.</div>}
      <div className="form-grid two">
        <label className="f span2">Cliente *
          {client ? (
            <div className="row" style={{ gap: 8, alignItems: 'center' }}><b>{client.name}</b><span className="muted small">{client.phone ?? ''} {client.city ?? ''}</span><button className="link small" onClick={() => { setClient(null); setQ(''); }}>trocar</button></div>
          ) : (
            <>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome do cliente (procura no cadastro)" autoFocus />
              {hits.length > 0 && <div className="ms-hits">{hits.map((h) => <button key={h.id} type="button" onClick={() => setClient(h)}>{h.name} <span className="muted small">{h.phone ?? ''} {h.city ?? ''}</span></button>)}</div>}
            </>
          )}
        </label>
        {!client && <label className="f">WhatsApp<input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(38) 99999-1234" inputMode="tel" /></label>}
        {!client && <label className="f">Cidade<input value={city} onChange={(e) => setCity(e.target.value)} /></label>}
        <label className="f span2">Ambientes *<input value={envs} onChange={(e) => setEnvs(e.target.value)} placeholder="Cozinha, Lavanderia" /></label>
        {cards.length > 0 && (
          <div className="f span2">{same.length ? 'Este projeto já tem cartão. As medidas vão para ele:' : 'Este cliente já tem projeto no quadro. As medidas são de qual? *'}
            <div className="ms-cards">
              {(same.length ? same : cards).map((c) => (
                <button key={c.id} type="button" className={chosen === c.id ? 'on' : ''} aria-pressed={chosen === c.id} onClick={() => setPick(c.id)}><b>{chosen === c.id ? '✓ ' : ''}#{c.number} {c.title}</b><span className="muted small">em {c.column}</span></button>
              ))}
              {!same.length && <button type="button" className={chosen === 'novo' ? 'on' : ''} aria-pressed={chosen === 'novo'} onClick={() => setPick('novo')}><b>{chosen === 'novo' ? '✓ ' : '+ '}É um projeto novo</b><span className="muted small">cria outro cartão</span></button>}
            </div>
            {same.length > 0 && <span className="muted small">É outro projeto? Mude o nome do ambiente (ex.: Cozinha 2).</span>}
          </div>
        )}
        <label className="f span2">Materiais{target ? '' : ' *'}
          <input value={materials} onChange={(e) => setMaterials(e.target.value)} placeholder="MDF Branco, Amadeirado Freijó…" />
          <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginTop: 4 }}>{MATS.map((m) => <button key={m} type="button" className={`small-btn${materials.split(',').map((x) => x.trim()).includes(m) ? ' primary' : ''}`} onClick={() => toggleMat(m)}>{m}</button>)}</div>
        </label>
        <label className="f">Quanto o cliente quer investir (R$)<input value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="opcional" inputMode="decimal" /></label>
        {!target && <><label className="f">Data de entrega *<input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></label>
        <label className="f">Prioridade *
          <select value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">Escolha…</option>
            {(Object.keys(PRIORITY_LABEL) as (keyof typeof PRIORITY_LABEL)[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </select>
        </label>
        <label className="f">Vendedor *
          <select value={sellerId} onChange={(e) => setSellerId(e.target.value)}>
            <option value="">—</option>
            {opt?.sellers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <div className="f span2">Projetista * <span className="muted small">(o cartão vai para a lista dele)</span>
          <div className="ms-designers">
            {opt?.designers.map((p) => (
              <button key={p.id} type="button" className={designerId === p.id ? 'on' : ''} onClick={() => setDesignerId(p.id)}>
                <b>{p.name}</b><span className="muted small">{p.column ?? 'sem lista'}</span>
              </button>
            ))}
            {opt && !opt.designers.length && <span className="muted small">Ninguém marcado como projetista em Colunas e equipe.</span>}
          </div>
        </div></>}
        <label className="f span2">Observações<textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Prazo que o cliente quer, estilo, eletros…" /></label>
      </div>
      <p className="muted small">{draft.sheets.length} arquivo(s) vão para o cartão e para Documentos dos projetos.</p>
      {alert && <BigAlert title="A medição não foi salva!" items={alert} onClose={() => setAlert(null)} />}
    </Modal>
  );
}
