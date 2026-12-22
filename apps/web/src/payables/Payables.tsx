import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { localMonth, monthName, shift } from '../board/Sales';
import { Supplier, day, money } from '../purchases/common';
import { toNum } from '../stock/Stock';

export type Payable = {
  id: string; number: number; description: string; category: string; supplier: { id: string; name: string; phone: string | null } | null; payee: string | null;
  purchaseOrder: { id: string; number: number } | null; document: string | null; amount: number; dueDate: string;
  installment: number | null; installments: number | null; groupId: string | null;
  paidAt: string | null; paidAmount: number | null; paidBy: string | null; method: string | null; note: string | null; cancelledAt: string | null;
  createdBy: string; status: 'A_PAGAR' | 'HOJE' | 'VENCIDA' | 'PAGA' | 'CANCELADA';
};
type List = {
  month: string; items: Payable[]; previous: Payable[];
  totals: { month: number; paid: number; open: number; overdueMonth: number; previous: number; previousCount: number; overdueAll: number; overdueAllCount: number; next7: number; next7Count: number };
  byCategory: { category: string; total: number; paid: number; count: number }[];
};

export const PAY_STATUS: Record<Payable['status'], [string, string]> = {
  A_PAGAR: ['A pagar', 'info'], HOJE: ['Vence hoje', 'warn'], VENCIDA: ['Vencida', 'err'], PAGA: ['Paga', 'ok'], CANCELADA: ['Cancelada', ''],
};
const METHODS = ['PIX', 'Boleto', 'Transferência', 'Dinheiro', 'Cartão', 'Cheque'];
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const who = (p: Payable) => p.supplier?.name ?? p.payee ?? '';

