import { useEffect, useRef, useState } from 'react';
import './portal.css';

type Step = { key: string; label: string; state: 'done' | 'doing' | 'todo' | 'skip'; detail: string; at: string | null };
type Doc = { id: string; title: string; kind: string; needsSignature: boolean; createdAt: string; signedAt: string | null; signerName: string | null; sha256: string };
type Data = {
  company: { name: string; phone: string; email: string; instagram: string; city: string; logo: string | null; color: string | null };
  project: { number: number; title: string; clientName: string | null; environments: string[]; dueDate: string | null; done: boolean; seller: { name: string; phone: string | null } | null; production: { overall: number; current: string } | null };
  timeline: Step[];
  schedule: { kind: string; status: string; date: string; endDate: string | null; time: string | null; doneAt: string | null }[];
  photos: { id: string; kind: string; date: string | null }[];
  documents: Doc[];
  service: { types: { key: string; label: string }[]; cases: { number: number; type: string; title: string; status: string; open: boolean; createdAt: string; visit: { date: string | null; time: string | null } | null }[] };
  payments: { description: string; amount: number; date: string | null; paid: boolean }[] | null;
};

const day = (s: string | null | undefined) => (s ? new Date(s.length === 10 ? `${s}T12:00:00Z` : s).toLocaleDateString('pt-BR', { timeZone: s.length === 10 ? 'UTC' : undefined }) : '');
const dayLong = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('pt-BR', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: 'long' });
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const wa = (phone: string | null | undefined, text: string) => {
  const d = (phone ?? '').replace(/\D/g, '');
  if (d.length < 10) return null;
  return `https://wa.me/${d.length <= 11 ? `55${d}` : d}?text=${encodeURIComponent(text)}`;
};
const STATUS: Record<string, string> = { AGENDADO: 'Agendado', EM_ANDAMENTO: 'Acontecendo agora', CONCLUIDO: 'Feito', PENDENCIA: 'Com pendência' };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(Array.isArray(body.message) ? body.message.join(' ') : body.message || `Erro ${r.status}`);
  return body as T;
}

