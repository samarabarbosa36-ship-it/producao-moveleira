import { useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad, useUrlQuery } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { NewProduct, StockPrices } from './StockPrices';

export interface StockItem {
  id: string; code: string; name: string; kind: 'FABRICADO' | 'COMPRADO'; unit: string; location: string | null;
  category: string; categorySuggested: boolean; stock: number; reserved: number; available: number;
  reorderPoint: number | null; cost: number | null; value: number; status: 'NEGATIVO' | 'REPOR' | 'ZERADO' | 'OK'; lastMove: string | null;
  pricing?: { valor?: number | null; margem?: number | null } | null;
}
interface Movement {
  id: string; type: string; quantity: number; reservedDelta: number; stockAfter: number; reservedAfter: number; unitCost: number | null;
  document: string | null; supplier: string | null; note: string | null; user: string; createdAt: string;
  productId: string; product: { code: string; name: string; unit: string };
}

const UNIT: Record<string, string> = { m2: 'm²', m: 'm', un: 'un', ch: 'chapa' };
export const u = (x: string) => UNIT[x] ?? x;
export const fmt = (v: number | null | undefined, d = 3) => (v === null || v === undefined ? '' : v.toLocaleString('pt-BR', { maximumFractionDigits: d }));
const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const when = (s: string) => new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
export const toNum = (s: string) => Number(s.replace(/\./g, s.includes(',') ? '' : '.').replace(',', '.'));

export const STATUS: Record<StockItem['status'], [string, string]> = {
  NEGATIVO: ['Falta', 'err'], REPOR: ['Repor', 'warn'], ZERADO: ['Zerado', ''], OK: ['OK', 'ok'],
};
export const MOVE: Record<string, [string, string]> = {
  SALDO_INICIAL: ['Saldo do Speedy', 'info'], ENTRADA: ['Entrada', 'ok'], SAIDA: ['Saída', 'err'], AJUSTE: ['Contagem', 'warn'],
  RESERVA: ['Reserva', 'info'], LIBERA_RESERVA: ['Libera reserva', ''],
};

function signed(v: number) {
  if (!v) return '';
  return (v > 0 ? '+' : '') + fmt(v);
}

/** Campo de produto com busca por referência ou nome. */
export function ProductPicker({ items, value, onChange, autoFocus }: { items: StockItem[]; value: string; onChange: (id: string) => void; autoFocus?: boolean }) {
  const label = (p: StockItem) => `${p.code} · ${p.name}`;
  const cur = items.find((p) => p.id === value);
  const [text, setText] = useState(cur ? label(cur) : '');
  return (
    <>
      <input list="stock-products" value={text} autoFocus={autoFocus} placeholder="Referência ou nome" style={{ width: '100%' }}
        onChange={(e) => {
          setText(e.target.value);
          const p = items.find((x) => label(x) === e.target.value) ?? items.find((x) => x.code.toUpperCase() === e.target.value.trim().toUpperCase());
          onChange(p?.id ?? '');
        }} />
    </>
  );
}

function History({ rows, showProduct }: { rows: Movement[]; showProduct?: boolean }) {
  if (!rows.length) return <p className="muted">Nenhuma movimentação ainda.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr><th>Quando</th>{showProduct && <th>Produto</th>}<th>Tipo</th><th className="num">Estoque</th><th className="num">Reserva</th><th className="num">Saldo depois</th><th>Documento / motivo</th><th>Quem</th></tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id}>
              <td className="small">{when(m.createdAt)}</td>
              {showProduct && <td><b>{m.product.code}</b><div className="small muted">{m.product.name}</div></td>}
              <td><span className={`badge ${MOVE[m.type]?.[1] ?? ''}`}>{MOVE[m.type]?.[0] ?? m.type}</span></td>
              <td className={`num ${m.quantity < 0 ? 'err-text' : ''}`}>{signed(m.quantity)}</td>
              <td className="num">{signed(m.reservedDelta)}</td>
              <td className="num">{fmt(m.stockAfter)} {u(m.product.unit)}{m.reservedAfter ? <div className="small muted">{fmt(m.reservedAfter)} reserv.</div> : null}</td>
              <td className="small">
                {[m.document, m.supplier].filter(Boolean).join(' · ')}
                {m.unitCost !== null && m.type === 'ENTRADA' && <> · {money(m.unitCost)}/{u(m.product.unit)}</>}
                {m.note && <div className="muted">{m.note}</div>}
              </td>
              <td className="small">{m.user}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Ficha do produto: saldo, movimentar, local/mínimo/grupo e histórico. */