/** Contas a pagar do mês: vencidas, a vencer e pagas, com parcelas e contas que se repetem. */
export default function Payables() {
  const { can } = useAuth();
  const manage = can('payables.manage');
  const [month, setMonth] = useState(localMonth());
  const [filter, setFilter] = useState<'' | 'abertas' | 'VENCIDA' | 'PAGA' | 'anteriores'>('');
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useLoad<List>(() => api.get(`/contas-pagar?mes=${month}`), [month]);
  const [form, setForm] = useState<Payable | 'new' | null>(null);
  const [paying, setPaying] = useState<Payable | null>(null);
  const [cancel, setCancel] = useState<Payable | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const t = data?.totals;

  const list = useMemo(() => {
    let l = filter === 'anteriores' ? data?.previous ?? [] : data?.items ?? [];
    if (filter === 'abertas') l = l.filter((p) => p.status === 'A_PAGAR' || p.status === 'HOJE' || p.status === 'VENCIDA');
    if (filter === 'VENCIDA' || filter === 'PAGA') l = l.filter((p) => p.status === filter);
    if (cat) l = l.filter((p) => p.category === cat);
    if (q) l = l.filter((p) => `${p.description} ${who(p)} ${p.document ?? ''}`.toLowerCase().includes(q.toLowerCase()));
    return l;
  }, [data, filter, cat, q]);
  const pick = (f: typeof filter) => setFilter(filter === f ? '' : f);

  async function unpay(p: Payable) {
    setErr(null);
    try {
      await api.post(`/contas-pagar/${p.id}/desfazer-pagamento`, {});
      reload();
    } catch (x) {
      setErr((x as Error).message);
    }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Contas a pagar · {monthName(month).toLowerCase()}</h1>
          <p className="muted">Uma conta só fica paga quando alguém marca, com a data e o valor pago. As vencidas de meses anteriores aparecem até serem pagas.</p>
        </div>
        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
          <button onClick={() => setMonth(shift(month, -1))} aria-label="Mês anterior">‹</button>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <button onClick={() => setMonth(shift(month, 1))} aria-label="Próximo mês">›</button>
          {manage && <button className="primary" onClick={() => setForm('new')}>Nova conta</button>}
        </div>
      </div>
      <ErrorBox error={error || err} />
      <Loading show={loading && !data} />
      {t && (
        <div className="ov-kpis stock-kpi-row">
          <button className={`ov-kpi ${t.overdueAllCount ? 'err' : 'ok'}${filter === 'VENCIDA' || filter === 'anteriores' ? ' on' : ''}`} onClick={() => pick(t.previousCount ? 'anteriores' : 'VENCIDA')}>
            <span className="ov-kpi-v">{money(t.overdueAll)}</span><span className="ov-kpi-l">Vencidas e não pagas</span><span className="ov-kpi-h">{t.overdueAllCount} conta(s), de todos os meses</span>
          </button>
          <div className={`ov-kpi${t.next7Count ? ' warn' : ''}`}><span className="ov-kpi-v">{money(t.next7)}</span><span className="ov-kpi-l">Vencem nos próximos 7 dias</span><span className="ov-kpi-h">{t.next7Count} conta(s)</span></div>
          <button className={`ov-kpi${filter === 'abertas' ? ' on' : ''}`} onClick={() => pick('abertas')}>
            <span className="ov-kpi-v">{money(t.open)}</span><span className="ov-kpi-l">Falta pagar no mês</span><span className="ov-kpi-h">de {money(t.month)} com vencimento no mês</span>
          </button>
          <button className={`ov-kpi ok${filter === 'PAGA' ? ' on' : ''}`} onClick={() => pick('PAGA')}>
            <span className="ov-kpi-v">{money(t.paid)}</span><span className="ov-kpi-l">Pago (vencimento no mês)</span><span className="ov-kpi-h">valor pago, com juros ou desconto</span>
          </button>
        </div>
      )}
      {data && (
        <div className="lot-two pay-two">
          <div className="panel" style={{ padding: 0 }}>
            <div className="row" style={{ padding: '12px 16px 6px', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input placeholder="Buscar descrição, fornecedor ou documento" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 260 }} />
              {(filter || cat) && <button className="link" onClick={() => { setFilter(''); setCat(''); }}>ver todas</button>}
              {filter === 'anteriores' && <span className="muted small">Vencidas de meses anteriores</span>}
            </div>
            <table className="tbl">
              <thead><tr><th>Vencimento</th><th>Conta</th><th>Categoria</th><th className="num">Valor</th><th>Situação</th><th></th></tr></thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id} className={p.status === 'CANCELADA' ? 'muted' : ''}>
                    <td>{day(p.dueDate)}</td>
                    <td>
                      <strong>{p.description}</strong>{p.installment && <span className="muted small"> · {p.installment}/{p.installments}</span>}
                      <div className="muted small">
                        {who(p) || '—'}{p.document && ` · ${p.document}`}
                        {p.purchaseOrder && <> · <Link to={`/compras/${p.purchaseOrder.id}`}>pedido de compra {p.purchaseOrder.number}</Link></>}
                      </div>
                    </td>
                    <td className="small">{p.category}</td>
                    <td className="num">{money(p.amount)}{p.paidAmount != null && p.paidAmount !== p.amount && <div className="muted small">pago {money(p.paidAmount)}</div>}</td>
                    <td>
                      <span className={`badge ${PAY_STATUS[p.status][1]}`}>{PAY_STATUS[p.status][0]}</span>
                      {p.paidAt && <div className="muted small">{day(p.paidAt)}{p.method ? ` · ${p.method}` : ''}</div>}
                    </td>
                    <td><div className="row" style={{ gap: 4, justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'nowrap' }}>
                      {manage && !p.paidAt && !p.cancelledAt && <button className="primary small-btn" onClick={() => setPaying(p)}>Pagar</button>}
                      {manage && !p.cancelledAt && <button className="small-btn" onClick={() => setForm(p)}>✏️ Editar</button>}
                      {manage && p.paidAt && <button className="link" onClick={() => unpay(p)}>desfazer</button>}
                      {manage && !p.paidAt && !p.cancelledAt && <button className="link danger-link" onClick={() => setCancel(p)}>cancelar</button>}
                    </div></td>
                  </tr>
                ))}
                {!list.length && <tr><td colSpan={6} className="muted">{data.items.length || data.previous.length ? 'Nada com esse filtro.' : 'Nenhuma conta com vencimento neste mês.'}</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="panel">
            <h2 style={{ marginTop: 0 }}>Por categoria</h2>
            {data.byCategory.length ? (
              <div className="dash-bars">
                {data.byCategory.map((c) => {
                  const max = data.byCategory[0].total || 1;
                  return (
                    <button key={c.category} className={`dash-bar rep-bar pay-cat${cat === c.category ? ' on' : ''}`} onClick={() => setCat(cat === c.category ? '' : c.category)}>
                      <span className="dash-bar-l">{c.category}</span>
                      <span className="dash-bar-t"><span style={{ width: `${(c.total / max) * 100}%` }} /></span>
                      <span className="dash-bar-v">{money(c.total)}</span>
                    </button>
                  );
                })}
              </div>
            ) : <p className="muted small">Nenhuma conta neste mês.</p>}
            <p className="muted small" style={{ marginBottom: 0 }}>O saldo do mês (recebido − pago) fica em <Link to="/relatorios">Relatórios › Financeiro</Link>.</p>
          </div>
        </div>
      )}
      {form && <PayableForm payable={form === 'new' ? null : form} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />}
      {paying && <PayModal p={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); reload(); }} />}
      {cancel && <CancelModal p={cancel} onClose={() => setCancel(null)} onDone={() => { setCancel(null); reload(); }} />}
    </div>
  );
}

