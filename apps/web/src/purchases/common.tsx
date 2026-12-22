import { useState } from 'react';
import { api } from '../api';
import { ErrorBox, Modal } from '../ui';
import { ProductPicker, StockItem, fmt, toNum, u } from '../stock/Stock';

export type Supplier = {
  id: string; name: string; document: string | null; contact: string | null; phone: string | null; email: string | null; city: string | null; notes: string | null; active: boolean;
  openOrders?: number; orders?: number; lastOrderAt?: string | null;
};
export type OrderItem = {
  id: string; productId: string; product: { id: string; code: string; name: string; unit: string; location: string | null };
  quantity: number; unitCost: number | null; received: number; pending: number; projects: string[]; total: number | null;
};
export type Order = {
  id: string; number: number; status: 'RASCUNHO' | 'ENVIADO' | 'PARCIAL' | 'RECEBIDO' | 'CANCELADO'; supplier: Supplier; expectedDate: string | null; note: string | null;
  createdBy: { name: string }; createdAt: string; sentAt: string | null; receivedAt: string | null; cancelledAt: string | null;
  items: OrderItem[]; total: number; noCost: number; late: boolean;
};

export const ORDER_STATUS: Record<Order['status'], [string, string]> = {
  RASCUNHO: ['Rascunho', ''], ENVIADO: ['Esperando chegar', 'info'], PARCIAL: ['Chegou em parte', 'warn'], RECEBIDO: ['Recebido', 'ok'], CANCELADO: ['Cancelado', 'err'],
};
export const money = (v: number | null | undefined) => (v == null ? '' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
export const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '');
export const fmtPhone = (p: string | null | undefined) => (p ? p.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '');
export const waUrl = (p: string, text: string) => `https://wa.me/${p}?text=${encodeURIComponent(text)}`;

export type Line = { k: number; productId: string; qty: string; cost: string };
const numText = (v: number | null | undefined) => (v == null ? '' : String(Math.round(v * 10000) / 10000).replace('.', ','));
export const toLines = (rows: { productId: string; quantity: number; unitCost: number | null }[]): Line[] =>
  rows.length ? rows.map((r, i) => ({ k: i + 1, productId: r.productId, qty: numText(r.quantity), cost: numText(r.unitCost) })) : [{ k: 1, productId: '', qty: '', cost: '' }];

/** Novo pedido (ou editar o rascunho): fornecedor, previsão, observação e itens. */
export function OrderForm({ order, suppliers, products, start, onClose, onSaved }: {
  order?: Order; suppliers: Supplier[]; products: StockItem[];
  start?: { supplierId?: string; lines: Line[] }; onClose: () => void; onSaved: (o: Order) => void;
}) {
  const [supplierId, setSupplierId] = useState(order?.supplier.id ?? start?.supplierId ?? '');
  const [expected, setExpected] = useState(order?.expectedDate?.slice(0, 10) ?? '');
  const [note, setNote] = useState(order?.note ?? '');
  const [rows, setRows] = useState<Line[]>(order ? toLines(order.items) : start?.lines ?? toLines([]));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: number, patch: Partial<Line>) => setRows((r) => r.map((x) => (x.k === k ? { ...x, ...patch } : x)));
  const ok = rows.filter((r) => r.productId && r.qty);
  const total = ok.reduce((a, r) => a + (r.cost ? toNum(r.qty) * toNum(r.cost) : 0), 0);
  const active = suppliers.filter((s) => s.active || s.id === supplierId);
  async function save() {
    setErr(null);
    setBusy(true);
    try {
      const body = { supplierId, expectedDate: expected || null, note: note || null, items: ok.map((r) => ({ productId: r.productId, quantity: toNum(r.qty), unitCost: r.cost ? toNum(r.cost) : null })) };
      const o = order ? await api.patch<Order>(`/compras/pedidos/${order.id}`, body) : await api.post<Order>('/compras/pedidos', body);
      onSaved(o);
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={order ? `Pedido de compra nº ${order.number}` : 'Novo pedido de compra'} onClose={onClose} wide
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy || !ok.length || !supplierId} onClick={save}>{busy ? 'Salvando…' : order ? 'Salvar' : `Criar pedido com ${ok.length} item(ns)`}</button></>}>
      <datalist id="stock-products">{products.map((p) => <option key={p.id} value={`${p.code} · ${p.name}`} />)}</datalist>
      <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
        <label className="f">Fornecedor
          <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} style={{ minWidth: 260 }}>
            <option value="">Escolha…</option>
            {active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="f">Previsão de chegada<input type="date" value={expected} onChange={(e) => setExpected(e.target.value)} /></label>
        <label className="f" style={{ flex: 1, minWidth: 220 }}>Observação<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Condição de pagamento, frete…" /></label>
      </div>
      {!active.length && <p className="notice small">Cadastre o fornecedor em Estoque › Fornecedores antes de fazer o pedido.</p>}
      <table>
        <thead><tr><th style={{ width: '52%' }}>Produto</th><th>Quantidade</th><th>Custo unit. (R$)</th><th className="num">Total</th><th></th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const p = products.find((x) => x.id === r.productId);
            return (
              <tr key={r.k}>
                <td>
                  <ProductPicker items={products} value={r.productId} onChange={(id) => {
                    const np = products.find((x) => x.id === id);
                    set(r.k, { productId: id, cost: r.cost || (np?.cost != null ? numText(np.cost) : '') });
                  }} />
                  {p && <div className="small muted">Disponível: {fmt(p.available)} {u(p.unit)}{p.reorderPoint ? ` · mínimo ${fmt(p.reorderPoint)}` : ''}</div>}
                </td>
                <td><input value={r.qty} onChange={(e) => set(r.k, { qty: e.target.value })} style={{ width: 100 }} inputMode="decimal" /> {p && u(p.unit)}</td>
                <td><input value={r.cost} onChange={(e) => set(r.k, { cost: e.target.value })} style={{ width: 100 }} inputMode="decimal" /></td>
                <td className="num">{r.qty && r.cost ? money(toNum(r.qty) * toNum(r.cost)) : ''}</td>
                <td>{rows.length > 1 && <button className="link" onClick={() => setRows(rows.filter((x) => x.k !== r.k))}>tirar</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="row" style={{ marginTop: 8, justifyContent: 'space-between', alignItems: 'center' }}>
        <button onClick={() => setRows([...rows, { k: Math.max(0, ...rows.map((x) => x.k)) + 1, productId: '', qty: '', cost: '' }])}>+ Item</button>
        <strong>{total ? `Total: ${money(total)}` : ''}</strong>
      </div>
      <ErrorBox error={err} />
    </Modal>
  );
}
