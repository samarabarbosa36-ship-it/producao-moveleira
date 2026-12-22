import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, getCompany } from '../api';
import { useAuth } from '../auth';
import { useLoad, useSearchAsYouType } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { ClientSearch } from './common';

type Msg = { id: string; direction: 'OUT' | 'IN'; text: string; via: string; userId: string | null; authorName: string | null; at: string };
type Thread = { client: { id: string; name: string; phone: string | null; number: number; seller: { name: string } | null }; messages: Msg[] };
type Row = { client: { id: string; name: string; phone: string | null; number: number }; count: number; last: { text: string; direction: string; at: string } | null };
type Quick = { t: string; b: string };

const hhmm = (s: string) => new Date(s).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dayLabel = (s: string) => {
  const d = new Date(s);
  const t = new Date();
  const y = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return 'Hoje';
  if (d.toDateString() === y.toDateString()) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
};
const when = (s: string) => (new Date(s).toDateString() === new Date().toDateString() ? hhmm(s) : new Date(s).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }));
export const waUrl = (phone: string | null, text: string) => {
  const d = (phone ?? '').replace(/\D/g, '');
  if (d.length < 10) return null;
  return `https://wa.me/${d.length <= 11 ? `55${d}` : d}?text=${encodeURIComponent(text)}`;
};

