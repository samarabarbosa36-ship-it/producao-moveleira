import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Modal } from '../ui';
import { fmtPhone } from '../crm/common';

/** Pós-venda e assistência: tipos, meta e a janela de abrir chamado. */

export type ServiceMeta = {
  types: Record<string, string>; statuses: Record<string, string>; open: string[]; sources: string[];
  team: { id: string; name: string; functions: string[]; phone: string | null }[]; meMemberId: string | null;
};
export type CaseRow = {
  id: string; number: number; type: string; status: string; priority: string; title: string; description: string | null; warranty: boolean; source: string | null;
  cardId: string | null; projectId: string | null; clientId: string | null; clientName: string | null; phone: string | null; address: string | null; city: string | null;
  responsibleId: string | null; resolution: string | null; resolvedAt: string | null; createdAt: string; updatedAt: string;
  card: { id: string; number: number; title: string; dinaboxCode?: string | null; completedAt?: string | null; column?: { name: string } } | null;
  client: { id: string; number: number; name: string } | null;
  responsible: { id: string; name: string; phone: string | null } | null;
  events: { id: string; kind: string; status: string; date: string; endDate: string | null; time: string | null }[];
  _count: { files: number; notes: number };
};

export const useServiceMeta = () => useLoad<ServiceMeta>(() => api.get('/assistencia/meta'), []);
export const TYPE_ICON: Record<string, string> = { AJUSTE: '🔩', PECA_FALTANDO: '🧩', PECA_DANIFICADA: '💥', DEFEITO: '⚠', POS_VENDA: '🤝', OUTRO: '•' };
export const STATUS_TONE: Record<string, string> = { ABERTO: 'warn', AGENDADO: 'info', AGUARDANDO_PECA: 'err', RESOLVIDO: 'ok', CANCELADO: '' };
export const daysSince = (s: string) => Math.floor((Date.now() - new Date(s).getTime()) / 86400000);

export function CaseStatus({ s, meta }: { s: string; meta: ServiceMeta | null | undefined }) {
  return <span className={`badge ${STATUS_TONE[s] ?? ''}`}>{meta?.statuses[s] ?? s}</span>;
}

type Pick = { kind: 'card'; id: string; label: string } | { kind: 'client'; id: string; label: string } | null;

/**
 * Abrir chamado: escolhe o cartão do quadro (ou o cliente do CRM, ou só escreve o nome), o tipo e o que o cliente relatou.
 * preset = já vem do cartão / cliente / pós-venda.
 */
