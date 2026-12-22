import { useState } from 'react';
import { ErrorBox, Modal } from '../ui';
import { api } from '../api';
import { fmtMoney } from '../board/common';
import { Quote } from './Quotes';

/** Peças usadas pela tela do orçamento: buscar ambiente no Dinabox e marcar se o cliente aprovou ou recusou. */
export type DinaboxRef = { code: string; title: string; customer: string | null; description: string; reference: { parts: number; hardware: number; total: number }; modules: unknown[] };


export function DinaboxPick({ codes, onClose, onAdd }: { codes: string[]; onClose: () => void; onAdd: (r: DinaboxRef, useRef: boolean) => void }) {
  const [code, setCode] = useState(codes[0] ?? '');
  const [r, setR] = useState<DinaboxRef | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function load() {
    setErr(null);
    setR(null);
    try {
      setR(await api.get<DinaboxRef>(`/orcamentos/dinabox/${encodeURIComponent(code.trim())}`));
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  return (
    <Modal title="Trazer do Dinabox" onClose={onClose} wide actions={<>
      <button onClick={onClose}>✕ Cancelar</button>
      {r && r.reference.total > 0 && <button onClick={() => onAdd(r, true)}>Incluir com o valor do Dinabox</button>}
      {r && <button className="primary" onClick={() => onAdd(r, false)}>Incluir sem valor</button>}
    </>}>
      <div className="row" style={{ gap: 6 }}>
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Número do projeto no Dinabox" autoFocus onKeyDown={(e) => e.key === 'Enter' && load()} />
        <button onClick={load} disabled={!code.trim()}>🔍 Buscar</button>
      </div>
      <p className="muted small">Usa o projeto como foi buscado por último em Projetos Dinabox. Vira um ambiente com a lista de módulos, materiais e ferragens na descrição.</p>
      <ErrorBox error={err} />
      {r && (
        <>
          <h3 style={{ marginBottom: 4 }}>{r.title}{r.customer && <span className="muted small"> · {r.customer}</span>}</h3>
          <pre className="dina-desc">{r.description}</pre>
          {r.reference.total > 0 && (
            <p className="small">Preço de venda que vem nas tabelas do Dinabox: <strong>{fmtMoney(r.reference.total)}</strong> <span className="muted">(peças {fmtMoney(r.reference.parts)} + ferragens {fmtMoney(r.reference.hardware)}). Use só se as tabelas do Dinabox estiverem com os preços de vocês.</span></p>
          )}
        </>
      )}
    </Modal>
  );
}

export function Decide({ approved, q, total, onClose, onSend }: { approved: boolean; q: Quote; total: number; onClose: () => void; onSend: (note: string | null, setCardValue: boolean) => void }) {
  const [note, setNote] = useState('');
  const [card, setCard] = useState(true);
  return (
    <Modal title={approved ? 'Cliente aprovou o orçamento' : 'Cliente recusou'} onClose={onClose}
      actions={<><button onClick={onClose}>← Voltar</button><button className={approved ? 'primary' : 'danger'} disabled={!approved && !note.trim()} onClick={() => onSend(note.trim() || null, card)}>{approved ? `Aprovar ${fmtMoney(total)}` : 'Marcar como recusado'}</button></>}>
      <label className="f">{approved ? 'Observação (opcional)' : 'Motivo'}<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} autoFocus placeholder={approved ? 'Ex.: fechou com entrada no PIX' : 'Ex.: achou caro, fechou com outro'} /></label>
      {approved && q.card && (
        <label className="small" style={{ display: 'block', marginTop: 8 }}>
          <input type="checkbox" checked={card} onChange={(e) => setCard(e.target.checked)} /> Pôr {fmtMoney(total)} como valor do contrato no projeto #{q.card.number}{q.card.saleValue ? ` (hoje ${fmtMoney(q.card.saleValue)})` : ''}
        </label>
      )}
      {approved && !q.card && <p className="muted small">Este orçamento não está ligado a um projeto do quadro: o valor fica só aqui{q.deal ? ' e no atendimento do CRM' : ''}.</p>}
    </Modal>
  );
}