/** Conversa com um cliente, no jeito do WhatsApp: o que é enviado abre no WhatsApp; a resposta do cliente é colada. */
export function ClientChat({ clientId, height = 420 }: { clientId: string; height?: number }) {
  const { me, can } = useAuth();
  const manage = can('crm.manage');
  const { data, error, reload } = useLoad<Thread>(() => api.get(`/crm/conversas/${clientId}`), [clientId]);
  const quick = useLoad<Quick[]>(() => api.get('/crm/conversas/respostas-rapidas'), []);
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'OUT' | 'IN'>('OUT');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editQuick, setEditQuick] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [data?.messages.length]);

  const fill = (b: string) => b
    .replace(/\{NOME\}/g, (data?.client.name ?? '').split(' ')[0])
    .replace(/\{EU\}/g, (me?.name ?? '').split(' ')[0])
    .replace(/\{EMPRESA\}/g, getCompany()?.name ?? '');

  async function send(whatsapp: boolean) {
    const t = text.trim();
    if (!t || !data) return;
    setErr(null);
    // Abre o WhatsApp no clique (o navegador só deixa abrir janela no clique), depois grava.
    const url = whatsapp ? waUrl(data.client.phone, t) : null;
    if (whatsapp && !url) { setErr('Cliente sem WhatsApp cadastrado. Preencha o telefone no cadastro do cliente.'); return; }
    if (url) window.open(url, '_blank', 'noopener');
    setBusy(true);
    try {
      await api.post(`/crm/conversas/${clientId}`, { direction: mode, text: t, via: whatsapp ? 'WHATSAPP_LINK' : 'MANUAL' });
      setText('');
      reload();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(m: Msg) {
    if (!window.confirm('Apagar esta mensagem da conversa? (No WhatsApp ela continua.)')) return;
    try { await api.del(`/crm/conversas/${clientId}/${m.id}`); reload(); } catch (x) { setErr((x as Error).message); }
  }

  const list = data?.messages ?? [];
  return (
    <div>
      <ErrorBox error={error || err} />
      <div className="chat-box" ref={box} style={{ maxHeight: height, minHeight: Math.min(height, 260) }}>
        {data && !list.length && <div className="chat-empty">Nenhuma mensagem ainda.<br />Escreva aqui embaixo: ao enviar, abre o WhatsApp com o texto pronto e a conversa fica guardada no sistema.</div>}
        {list.map((m, i) => {
          const prev = list[i - 1];
          const showDay = !prev || new Date(prev.at).toDateString() !== new Date(m.at).toDateString();
          const side = m.direction === 'OUT' ? 'me' : 'other';
          const cont = !!prev && !showDay && prev.direction === m.direction && prev.authorName === m.authorName;
          return (
            <div key={m.id}>
              {showDay && <div className="chat-day"><span>{dayLabel(m.at)}</span></div>}
              <div className={`chat-row ${side}${cont ? ' cont' : ''}`}>
                <div className={`chat-bubble ${side}`} onDoubleClick={() => manage && (m.userId === me?.id || can('users.manage')) && remove(m)} title={manage ? 'Dois cliques para apagar' : undefined}>
                  {!cont && <div className="chat-who">{m.direction === 'OUT' ? m.authorName ?? 'Empresa' : data?.client.name}</div>}
                  <div className="chat-text">{m.text}</div>
                  <div className="chat-time">{m.direction === 'OUT' && m.via === 'WHATSAPP_LINK' && <span className="chat-tag">WhatsApp</span>}{m.direction === 'IN' && <span className="chat-tag">colada por {m.authorName?.split(' ')[0]}</span>}{hhmm(m.at)}</div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {manage && data && (
        <>
          <div className="row" style={{ gap: 6, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <div className="seg">
              <button className={mode === 'OUT' ? 'on' : ''} onClick={() => setMode('OUT')}>Mandar ao cliente</button>
              <button className={mode === 'IN' ? 'on' : ''} onClick={() => setMode('IN')}>Colar resposta do cliente</button>
            </div>
            {mode === 'OUT' && (quick.data ?? []).map((q) => <button key={q.t} className="small-btn" title={q.b} onClick={() => setText(fill(q.b))}>{q.t}</button>)}
            {mode === 'OUT' && <button className="link small" onClick={() => setEditQuick(true)}>editar respostas rápidas</button>}
          </div>
          <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(mode === 'OUT'); }}>
            <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={mode === 'OUT' ? 'Escreva a mensagem para o cliente…' : 'Cole aqui o que o cliente respondeu no WhatsApp…'}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(mode === 'OUT'); } }} />
            {mode === 'OUT' ? (
              <>
                <button type="submit" className="primary" disabled={busy || !text.trim()} title="Abre o WhatsApp com o texto e guarda aqui">Enviar pelo WhatsApp</button>
                <button type="button" disabled={busy || !text.trim()} onClick={() => send(false)} title="Só guarda (ex.: já mandou por outro meio)">Só registrar</button>
              </>
            ) : <button type="submit" className="primary" disabled={busy || !text.trim()}>Registrar resposta</button>}
          </form>
          <p className="muted small" style={{ marginTop: 4 }}>Enter envia, Shift+Enter pula linha. As respostas do cliente não entram sozinhas: cole aqui o que ele mandou no WhatsApp.</p>
        </>
      )}
      {editQuick && quick.data && <QuickModal list={quick.data} onClose={() => setEditQuick(false)} onDone={() => { setEditQuick(false); quick.reload(); }} />}
    </div>
  );
}

function QuickModal({ list, onClose, onDone }: { list: Quick[]; onClose: () => void; onDone: () => void }) {
  const [l, setL] = useState<Quick[]>(list.map((x) => ({ ...x })));
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setErr(null);
    try { await api.put('/crm/conversas/respostas-rapidas', { list: l }); onDone(); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <Modal title="Respostas rápidas" onClose={onClose} actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" onClick={save}>💾 Salvar</button></>}>
      <ErrorBox error={err} />
      <p className="muted small">Use {'{NOME}'} (primeiro nome do cliente), {'{EU}'} (seu nome) e {'{EMPRESA}'}.</p>
      {l.map((q, i) => (
        <div key={i} className="row" style={{ gap: 6, alignItems: 'flex-start', marginBottom: 6 }}>
          <input value={q.t} onChange={(e) => setL(l.map((x, j) => (j === i ? { ...x, t: e.target.value } : x)))} style={{ width: 150 }} placeholder="Nome do botão" />
          <textarea rows={2} value={q.b} onChange={(e) => setL(l.map((x, j) => (j === i ? { ...x, b: e.target.value } : x)))} style={{ flex: 1 }} />
          <button className="link danger-link" onClick={() => setL(l.filter((_, j) => j !== i))}>tirar</button>
        </div>
      ))}
      <button className="small-btn" onClick={() => setL([...l, { t: '', b: '' }])}>+ Resposta</button>
    </Modal>
  );
}

/** CRM › Conversas: lista de clientes à esquerda, conversa à direita (como o WhatsApp Web). */
export default function Conversations() {
  const [params, setParams] = useSearchParams();
  const sel = params.get('cliente');
  const [q, setQ] = useState('');
  const [busca, setBusca] = useState('');
  useSearchAsYouType(q, setBusca);
  const { data, error, loading, reload } = useLoad<Row[]>(() => api.get(`/crm/conversas?q=${encodeURIComponent(busca)}`), [busca]);
  const [picking, setPicking] = useState(false);
  const pick = (id: string | null) => setParams(id ? { cliente: id } : {});
  const current = data?.find((r) => r.client.id === sel)?.client;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Conversas com clientes</h1>
          <p className="muted">O que vocês mandam pelo WhatsApp fica guardado aqui, junto do cliente. Assim qualquer pessoa da equipe vê o histórico.</p>
        </div>
        <button className="primary" onClick={() => setPicking(true)}>Nova conversa</button>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      <div className="chat-split">
        <div className="panel chat-list">
          <input placeholder="Buscar cliente ou telefone" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', marginBottom: 8 }} />
          {(data ?? []).map((r) => (
            <button key={r.client.id} className={`chat-list-item${r.client.id === sel ? ' on' : ''}`} onClick={() => pick(r.client.id)}>
              <span className="chat-list-top"><strong>{r.client.name}</strong>{r.last && <span className="muted small">{when(r.last.at)}</span>}</span>
              {r.last && <span className="muted small chat-list-prev">{r.last.direction === 'OUT' ? '✓ ' : ''}{r.last.text}</span>}
            </button>
          ))}
          {data && !data.length && <p className="muted small">Nenhuma conversa ainda. Clique em "Nova conversa".</p>}
        </div>
        <div className="panel">
          {sel ? (
            <>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <h2 style={{ margin: 0 }}>{current?.name ?? 'Conversa'}</h2>
                <Link to={`/crm/clientes/${sel}`}>abrir o cliente ›</Link>
              </div>
              <ClientChat key={sel} clientId={sel} height={520} />
            </>
          ) : <p className="muted">Escolha uma conversa à esquerda ou comece uma nova.</p>}
        </div>
      </div>
      {picking && (
        <Modal title="Nova conversa: escolha o cliente" onClose={() => setPicking(false)}>
          <ClientSearch onPick={(c) => { setPicking(false); pick(c.id); reload(); }} />
        </Modal>
      )}
    </div>
  );
}