function ProductCard({ id, categories, onClose, onChanged }: { id: string; categories: string[]; onClose: () => void; onChanged: () => void }) {
  const { can } = useAuth();
  const p = useLoad(() => api.get<StockItem & { movements: Movement[]; routes: { operation: string }[] }>(`/stock/${id}`), [id]);
  const [type, setType] = useState<'ENTRADA' | 'SAIDA' | 'AJUSTE' | 'RESERVA' | 'LIBERA_RESERVA'>('ENTRADA');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [doc, setDoc] = useState('');
  const [note, setNote] = useState('');
  const [edit, setEdit] = useState<{ location: string; reorderPoint: string; category: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const d = p.data;

  const send = async () => {
    setErr(null);
    setBusy(true);
    try {
      p.setData(await api.post('/stock/movements', { productId: id, type, quantity: toNum(qty), unitCost: cost ? toNum(cost) : null, document: doc || null, note: note || null }));
      setQty(''); setCost(''); setDoc(''); setNote('');
      onChanged();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!edit) return;
    setErr(null);
    try {
      p.setData(await api.patch(`/stock/${id}`, {
        location: edit.location || null, category: edit.category || null,
        reorderPoint: edit.reorderPoint ? toNum(edit.reorderPoint) : null,
      }));
      setEdit(null);
      onChanged();
    } catch (x) {
      setErr((x as Error).message);
    }
  };

  const LABEL: Record<typeof type, string> = {
    ENTRADA: 'Quantidade que entrou', SAIDA: 'Quantidade que saiu', AJUSTE: 'Quantidade contada na prateleira',
    RESERVA: 'Quantidade a reservar', LIBERA_RESERVA: 'Quantidade a liberar',
  };
  return (
    <Modal title={d ? `${d.code}` : 'Produto'} onClose={onClose} wide>
      <ErrorBox error={p.error} />
      <Loading show={p.loading && !d} />
      {d && (
        <>
          <p style={{ marginTop: -8 }}>{d.name} <span className="muted small">· {d.kind === 'COMPRADO' ? 'Comprado' : 'Fabricado'}{d.routes.length ? ` · vai para ${d.routes.map((r) => r.operation).join(' + ')}` : ''}</span></p>
          <div className="stock-kpis">
            <div><span>Estoque</span><b>{fmt(d.stock)} <small>{u(d.unit)}</small></b></div>
            <div><span>Reservado</span><b>{fmt(d.reserved)}</b></div>
            <div className={d.available < 0 ? 'bad' : ''}><span>Disponível</span><b>{fmt(d.available)}</b></div>
            <div><span>Mínimo</span><b>{d.reorderPoint ? fmt(d.reorderPoint) : '—'}</b></div>
            <div><span>Local</span><b>{d.location ?? '—'}</b></div>
            <div><span>Custo</span><b>{d.cost !== null ? money(d.cost) : '—'}</b></div>
          </div>
          {d.kind === 'COMPRADO' && <p className="small muted">Orçamento: {d.pricing?.valor != null ? `custo ${money(d.pricing.valor)}` : 'custo do estoque'} · {d.pricing?.margem != null ? `margem ${String(d.pricing.margem).replace('.', ',')}% (venda ${money((d.pricing.valor ?? d.cost ?? 0) * (1 + d.pricing.margem / 100))})` : 'sem margem (vende pelo custo)'}. Altere em Estoque › Preços para orçamento.</p>}

          {can('stock.manage') && (edit ? (
            <div className="row" style={{ margin: '12px 0' }}>
              <label className="f">Local (prateleira)<input value={edit.location} onChange={(e) => setEdit({ ...edit, location: e.target.value })} style={{ width: 110 }} placeholder="Ex.: G3" /></label>
              <label className="f">Estoque mínimo<input value={edit.reorderPoint} onChange={(e) => setEdit({ ...edit, reorderPoint: e.target.value })} style={{ width: 110 }} /></label>
              <label className="f">Grupo
                <input list="stock-categories" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} style={{ width: 220 }} />
              </label>
              <datalist id="stock-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
              <button className="primary" onClick={save}>💾 Salvar</button><button onClick={() => setEdit(null)}>✕ Cancelar</button>
            </div>
          ) : (
            <p className="small"><span className="muted">Grupo: {d.category}{d.categorySuggested ? ' (sugerido pela referência)' : ''}</span>{' '}
              <button className="link" onClick={() => setEdit({ location: d.location ?? '', reorderPoint: d.reorderPoint ? String(d.reorderPoint).replace('.', ',') : '', category: d.categorySuggested ? '' : d.category })}>Alterar local, mínimo e grupo</button></p>
          ))}

          {can('stock.move') && (
            <div className="card stock-move">
              <div className="tabs">
                {(['ENTRADA', 'SAIDA', 'AJUSTE', 'RESERVA', 'LIBERA_RESERVA'] as const).map((t) => (
                  <button key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)}>{MOVE[t][0]}</button>
                ))}
              </div>
              <form className="row" onSubmit={(e) => { e.preventDefault(); send(); }}>
                <label className="f">{LABEL[type]} ({u(d.unit)})<input value={qty} onChange={(e) => setQty(e.target.value)} style={{ width: 150 }} autoFocus inputMode="decimal" /></label>
                {type === 'ENTRADA' && <label className="f">Custo unitário (R$)<input value={cost} onChange={(e) => setCost(e.target.value)} style={{ width: 120 }} inputMode="decimal" /></label>}
                {(type === 'ENTRADA' || type === 'RESERVA' || type === 'LIBERA_RESERVA') && <label className="f">{type === 'ENTRADA' ? 'Nota / pedido' : 'Projeto'}<input value={doc} onChange={(e) => setDoc(e.target.value)} style={{ width: 140 }} /></label>}
                <label className="f" style={{ flex: 1, minWidth: 200 }}>{type === 'SAIDA' || type === 'AJUSTE' ? 'Motivo (obrigatório)' : 'Observação'}
                  <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={type === 'SAIDA' ? 'Ex.: avaria, uso na montagem' : type === 'AJUSTE' ? 'Ex.: contagem de dezembro' : ''} />
                </label>
                <button className="primary" disabled={busy || !qty}>{busy ? 'Salvando…' : 'Lançar'}</button>
              </form>
              {type === 'AJUSTE' && qty && Number.isFinite(toNum(qty)) && <p className="small muted">O estoque passa de {fmt(d.stock)} para {fmt(toNum(qty))} ({signed(toNum(qty) - d.stock) || 'sem diferença'}).</p>}
            </div>
          )}
          <ErrorBox error={err} />
          <h3>Histórico</h3>
          <History rows={d.movements} />
        </>
      )}
    </Modal>
  );
}

