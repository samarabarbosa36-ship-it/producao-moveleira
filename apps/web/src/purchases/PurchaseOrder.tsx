import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { StockItem, fmt, toNum, u } from '../stock/Stock';
import { PAY_STATUS, Payable, PayableForm } from '../payables/Payables';
import { ORDER_STATUS, Order, OrderForm, Supplier, day, fmtPhone, money, waUrl } from './common';

/** Um pedido de compra: itens, enviar ao fornecedor (WhatsApp/impressão) e receber (entrada no estoque). */
export default function PurchaseOrderPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const manage = can('purchases.manage');
  const { data: o, error, loading, reload, setData } = useLoad<Order>(() => api.get(`/compras/pedidos/${id}`), [id]);
  const [edit, setEdit] = useState(false);
  const [receive, setReceive] = useState(false);
  const [ask, setAsk] = useState<'cancelar' | 'encerrar' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [launch, setLaunch] = useState(false);
  const pays = useLoad<{ items: Payable[] }>(() => (can('payables.view') ? api.get(`/contas-pagar?pedido=${id}`) : Promise.resolve({ items: [] })), [id]);
  const suppliers = useLoad<Supplier[]>(() => (edit ? api.get('/compras/fornecedores') : Promise.resolve([])), [edit]);
  const products = useLoad<{ items: StockItem[] }>(() => (edit ? api.get('/stock') : Promise.resolve({ items: [] })), [edit]);

  async function act(fn: () => Promise<Order>, done?: string) {
    setErr(null);
    try {
      setData(await fn());
      if (done) setMsg(done);
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  async function whatsapp() {
    const r = await api.get<{ text: string; phone: string | null }>(`/compras/pedidos/${id}/texto`);
    if (r.phone) window.open(waUrl(r.phone, r.text), '_blank', 'noopener');
    else {
      await navigator.clipboard?.writeText(r.text).catch(() => undefined);
      setMsg('O fornecedor não tem WhatsApp cadastrado: o texto do pedido foi copiado para você colar.');
    }
  }

  if (!o) return <><ErrorBox error={error} /><Loading show={loading} /></>;
  const st = ORDER_STATUS[o.status];
  const openOrder = o.status === 'ENVIADO' || o.status === 'PARCIAL' || o.status === 'RASCUNHO';
  const received = o.items.some((i) => i.received > 0);

  return (
    <div className="purchase-page">
      <div className="page-head">
        <div>
          <h1 style={{ margin: '2px 0' }}>Pedido de compra nº {o.number} <span className={`badge ${st[1]}`}>{st[0]}</span>{o.late && <span className="badge err" style={{ marginLeft: 6 }}>previsão vencida</span>}</h1>
          <div className="muted po-facts">
            <span><b>{o.supplier.name}</b>{o.supplier.phone && <> · {fmtPhone(o.supplier.phone)}</>}{o.supplier.contact && <> · {o.supplier.contact}</>}</span>
            <span>Feito em {new Date(o.createdAt).toLocaleDateString('pt-BR')} por {o.createdBy.name}</span>
            {o.expectedDate && <span>Previsão: {day(o.expectedDate)}</span>}
            {o.receivedAt && <span>Recebido em {new Date(o.receivedAt).toLocaleDateString('pt-BR')}</span>}
          </div>
        </div>
        <div className="row no-print" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Link className="btn" to="/compras?aba=pedidos">← Pedidos</Link>
          {o.status !== 'CANCELADO' && <button onClick={whatsapp}>Mandar no WhatsApp</button>}
          <button onClick={() => window.print()}>🖨️ Imprimir</button>
          {manage && o.status === 'RASCUNHO' && <button onClick={() => setEdit(true)}>✏️ Editar</button>}
          {manage && o.status === 'RASCUNHO' && <button onClick={() => act(() => api.post(`/compras/pedidos/${o.id}/enviar`, {}), 'Pedido marcado como enviado ao fornecedor.')}>Marcar como enviado</button>}
          {manage && can('stock.move') && openOrder && <button className="primary" onClick={() => setReceive(true)}>Chegou material</button>}
          {manage && o.status === 'PARCIAL' && <button onClick={() => setAsk('encerrar')}>Encerrar o que falta</button>}
          {manage && openOrder && !received && <button className="danger" onClick={() => setAsk('cancelar')}>Cancelar pedido</button>}
        </div>
      </div>
      <ErrorBox error={err} />
      {msg && <div className="notice small no-print" style={{ marginBottom: 12 }}>{msg} <button className="link" onClick={() => setMsg(null)}>fechar</button></div>}
      <div className="panel" style={{ padding: 0 }}>
        <table className="tbl">
          <thead><tr><th>Produto</th><th className="num">Pedido</th><th className="num">Chegou</th><th className="num">Falta chegar</th><th className="num">Custo unit.</th><th className="num">Total</th><th>Para os projetos</th></tr></thead>
          <tbody>
            {o.items.map((i) => (
              <tr key={i.id}>
                <td><strong>{i.product.code}</strong> {i.product.name}{i.product.location && <span className="muted small"> · {i.product.location}</span>}</td>
                <td className="num">{fmt(i.quantity)} {u(i.product.unit)}</td>
                <td className="num">{i.received ? fmt(i.received) : <span className="muted">—</span>}</td>
                <td className="num">{i.pending && o.status !== 'RECEBIDO' && o.status !== 'CANCELADO' ? <strong>{fmt(i.pending)}</strong> : <span className="muted">—</span>}</td>
                <td className="num">{i.unitCost != null ? money(i.unitCost) : <span className="muted">sem custo</span>}</td>
                <td className="num">{i.total != null ? money(i.total) : ''}</td>
                <td className="small">{i.projects.length ? i.projects.join(', ') : <span className="muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={5} className="num"><strong>Total</strong>{o.noCost ? <span className="muted small"> ({o.noCost} item(ns) sem custo)</span> : ''}</td><td className="num"><strong>{money(o.total)}</strong></td><td></td></tr></tfoot>
        </table>
      </div>
      {o.note && <div className="panel small" style={{ marginTop: 12, whiteSpace: 'pre-wrap' }}><b>Observação:</b> {o.note}</div>}
      {can('payables.view') && o.status !== 'CANCELADO' && (
        <div className="panel no-print" style={{ marginTop: 12, padding: 0 }}>
          <div className="row" style={{ padding: '12px 16px 4px', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ margin: 0 }}>Contas a pagar deste pedido</h2>
            {can('payables.manage') && <button onClick={() => setLaunch(true)}>{pays.data?.items.length ? 'Lançar mais' : 'Lançar no contas a pagar'}</button>}
          </div>
          <table className="tbl">
            <tbody>
              {(pays.data?.items ?? []).map((p) => (
                <tr key={p.id}>
                  <td>{day(p.dueDate)}</td>
                  <td>{p.description}{p.installment && <span className="muted small"> · {p.installment}/{p.installments}</span>}{p.document && <span className="muted small"> · {p.document}</span>}</td>
                  <td className="num">{money(p.amount)}</td>
                  <td><span className={`badge ${PAY_STATUS[p.status][1]}`}>{PAY_STATUS[p.status][0]}</span></td>
                </tr>
              ))}
              {pays.data && !pays.data.items.length && <tr><td className="muted">Nenhuma conta lançada. Lance o boleto ou as parcelas para aparecerem em Contas a pagar.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {launch && <PayableForm payable={null} start={{ description: `Pedido de compra ${o.number} · ${o.supplier.name}`, supplierId: o.supplier.id, purchaseOrderId: o.id, amount: o.total }}
        onClose={() => setLaunch(false)} onSaved={() => { setLaunch(false); pays.reload(); }} />}

      {edit && suppliers.data && products.data && (
        <OrderForm order={o} suppliers={suppliers.data} products={products.data.items} onClose={() => setEdit(false)} onSaved={(n) => { setEdit(false); setData(n); }} />
      )}
      {receive && <Receive order={o} onClose={() => setReceive(false)} onDone={(n, taken) => {
        setReceive(false);
        setData(n);
        setMsg(`Entrada no estoque feita.${taken.length ? ` Baixa nos projetos aprovados que esperavam o material: ${taken.join(', ')}.` : ''}`);
      }} />}
      {ask && <Reason kind={ask} onClose={() => setAsk(null)} onSend={(reason) => { setAsk(null); act(() => api.post(`/compras/pedidos/${o.id}/${ask}`, { reason })); }} />}
      {error && <button onClick={reload}>Tentar de novo</button>}
    </div>
  );
}

function Receive({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: (o: Order, taken: string[]) => void }) {
  const items = order.items.filter((i) => i.pending > 0);
  const [qty, setQty] = useState<Record<string, string>>(Object.fromEntries(items.map((i) => [i.id, String(i.pending).replace('.', ',')])));
  const [cost, setCost] = useState<Record<string, string>>(Object.fromEntries(items.map((i) => [i.id, i.unitCost == null ? '' : String(i.unitCost).replace('.', ',')])));
  const [doc, setDoc] = useState('');
  const [take, setTake] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const anyProjects = items.some((i) => i.projects.length);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<Order & { takenProjects: string[] }>(`/compras/pedidos/${order.id}/receber`, {
        document: doc || null, takeProjects: take,
        items: items.filter((i) => qty[i.id] && toNum(qty[i.id]) > 0).map((i) => ({ itemId: i.id, quantity: toNum(qty[i.id]), unitCost: cost[i.id] ? toNum(cost[i.id]) : null })),
      });
      onDone(r, r.takenProjects);
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={`Chegou material do pedido nº ${order.number}`} onClose={onClose} wide
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy} onClick={save}>{busy ? 'Salvando…' : 'Dar entrada no estoque'}</button></>}>
      <p className="muted small" style={{ marginTop: 0 }}>Confira o que chegou. Deixe em branco o que não veio: o pedido fica “chegou em parte” até completar.</p>
      <label className="f" style={{ maxWidth: 260, marginBottom: 10 }}>Nota fiscal<input value={doc} onChange={(e) => setDoc(e.target.value)} autoFocus /></label>
      <table>
        <thead><tr><th>Produto</th><th className="num">Faltava chegar</th><th>Chegou</th><th>Custo unit. (R$)</th></tr></thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <td><strong>{i.product.code}</strong> {i.product.name}</td>
              <td className="num">{fmt(i.pending)} {u(i.product.unit)}</td>
              <td><input value={qty[i.id] ?? ''} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} style={{ width: 100 }} inputMode="decimal" /></td>
              <td><input value={cost[i.id] ?? ''} onChange={(e) => setCost({ ...cost, [i.id]: e.target.value })} style={{ width: 100 }} inputMode="decimal" /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <label className="switch" style={{ marginTop: 12 }}>
        <input type="checkbox" checked={take} onChange={(e) => setTake(e.target.checked)} />
        Dar baixa agora nos projetos aprovados que estavam esperando este material{anyProjects ? ` (${[...new Set(items.flatMap((i) => i.projects))].join(', ')})` : ''}
      </label>
      <ErrorBox error={err} />
    </Modal>
  );
}

function Reason({ kind, onClose, onSend }: { kind: 'cancelar' | 'encerrar'; onClose: () => void; onSend: (r: string) => void }) {
  const [r, setR] = useState('');
  return (
    <Modal title={kind === 'cancelar' ? 'Cancelar pedido' : 'Encerrar sem o restante'} onClose={onClose}
      actions={<><button onClick={onClose}>← Voltar</button><button className={kind === 'cancelar' ? 'danger' : 'primary'} disabled={!r.trim()} onClick={() => onSend(r.trim())}>{kind === 'cancelar' ? 'Cancelar pedido' : 'Encerrar'}</button></>}>
      <label className="f">{kind === 'cancelar' ? 'Motivo do cancelamento' : 'Por que o resto não vem?'}<textarea rows={3} value={r} onChange={(e) => setR(e.target.value)} autoFocus /></label>
    </Modal>
  );
}
