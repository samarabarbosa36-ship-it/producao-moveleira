import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad, useSearchAsYouType } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { fmtDate } from '../board/common';
import { fmtPhone, waUrl } from '../crm/common';
import { AttachmentList, AttachmentPicker, Attachment } from '../tickets/attachments';
import { Ev, EventModal, KIND_ICON, mapsUrl, StatusBadge, today, useAgendaMeta, whenText } from '../agenda/common';
import { CaseRow, CaseStatus, daysSince, TYPE_ICON, useServiceMeta } from './common';

type Full = CaseRow & {
  project: { id: string; code: string; name: string } | null;
  notes: { id: string; type: string; text: string; author: string; createdAt: string }[];
  files: Attachment[];
  damages: { id: string; quantity: number; reason: string; status: string; piece: { externalId: string; name: string; lengthMm: number; widthMm: number; thicknessMm: number; materialRaw: string; moduleCode: string | null }; lot: { code: string }; replacementLot: { id: string; code: string; status: string } | null }[];
  assembledAt: string | null;
};

const months = (iso: string) => Math.floor(daysSince(iso) / 30.4);

/** Tela do chamado: o que o cliente relatou, fotos, visitas, peças pedidas à fábrica e o histórico. */
export default function ServiceDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const manage = can('service.manage');
  const meta = useServiceMeta();
  const ag = useAgendaMeta();
  const { data: c, setData, error, loading, reload } = useLoad<Full>(() => api.get(`/assistencia/${id}`), [id]);
  const [err, setErr] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState('');
  const [closing, setClosing] = useState<'RESOLVIDO' | 'CANCELADO' | null>(null);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [askPiece, setAskPiece] = useState(false);
  const [visit, setVisit] = useState<Ev | 'new' | null>(null);

  async function act(fn: () => Promise<Full>) {
    setErr(null);
    try { setData(await fn()); return true; } catch (x) { setErr((x as Error).message); return false; }
  }
  if (loading && !c) return <Loading show />;
  if (error || !c) return <ErrorBox error={error} />;
  const m = meta.data;
  const open = m?.open.includes(c.status);
  const upload = async () => {
    const form = new FormData();
    files.forEach((f) => form.append('files', f));
    if (await act(() => api.upload(`/assistencia/${c.id}/arquivos`, form))) setFiles([]);
  };
  const openVisit = async (eid: string) => setVisit(await api.get<Ev>(`/agenda/${eid}`));

  return (
    <div>
      <div className="page-head">
        <div>
          <p className="muted small" style={{ margin: 0 }}><Link to="/assistencia">Assistência</Link> › #{c.number}</p>
          <h1 style={{ marginBottom: 4 }}>{TYPE_ICON[c.type]} {c.title}</h1>
          <div className="row" style={{ gap: 6 }}>
            <CaseStatus s={c.status} meta={m} />
            <span className="badge">{m?.types[c.type]}</span>
            {c.priority === 'URGENTE' && <span className="badge err">Urgente</span>}
            {c.warranty && <span className="badge ok">Garantia</span>}
            <span className="muted small">aberto em {fmtDate(c.createdAt)} ({daysSince(c.createdAt)} dias){c.source ? ` · chegou por ${c.source}` : ''}</span>
          </div>
        </div>
        {manage && (
          <div className="row" style={{ gap: 8 }}>
            {open && <button className="primary" onClick={() => setClosing('RESOLVIDO')}>✓ Resolvido</button>}
            {open && <button onClick={() => setVisit('new')}>📅 Agendar visita</button>}
            {!open && <button onClick={() => act(() => api.post(`/assistencia/${c.id}/situacao`, { status: 'ABERTO' }))}>Reabrir</button>}
            <button onClick={() => setEditing(true)}>✏️ Editar</button>
            {open && <button className="danger" onClick={() => setClosing('CANCELADO')}>✕ Cancelar</button>}
          </div>
        )}
      </div>
      <ErrorBox error={err} />
      {c.status === 'RESOLVIDO' && c.resolution && <div className="alert ok"><b>Resolvido em {fmtDate(c.resolvedAt)}:</b> {c.resolution}</div>}

      <div className="sv-layout">
        <div>
          <div className="panel">
            <h2 style={{ marginTop: 0 }}>O que o cliente relatou</h2>
            <p style={{ whiteSpace: 'pre-wrap', marginTop: 0 }}>{c.description || <span className="muted">Sem detalhes.</span>}</p>
            <h3>Fotos e áudios</h3>
            <AttachmentList base={`/assistencia/${c.id}/arquivos`} items={c.files} canDelete={() => manage} onDeleted={reload} />
            <div style={{ marginTop: 10 }}>
              <AttachmentPicker files={files} setFiles={setFiles} />
              {files.length > 0 && <button className="primary" style={{ marginTop: 8 }} onClick={upload}>Enviar {files.length} arquivo(s)</button>}
            </div>
          </div>

          <div className="panel">
            <div className="spread"><h2 style={{ margin: 0 }}>Visitas</h2>{manage && open && <button className="small" onClick={() => setVisit('new')}>📅 Agendar visita</button>}</div>
            {c.events.length === 0 && <p className="muted small">Nenhuma visita agendada.</p>}
            {c.events.map((e) => (
              <div key={e.id} className="sv-line">
                <button className="link" onClick={() => openVisit(e.id)}>{KIND_ICON[e.kind]} {whenText(e)}</button>
                {ag.data && <StatusBadge status={e.status} statuses={ag.data.statuses} />}
              </div>
            ))}
          </div>

          <div className="panel">
            <div className="spread"><h2 style={{ margin: 0 }}>Peças para a fábrica</h2>{manage && open && c.projectId && <button className="small" onClick={() => setAskPiece(true)}>🧩 Pedir peça</button>}</div>
            {!c.projectId && <p className="muted small">O chamado não está ligado a um projeto da produção (nº do Dinabox no cartão), então não dá para escolher a peça pelo código. Peça pela tela de Avarias.</p>}
            {c.projectId && c.damages.length === 0 && <p className="muted small">Nenhuma peça pedida.</p>}
            {c.damages.map((d) => (
              <div key={d.id} className="sv-line">
                <span><b>{d.piece.externalId}</b> {d.piece.name} <span className="muted small">{Number(d.piece.lengthMm)}×{Number(d.piece.widthMm)}×{Number(d.piece.thicknessMm)} · {d.piece.materialRaw}{d.piece.moduleCode ? ` · ${d.piece.moduleCode}` : ''} · {d.quantity}x</span></span>
                {d.replacementLot ? <Link className="badge info" to={`/lotes/${d.replacementLot.id}`}>Lote {d.replacementLot.code}</Link> : <span className="badge warn">Aguardando lote de reposição</span>}
              </div>
            ))}
          </div>

          <div className="panel">
            <h2 style={{ marginTop: 0 }}>Histórico</h2>
            <div className="row" style={{ gap: 8, marginBottom: 10 }}>
              <textarea rows={2} style={{ flex: 1 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="Escreva um comentário..." />
              <button className="primary" disabled={!text.trim()} onClick={async () => { if (await act(() => api.post(`/assistencia/${c.id}/comentarios`, { text }))) setText(''); }}>Comentar</button>
            </div>
            {c.notes.map((n) => (
              <div key={n.id} className={`sv-note ${n.type}`}>
                <div className="muted small"><b>{n.author}</b> · {new Date(n.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{n.text}</div>
              </div>
            ))}
          </div>
        </div>

        <aside>
          <div className="panel">
            <h3 style={{ marginTop: 0 }}>Cliente</h3>
            <div><b>{c.client ? <Link to={`/crm/clientes/${c.client.id}`}>{c.clientName}</Link> : c.clientName ?? '—'}</b></div>
            {c.phone && <div><a href={waUrl(c.phone, `Olá${c.clientName ? `, ${c.clientName.split(/\s+/)[0]}` : ''}! Aqui é da Paracatu Madeiras, sobre o seu chamado de assistência (${c.title}).`)} target="_blank" rel="noreferrer">WhatsApp {fmtPhone(c.phone)}</a></div>}
            {(c.address || c.city) && <div className="small">{[c.address, c.city].filter(Boolean).join(', ')} · <a href={mapsUrl(c)} target="_blank" rel="noreferrer">mapa</a></div>}
            {c.card && <div className="small" style={{ marginTop: 8 }}>Cartão: <Link to={`/quadro?cartao=${c.card.id}`}>#{c.card.number} {c.card.title}</Link></div>}
            {c.project && <div className="small">Projeto: <Link to={`/projetos/${c.project.id}`}>{c.project.code}</Link></div>}
            {c.assembledAt && <div className="small" style={{ marginTop: 8 }}>Montado em <b>{fmtDate(c.assembledAt)}</b> (há {months(c.assembledAt) < 1 ? `${daysSince(c.assembledAt)} dias` : `${months(c.assembledAt)} mês(es)`})</div>}
          </div>
          <div className="panel">
            <h3 style={{ marginTop: 0 }}>Responsável</h3>
            {manage && m ? (
              <select value={c.responsibleId ?? ''} onChange={(e) => act(() => api.patch(`/assistencia/${c.id}`, { responsibleId: e.target.value || null }))}>
                <option value="">— ninguém —</option>
                {m.team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            ) : <div>{c.responsible?.name ?? '—'}</div>}
            {c.responsible?.phone && <a className="wa-btn" style={{ display: 'inline-block', marginTop: 8 }} href={waUrl(c.responsible.phone, `*Paracatu Madeiras - Assistência #${c.number}*\n${c.title}\nCliente: ${c.clientName ?? ''}${c.phone ? ` (${fmtPhone(c.phone)})` : ''}\n${[c.address, c.city].filter(Boolean).join(', ')}\n${window.location.origin}/assistencia/${c.id}`)} target="_blank" rel="noreferrer">Avisar {c.responsible.name}</a>}
            {manage && (
              <label className="row" style={{ gap: 6, marginTop: 10 }}><input type="checkbox" style={{ width: 'auto' }} checked={c.warranty} onChange={(e) => act(() => api.patch(`/assistencia/${c.id}`, { warranty: e.target.checked }))} /> Em garantia (não cobra)</label>
            )}
          </div>
        </aside>
      </div>

      {closing && (
        <Modal title={closing === 'RESOLVIDO' ? 'Chamado resolvido' : 'Cancelar chamado'} onClose={() => setClosing(null)} actions={<>
          <button onClick={() => setClosing(null)}>← Voltar</button>
          <button className={closing === 'CANCELADO' ? 'danger' : 'primary'} disabled={!note.trim()} onClick={async () => { if (await act(() => api.post(`/assistencia/${c.id}/situacao`, { status: closing, note }))) { setClosing(null); setNote(''); } }}>
            {closing === 'RESOLVIDO' ? 'Marcar como resolvido' : 'Cancelar chamado'}
          </button>
        </>}>
          <label className="f">{closing === 'RESOLVIDO' ? 'O que foi feito?' : 'Motivo'}<textarea autoFocus rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={closing === 'RESOLVIDO' ? 'Ex.: regulada a porta e trocada a dobradiça' : ''} /></label>
          {c.card && <p className="muted small">Fica no histórico do cartão #{c.card.number}{c.client ? ' e do cliente' : ''}.</p>}
        </Modal>
      )}
      {editing && m && <EditCase c={c} onClose={() => setEditing(false)} onSaved={(r) => { setData(r); setEditing(false); }} />}
      {askPiece && <PieceModal c={c} onClose={() => setAskPiece(false)} onSaved={(r) => { setData(r); setAskPiece(false); }} />}
      {visit && ag.data && (
        <EventModal
          key={visit === 'new' ? 'novo' : visit.id}
          meta={ag.data} ev={visit === 'new' ? null : visit}
          preset={{ kind: 'ASSISTENCIA', date: today(), serviceCaseId: c.id, cardId: c.cardId, card: c.card ? { id: c.card.id, number: c.card.number, title: c.card.title, dinaboxCode: null, column: { name: c.card.column?.name ?? '' } } : null }}
          onClose={() => setVisit(null)}
          onSaved={(e) => { reload(); if (e && visit === 'new') setVisit(e); }}
        />
      )}
    </div>
  );
}

function EditCase({ c, onClose, onSaved }: { c: Full; onClose: () => void; onSaved: (r: Full) => void }) {
  const meta = useServiceMeta();
  const [f, setF] = useState({ type: c.type, title: c.title, description: c.description ?? '', priority: c.priority, source: c.source ?? '', clientName: c.clientName ?? '', phone: c.phone ? fmtPhone(c.phone) : '', address: c.address ?? '', city: c.city ?? '' });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  return (
    <Modal title={`Editar chamado #${c.number}`} onClose={onClose} wide actions={<>
      <button onClick={onClose}>✕ Cancelar</button>
      <button className="primary" onClick={async () => { try { onSaved(await api.patch(`/assistencia/${c.id}`, f)); } catch (x) { setErr((x as Error).message); } }}>💾 Salvar</button>
    </>}>
      <ErrorBox error={err} />
      <div className="row" style={{ gap: 10 }}>
        <label className="f">Tipo<select value={f.type} onChange={(e) => set('type', e.target.value)}>{meta.data && Object.entries(meta.data.types).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="f">Prioridade<select value={f.priority} onChange={(e) => set('priority', e.target.value)}><option value="NORMAL">Normal</option><option value="URGENTE">Urgente</option></select></label>
        <label className="f">Chegou por<select value={f.source} onChange={(e) => set('source', e.target.value)}><option value="">—</option>{meta.data?.sources.map((s) => <option key={s}>{s}</option>)}</select></label>
      </div>
      <label className="f" style={{ marginTop: 8 }}>O que o cliente relatou<input value={f.title} onChange={(e) => set('title', e.target.value)} /></label>
      <label className="f" style={{ marginTop: 8 }}>Detalhes<textarea rows={3} value={f.description} onChange={(e) => set('description', e.target.value)} /></label>
      <div className="row" style={{ gap: 10, marginTop: 8 }}>
        <label className="f" style={{ flex: 1 }}>Cliente<input value={f.clientName} onChange={(e) => set('clientName', e.target.value)} /></label>
        <label className="f">Telefone<input value={f.phone} onChange={(e) => set('phone', e.target.value)} style={{ width: 160 }} /></label>
      </div>
      <div className="row" style={{ gap: 10, marginTop: 8 }}>
        <label className="f" style={{ flex: 2 }}>Endereço<input value={f.address} onChange={(e) => set('address', e.target.value)} /></label>
        <label className="f" style={{ flex: 1 }}>Cidade<input value={f.city} onChange={(e) => set('city', e.target.value)} /></label>
      </div>
    </Modal>
  );
}

type PieceRow = { id: string; externalId: string; name: string; lengthMm: number; widthMm: number; thicknessMm: number; materialRaw: string; moduleCode: string | null; furnitureName: string | null; quantity: number; lot: { code: string } };

/** Pedir peça: escolhe a peça do projeto (código, nome, módulo); vira avaria aberta para a produção fazer o lote de reposição. */
function PieceModal({ c, onClose, onSaved }: { c: Full; onClose: () => void; onSaved: (r: Full) => void }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  useSearchAsYouType(q, (v) => setQuery(v.trim()));
  const list = useLoad<PieceRow[]>(() => api.get(`/assistencia/${c.id}/pecas?q=${encodeURIComponent(query)}`), [query]);
  const [sel, setSel] = useState<PieceRow | null>(null);
  const [reason, setReason] = useState(c.type === 'PECA_FALTANDO' ? 'Peça faltando' : 'Peça danificada');
  const [qty, setQty] = useState('1');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal title="Pedir peça para a fábrica" onClose={onClose} wide actions={<>
      <button onClick={onClose}>✕ Cancelar</button>
      <button className="primary" disabled={!sel} onClick={async () => { try { onSaved(await api.post(`/assistencia/${c.id}/pecas`, { pieceId: sel!.id, reason, quantity: qty, notes })); } catch (x) { setErr((x as Error).message); } }}>Pedir peça</button>
    </>}>
      <ErrorBox error={err ?? list.error} />
      <p className="muted small" style={{ marginTop: 0 }}>A peça entra em Produção › Avarias com o nº deste chamado, e a fábrica cria o lote de reposição como sempre (mesmas medidas, usinagens e fitas).</p>
      <form className="row" style={{ gap: 6, marginBottom: 8 }} onSubmit={(e) => { e.preventDefault(); setQuery(q); }}>
        <input autoFocus style={{ flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código da etiqueta, nome da peça, módulo (M3) ou móvel" />
        <button type="submit">🔍 Buscar</button>
      </form>
      <div style={{ maxHeight: 300, overflow: 'auto' }}>
        <table className="tbl">
          <tbody>
            {list.data?.map((p) => (
              <tr key={p.id} className={sel?.id === p.id ? 'sel' : ''} onClick={() => setSel(p)} style={{ cursor: 'pointer' }}>
                <td><input type="radio" readOnly checked={sel?.id === p.id} style={{ width: 'auto' }} /></td>
                <td><b>{p.externalId}</b></td>
                <td>{p.name}<div className="muted small">{[p.furnitureName, p.moduleCode].filter(Boolean).join(' · ')}</div></td>
                <td className="small">{Number(p.lengthMm)}×{Number(p.widthMm)}×{Number(p.thicknessMm)}</td>
                <td className="small">{p.materialRaw}</td>
                <td className="small">lote {p.lot.code}</td>
              </tr>
            ))}
            {list.data?.length === 0 && <tr><td className="muted">Nenhuma peça encontrada.</td></tr>}
          </tbody>
        </table>
      </div>
      {sel && (
        <div className="row" style={{ gap: 10, marginTop: 10 }}>
          <label className="f" style={{ flex: 1 }}>Motivo<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <label className="f">Quantidade<input value={qty} onChange={(e) => setQty(e.target.value)} style={{ width: 80 }} inputMode="numeric" /></label>
          <label className="f" style={{ flex: 1 }}>Observação<input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        </div>
      )}
    </Modal>
  );
}