/** Entrada de uma nota com vários itens. */
function EntryNote({ items, onClose, onDone }: { items: StockItem[]; onClose: () => void; onDone: () => void }) {
  const [doc, setDoc] = useState('');
  const [supplier, setSupplier] = useState('');
  const [rows, setRows] = useState([{ k: 1, productId: '', qty: '', cost: '' }]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x) => (x.k === k ? { ...x, ...patch } : x)));
  const ok = rows.filter((r) => r.productId && r.qty);
  const save = async () => {
    setErr(null);
    setBusy(true);
    try {
      await api.post('/stock/entry', { document: doc || null, supplier: supplier || null, items: ok.map((r) => ({ productId: r.productId, quantity: toNum(r.qty), unitCost: r.cost ? toNum(r.cost) : null })) });
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Entrada de nota / compra" onClose={onClose} wide
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy || !ok.length} onClick={save}>{busy ? 'Salvando…' : `Dar entrada em ${ok.length} item(ns)`}</button></>}>
      <div className="row" style={{ marginBottom: 12 }}>
        <label className="f">Nota fiscal / pedido<input value={doc} onChange={(e) => setDoc(e.target.value)} autoFocus /></label>
        <label className="f">Fornecedor<input value={supplier} onChange={(e) => setSupplier(e.target.value)} style={{ width: 260 }} /></label>
      </div>
      <table>
        <thead><tr><th style={{ width: '55%' }}>Produto</th><th>Quantidade</th><th>Custo unit. (R$)</th><th></th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const p = items.find((x) => x.id === r.productId);
            return (
              <tr key={r.k}>
                <td><ProductPicker items={items} value={r.productId} onChange={(id) => set(r.k, { productId: id })} />{p && <div className="small muted">Hoje: {fmt(p.stock)} {u(p.unit)}{p.location ? ` · local ${p.location}` : ''}</div>}</td>
                <td><input value={r.qty} onChange={(e) => set(r.k, { qty: e.target.value })} style={{ width: 110 }} inputMode="decimal" /> {p && u(p.unit)}</td>
                <td><input value={r.cost} onChange={(e) => set(r.k, { cost: e.target.value })} style={{ width: 110 }} inputMode="decimal" /></td>
                <td>{rows.length > 1 && <button className="link" onClick={() => setRows(rows.filter((x) => x.k !== r.k))}>tirar</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button style={{ marginTop: 8 }} onClick={() => setRows([...rows, { k: Math.max(...rows.map((x) => x.k)) + 1, productId: '', qty: '', cost: '' }])}>+ Item</button>
      <ErrorBox error={err} />
    </Modal>
  );
}

