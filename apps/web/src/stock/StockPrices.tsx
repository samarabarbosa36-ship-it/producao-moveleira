import { useMemo, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Modal } from '../ui';
import type { StockItem } from './Stock';

type Pr = { valor?: number | null; margem?: number | null; cor?: string; comp?: number } | null;
type Row = StockItem & { pricing?: Pr };
const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const toN = (s: string) => { const t = s.trim(); if (!t) return null; const x = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); return Number.isFinite(x) && x >= 0 ? x : NaN; };
const txt = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','));

/**
 * Estoque › Preços para orçamento: custo que vale no orçamento (vazio = custo da última entrada) e margem de lucro
 * de cada ferragem e acessório. A calculadora por módulos usa daqui.
 */
export function StockPrices({ items, onSaved }: { items: Row[]; onSaved: () => void }) {
  const [ed, setEd] = useState<Record<string, { valor: string; margem: string }>>({});
  const [all, setAll] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const rows = useMemo(() => items.filter((i) => i.kind === 'COMPRADO'), [items]);
  const val = (i: Row) => ed[i.id] ?? { valor: txt(i.pricing?.valor), margem: txt(i.pricing?.margem) };
  const set = (i: Row, p: Partial<{ valor: string; margem: string }>) => setEd({ ...ed, [i.id]: { ...val(i), ...p } });
  const changed = Object.keys(ed);

  async function save() {
    setErr(null); setMsg(null);
    const bad = changed.find((id) => [ed[id].valor, ed[id].margem].some((s) => Number.isNaN(toN(s))));
    if (bad) { setErr('Tem número inválido na lista (use só números, com vírgula nos centavos).'); return; }
    setBusy(true);
    try {
      await api.patch('/stock/pricing', { items: changed.map((id) => ({ id, pricing: { ...(rows.find((r) => r.id === id)?.pricing ?? {}), valor: toN(ed[id].valor), margem: toN(ed[id].margem) } })) });
      setMsg(`${changed.length} produto(s) salvos.`);
      setEd({});
      onSaved();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  return (
    <div>
      <p className="muted small" style={{ marginTop: 0 }}>
        Preço das ferragens e acessórios no orçamento. <b>Custo no orçamento</b> vazio = usa o custo da última entrada.
        <b> Margem</b> vazia = vende pelo custo. Mostra só itens comprados da lista filtrada ({rows.length}).
      </p>
      <div className="row" style={{ marginBottom: 8 }}>
        <label className="f">Margem para todos da lista (%)<input value={all} onChange={(e) => setAll(e.target.value)} inputMode="decimal" style={{ width: 100 }} placeholder="Ex.: 100" /></label>
        <button disabled={!all.trim() || Number.isNaN(toN(all))} onClick={() => { const n = { ...ed }; rows.forEach((i) => { n[i.id] = { ...val(i), margem: all.trim() }; }); setEd(n); }}>Aplicar em todos</button>
        <span style={{ flex: 1 }} />
        <button className="primary" disabled={busy || !changed.length} onClick={save}>{busy ? 'Salvando…' : `Salvar${changed.length ? ` (${changed.length})` : ''}`}</button>
      </div>
      <ErrorBox error={err} />
      {msg && <p className="small" style={{ color: 'var(--ok, #15803d)' }}>{msg}</p>}
      <div className="table-wrap">
        <table className="stock-prices">
          <thead><tr><th>Referência</th><th>Produto</th><th className="num">Custo do estoque</th><th>Custo no orçamento</th><th>Margem %</th><th className="num">Preço de venda</th></tr></thead>
          <tbody>
            {rows.map((i) => {
              const v = val(i);
              const c = toN(v.valor) ?? i.cost ?? 0, mg = toN(v.margem);
              const venda = Number.isNaN(c) || Number.isNaN(mg as number) ? null : mg == null ? null : c * (1 + mg / 100);
              return (
                <tr key={i.id} className={ed[i.id] ? 'chg' : ''}>
                  <td><b>{i.code}</b></td>
                  <td>{i.name}<div className="small muted">{i.category} · {i.unit}</div></td>
                  <td className="num">{i.cost != null ? money(i.cost) : <span className="muted">—</span>}</td>
                  <td><input value={v.valor} onChange={(e) => set(i, { valor: e.target.value })} inputMode="decimal" placeholder={i.cost != null ? txt(i.cost) : 'R$'} style={{ width: 110 }} /></td>
                  <td><input value={v.margem} onChange={(e) => set(i, { margem: e.target.value })} inputMode="decimal" placeholder="0" style={{ width: 80 }} /></td>
                  <td className="num">{venda != null ? <b>{money(venda)}</b> : <span className="muted small">= custo</span>}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={6} className="muted">Nenhum item comprado com esse filtro.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Cadastrar à mão um acessório ou ferragem que ainda não existe no estoque. */
export function NewProduct({ categories, onClose, onDone }: { categories: string[]; onClose: () => void; onDone: (id: string) => void }) {
  const [f, setF] = useState({ code: '', name: '', category: '', unit: 'un', cost: '', margem: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    setErr(null);
    const cost = toN(f.cost), margem = toN(f.margem);
    if (Number.isNaN(cost) || Number.isNaN(margem)) { setErr('Custo ou margem inválidos.'); return; }
    setBusy(true);
    try {
      const p = await api.post<{ id: string }>('/stock/products', { code: f.code, name: f.name, category: f.category || null, unit: f.unit, cost, pricing: margem != null ? { margem } : null });
      onDone(p.id);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <Modal title="Novo produto (acessório ou ferragem)" onClose={onClose}
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy || !f.code.trim() || !f.name.trim()} onClick={save}>{busy ? 'Salvando…' : 'Cadastrar'}</button></>}>
      <div className="row">
        <label className="f">Referência<input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} style={{ width: 140 }} placeholder="Ex.: LIX-30L" autoFocus /></label>
        <label className="f" style={{ flex: 1, minWidth: 220 }}>Nome<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Lixeira embutida 30 L" /></label>
      </div>
      <div className="row">
        <label className="f">Grupo<input list="np-cats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} style={{ width: 200 }} placeholder="Ex.: Acessórios" /></label>
        <datalist id="np-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        <label className="f">Unidade
          <select value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>
            <option value="un">un</option><option value="par">par</option><option value="m">metro</option><option value="m2">m²</option><option value="kit">kit</option><option value="cx">caixa</option>
          </select>
        </label>
        <label className="f">Custo (R$)<input value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} inputMode="decimal" style={{ width: 110 }} /></label>
        <label className="f">Margem %<input value={f.margem} onChange={(e) => setF({ ...f, margem: e.target.value })} inputMode="decimal" style={{ width: 90 }} placeholder="0" /></label>
      </div>
      <ErrorBox error={err} />
    </Modal>
  );
}
