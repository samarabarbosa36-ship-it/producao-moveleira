import { useState } from 'react';
import { api } from '../../api';
import { opcoesFerr, ProdPrice, R } from './calcModel';

const n = (s: string) => { const t = s.trim(); if (!t) return null; const x = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); return Number.isFinite(x) && x >= 0 ? x : NaN; };
const txt = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','));
type Ed = { name: string; cor: string; comp: string; valor: string; margem: string };
const COR0 = '#2d2a26';

/**
 * Modelos de puxador (ficam no Estoque, grupo "Puxador"): nome, cor, comprimento, custo e margem.
 * A cor e o comprimento aparecem no 3D; o custo e a margem entram no orçamento. No módulo só se escolhe o modelo.
 */
export function PuxModels({ prods, can, onSaved }: { prods: ProdPrice[]; can: boolean; onSaved: () => void }) {
  const list = opcoesFerr('puxador', prods).filter((p) => !p.id.startsWith('dbx'));
  const [ed, setEd] = useState<Record<string, Ed>>({});
  const [novo, setNovo] = useState<Ed | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const val = (p: ProdPrice): Ed => ed[p.id] ?? { name: p.name, cor: p.cor || COR0, comp: txt(p.comp), valor: txt(p.cost), margem: txt(p.margem) };
  const set = (p: ProdPrice, x: Partial<Ed>) => setEd({ ...ed, [p.id]: { ...val(p), ...x } });
  const pricing = (e: Ed) => ({ valor: n(e.valor), margem: n(e.margem), comp: n(e.comp), cor: e.cor });
  const ok = (e: Ed) => [e.valor, e.margem, e.comp].every((s) => !Number.isNaN(n(s))) && (n(e.valor) ?? 0) > 0;

  async function run(f: () => Promise<unknown>) {
    setErr(null); setBusy(true);
    try { await f(); onSaved(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  const save = () => {
    const ids = Object.keys(ed);
    if (ids.some((id) => !ok(ed[id]))) { setErr('Confira os números: o custo é obrigatório (use vírgula nos centavos).'); return; }
    return run(async () => {
      await api.patch('/stock/pricing', { items: ids.map((id) => ({ id, pricing: pricing(ed[id]) })) });
      setEd({});
    });
  };
  const create = () => {
    if (!novo) return;
    if (!novo.name.trim()) { setErr('Dê um nome ao modelo (ex.: Perfil 160 mm preto).'); return; }
    if (!ok(novo)) { setErr('Preencha o custo do puxador (use vírgula nos centavos).'); return; }
    return run(async () => {
      const code = `PUX${Date.now().toString(36).toUpperCase()}`;
      await api.post('/stock/products', { code, name: novo.name.trim(), category: 'Puxador', unit: 'un', cost: null, pricing: pricing(novo) });
      setNovo(null);
    });
  };
  const venda = (e: Ed) => { const v = n(e.valor), m = n(e.margem); return v && !Number.isNaN(v) ? v * (1 + (m && !Number.isNaN(m) ? m : 0) / 100) : null; };
  const row = (e: Ed, up: (x: Partial<Ed>) => void) => (
    <>
      <td><input type="color" value={e.cor} onChange={(x) => up({ cor: x.target.value })} title="Cor do puxador no 3D" /></td>
      <td><input value={e.name} onChange={(x) => up({ name: x.target.value })} disabled={!novo || e !== novo} placeholder="Ex.: Perfil 160 mm preto" /></td>
      <td><input className="calc-num" inputMode="numeric" value={e.comp} onChange={(x) => up({ comp: x.target.value })} placeholder="mm" /></td>
      <td><input className="calc-num" inputMode="decimal" value={e.valor} onChange={(x) => up({ valor: x.target.value })} placeholder="R$" /></td>
      <td><input className="calc-num" inputMode="decimal" value={e.margem} onChange={(x) => up({ margem: x.target.value })} placeholder="0" /></td>
      <td className="num">{venda(e) != null ? R(venda(e)!) : ''}</td>
    </>
  );

  return (
    <fieldset disabled={!can || busy} className="calc-cfg-fs">
      <h3 className="mdq-h">Modelos de puxador</h3>
      <p className="muted small">Cada modelo tem cor e comprimento (aparecem no 3D), custo e margem (entram no orçamento). Ficam no Estoque, grupo "Puxador". No módulo só se escolhe o modelo.{can ? '' : ' Só quem mexe no Estoque altera.'}</p>
      {err && <div className="calc-warn">{err}</div>}
      <table className="calc-t calc-pux-t">
        <thead><tr><th>Cor</th><th>Modelo</th><th>Compr. (mm)</th><th>Custo</th><th>Margem %</th><th>Venda</th></tr></thead>
        <tbody>
          {list.map((p) => <tr key={p.id}>{row(val(p), (x) => set(p, x))}</tr>)}
          {novo && <tr>{row(novo, (x) => setNovo({ ...novo, ...x }))}</tr>}
          {!list.length && !novo && <tr><td colSpan={6} className="muted">Nenhum modelo ainda.</td></tr>}
        </tbody>
      </table>
      <div className="mdq-nw" style={{ marginTop: 6 }}>
        {novo ? <>
          <button className="primary" onClick={create}>Salvar modelo novo</button>
          <button onClick={() => setNovo(null)}>✕ Cancelar</button>
        </> : <button onClick={() => setNovo({ name: '', cor: COR0, comp: '160', valor: '', margem: '' })}>+ Novo modelo de puxador</button>}
        {!!Object.keys(ed).length && <button className="primary" onClick={save}>Salvar alterações</button>}
      </div>
    </fieldset>
  );
}
