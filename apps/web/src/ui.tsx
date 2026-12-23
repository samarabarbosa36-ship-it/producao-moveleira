import { ReactNode, useEffect } from 'react';

export function Modal({ title, onClose, children, actions, wide }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={wide ? 'modal wide' : 'modal'} role="dialog" aria-label={title}>
        <h2 className="modal-t"><span>{title}</span><button type="button" className="modal-x" onClick={onClose} aria-label="Fechar">✕</button></h2>
        {children}
        {actions && <div className="actions">{actions}</div>}
      </div>
    </div>
  );
}

export function ErrorBox({ error }: { error?: string | null }) {
  return error ? <div className="alert err">{error}</div> : null;
}

export function Loading({ show }: { show: boolean }) {
  return show ? <p className="muted">Carregando…</p> : null;
}

export const STATUS_CLASS: Record<string, string> = {
  IMPORTADO: 'info', EM_CONFERENCIA: 'warn', AGUARDANDO_PLANO: 'warn', PLANO_GERADO: 'info',
  AGUARDANDO_LIBERACAO: 'warn', LIBERADO: 'ok', EM_PRODUCAO: 'info', FINALIZADO: 'ok',
  COM_PENDENCIAS: 'err', CANCELADO: '', AGUARDANDO_IMPORTACAO: '',
};

export const STATUS_LABEL: Record<string, string> = {
  AGUARDANDO_IMPORTACAO: 'Aguardando importação', IMPORTADO: 'Importado', EM_CONFERENCIA: 'Em conferência',
  AGUARDANDO_PLANO: 'Aguardando plano de corte', PLANO_GERADO: 'Plano de corte gerado',
  AGUARDANDO_LIBERACAO: 'Aguardando liberação', LIBERADO: 'Liberado para produção', EM_PRODUCAO: 'Em produção',
  FINALIZADO: 'Finalizado', COM_PENDENCIAS: 'Com pendências', CANCELADO: 'Cancelado',
};

/** Tipo do lote: produção normal (veio do CSV) ou avaria (lote de reposição criado na tela Avarias). */
export function LotKindBadge({ lot, short }: { lot: { sourceLot?: { code: string } | null; sourceLotId?: string | null; origin?: string | null }; short?: boolean }) {
  const avaria = !!(lot.sourceLot || lot.sourceLotId);
  if (avaria) {
    const title = lot.sourceLot ? `Lote de avaria: repõe peças avariadas do lote ${lot.sourceLot.code}` : 'Lote de avaria (reposição)';
    return <span className="badge lot-kind avaria" title={title}>⚠ Avaria{!short && lot.sourceLot ? ` · lote ${lot.sourceLot.code}` : ''}</span>;
  }
  if (lot.origin === 'MANUAL') return <span className="badge lot-kind manual" title="Lote criado à mão (peças digitadas em Lotes › Criar lote manual)">✎ Manual</span>;
  if (lot.origin === 'DINABOX') return <span className="badge lot-kind normal" title="Lote de produção gerado do projeto do Dinabox">Produção · Dinabox</span>;
  return <span className="badge lot-kind normal" title="Lote de produção normal, importado do CSV do Speedy">Produção</span>;
}

export const isAvariaLot = (lot: { sourceLot?: unknown; sourceLotId?: string | null }) => !!(lot.sourceLot || lot.sourceLotId);

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${STATUS_CLASS[status] ?? ''}`}>{STATUS_LABEL[status] ?? status}</span>;
}

/** Paginação simples no cliente para tabelas grandes (lotes de até milhares de peças). */
export function Pager({ page, total, size, onPage }: { page: number; total: number; size: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <div className="row" style={{ marginTop: 8 }}>
      <button disabled={page <= 0} onClick={() => onPage(page - 1)}>Anterior</button>
      <span className="muted">Página {page + 1} de {pages} ({total} linhas)</span>
      <button disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>Próxima</button>
    </div>
  );
}
