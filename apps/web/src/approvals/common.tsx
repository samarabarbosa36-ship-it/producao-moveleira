import { useState } from 'react';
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
      onDone(r.id);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Enviar para aprovação" onClose={onClose} actions={<><button onClick={onClose}>Cancelar</button><button className="primary" disabled={busy} onClick={send}>{busy ? 'Enviando…' : 'Enviar para os chefes'}</button></>}>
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
