import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal, StatusBadge } from '../ui';

type Preview = {
  project: { id: string; code: string; name: string; client: string | null };
  lots: { id: string; code: string; status: string }[];
  approved: boolean; itemsTaken: number; volumes: number; shipped: number;
  cards: { id: string; number: number; title: string }[];
};

/** Botão "Excluir projeto" (permissão "Excluir projeto"), com a mesma confirmação do lote: motivo + código digitado. */
export function DeleteProjectButton({ projectId, onDone, compact }: { projectId: string; onDone: () => void; compact?: boolean }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  if (!can('projects.delete')) return null;
  return (
    <>
      <button className={compact ? 'danger small' : 'danger'} onClick={() => setOpen(true)}>{compact ? '🗑 Excluir' : '🗑 Excluir projeto'}</button>
      {open && <DeleteProjectModal projectId={projectId} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onDone(); }} />}
    </>
  );
}

function DeleteProjectModal({ projectId, onClose, onDone }: { projectId: string; onClose: () => void; onDone: () => void }) {
  const { data, error, loading } = useLoad<Preview>(() => api.get(`/projects/${projectId}/exclusao`), [projectId]);
  const [confirm, setConfirm] = useState('');
  const [reason, setReason] = useState('');
  const [returnStock, setReturnStock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const p = data?.project;
  const blocked = !!data?.lots.length;
  const ok = !!p && !blocked && confirm.trim() === p.code && reason.trim().length >= 3;
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.del(`/projects/${projectId}`, { confirm: confirm.trim(), reason: reason.trim(), returnStock });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title={p ? `Excluir o projeto ${p.code}?` : 'Excluir projeto'} onClose={onClose}
      actions={<><button onClick={onClose}>✕ {blocked ? 'Fechar' : 'Cancelar'}</button>{!blocked && <button className="danger-solid" disabled={!ok || busy} onClick={run}>{busy ? 'Excluindo…' : '🗑 Excluir de vez'}</button>}</>}>
      <ErrorBox error={error ?? err} />
      <Loading show={loading && !data} />
      {data && p && <p><b>{p.name}</b>{p.client ? ` · ${p.client}` : ''}</p>}
      {data && blocked && (
        <>
          <div className="alert warn"><b>Este projeto tem lote.</b> Exclua primeiro o(s) lote(s) abaixo; depois volte aqui para excluir o projeto.</div>
          <ul>{data.lots.map((l) => <li key={l.id}><Link to={`/lotes/${l.id}`}>Lote {l.code}</Link> <StatusBadge status={l.status} /></li>)}</ul>
        </>
      )}
      {data && p && !blocked && (
        <>
          <div className="alert err">
            <b>Não tem como desfazer.</b> Some o projeto, o que foi buscado no Dinabox e as aprovações dele
            {data.volumes > 0 && <>, e também {data.volumes} volume(s) embalado(s){data.shipped > 0 && <> (<b>{data.shipped} já carregado(s)</b>)</>}</>}.
            {data.approved && <> Este projeto <b>já foi aprovado</b>.</>}
          </div>
          <p className="small">
            {data.cards.length > 0 && <>O cartão do quadro ({data.cards.map((c) => `#${c.number}`).join(', ')}) continua, com um aviso da exclusão. </>}
            Agenda, assistência e orçamentos continuam. Depois dá para buscar o mesmo código no Dinabox de novo.
          </p>
          {data.itemsTaken > 0 && (
            <label className="row" style={{ gap: 8, alignItems: 'center' }}>
              <input type="checkbox" checked={returnStock} onChange={(e) => setReturnStock(e.target.checked)} />
              <span>Devolver ao estoque o material baixado na aprovação ({data.itemsTaken} item(ns)). Desmarque se já foi usado.</span>
            </label>
          )}
          <label className="f" style={{ marginTop: 10 }}>Motivo
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: buscado errado, projeto de teste" autoFocus />
          </label>
          <label className="f" style={{ marginTop: 10 }}>Para confirmar, digite o código do projeto: <b>{p.code}</b>
            <input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </label>
        </>
      )}
    </Modal>
  );
}
