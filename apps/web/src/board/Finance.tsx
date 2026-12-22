import { useState } from 'react';
import { api } from '../api';
import { ErrorBox } from '../ui';

export type Payment = { id: string; description: string; amount: number; date: string; receivedAt: string | null };
export type FinanceData = { payments: Payment[]; total: number; received: number; pending: number; overdue: number };

export const CANCEL_PENDING = 'AGUARDANDO CANCELAMENTO';

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const today = () => new Date().toLocaleDateString('sv-SE');

/** Alerta "PROJETO SEM INFORMAÇÕES FINANCEIRAS" (cartão e quadro). */
export function FinanceMissing({ why }: { why: string[] }) {
  return (
    <div className="alert err finance-missing">
      <b>⚠ PROJETO SEM INFORMAÇÕES FINANCEIRAS</b>
      <span className="small">Falta preencher: {why.join(' e ')}. Preencha na seção Financeiro, mais abaixo.</span>
    </div>
  );
}

/**
 * Seção Financeiro do cartão: lista de pagamentos (descrição, valor, data), ordenada por data, com total previsto,
 * recebido e a receber. "Recebido" é uma marcação de quem confere o pagamento: nunca é presumido.
 */
export function FinanceBox({ cardId, data, saleValue, manage, onChanged }: { cardId: string; data: FinanceData; saleValue: number | null; manage: boolean; onChanged: (d: FinanceData) => void }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<FinanceData>) => {
    setBusy(true);
    setErr(null);
    try {
      onChanged(await fn());
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const diff = saleValue != null ? Math.round((saleValue - data.total) * 100) / 100 : null;
  const todayIso = today();
  return (
    <div className="fin">
      <div className="fin-sum">
        <div><span>Total previsto</span><b>{brl(data.total)}</b></div>
        <div className="ok"><span>Recebido</span><b>{brl(data.received)}</b></div>
        <div className={data.pending > 0 ? 'warn' : ''}><span>A receber</span><b>{brl(data.pending)}</b></div>
        {data.overdue > 0 && <div className="err"><span>Vencido sem receber</span><b>{brl(data.overdue)}</b></div>}
      </div>
      {diff !== null && data.payments.length > 0 && diff !== 0 && (
        <p className="small warn-text" style={{ margin: '0 0 8px' }}>
          Os pagamentos somam {brl(data.total)}, {diff > 0 ? `faltam ${brl(diff)} para` : `${brl(-diff)} a mais que`} o valor do contrato ({brl(saleValue!)}).
        </p>
      )}
      <ErrorBox error={err} />
      {data.payments.length > 0 ? (
        <table className="fin-table">
          <thead><tr><th>Descrição</th><th className="num">Valor</th><th>Data</th><th>Situação</th>{manage && <th />}</tr></thead>
          <tbody>
            {data.payments.map((p) => editing === p.id ? (
              <PaymentForm key={p.id} initial={p} busy={busy} onCancel={() => setEditing(null)}
                onSave={async (b) => { if (await run(() => api.patch(`/board/cards/${cardId}/pagamentos/${p.id}`, b))) setEditing(null); }} />
            ) : (
              <tr key={p.id}>
                <td>{p.description}</td>
                <td className="num">{brl(p.amount)}</td>
                <td>{br(p.date)}</td>
                <td>
                  {manage ? (
                    <label className="fin-check" title="Marque só quando o dinheiro entrou de fato">
                      <input type="checkbox" checked={!!p.receivedAt} disabled={busy} onChange={(e) => run(() => api.patch(`/board/cards/${cardId}/pagamentos/${p.id}`, { received: e.target.checked }))} />
                      {p.receivedAt ? <span className="badge ok">Recebido</span> : p.date < todayIso ? <span className="badge err">Vencido</span> : <span className="badge warn">A receber</span>}
                    </label>
                  ) : p.receivedAt ? <span className="badge ok">Recebido</span> : p.date < todayIso ? <span className="badge err">Vencido</span> : <span className="badge warn">A receber</span>}
                </td>
                {manage && (
                  <td className="fin-actions">
                    <button type="button" className="link small" onClick={() => setEditing(p.id)}>✏️ Editar</button>
                    <button type="button" className="link small danger-text" onClick={() => window.confirm(`Excluir o pagamento "${p.description}" de ${brl(p.amount)}?`) && run(() => api.del(`/board/cards/${cardId}/pagamentos/${p.id}`))}>🗑️ Excluir</button>
                  </td>
                )}
              </tr>
            ))}
            {adding && (
              <PaymentForm busy={busy} onCancel={() => setAdding(false)}
                onSave={async (b) => { if (await run(() => api.post(`/board/cards/${cardId}/pagamentos`, b))) setAdding(false); }} />
            )}
          </tbody>
        </table>
      ) : adding ? (
        <table className="fin-table"><tbody><PaymentForm busy={busy} onCancel={() => setAdding(false)} onSave={async (b) => { if (await run(() => api.post(`/board/cards/${cardId}/pagamentos`, b))) setAdding(false); }} /></tbody></table>
      ) : (
        <p className="muted small">Nenhum pagamento lançado ainda.</p>
      )}
      {manage && !adding && <button type="button" className="primary fin-add" onClick={() => { setAdding(true); setEditing(null); }}>+ ADICIONAR PAGAMENTO</button>}
    </div>
  );
}

function PaymentForm({ initial, busy, onSave, onCancel }: { initial?: Payment; busy: boolean; onSave: (b: Record<string, unknown>) => void; onCancel: () => void }) {
  const [description, setDescription] = useState(initial?.description ?? '');
  const [amount, setAmount] = useState(initial ? initial.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '');
  const [date, setDate] = useState(initial?.date ?? today());
  const [received, setReceived] = useState(!!initial?.receivedAt);
  const ok = description.trim() && /\d/.test(amount) && date;
  const save = () => ok && onSave({ description, amount, date, received });
  return (
    <tr className="fin-form" onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), save())}>
      <td><input autoFocus value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ex.: Entrada, 2ª parcela" aria-label="Descrição" /></td>
      <td><input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" inputMode="decimal" aria-label="Valor (R$)" className="num" /></td>
      <td><input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Data" /></td>
      <td><label className="fin-check"><input type="checkbox" checked={received} onChange={(e) => setReceived(e.target.checked)} /> Já recebido</label></td>
      <td className="fin-actions">
        <button type="button" className="primary small" disabled={busy || !ok} onClick={save}>💾 Salvar</button>
        <button type="button" className="link small" onClick={onCancel}>✕ Cancelar</button>
      </td>
    </tr>
  );
}
