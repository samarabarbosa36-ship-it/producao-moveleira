import { useEffect, useState } from 'react';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';

type Preview = {
  number: number; title: string; isCopy: boolean; comments: number; attachments: number; payments: number; received: number;
  costs: number; documents: number; signed: number; copies: number;
};

/** Excluir o cartão de vez: motivo + senha de login de um administrador (digitada na hora, mesmo no computador de outra pessoa). */
export function DeleteCardButton({ cardId, onDone }: { cardId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="danger" onClick={() => setOpen(true)}>🗑 Excluir cartão</button>
      {open && <DeleteCardModal cardId={cardId} onClose={() => setOpen(false)} onDone={onDone} />}
    </>
  );
}

function DeleteCardModal({ cardId, onClose, onDone }: { cardId: string; onClose: () => void; onDone: () => void }) {
  const { data: c, error, loading } = useLoad<Preview>(() => api.get(`/board/cards/${cardId}/exclusao`), [cardId]);
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Esc fecha só esta janela, não o cartão que está atrás.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  const ok = !!c && reason.trim().length >= 3 && !!password;
  const run = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await api.del(`/board/cards/${cardId}`, { reason: reason.trim(), password });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
      setPassword('');
      setBusy(false);
    }
  };
  const gone = c ? [
    c.comments && `${c.comments} mensagem(ns)`, c.attachments && `${c.attachments} anexo(s)`, c.costs && `${c.costs} custo(s) lançado(s)`,
    c.documents && `${c.documents} documento(s) do cliente`, c.copies && `${c.copies} cópia(s) em outra fila (ex.: Caderno de montagem)`,
  ].filter(Boolean).join(', ') : '';
  return (
    <Modal title={c ? `Excluir o cartão #${c.number}?` : 'Excluir cartão'} onClose={onClose}
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="danger-solid" disabled={!ok || busy} onClick={run}>{busy ? 'Excluindo…' : '🗑 Excluir de vez'}</button></>}>
      <ErrorBox error={error ?? err} />
      <Loading show={loading && !c} />
      {c && (
        <>
          <p><b>{c.title}</b></p>
          <div className="alert err"><b>Não tem como desfazer.</b> Some o cartão{gone && <> com {gone}</>}.</div>
          {(c.payments > 0 || c.signed > 0) && (
            <div className="alert warn">
              {c.payments > 0 && <><b>Este cartão tem {c.payments} pagamento(s) lançado(s){c.received > 0 && `, ${c.received} já recebido(s)`}.</b> Eles somem do financeiro e das comissões. </>}
              {c.signed > 0 && <><b>Tem {c.signed} documento(s) assinado(s) pelo cliente.</b> </>}
              Se for só para tirar da frente, use Arquivar cartão.
            </div>
          )}
          <p className="small">{c.isCopy ? 'O cartão do projeto continua no quadro; some só esta cópia.' : 'O projeto do Dinabox, os lotes, a agenda, o cliente e os orçamentos continuam.'}</p>
          <label className="f">Motivo
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: cartão repetido, criado errado" autoFocus />
          </label>
          <label className="f" style={{ marginTop: 10 }}>Senha do administrador (a mesma que ele usa para entrar)
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && run()} autoComplete="new-password" />
          </label>
        </>
      )}
    </Modal>
  );
}