/** Portal do cliente: página aberta pelo link do WhatsApp, sem login, pensada para o celular. */
export default function Portal() {
  const token = location.pathname.split('/')[2] ?? '';
  const base = `/api/portal/p/${encodeURIComponent(token)}`;
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sign, setSign] = useState<Doc | null>(null);
  const [photo, setPhoto] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const load = () => call<Data>(base).then(setData).catch((e) => setError((e as Error).message));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (data) document.title = `${data.project.title} · ${data.company.name}`; }, [data]);
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(null), 4000); };

  if (error) return <div className="pt"><div className="pt-card pt-center"><h2>Não foi possível abrir</h2><p>{error}</p><p className="pt-muted">Peça um novo link para a empresa.</p></div></div>;
  if (!data) return <div className="pt"><div className="pt-card pt-center"><p className="pt-muted">Carregando…</p></div></div>;
  const { company: co, project: p } = data;
  const first = (p.clientName ?? '').split(' ')[0];
  const contact = wa(p.seller?.phone || co.phone, `Olá! Sou ${p.clientName ?? 'cliente'}, do projeto "${p.title}".`);
  const pending = data.documents.filter((d) => d.needsSignature && !d.signedAt);
  const next = data.schedule.filter((s) => s.status !== 'CONCLUIDO' && s.date >= new Date().toISOString().slice(0, 10));

  return (
    <div className="pt" style={co.color ? ({ '--pt-accent': co.color } as React.CSSProperties) : undefined}>
      <header className="pt-head">
        {co.logo ? <img src={co.logo} alt={co.name} className="pt-logo" /> : <strong className="pt-brand">{co.name}</strong>}
      </header>

      <section className="pt-card pt-hero">
        <p className="pt-muted">{first ? `Olá, ${first}!` : 'Olá!'} Acompanhe aqui o seu projeto.</p>
        <h1>{p.title}</h1>
        {!!p.environments.length && <p className="pt-muted">{p.environments.join(' · ')}</p>}
        {p.done ? <p className="pt-badge ok">Projeto concluído 🎉</p> : p.dueDate && <p className="pt-badge">Entrega prevista: {day(p.dueDate)}</p>}
        {p.production && !p.done && (
          <div className="pt-prog">
            <div className="pt-prog-bar"><span style={{ width: `${Math.min(100, Math.max(0, p.production.overall))}%` }} /></div>
            <span className="pt-muted">Fabricação {p.production.overall}% · {p.production.current}</span>
          </div>
        )}
      </section>

      {!!pending.length && (
        <section className="pt-card pt-alert">
          <h2>✍️ Falta a sua assinatura</h2>
          {pending.map((d) => (
            <div key={d.id} className="pt-row">
              <span>{d.title}</span>
              <button className="pt-btn primary" onClick={() => setSign(d)}>Ler e assinar</button>
            </div>
          ))}
        </section>
      )}

      {!!data.timeline.length && (
        <section className="pt-card">
          <h2>Etapas</h2>
          <ol className="pt-steps">
            {data.timeline.filter((s) => s.state !== 'skip').map((s) => (
              <li key={s.key} className={`pt-step ${s.state}`}>
                <span className="pt-dot">{s.state === 'done' ? '✓' : ''}</span>
                <div><strong>{s.label}</strong>{s.detail && <div className="pt-muted">{s.detail}</div>}</div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {!!next.length && (
        <section className="pt-card">
          <h2>Próximas visitas</h2>
          {next.map((s, i) => (
            <div key={i} className="pt-row">
              <div><strong>{s.kind}</strong><div className="pt-muted">{dayLong(s.date)}{s.endDate && s.endDate !== s.date ? ` até ${day(s.endDate)}` : ''}{s.time ? ` · ${s.time}` : ''}</div></div>
              <span className="pt-badge">{STATUS[s.status] ?? s.status}</span>
            </div>
          ))}
        </section>
      )}

      {!!data.photos.length && (
        <section className="pt-card">
          <h2>Fotos da montagem</h2>
          <div className="pt-photos">
            {data.photos.map((f, i) => <button key={f.id} onClick={() => setPhoto(i)}><img src={`${base}/fotos/${f.id}`} alt={`${f.kind} ${day(f.date)}`} loading="lazy" /></button>)}
          </div>
        </section>
      )}

      {!!data.documents.length && (
        <section className="pt-card">
          <h2>Documentos</h2>
          {data.documents.map((d) => (
            <div key={d.id} className="pt-row">
              <div><strong>{d.title}</strong><div className="pt-muted">{d.signedAt ? `Assinado por ${d.signerName} em ${day(d.signedAt)}` : d.needsSignature ? 'Aguardando a sua assinatura' : `Enviado em ${day(d.createdAt)}`}</div></div>
              {d.needsSignature && !d.signedAt ? <button className="pt-btn primary" onClick={() => setSign(d)}>Assinar</button> : <a className="pt-btn" href={`${base}/documentos/${d.id}`} target="_blank" rel="noopener noreferrer">Abrir</a>}
            </div>
          ))}
        </section>
      )}

      {data.payments && !!data.payments.length && (
        <section className="pt-card">
          <h2>Pagamentos</h2>
          {data.payments.map((x, i) => (
            <div key={i} className="pt-row">
              <div><strong>{x.description}</strong><div className="pt-muted">{day(x.date)}</div></div>
              <div className="pt-right"><strong>{brl(x.amount)}</strong><div className={x.paid ? 'pt-ok' : 'pt-muted'}>{x.paid ? 'Pago' : 'A pagar'}</div></div>
            </div>
          ))}
        </section>
      )}

      <ServiceBox base={base} data={data} onDone={(n) => { say(`Chamado nº ${n} aberto. A empresa vai entrar em contato.`); load(); }} />

      <footer className="pt-foot">
        {contact && <a className="pt-btn wa" href={contact} target="_blank" rel="noopener noreferrer">Falar no WhatsApp{p.seller ? ` com ${p.seller.name.split(' ')[0]}` : ''}</a>}
        <p className="pt-muted">{co.name}{co.city ? ` · ${co.city}` : ''}{co.instagram ? ` · ${co.instagram}` : ''}</p>
      </footer>

      {sign && <SignModal base={base} doc={sign} onClose={() => setSign(null)} onSigned={() => { setSign(null); say('Assinatura registrada. Obrigado!'); load(); }} />}
      {photo !== null && (
        <div className="pt-viewer" onClick={() => setPhoto(null)}>
          <img src={`${base}/fotos/${data.photos[photo].id}`} alt="" />
          <div className="pt-viewer-bar" onClick={(e) => e.stopPropagation()}>
            <button className="pt-btn" disabled={photo === 0} onClick={() => setPhoto(photo - 1)}>‹</button>
            <span>{photo + 1} de {data.photos.length}</span>
            <button className="pt-btn" disabled={photo === data.photos.length - 1} onClick={() => setPhoto(photo + 1)}>›</button>
            <button className="pt-btn" onClick={() => setPhoto(null)}>✕ Fechar</button>
          </div>
        </div>
      )}
      {toast && <div className="pt-toast">{toast}</div>}
    </div>
  );
}

function ServiceBox({ base, data, onDone }: { base: string; data: Data; onDone: (n: number) => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ type: '', title: '', description: '', phone: '' });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function send() {
    setErr(null);
    setBusy(true);
    try {
      const fd = new FormData();
      Object.entries(f).forEach(([k, v]) => v && fd.append(k, v));
      files.forEach((x) => fd.append('files', x));
      const r = await call<{ number: number }>(`${base}/assistencia`, { method: 'POST', body: fd });
      setOpen(false);
      setF({ type: '', title: '', description: '', phone: '' });
      setFiles([]);
      onDone(r.number);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const cases = data.service.cases;
  return (
    <section className="pt-card">
      <h2>Assistência</h2>
      {cases.map((c) => (
        <div key={c.number} className="pt-row">
          <div><strong>#{c.number} {c.title}</strong><div className="pt-muted">{c.type} · aberto em {day(c.createdAt)}{c.visit?.date ? ` · visita ${day(c.visit.date)}${c.visit.time ? ` ${c.visit.time}` : ''}` : ''}</div></div>
          <span className={`pt-badge${c.open ? '' : ' ok'}`}>{c.status}</span>
        </div>
      ))}
      {!open ? (
        <button className="pt-btn wide" onClick={() => setOpen(true)}>Precisa de algum ajuste? Abrir assistência</button>
      ) : (
        <div className="pt-form">
          <label>O que aconteceu?
            <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              <option value="">Escolha…</option>
              {data.service.types.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </label>
          <label>Resumo<input value={f.title} maxLength={160} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: porta do armário da cozinha desalinhada" /></label>
          <label>Detalhes (opcional)<textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
          <label>Telefone para contato (opcional)<input value={f.phone} inputMode="tel" onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
          <label>Fotos ou vídeos (até 5)
            <input type="file" accept="image/*,video/*" multiple onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 5))} />
          </label>
          {err && <p className="pt-err">{err}</p>}
          <div className="pt-row">
            <button className="pt-btn" onClick={() => setOpen(false)}>✕ Cancelar</button>
            <button className="pt-btn primary" disabled={busy || !f.type || !f.title.trim()} onClick={send}>{busy ? 'Enviando…' : 'Enviar'}</button>
          </div>
        </div>
      )}
    </section>
  );
}

function SignModal({ base, doc, onClose, onSigned }: { base: string; doc: Doc; onClose: () => void; onSigned: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [drawn, setDrawn] = useState(false);
  const [opened, setOpened] = useState(false);
  const [f, setF] = useState({ name: '', doc: '', accept: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const c = canvas.current!;
    const r = c.getBoundingClientRect();
    c.width = r.width * 2;
    c.height = r.height * 2;
    const g = c.getContext('2d')!;
    g.scale(2, 2);
    g.lineWidth = 2.4;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = '#0f172a';
  }, []);
  const pos = (e: React.PointerEvent) => { const r = canvas.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const down = (e: React.PointerEvent) => { drawing.current = true; canvas.current!.setPointerCapture(e.pointerId); const g = canvas.current!.getContext('2d')!; const [x, y] = pos(e); g.beginPath(); g.moveTo(x, y); };
  const move = (e: React.PointerEvent) => { if (!drawing.current) return; const g = canvas.current!.getContext('2d')!; const [x, y] = pos(e); g.lineTo(x, y); g.stroke(); setDrawn(true); };
  const up = () => { drawing.current = false; };
  const clear = () => { const c = canvas.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setDrawn(false); };

  async function send() {
    setErr(null);
    setBusy(true);
    try {
      await call(`${base}/documentos/${doc.id}/assinar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...f, signature: canvas.current!.toDataURL('image/png'), sha256: doc.sha256 }),
      });
      onSigned();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pt-modal">
      <div className="pt-modal-box">
        <h2>Assinar: {doc.title}</h2>
        <p>1. Leia o documento inteiro.</p>
        <a className="pt-btn wide" href={`${base}/documentos/${doc.id}`} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)}>📄 Abrir o documento (PDF)</a>
        <p>2. Preencha e assine com o dedo no quadro.</p>
        <div className="pt-form">
          <label>Nome completo<input value={f.name} autoComplete="name" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label>CPF (ou CNPJ)<input value={f.doc} inputMode="numeric" onChange={(e) => setF({ ...f, doc: e.target.value })} /></label>
        </div>
        <div className="pt-sign">
          <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} />
          <span className="pt-sign-line">Assine aqui</span>
          {drawn && <button className="pt-btn small" onClick={clear}>Limpar</button>}
        </div>
        <label className="pt-check"><input type="checkbox" checked={f.accept} onChange={(e) => setF({ ...f, accept: e.target.checked })} /> Li o documento e concordo com tudo o que está nele.</label>
        {!opened && <p className="pt-muted">Abra o documento antes de assinar.</p>}
        {err && <p className="pt-err">{err}</p>}
        <div className="pt-row">
          <button className="pt-btn" onClick={onClose}>← Voltar</button>
          <button className="pt-btn primary" disabled={busy || !opened || !drawn || !f.accept || !f.name.trim() || !f.doc.trim()} onClick={send}>{busy ? 'Enviando…' : 'Assinar'}</button>
        </div>
        <p className="pt-muted small">Ficam registrados a data, a hora, o endereço de internet e o aparelho, junto com o código do documento.</p>
      </div>
    </div>
  );
}
