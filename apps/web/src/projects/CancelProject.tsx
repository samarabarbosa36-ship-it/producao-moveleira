import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';

type Preview = {
  cancelled: boolean; cancelReason: string | null; lostColumn: string | null;
  cards: { id: string; number: number; title: string; column: string }[];
  project: { id: string; code: string; name: string } | null;
  approval: { status: string; itemsTaken: number } | null;
  lots: { id: string; code: string; status: string; cancel: boolean }[];
  piecesScanned: number; volumes: number; agenda: number; deals: number;
};

/** Aviso vermelho de projeto cancelado (cartão e tela do projeto). */
export function CancelledBanner({ reason, cardId, projectId, onChanged }: { reason: string | null; cardId?: string; projectId?: string; onChanged: () => void }) {
  const { can } = useAuth();
  const [err, setErr] = useState<string | null>(null);
  async function reactivate() {
    if (!window.confirm('Reativar o projeto? Lotes, estoque e agenda que foram cancelados não voltam sozinhos: mova o cartão para a etapa certa e mande de novo para aprovação, se precisar.')) return;
    try { await api.post('/cancelamento/reativar', { cardId, projectId }); onChanged(); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <div className="alert err" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
      <span><b>Projeto cancelado.</b>{reason ? ` Motivo: ${reason}` : ''}{err ? ` (${err})` : ''}</span>
      {can('projects.cancel') && <button className="small" onClick={reactivate}>Reativar</button>}
    </div>
  );
}

/** Botão + janela "Cancelar projeto": mostra tudo o que vai ser desfeito e pede o motivo. */
export function CancelProjectButton({ cardId, projectId, onDone, className = 'link danger-text' }: { cardId?: string; projectId?: string; onDone: () => void; className?: string }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  if (!can('projects.cancel')) return null;
  return (
    <>
      <button className={className} onClick={() => setOpen(true)}>Cancelar projeto</button>
      {open && <CancelModal cardId={cardId} projectId={projectId} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onDone(); }} />}
    </>
  );
}

function CancelModal({ cardId, projectId, onClose, onDone }: { cardId?: string; projectId?: string; onClose: () => void; onDone: () => void }) {
  const q = cardId ? `cartao=${cardId}` : `projeto=${projectId}`;
  const p = useLoad<Preview>(() => api.get(`/cancelamento?${q}`), [q]);
  const [reason, setReason] = useState('');
  const [back, setBack] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string[] | null>(null);
  const d = p.data;

  async function go() {
    setErr(null);
    setBusy(true);
    try {
      const r = await api.post<{ done: string[] }>('/cancelamento', { cardId, projectId, reason, returnStock: back });
      setDone(r.done);
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Modal title="Projeto cancelado" onClose={onDone} actions={<button className="primary" onClick={onDone}>Fechar</button>}>
        <ul>{['Cartão marcado como CANCELADO' + (d?.lostColumn ? ` e movido para "${d.lostColumn}"` : ''), ...done].map((t) => <li key={t}>{t}</li>)}</ul>
        <p className="muted small">Ficou registrado no histórico do cartão, do cliente e na auditoria. Quem acompanha o cartão recebeu o aviso no sino.</p>
      </Modal>
    );
  }
  const keep = d?.lots.filter((l) => !l.cancel) ?? [];
  return (
    <Modal title="Cancelar projeto" onClose={onClose} actions={<>
      <button onClick={onClose}>Voltar</button>
      <button className="danger" disabled={busy || !reason.trim() || !d || d.cancelled} onClick={go}>Cancelar o projeto</button>
    </>}>
      <ErrorBox error={p.error ?? err} />
      <Loading show={p.loading && !d} />
      {d?.cancelled && <div className="alert warn">Este projeto já está cancelado.</div>}
      {d && !d.cancelled && (
        <>
          <p style={{ marginTop: 0 }}>Use quando o cliente desistiu. O que vai acontecer:</p>
          <ul className="cancel-list">
            {d.cards.map((c) => <li key={c.id}>Cartão #{c.number} "{c.title}" fica com a etiqueta CANCELADO{d.lostColumn ? ` e vai de "${c.column}" para "${d.lostColumn}"` : ' (não há coluna de perdidos marcada no quadro)'}.</li>)}
            {d.deals > 0 && <li>O atendimento no CRM fica como perdido (cliente desistiu).</li>}
            {d.approval?.status === 'PENDENTE' && <li>O pedido de aprovação dos chefes é retirado.</li>}
            {d.approval?.status === 'APROVADO' && <li>A aprovação é desfeita{d.approval.itemsTaken ? ` (${d.approval.itemsTaken} item(ns) foram baixados do estoque)` : ''}.</li>}
            {d.lots.filter((l) => l.cancel).map((l) => <li key={l.id}>Lote {l.code} é cancelado.</li>)}
            {d.agenda > 0 && <li>{d.agenda} entrega(s)/montagem(ns) da agenda são canceladas.</li>}
            {!d.project && <li className="muted">O cartão não está ligado a um projeto da produção (nº do Dinabox), então nada muda na fábrica.</li>}
          </ul>
          {(keep.length > 0 || d.piecesScanned > 0 || d.volumes > 0) && (
            <div className="alert warn">
              Já começou na fábrica: {[keep.length ? `lote(s) ${keep.map((l) => l.code).join(', ')} em produção (não são cancelados)` : null, d.piecesScanned ? `${d.piecesScanned} bipagem(ns) de peça` : null, d.volumes ? `${d.volumes} volume(s) embalado(s)` : null].filter(Boolean).join('; ')}. Avise a produção sobre o que fazer com o que já foi feito.
            </div>
          )}
          {d.approval?.status === 'APROVADO' && d.approval.itemsTaken > 0 && (
            <label className="row" style={{ gap: 8, margin: '8px 0' }}>
              <input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} style={{ width: 'auto' }} />
              Devolver ao estoque o material que foi baixado na aprovação{d.piecesScanned ? ' (desmarque se o material já foi usado)' : ''}
            </label>
          )}
          <label className="f">Motivo (obrigatório)<textarea autoFocus rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: cliente desistiu, comprou em outro lugar" /></label>
        </>
      )}
    </Modal>
  );
}
