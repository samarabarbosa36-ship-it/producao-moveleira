import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { WhatsAppNotify, type NotifyTarget } from '../board/common';

export type CancelRequest = {
  id: string; status: 'PENDENTE' | 'APROVADO' | 'REJEITADO' | 'RETIRADO'; reason: string; returnStock: boolean;
  requestedAt: string; decidedAt: string | null; decisionNote: string | null; result: string[];
  requestedBy: { id: string; name: string }; decidedBy: { id: string; name: string } | null;
  card: { id: string; number: number; title: string; column: string } | null;
  project: { id: string; code: string; name: string } | null;
};

type Preview = {
  cancelled: boolean; cancelReason: string | null; lostColumn: string | null; request: CancelRequest | null;
  cards: { id: string; number: number; title: string; column: string }[];
  project: { id: string; code: string; name: string } | null;
  approval: { status: string; itemsTaken: number } | null;
  lots: { id: string; code: string; status: string; cancel: boolean }[];
  piecesScanned: number; volumes: number; agenda: number; deals: number;
};

const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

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
      {can('projects.cancel') && <button className="small" onClick={reactivate}>Reativar projeto</button>}
    </div>
  );
}

/**
 * Faixa "Aguardando aprovação de cancelamento" no cartão e na tela do projeto, com Aprovar / Rejeitar
 * (chefes) e Retirar pedido (quem pediu).
 */
export function CancelRequestBanner({ cardId, projectId, onChanged }: { cardId?: string; projectId?: string; onChanged: () => void }) {
  const { can } = useAuth();
  const q = cardId ? `cartao=${cardId}` : `projeto=${projectId}`;
  const p = useLoad<Preview>(() => (can('projects.cancel.request') ? api.get(`/cancelamento?${q}`) : Promise.resolve(null as any)), [q]);
  const r = p.data?.request;
  if (!r) return null;
  return <PendingRequest r={r} onChanged={() => { p.reload(); onChanged(); }} />;
}

export function PendingRequest({ r, onChanged, compact }: { r: CancelRequest; onChanged: () => void; compact?: boolean }) {
  const { can, me } = useAuth();
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const mine = me?.id === r.requestedBy.id;
  async function withdraw() {
    if (!window.confirm('Retirar o pedido de cancelamento? O projeto segue normal.')) return;
    try { await api.post(`/cancelamento/pedidos/${r.id}/retirar`, {}); onChanged(); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <div className="alert warn cancel-pending">
      <div>
        <b>⏳ AGUARDANDO APROVAÇÃO DE CANCELAMENTO</b>
        {compact && r.card && <> · <a href={`/quadro?cartao=${r.card.id}`}>#{r.card.number} {r.card.title}</a></>}
        <div className="small">Pedido por <b>{r.requestedBy.name}</b> em {when(r.requestedAt)}. Motivo: {r.reason}</div>
        {!compact && <div className="small muted">O projeto continua no quadro e na produção até um chefe aprovar.</div>}
        {err && <div className="small danger-text">{err}</div>}
      </div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {can('projects.cancel') && <button className="danger-solid" onClick={() => setMode('approve')}>Aprovar cancelamento</button>}
        {can('projects.cancel') && <button onClick={() => setMode('reject')}>Rejeitar</button>}
        {(mine || can('projects.cancel')) && <button className="link" onClick={withdraw}>Retirar pedido</button>}
      </div>
      {mode === 'approve' && <CancelModal cardId={r.card?.id} projectId={r.card ? undefined : r.project?.id} approve={r} onClose={() => setMode(null)} onDone={() => { setMode(null); onChanged(); }} />}
      {mode === 'reject' && <RejectModal r={r} onClose={() => setMode(null)} onDone={() => { setMode(null); onChanged(); }} />}
    </div>
  );
}

function RejectModal({ r, onClose, onDone }: { r: CancelRequest; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try { await api.post(`/cancelamento/pedidos/${r.id}/rejeitar`, { note }); onDone(); } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Modal title="Rejeitar o cancelamento" onClose={onClose} actions={<><button onClick={onClose}>← Voltar</button><button className="primary" disabled={busy || !note.trim()} onClick={go}>Rejeitar pedido</button></>}>
      <ErrorBox error={err} />
      <p style={{ marginTop: 0 }}>Pedido de <b>{r.requestedBy.name}</b>: {r.reason}</p>
      <label className="f">Por que não cancelar? (obrigatório)<textarea autoFocus rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: cliente confirmou que quer seguir" /></label>
      <p className="muted small">O projeto segue normal. Quem pediu recebe o aviso.</p>
    </Modal>
  );
}

/** Botão "Cancelar projeto": abre o pedido de cancelamento (vai para um chefe aprovar). */
export function CancelProjectButton({ cardId, projectId, onDone, className = 'link danger-text' }: { cardId?: string; projectId?: string; onDone: () => void; className?: string }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  if (!can('projects.cancel.request')) return null;
  return (
    <>
      <button className={className} onClick={() => setOpen(true)}>Cancelar projeto</button>
      {open && <CancelModal cardId={cardId} projectId={projectId} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onDone(); }} />}
    </>
  );
}

