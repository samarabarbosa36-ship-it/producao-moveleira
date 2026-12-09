import { useState } from 'react';
import { api } from '../api';
import { useLoad } from '../hooks';

export type Member = { id: string; name: string; phone?: string | null };
export type Meta = {
  stages: Record<string, string>; openStages: string[]; sources: string[]; interactionTypes: Record<string, string>; lostReasons: string[];
  team: { id: string; name: string; functions: string[] }[]; meMemberId: string | null;
};
export type Deal = {
  id: string; number: number; clientId: string; title: string; stage: string; position: number; value: number | null; sellerId: string | null; seller: Member | null;
  source: string | null; nextAt: string | null; nextText: string | null; lostReason: string | null; closedAt: string | null; stageAt: string; createdAt: string;
  client?: { id: string; number: number; name: string; phone: string | null; city?: string | null };
  card?: { id: string; number: number; title?: string; column: { name: string } } | null; lastContact?: string | null;
};

export const useMeta = () => useLoad<Meta>(() => api.get('/crm/meta'), []);
export const fmtPhone = (p: string | null | undefined) => (p ? p.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '');
export const waUrl = (p: string, text = '') => `https://wa.me/${p}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
export const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const z = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
};
export const STAGE_TONE: Record<string, string> = { GANHO: 'ok', PERDIDO: 'err', NEGOCIACAO: 'warn', PROPOSTA: 'warn' };

/** Retorno combinado: vermelho se passou, laranja se é hoje. */
export function NextBadge({ at, text }: { at: string | null; text?: string | null }) {
  if (!at) return null;
  const d = new Date(at);
  const now = new Date();
  const today = d.toDateString() === now.toDateString();
  const late = d < now && !today;
  const label = today ? `hoje ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return <span className={`badge ${late ? 'err' : today ? 'warn' : ''}`} title={text ?? 'Próximo retorno'}>☎ {late ? 'atrasado ' : ''}{label}</span>;
}

/** Busca de cliente pelo nome ou telefone (para abrir atendimento ou ligar cartão). */
export function ClientSearch({ onPick }: { onPick: (c: { id: string; name: string; number: number; phone: string | null }) => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<{ id: string; name: string; number: number; phone: string | null; city: string | null }[]>([]);
  async function search(v: string) {
    setQ(v);
    if (v.trim().length < 2) return setRows([]);
    const r = await api.get<{ rows: any[] }>(`/crm/clientes?q=${encodeURIComponent(v)}`).catch(() => ({ rows: [] }));
    setRows(r.rows.slice(0, 8));
  }
  return (
    <div className="client-search">
      <input autoFocus value={q} onChange={(e) => search(e.target.value)} placeholder="Nome, telefone ou nº do cliente" />
      {rows.length > 0 && (
        <ul>
          {rows.map((r) => (
            <li key={r.id}><button className="link" onClick={() => onPick(r)}>#{r.number} {r.name}</button> <span className="muted small">{[fmtPhone(r.phone), r.city].filter(Boolean).join(' · ')}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}