/** Nova conta (com parcelas ou repetição mensal) ou editar uma conta. Também usada no pedido de compra. */
export function PayableForm({ payable, start, onClose, onSaved }: {
  payable: Payable | null; start?: { description: string; category?: string; supplierId: string; purchaseOrderId: string; amount: number }; onClose: () => void; onSaved: () => void;
}) {
  const cats = useLoad<string[]>(() => api.get('/contas-pagar/categorias'), []);
  const sups = useLoad<Supplier[]>(() => api.get('/compras/fornecedores').catch(() => []), []);
  const paid = !!payable?.paidAt;
  const [f, setF] = useState({
    description: payable?.description ?? start?.description ?? '', category: payable?.category ?? start?.category ?? '',
    supplierId: payable?.supplier?.id ?? start?.supplierId ?? '', payee: payable?.payee ?? '', document: payable?.document ?? '',
    amount: payable ? String(payable.amount).replace('.', ',') : start ? String(start.amount).replace('.', ',') : '',
    dueDate: payable?.dueDate ?? '', installments: '1', mode: 'dividir' as 'dividir' | 'repetir', note: payable?.note ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const n = Math.max(1, Math.trunc(Number(f.installments) || 1));
  const value = toNum(f.amount || '0');
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const base = { description: f.description, category: f.category, supplierId: f.supplierId || null, payee: f.supplierId ? null : f.payee || null, document: f.document || null, note: f.note || null };
      if (payable) await api.patch(`/contas-pagar/${payable.id}`, paid ? base : { ...base, amount: f.amount, dueDate: f.dueDate });
      else await api.post('/contas-pagar', { ...base, amount: f.amount, dueDate: f.dueDate, installments: n, mode: f.mode, purchaseOrderId: start?.purchaseOrderId ?? null });
      onSaved();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={payable ? `Conta nº ${payable.number}` : start ? 'Lançar no contas a pagar' : 'Nova conta a pagar'} onClose={onClose} wide
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy || !f.description.trim() || !f.category.trim() || (!paid && (!f.amount || !f.dueDate))} onClick={save}>{busy ? 'Salvando…' : payable ? 'Salvar' : n > 1 ? `Lançar ${n} contas` : 'Lançar conta'}</button></>}>
      <datalist id="pay-cats">{(cats.data ?? []).map((c) => <option key={c} value={c} />)}</datalist>
      <div className="form-grid">
        <label className="f">Descrição<input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} autoFocus placeholder="Ex.: Boleto chapas, aluguel do galpão" /></label>
        <label className="f">Categoria<input list="pay-cats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} placeholder="Escolha ou escreva" /></label>
        <label className="f">Fornecedor
          <select value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })}>
            <option value="">— nenhum (escrever abaixo) —</option>
            {(sups.data ?? []).filter((s) => s.active || s.id === f.supplierId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        {!f.supplierId && <label className="f">Favorecido<input value={f.payee} onChange={(e) => setF({ ...f, payee: e.target.value })} placeholder="Ex.: Cemig, imobiliária" /></label>}
        <label className="f">Nota fiscal / boleto<input value={f.document} onChange={(e) => setF({ ...f, document: e.target.value })} /></label>
        <label className="f">{!payable && n > 1 && f.mode === 'dividir' ? 'Valor total (R$)' : 'Valor (R$)'}<input value={f.amount} disabled={paid} onChange={(e) => setF({ ...f, amount: e.target.value })} inputMode="decimal" /></label>
        <label className="f">{!payable && n > 1 ? '1º vencimento' : 'Vencimento'}<input type="date" value={f.dueDate} disabled={paid} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></label>
      </div>
      {!payable && (
        <div className="row" style={{ marginTop: 12, gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <label className="f">Quantas vezes<input type="number" min={1} max={120} value={f.installments} onChange={(e) => setF({ ...f, installments: e.target.value })} style={{ width: 90 }} /></label>
          {n > 1 && (
            <div className="row" style={{ gap: 12 }}>
              <label className="small"><input type="radio" checked={f.mode === 'dividir'} onChange={() => setF({ ...f, mode: 'dividir' })} /> Dividir o valor em {n} parcelas{value ? ` de ${money(value / n)}` : ''}</label>
              <label className="small"><input type="radio" checked={f.mode === 'repetir'} onChange={() => setF({ ...f, mode: 'repetir' })} /> Repetir o mesmo valor {n} meses (aluguel, energia…)</label>
            </div>
          )}
        </div>
      )}
      {paid && <p className="muted small">Conta paga: para mudar valor ou vencimento, desfaça o pagamento.</p>}
      <label className="f" style={{ marginTop: 12 }}>Observação<input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      <ErrorBox error={err} />
    </Modal>
  );
}

function PayModal({ p, onClose, onDone }: { p: Payable; onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState(todayIso());
  const [amount, setAmount] = useState(String(p.amount).replace('.', ','));
  const [method, setMethod] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/contas-pagar/${p.id}/pagar`, { paidAt: date, paidAmount: amount, method: method || null });
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={`Pagar: ${p.description}`} onClose={onClose}
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy || !date || !amount} onClick={save}>{busy ? 'Salvando…' : 'Marcar como paga'}</button></>}>
      <p className="muted small" style={{ marginTop: 0 }}>{who(p)} · vencimento {day(p.dueDate)} · {money(p.amount)}</p>
      <div className="form-grid">
        <label className="f">Pago em<input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} autoFocus /></label>
        <label className="f">Valor pago (R$)<input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /></label>
        <label className="f">Forma
          <select value={method} onChange={(e) => setMethod(e.target.value)}><option value="">—</option>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
        </label>
      </div>
      <ErrorBox error={err} />
    </Modal>
  );
}

function CancelModal({ p, onClose, onDone }: { p: Payable; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [next, setNext] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    try {
      await api.post(`/contas-pagar/${p.id}/cancelar`, { reason, next });
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  return (
    <Modal title={`Cancelar: ${p.description}`} onClose={onClose}
      actions={<><button onClick={onClose}>← Voltar</button><button className="danger" disabled={!reason.trim()} onClick={save}>Cancelar conta</button></>}>
      <label className="f">Motivo<textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></label>
      {p.groupId && <label className="small" style={{ display: 'block', marginTop: 8 }}><input type="checkbox" checked={next} onChange={(e) => setNext(e.target.checked)} /> Cancelar também as próximas parcelas não pagas ({p.installment}/{p.installments} em diante)</label>}
      <ErrorBox error={err} />
    </Modal>
  );
}