/** Pedido (approve vazio) ou aprovação (approve = pedido): mostra tudo o que vai ser desfeito. */
function CancelModal({ cardId, projectId, approve, onClose, onDone }: { cardId?: string; projectId?: string; approve?: CancelRequest; onClose: () => void; onDone: () => void }) {
  const q = cardId ? `cartao=${cardId}` : `projeto=${projectId}`;
  const p = useLoad<Preview>(() => api.get(`/cancelamento?${q}`), [q]);
  const [reason, setReason] = useState('');
  const [back, setBack] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ lines: string[]; notify: NotifyTarget[]; text: string; card: string | null } | null>(null);
  const d = p.data;
  const pending = !approve && d?.request;

  async function go() {
    setErr(null);
    setBusy(true);
    try {
      if (approve) {
        const r = await api.post<{ done: string[]; notify: NotifyTarget[] }>(`/cancelamento/pedidos/${approve.id}/aprovar`, {});
        setDone({ lines: ['Cartão marcado como CANCELADO' + (d?.lostColumn ? ` e movido para "${d.lostColumn}"` : ''), ...r.done], notify: r.notify ?? [], text: `Projeto cancelado. Motivo: ${approve.reason}`, card: d?.cards[0]?.id ?? null });
      } else {
        const r = await api.post<{ notify: NotifyTarget[]; notifyText: string }>('/cancelamento', { cardId, projectId, reason, returnStock: back });
        setDone({ lines: [], notify: r.notify ?? [], text: r.notifyText, card: d?.cards[0]?.id ?? null });
      }
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Modal title={approve ? 'Projeto cancelado' : 'Pedido de cancelamento enviado'} onClose={onDone} actions={<button className="primary" onClick={onDone}>✕ Fechar</button>}>
        {approve
          ? <ul>{done.lines.map((t) => <li key={t}>{t}</li>)}</ul>
          : <p style={{ marginTop: 0 }}>O projeto ficou como <b>AGUARDANDO APROVAÇÃO DE CANCELAMENTO</b>. Ele continua no quadro até um chefe aprovar ou rejeitar. Os chefes receberam o aviso no sino.</p>}
        {done.card && done.notify.length > 0 && <WhatsAppNotify people={done.notify} text={done.text} cardId={done.card} onClose={() => setDone({ ...done, notify: [] })} />}
        <p className="muted small">Fica registrado no histórico do cartão e na auditoria: quem pediu, quem decidiu, quando e o motivo.</p>
      </Modal>
    );
  }
  const keep = d?.lots.filter((l) => !l.cancel) ?? [];
  const canGo = approve ? !!d && !d.cancelled : !!reason.trim() && !!d && !d.cancelled && !pending;
  return (
    <Modal title={approve ? 'Aprovar o cancelamento' : 'Pedir cancelamento do projeto'} onClose={onClose} actions={<>
      <button onClick={onClose}>← Voltar</button>
      <button className="danger" disabled={busy || !canGo} onClick={go}>{approve ? 'Aprovar e cancelar o projeto' : 'Enviar pedido de cancelamento'}</button>
    </>}>
      <ErrorBox error={p.error ?? err} />
      <Loading show={p.loading && !d} />
      {d?.cancelled && <div className="alert warn">Este projeto já está cancelado.</div>}
      {pending && <div className="alert warn">Já existe um pedido aguardando aprovação (feito por {d!.request!.requestedBy.name}).</div>}
      {d && !d.cancelled && !pending && (
        <>
          {!approve && (
            <ol className="cancel-steps">
              <li className="on">Você pede, com o motivo</li>
              <li>Um chefe aprova ou rejeita</li>
              <li>Só depois da aprovação o projeto é cancelado</li>
            </ol>
          )}
          {approve && <div className="alert warn">Pedido de <b>{approve.requestedBy.name}</b> em {when(approve.requestedAt)}. Motivo: {approve.reason}</div>}
          <p style={{ marginTop: 0 }}>{approve ? 'Ao aprovar, acontece:' : 'Se for aprovado, acontece:'}</p>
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
          {!approve && d.approval?.status === 'APROVADO' && d.approval.itemsTaken > 0 && (
            <label className="row" style={{ gap: 8, margin: '8px 0' }}>
              <input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} style={{ width: 'auto' }} />
              Devolver ao estoque o material que foi baixado na aprovação{d.piecesScanned ? ' (desmarque se o material já foi usado)' : ''}
            </label>
          )}
          {approve && d.approval?.status === 'APROVADO' && d.approval.itemsTaken > 0 && (
            <p className="small">{approve.returnStock ? 'O material baixado volta ao estoque.' : 'O material baixado NÃO volta ao estoque (escolha de quem pediu).'}</p>
          )}
          {!approve && <label className="f">Motivo (obrigatório)<textarea autoFocus rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: cliente desistiu, comprou em outro lugar" /></label>}
        </>
      )}
    </Modal>
  );
}