export function NewCaseModal({ meta, preset, onClose }: {
  meta: ServiceMeta; preset?: { cardId?: string; clientId?: string; label?: string; type?: string }; onClose: () => void;
}) {
  const nav = useNavigate();
  const [pick, setPick] = useState<Pick>(preset?.cardId ? { kind: 'card', id: preset.cardId, label: preset.label ?? '' } : preset?.clientId ? { kind: 'client', id: preset.clientId, label: preset.label ?? '' } : null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ cards: any[]; clients: any[] }>({ cards: [], clients: [] });
  const [f, setF] = useState({ type: preset?.type ?? 'AJUSTE', title: '', description: '', priority: 'NORMAL', warranty: false, source: 'WhatsApp', responsibleId: '', clientName: '', phone: '', city: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: unknown) => setF({ ...f, [k]: v });

  async function search(v: string) {
    setQ(v);
    if (v.trim().length < 2) return setFound({ cards: [], clients: [] });
    setFound(await api.get(`/assistencia/buscar?q=${encodeURIComponent(v)}`).catch(() => ({ cards: [], clients: [] })));
  }
  async function save() {
    setErr(null);
    setBusy(true);
    try {
      const r = await api.post<{ id: string }>('/assistencia', {
        ...f, responsibleId: f.responsibleId || null,
        cardId: pick?.kind === 'card' ? pick.id : null, clientId: pick?.kind === 'client' ? pick.id : null,
        ...(pick ? { clientName: undefined, phone: undefined, city: undefined } : {}),
      });
      nav(`/assistencia/${r.id}`);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }
  const pos = f.type === 'POS_VENDA';
  return (
    <Modal title="Abrir chamado de assistência" onClose={onClose} wide actions={<>
      <button onClick={onClose}>✕ Cancelar</button>
      <button className="primary" disabled={busy} onClick={save}>Abrir chamado</button>
    </>}>
      <ErrorBox error={err} />
      <div className="f" style={{ marginBottom: 10 }}>
        <span>Cliente / projeto</span>
        {pick ? (
          <div className="row" style={{ gap: 8 }}><b>{pick.kind === 'card' ? '🗂 ' : '👤 '}{pick.label}</b>{!preset?.cardId && !preset?.clientId && <button className="link" onClick={() => setPick(null)}>trocar</button>}</div>
        ) : (
          <div className="client-search">
            <input autoFocus value={q} onChange={(e) => search(e.target.value)} placeholder="Nome do cliente, título ou nº do cartão" />
            {(found.cards.length > 0 || found.clients.length > 0) && (
              <ul>
                {found.cards.map((c) => (
                  <li key={c.id}><button className="link" onClick={() => setPick({ kind: 'card', id: c.id, label: `#${c.number} ${c.title}` })}>🗂 #{c.number} {c.title}</button> <span className="muted small">{c.column.name}{c.city ? ` · ${c.city}` : ''}</span></li>
                ))}
                {found.clients.map((c) => (
                  <li key={c.id}><button className="link" onClick={() => setPick({ kind: 'client', id: c.id, label: `${c.name}` })}>👤 {c.name}</button> <span className="muted small">{[fmtPhone(c.phone), c.city].filter(Boolean).join(' · ')}</span></li>
                ))}
              </ul>
            )}
            <p className="muted small" style={{ margin: '4px 0 0' }}>Ache pelo cartão do quadro (assim já vem o projeto, as peças e o endereço). Se não achar, preencha o nome abaixo.</p>
          </div>
        )}
      </div>
      {!pick && (
        <div className="row" style={{ gap: 10, marginBottom: 10 }}>
          <label className="f" style={{ flex: 1 }}>Nome do cliente<input value={f.clientName} onChange={(e) => set('clientName', e.target.value)} /></label>
          <label className="f">Telefone<input value={f.phone} onChange={(e) => set('phone', e.target.value)} placeholder="(38) 99999-9999" style={{ width: 160 }} /></label>
          <label className="f">Cidade<input value={f.city} onChange={(e) => set('city', e.target.value)} style={{ width: 140 }} /></label>
        </div>
      )}
      <div className="seg" role="radiogroup" aria-label="Tipo">
        {Object.entries(meta.types).map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={f.type === k} className={f.type === k ? 'on' : ''} onClick={() => set('type', k)}>{TYPE_ICON[k]} {l}</button>
        ))}
      </div>
      <label className="f">{pos ? 'Título (opcional)' : 'O que o cliente relatou'}<input value={f.title} onChange={(e) => set('title', e.target.value)} placeholder={pos ? 'Visita pós-venda' : 'Ex.: porta do aéreo da cozinha desalinhada'} /></label>
      <label className="f" style={{ marginTop: 8 }}>Detalhes<textarea rows={3} value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="Onde é, qual móvel, desde quando..." /></label>
      <div className="row" style={{ gap: 10, marginTop: 8, alignItems: 'flex-end' }}>
        <label className="f">Chegou por<select value={f.source} onChange={(e) => set('source', e.target.value)}>{meta.sources.map((s) => <option key={s}>{s}</option>)}</select></label>
        <label className="f">Responsável<select value={f.responsibleId} onChange={(e) => set('responsibleId', e.target.value)}>
          <option value="">— ninguém ainda —</option>
          {meta.team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" style={{ width: 'auto' }} checked={f.priority === 'URGENTE'} onChange={(e) => set('priority', e.target.checked ? 'URGENTE' : 'NORMAL')} /> Urgente</label>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" style={{ width: 'auto' }} checked={f.warranty} onChange={(e) => set('warranty', e.target.checked)} /> Em garantia (não cobra)</label>
      </div>
      <p className="muted small">Fotos e áudios do cliente você anexa na próxima tela.</p>
    </Modal>
  );
}
