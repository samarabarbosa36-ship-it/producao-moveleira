import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { StockItem, fmt, u } from '../stock/Stock';
import { Line, ORDER_STATUS, Order, OrderForm, Supplier, day, money } from './common';

type Suggestion = {
  productId: string; code: string; name: string; unit: string; category: string | null; location: string | null;
  stock: number; reserved: number; available: number; reorderPoint: number | null;
  forProjects: number; projects: string[]; forMin: number; onOrder: number; suggested: number; cost: number | null;
  supplier: { id: string | null; name: string; unitCost: number | null } | null;
};
type Suggestions = { items: Suggestion[]; totals: { toBuy: number; forProjects: number; belowMin: number; covered: number; estimated: number; noCost: number } };

const numText = (v: number) => String(Math.round(v * 10000) / 10000).replace('.', ',');

/** Compras: o que comprar agora (falta dos projetos aprovados e abaixo do mínimo) e os pedidos de compra. */
export default function Purchases() {
  const { can } = useAuth();
  const manage = can('purchases.manage');
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('aba') === 'pedidos' ? 'pedidos' : 'comprar';
  const status = params.get('status') ?? 'abertos';
  const setTab = (t: string) => setParams((p) => { p.set('aba', t); return p; });
  const sug = useLoad<Suggestions>(() => api.get('/compras/sugestao'), []);
  const orders = useLoad<Order[]>(() => api.get('/compras/pedidos'), []);
  const suppliers = useLoad<Supplier[]>(() => api.get('/compras/fornecedores'), []);
  const products = useLoad<{ items: StockItem[] }>(() => (manage ? api.get('/stock') : Promise.resolve({ items: [] })), [manage]);
  const [form, setForm] = useState<{ supplierId?: string; lines: Line[] } | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({}); // productId -> quantidade escolhida
  const [onlySupplier, setOnlySupplier] = useState('');
  const [kind, setKind] = useState<'' | 'projetos' | 'minimo'>(() => (params.get('tipo') === 'projetos' ? 'projetos' : ''));

  const open = (orders.data ?? []).filter((o) => o.status === 'ENVIADO' || o.status === 'PARCIAL');
  const late = open.filter((o) => o.late);
  const drafts = (orders.data ?? []).filter((o) => o.status === 'RASCUNHO');
  const t = sug.data?.totals;

  const list = useMemo(() => {
    let l = sug.data?.items ?? [];
    if (kind === 'projetos') l = l.filter((i) => i.forProjects > 0);
    if (kind === 'minimo') l = l.filter((i) => i.forMin > 0);
    if (onlySupplier) l = l.filter((i) => (onlySupplier === '-' ? !i.supplier : i.supplier?.name === onlySupplier));
    return l;
  }, [sug.data, kind, onlySupplier]);
  const supplierNames = [...new Set((sug.data?.items ?? []).map((i) => i.supplier?.name).filter(Boolean) as string[])].sort();
  const pickedIds = Object.keys(picked).filter((id) => picked[id]);

  function toggle(i: Suggestion) {
    setPicked((p) => {
      const n = { ...p };
      if (n[i.productId]) delete n[i.productId];
      else n[i.productId] = numText(i.suggested || i.forProjects + i.forMin);
      return n;
    });
  }
  function makeOrder() {
    const items = (sug.data?.items ?? []).filter((i) => picked[i.productId]);
    // Fornecedor sugerido: o que mais aparece como último fornecedor dos itens escolhidos.
    const count = new Map<string, number>();
    for (const i of items) if (i.supplier?.id) count.set(i.supplier.id, (count.get(i.supplier.id) ?? 0) + 1);
    const supplierId = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const lines: Line[] = items.map((i, k) => ({ k: k + 1, productId: i.productId, qty: picked[i.productId], cost: numText(i.supplier?.unitCost ?? i.cost ?? 0).replace(/^0$/, '') }));
    setForm({ supplierId, lines });
  }

  const orderList = (orders.data ?? []).filter((o) => (status === 'abertos' ? o.status === 'RASCUNHO' || o.status === 'ENVIADO' || o.status === 'PARCIAL' : status === 'todos' ? true : o.status === status));

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Compras</h1>
          <p className="muted">Comprar = falta dos projetos aprovados + repor o estoque (até o mínimo, ou até sair do negativo) − o que já foi pedido e não chegou.</p>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <Link className="btn" to="/fornecedores">Fornecedores</Link>
          {manage && <button className="primary" onClick={() => setForm({ lines: [{ k: 1, productId: '', qty: '', cost: '' }] })}>Novo pedido</button>}
        </div>
      </div>
      <ErrorBox error={sug.error || orders.error} />
      <div className="ov-kpis stock-kpi-row">
        <button className={`ov-kpi ${t?.forProjects ? 'err' : 'ok'}${tab === 'comprar' && kind === 'projetos' ? ' on' : ''}`} onClick={() => { setTab('comprar'); setKind(kind === 'projetos' ? '' : 'projetos'); }}>
          <span className="ov-kpi-v">{t?.forProjects ?? '…'}</span><span className="ov-kpi-l">Faltam para projetos aprovados</span><span className="ov-kpi-h">itens que os chefes aprovaram sem ter no estoque</span>
        </button>
        <button className={`ov-kpi ${t?.belowMin ? 'warn' : 'ok'}${tab === 'comprar' && kind === 'minimo' ? ' on' : ''}`} onClick={() => { setTab('comprar'); setKind(kind === 'minimo' ? '' : 'minimo'); }}>
          <span className="ov-kpi-v">{t?.belowMin ?? '…'}</span><span className="ov-kpi-l">Abaixo do mínimo</span><span className="ov-kpi-h">mínimo cadastrado no Estoque</span>
        </button>
        <button className={`ov-kpi${tab === 'pedidos' && status === 'abertos' ? ' on' : ''} ${late.length ? 'err' : ''}`} onClick={() => setParams({ aba: 'pedidos', status: 'abertos' })}>
          <span className="ov-kpi-v">{open.length}</span><span className="ov-kpi-l">Pedidos esperando chegar</span><span className="ov-kpi-h">{late.length ? `${late.length} com a previsão vencida` : drafts.length ? `${drafts.length} rascunho(s) não enviado(s)` : 'nenhum atrasado'}</span>
        </button>
        <div className="ov-kpi"><span className="ov-kpi-v">{t ? money(t.estimated) : '…'}</span><span className="ov-kpi-l">Estimativa do que falta comprar</span><span className="ov-kpi-h">{t?.noCost ? `${t.noCost} item(ns) sem custo cadastrado` : 'pelo último custo'}</span></div>
      </div>

      <div className="panel stock-panel">
        <nav className="cm-tabs stock-tabs" aria-label="Compras">
          <button type="button" className={tab === 'comprar' ? 'on' : ''} onClick={() => setTab('comprar')}>O que comprar <span className="cm-tab-n">{t?.toBuy ?? 0}</span></button>
          <button type="button" className={tab === 'pedidos' ? 'on' : ''} onClick={() => setTab('pedidos')}>Pedidos de compra <span className="cm-tab-n">{open.length + drafts.length}</span></button>
        </nav>

        {tab === 'comprar' && (
          <>
            <div className="row toolbar" style={{ padding: '10px 0', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <select value={onlySupplier} onChange={(e) => setOnlySupplier(e.target.value)}>
                <option value="">Todos os fornecedores</option>
                {supplierNames.map((n) => <option key={n} value={n}>{n}</option>)}
                <option value="-">Sem fornecedor conhecido</option>
              </select>
              {kind && <button className="link" onClick={() => setKind('')}>ver tudo</button>}
              <span style={{ flex: 1 }} />
              {manage && (
                <>
                  {list.some((i) => i.suggested > 0) && <button onClick={() => setPicked(Object.fromEntries(list.filter((i) => i.suggested > 0).map((i) => [i.productId, numText(i.suggested)])))}>Marcar todos da lista</button>}
                  <button className="primary" disabled={!pickedIds.length} onClick={makeOrder}>Fazer pedido com {pickedIds.length} item(ns)</button>
                </>
              )}
            </div>
            <Loading show={sug.loading && !sug.data} />
            <table className="tbl">
              <thead>
                <tr>
                  {manage && <th style={{ width: 28 }}></th>}
                  <th>Produto</th><th className="num">Disponível</th><th>Falta p/ projetos aprovados</th><th className="num" title="Para voltar ao mínimo cadastrado ou, sem mínimo, para tirar o estoque do negativo">Repor estoque</th><th className="num">Já pedido</th><th className="num">Comprar</th><th>Último fornecedor</th>
                </tr>
              </thead>
              <tbody>
                {list.map((i) => (
                  <tr key={i.productId} className={picked[i.productId] ? 'row-sel' : ''}>
                    {manage && <td><input type="checkbox" checked={!!picked[i.productId]} onChange={() => toggle(i)} aria-label={`Escolher ${i.code}`} /></td>}
                    <td><strong>{i.code}</strong> {i.name}{i.location && <span className="muted small"> · {i.location}</span>}</td>
                    <td className={`num${i.available < 0 ? ' err-text' : ''}`}>{fmt(i.available)} {u(i.unit)}</td>
                    <td>{i.forProjects ? <><strong>{fmt(i.forProjects)}</strong> <span className="muted small">proj. {i.projects.join(', ')}</span></> : <span className="muted">—</span>}</td>
                    <td className="num">{i.forMin ? <>{fmt(i.forMin)}<div className="muted small">{i.reorderPoint ? `mínimo ${fmt(i.reorderPoint)}` : 'estoque negativo'}</div></> : <span className="muted">—</span>}</td>
                    <td className="num">{i.onOrder ? fmt(i.onOrder) : <span className="muted">—</span>}</td>
                    <td className="num">
                      {picked[i.productId] !== undefined && manage
                        ? <input value={picked[i.productId]} onChange={(e) => setPicked({ ...picked, [i.productId]: e.target.value })} style={{ width: 80, textAlign: 'right' }} inputMode="decimal" />
                        : i.suggested ? <strong>{fmt(i.suggested)}</strong> : <span className="badge ok">já pedido</span>}
                    </td>
                    <td className="small">{i.supplier ? <>{i.supplier.name}{i.supplier.unitCost != null && <span className="muted"> · {money(i.supplier.unitCost)}</span>}</> : <span className="muted">—</span>}</td>
                  </tr>
                ))}
                {sug.data && !list.length && <tr><td colSpan={8} className="muted">{sug.data.items.length ? 'Nada com esse filtro.' : 'Nada para comprar agora: nenhum projeto aprovado com falta e nada abaixo do mínimo.'}</td></tr>}
              </tbody>
            </table>
          </>
        )}

        {tab === 'pedidos' && (
          <>
            <div className="row" style={{ padding: '10px 0', gap: 6, flexWrap: 'wrap' }}>
              {[['abertos', 'Em aberto'], ['RECEBIDO', 'Recebidos'], ['CANCELADO', 'Cancelados'], ['todos', 'Todos']].map(([k, l]) => (
                <button key={k} className={`chip${status === k ? ' on' : ''}`} onClick={() => setParams({ aba: 'pedidos', status: k })}>{l}</button>
              ))}
            </div>
            <Loading show={orders.loading && !orders.data} />
            <table className="tbl">
              <thead><tr><th>Nº</th><th>Fornecedor</th><th>Situação</th><th className="num">Itens</th><th className="num">Total</th><th>Previsão</th><th>Feito em</th></tr></thead>
              <tbody>
                {orderList.map((o) => (
                  <tr key={o.id} className="clickable" onClick={() => nav(`/compras/${o.id}`)}>
                    <td><strong>{o.number}</strong></td>
                    <td>{o.supplier.name}</td>
                    <td><span className={`badge ${ORDER_STATUS[o.status][1]}`}>{ORDER_STATUS[o.status][0]}</span>{o.late && <span className="badge err" style={{ marginLeft: 4 }}>atrasado</span>}</td>
                    <td className="num">{o.items.length}</td>
                    <td className="num">{o.total ? money(o.total) : <span className="muted">—</span>}</td>
                    <td>{day(o.expectedDate) || <span className="muted">—</span>}</td>
                    <td>{new Date(o.createdAt).toLocaleDateString('pt-BR')} <span className="muted small">{o.createdBy.name}</span></td>
                  </tr>
                ))}
                {orders.data && !orderList.length && <tr><td colSpan={7} className="muted">Nenhum pedido aqui.</td></tr>}
              </tbody>
            </table>
          </>
        )}
      </div>
      {form && suppliers.data && products.data && (
        <OrderForm suppliers={suppliers.data} products={products.data.items} start={form} onClose={() => setForm(null)}
          onSaved={(o) => { setForm(null); setPicked({}); nav(`/compras/${o.id}`); }} />
      )}
    </div>
  );
}

