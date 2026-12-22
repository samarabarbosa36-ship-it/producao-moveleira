import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Modal } from '../ui';

export const APPROVAL_LABEL: Record<string, string> = { PENDENTE: 'Aguardando aprovação', APROVADO: 'Aprovado', RECUSADO: 'Recusado', ESTORNADO: 'Estornado' };
const CLS: Record<string, string> = { PENDENTE: 'warn', APROVADO: 'ok', RECUSADO: 'err', ESTORNADO: '' };

export function ApprovalBadge({ status, missing }: { status: string; missing?: number }) {
  return (
    <>
      <span className={`badge ${CLS[status] ?? ''}`}>{APPROVAL_LABEL[status] ?? status}</span>
      {status === 'APROVADO' && !!missing && <span className="badge err" style={{ marginLeft: 4 }}>{missing} em falta</span>}
    </>
  );
}

export const money = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
export const qty = (v: unknown) => Number(v ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

/** Janela "Enviar para aprovação": preço de fábrica, data de entrega e observação. */
export function RequestApproval({ projectId, onClose, onDone }: { projectId: string; onClose: () => void; onDone: (id: string) => void }) {
  const [sent, setSent] = useState<any | null>(null);
  const [price, setPrice] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      const p = price.trim() ? Number(price.replace(/\./g, '').replace(',', '.')) : null;
      if (p !== null && !Number.isFinite(p)) throw new Error('Preço inválido.');
      const r = await api.post<any>('/approvals', { projectId, price: p, deliveryDate: date || null, note: note.trim() || null });
      setSent(r);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };
  if (sent) {
    return (
      <Modal title="Enviado para aprovação" onClose={() => onDone(sent.id)} actions={<button className="primary" onClick={() => onDone(sent.id)}>Concluir</button>}>
        <p>O projeto está aguardando aprovação. Avise os chefes no WhatsApp:</p>
        <WhatsAppNotify approval={sent} />
      </Modal>
    );
  }
  return (
    <Modal title="Enviar para aprovação" onClose={onClose} actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy} onClick={send}>{busy ? 'Enviando…' : 'Enviar para os chefes'}</button></>}>
      <ErrorBox error={err} />
      <p className="muted small">Vai a versão que está no sistema agora (a última busca no Dinabox). Ao aprovar, os itens comprados (chapas, fitas, ferragens) saem do estoque; o que não houver fica em falta.</p>
      <div className="row">
        <label className="f">Preço de fábrica (R$)<input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="opcional" /></label>
        <label className="f">Data de entrega<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <label className="f" style={{ marginTop: 8 }}>Observação<textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></label>
    </Modal>
  );
}

const SEL_KEY = 'approvals.whatsapp';

/** Texto do aviso: projeto, cliente, preço, entrega e o link da aprovação no sistema. */
export function approvalMessage(a: any, origin = window.location.origin) {
  const lines = [
    `*Paracatu Madeiras Production*`,
    `Projeto aguardando sua aprovação:`,
    `${a.project.code} - ${a.project.name}${a.project.client ? ` (${a.project.client})` : ''}`,
  ];
  if (a.price !== null && a.price !== undefined) lines.push(`Preço de fábrica: ${money(a.price)}`);
  if (a.deliveryDate) lines.push(`Entrega: ${new Date(a.deliveryDate).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}`);
  if (a.requestedBy?.name) lines.push(`Enviado por: ${a.requestedBy.name}`);
  lines.push(`Aprovar: ${origin}/aprovacoes/${a.id}`);
  return lines.join('\n');
}

/**
 * Escolher quem avisar (quem pode aprovar, com WhatsApp cadastrado em Usuários) e um botão por pessoa que abre o
 * WhatsApp com a mensagem pronta; a pessoa que envia só aperta "enviar". A escolha fica guardada neste navegador.
 */
export function WhatsAppNotify({ approval }: { approval: any }) {
  const [people, setPeople] = useState<{ id: string; name: string; phone: string | null }[] | null>(null);
  const [sel, setSel] = useState<string[] | null>(() => { try { return JSON.parse(localStorage.getItem(SEL_KEY) ?? 'null'); } catch { return null; } });
  const [opened, setOpened] = useState<string[]>([]);
  useEffect(() => { api.get<any[]>('/approvals/notify-targets').then(setPeople).catch(() => setPeople([])); }, []);
  if (!people) return <p className="muted small">Carregando…</p>;
  const withPhone = people.filter((p) => p.phone);
  const chosen = sel ?? withPhone.map((p) => p.id);
  const toggle = (id: string) => {
    const next = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id];
    setSel(next);
    localStorage.setItem(SEL_KEY, JSON.stringify(next));
  };
  const text = approvalMessage(approval);
  return (
    <div className="wa-box">
      {people.length === 0 && <p className="muted small">Ninguém com permissão de aprovar projetos. Dê a permissão em Usuários.</p>}
      {people.map((p) => (
        <div key={p.id} className="wa-row">
          <label><input type="checkbox" disabled={!p.phone} checked={!!p.phone && chosen.includes(p.id)} onChange={() => toggle(p.id)} /> {p.name}</label>
          {p.phone
            ? chosen.includes(p.id) && (
              <a className={`wa-btn${opened.includes(p.id) ? ' done' : ''}`} href={`https://wa.me/${p.phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" onClick={() => setOpened([...opened, p.id])}>
                {opened.includes(p.id) ? '✓ Aberto no WhatsApp' : 'Enviar no WhatsApp'}
              </a>
            )
            : <span className="muted small">sem WhatsApp cadastrado (Usuários)</span>}
        </div>
      ))}
      <details className="small" style={{ marginTop: 6 }}><summary>Ver a mensagem</summary><pre className="wa-text">{text}</pre></details>
    </div>
  );
}