/** Contagem (inventário) por local ou grupo: só os itens com diferença mudam. */
function Count({ items, onClose, onDone }: { items: StockItem[]; onClose: () => void; onDone: () => void }) {
  const locations = useMemo(() => [...new Set(items.map((i) => i.location ?? ''))].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true })), [items]);
  const [loc, setLoc] = useState(locations.find(Boolean) ?? '');
  const [note, setNote] = useState(`Contagem ${new Date().toLocaleDateString('pt-BR')}`);
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = items.filter((i) => (i.location ?? '') === loc);
  const filled = list.filter((i) => counted[i.id] !== undefined && counted[i.id] !== '');
  const diff = filled.filter((i) => toNum(counted[i.id]) !== i.stock);
  const save = async () => {
    setErr(null);
    setBusy(true);
    try {
      await api.post('/stock/count', { note, items: filled.map((i) => ({ productId: i.id, counted: toNum(counted[i.id]) })) });
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Contagem de estoque" onClose={onClose} wide
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy || !filled.length || !note} onClick={save}>{busy ? 'Salvando…' : `Salvar contagem (${diff.length} com diferença)`}</button></>}>
      <div className="row" style={{ marginBottom: 12 }}>
        <label className="f">Prateleira / local
          <select value={loc} onChange={(e) => { setLoc(e.target.value); setCounted({}); }}>
            {locations.map((l) => <option key={l} value={l}>{l || 'Sem local'} ({items.filter((i) => (i.location ?? '') === l).length})</option>)}
          </select>
        </label>
        <label className="f" style={{ flex: 1 }}>Motivo<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </div>
      <p className="small muted">Digite o que tem na prateleira. Item deixado em branco não muda. Cada diferença vira uma linha "Contagem" no histórico.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Referência</th><th>Produto</th><th className="num">No sistema</th><th>Contado</th><th className="num">Diferença</th></tr></thead>
          <tbody>
            {list.map((i) => {
              const c = counted[i.id];
              const dv = c !== undefined && c !== '' && Number.isFinite(toNum(c)) ? toNum(c) - i.stock : 0;
              return (
                <tr key={i.id}>
                  <td><b>{i.code}</b></td><td>{i.name}</td><td className="num">{fmt(i.stock)} {u(i.unit)}</td>
                  <td><input value={c ?? ''} onChange={(e) => setCounted({ ...counted, [i.id]: e.target.value })} style={{ width: 100 }} inputMode="decimal" /></td>
                  <td className={`num ${dv < 0 ? 'err-text' : ''}`}>{signed(dv)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ErrorBox error={err} />
    </Modal>
  );
}

function ImportSpeedyStock({ onDone }: { onDone: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [warn, setWarn] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (files?: FileList | null) => {
    if (!files?.length) return;
    setErr(null); setMsg(null); setWarn([]);
    setBusy(true);
    try {
      const fd = new FormData();
      for (const f of Array.from(files)) fd.append('files', f);
      const r = await api.upload('/stock/import-speedy', fd);
      setMsg(`${r.files.map((f: any) => `${f.name}: ${f.rows} linhas`).join(' · ')}. ${r.matched} produtos encontrados no cadastro, ${r.created} criados, ${r.changed} com saldo atualizado.`);
      setWarn(r.warnings);
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = '';
    }
  };
  return (
    <>
      <button disabled={busy} onClick={() => ref.current?.click()} title="Fabricados.csv e Comprados.csv do Speedy (pode mandar os dois juntos)">{busy ? 'Importando…' : 'Importar saldos do Speedy'}</button>
      <input ref={ref} type="file" accept=".csv" multiple hidden onChange={(e) => send(e.target.files)} />
      {(msg || err) && (
        <div style={{ flexBasis: '100%' }}>
          {msg && <div className="alert ok">{msg}</div>}
          {warn.length > 0 && <div className="alert warn small">{warn.map((w, i) => <div key={i}>{w}</div>)}</div>}
          <ErrorBox error={err} />
        </div>
      )}
    </>
  );
}

export default function Stock() {
  const { can } = useAuth();
  const data = useLoad(() => api.get<{ items: StockItem[]; totals: { items: number; negative: number; reorder: number; zero: number; value: number; noLocation: number } }>('/stock'), []);
  const [view, setView] = useState<'lista' | 'locais' | 'historico' | 'precos'>('lista');
  const [novo, setNovo] = useState(false);
  const [q, setQ] = useUrlQuery();
  const [cat, setCat] = useState('');
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [modal, setModal] = useState<'entrada' | 'contagem' | null>(null);
  const hist = useLoad(() => (view === 'historico' ? api.get<Movement[]>('/stock/movements?limit=300') : Promise.resolve([] as Movement[])), [view]);

  const items = data.data?.items ?? [];
  const cats = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.category, (m.get(i.category) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
  }, [items]);
  const filtered = useMemo(() => {
    const t = q.trim().toUpperCase();
    return items.filter((i) => (!cat || i.category === cat) && (!kind || i.kind === kind)
      && (!status || (status === 'SEM_LOCAL' ? !i.location && i.stock > 0 : status === 'COM_SALDO' ? i.stock > 0 : i.status === status))
      && (!t || i.code.toUpperCase().includes(t) || i.name.toUpperCase().includes(t) || (i.location ?? '').toUpperCase() === t));
  }, [items, q, cat, status, kind]);
  const byLocation = useMemo(() => {
    const m = new Map<string, StockItem[]>();
    for (const i of filtered) if (i.stock > 0 || i.location) m.set(i.location ?? '', [...(m.get(i.location ?? '') ?? []), i]);
    return [...m.entries()].sort((a, b) => (a[0] ? 0 : 1) - (b[0] ? 0 : 1) || a[0].localeCompare(b[0], 'pt-BR', { numeric: true }));
  }, [filtered]);
  const t = data.data?.totals;
  const reload = () => { data.reload(); if (view === 'historico') hist.reload(); };
  const pick = (s: string) => { setStatus(status === s ? '' : s); setView('lista'); };

  return (
    <>
      <datalist id="stock-products">{items.map((p) => <option key={p.id} value={`${p.code} · ${p.name}`} />)}</datalist>
      <div className="page-head">
        <div>
          <h1>Estoque</h1>
          <p className="muted">Saldo, reservas dos projetos aprovados e o que está faltando. Clique num quadro para filtrar a lista.</p>
        </div>
        <div className="row">
          {can('stock.move') && <button className="primary" onClick={() => setModal('entrada')}>+ Entrada de nota</button>}
          {can('stock.move') && <button onClick={() => setModal('contagem')}>Contagem</button>}
          <button onClick={() => api.download('/stock/export.csv', 'Estoque.csv')}>Exportar planilha</button>
          {can('stock.manage') && <button onClick={() => setNovo(true)}>+ Novo produto</button>}
          {can('stock.manage') && <ImportSpeedyStock onDone={reload} />}
        </div>
      </div>
      <ErrorBox error={data.error} />
      <Loading show={data.loading && !data.data} />
      {t && (
        <div className="ov-kpis stock-kpi-row">
          <button className={`ov-kpi${status === '' && !cat ? ' on' : ''}`} onClick={() => { setStatus(''); setCat(''); }}><span className="ov-kpi-v">{t.items}</span><span className="ov-kpi-l">Itens cadastrados</span><span className="ov-kpi-h">mostrar todos</span></button>
          <button className={`ov-kpi ${t.negative ? 'err' : 'ok'}${status === 'NEGATIVO' ? ' on' : ''}`} onClick={() => pick('NEGATIVO')}><span className="ov-kpi-v">{t.negative}</span><span className="ov-kpi-l">Em falta</span><span className="ov-kpi-h">reservado maior que o estoque</span></button>
          <button className={`ov-kpi ${t.reorder ? 'warn' : 'ok'}${status === 'REPOR' ? ' on' : ''}`} onClick={() => pick('REPOR')}><span className="ov-kpi-v">{t.reorder}</span><span className="ov-kpi-l">Abaixo do mínimo</span><span className="ov-kpi-h">hora de comprar</span></button>
          <button className={`ov-kpi ${t.noLocation ? 'warn' : 'ok'}${status === 'SEM_LOCAL' ? ' on' : ''}`} onClick={() => pick('SEM_LOCAL')}><span className="ov-kpi-v">{t.noLocation}</span><span className="ov-kpi-l">Com saldo e sem local</span><span className="ov-kpi-h">falta dizer a prateleira</span></button>
          <div className="ov-kpi"><span className="ov-kpi-v">{money(t.value)}</span><span className="ov-kpi-l">Valor em estoque</span><span className="ov-kpi-h">só itens com custo</span></div>
        </div>
      )}
      {data.data && (
        <div className="stock-layout">
          <aside className="stock-cats">
            <button className={cat === '' ? 'on' : ''} onClick={() => setCat('')}>Todos <span>{items.length}</span></button>
            {cats.map(([c, n]) => <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c} <span>{n}</span></button>)}
          </aside>
          <div className="panel stock-panel" style={{ minWidth: 0 }}>
            <nav className="cm-tabs stock-tabs" aria-label="Visão do estoque">
              <button type="button" className={view === 'lista' ? 'on' : ''} onClick={() => setView('lista')}>Lista <span className="cm-tab-n">{filtered.length}</span></button>
              <button type="button" className={view === 'locais' ? 'on' : ''} onClick={() => setView('locais')}>Por prateleira</button>
              <button type="button" className={view === 'historico' ? 'on' : ''} onClick={() => setView('historico')}>Movimentações</button>
              {can('stock.manage') && <button type="button" className={view === 'precos' ? 'on' : ''} onClick={() => setView('precos')}>Preços para orçamento</button>}
            </nav>
            <div className="row" style={{ marginBottom: 12 }}>
              <input placeholder="Buscar referência, nome ou local (ex.: G3)" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 300 }} />
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">Todas as situações</option><option value="COM_SALDO">Com saldo</option><option value="NEGATIVO">Em falta</option>
                <option value="REPOR">Abaixo do mínimo</option><option value="ZERADO">Zerados</option><option value="SEM_LOCAL">Com saldo e sem local</option>
              </select>
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">Comprados e fabricados</option><option value="COMPRADO">Comprados</option><option value="FABRICADO">Fabricados</option>
              </select>
            </div>
            {view === 'lista' && (
              <div className="table-wrap">
                <table className="clickable">
                  <thead><tr><th>Referência</th><th>Produto</th><th>Local</th><th className="num">Estoque</th><th className="num">Reservado</th><th className="num">Disponível</th><th className="num">Mínimo</th><th>Situação</th></tr></thead>
                  <tbody>
                    {filtered.map((i) => (
                      <tr key={i.id} onClick={() => setOpen(i.id)} className={i.status === 'NEGATIVO' ? 'err' : ''}>
                        <td><b>{i.code}</b></td>
                        <td>{i.name}<div className="small muted">{i.category}</div></td>
                        <td>{i.location ?? <span className="muted">—</span>}</td>
                        <td className="num">{fmt(i.stock)} <span className="muted small">{u(i.unit)}</span></td>
                        <td className="num">{i.reserved ? fmt(i.reserved) : ''}</td>
                        <td className={`num ${i.available < 0 ? 'err-text' : ''}`}><b>{fmt(i.available)}</b></td>
                        <td className="num">{i.reorderPoint ? fmt(i.reorderPoint) : ''}</td>
                        <td><span className={`badge ${STATUS[i.status][1]}`}>{STATUS[i.status][0]}</span></td>
                      </tr>
                    ))}
                    {filtered.length === 0 && <tr><td colSpan={8} className="muted">{items.length ? 'Nenhum item com esse filtro.' : 'Estoque vazio. Importe o cadastro (Cadastro de produtos) e os saldos do Speedy (Fabricados.csv e Comprados.csv).'}</td></tr>}
                  </tbody>
                </table>
              </div>
            )}
            {view === 'locais' && (
              <div className="shelf-grid">
                {byLocation.map(([loc, list]) => (
                  <div key={loc} className="shelf">
                    <div className="shelf-h"><b>{loc || 'Sem local'}</b><span className="muted small">{list.length} itens</span></div>
                    {list.map((i) => (
                      <button key={i.id} className={`shelf-i ${i.status === 'NEGATIVO' ? 'bad' : i.status === 'REPOR' ? 'low' : ''}`} onClick={() => setOpen(i.id)}>
                        <span>{i.name}<small>{i.code}</small></span><b>{fmt(i.available)} {u(i.unit)}</b>
                      </button>
                    ))}
                  </div>
                ))}
                {byLocation.length === 0 && <p className="muted">Nenhum item com saldo ou local nesse filtro.</p>}
              </div>
            )}
            {view === 'precos' && <StockPrices items={filtered} onSaved={reload} />}
            {view === 'historico' && (<><ErrorBox error={hist.error} /><Loading show={hist.loading} />{hist.data && <History rows={hist.data} showProduct />}</>)}
          </div>
        </div>
      )}
      {novo && <NewProduct categories={cats.map(([c]) => c)} onClose={() => setNovo(false)} onDone={(id) => { setNovo(false); reload(); setOpen(id); }} />}
      {open && <ProductCard id={open} categories={cats.map(([c]) => c)} onClose={() => setOpen(null)} onChanged={reload} />}
      {modal === 'entrada' && <EntryNote items={items} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
      {modal === 'contagem' && <Count items={items} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
    </>
  );
}
