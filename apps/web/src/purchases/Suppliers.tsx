import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad, useUrlQuery } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { Supplier, fmtPhone, waUrl } from './common';

/** Fornecedores: cadastro simples (contato, WhatsApp, cidade) e os nomes já usados nas entradas do estoque. */
export default function Suppliers() {
  const { can } = useAuth();
  const manage = can('purchases.manage');
  const { data, error, loading, reload } = useLoad<Supplier[]>(() => api.get('/compras/fornecedores'), []);
  const names = useLoad<{ name: string; entries: number }[]>(() => (manage ? api.get('/compras/fornecedores/do-estoque') : Promise.resolve([])), [manage]);
  const [edit, setEdit] = useState<Supplier | 'new' | null>(null);
  const [q, setQ] = useUrlQuery();
  const [inactive, setInactive] = useState(false);
  const [pick, setPick] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const list = (data ?? []).filter((s) => (inactive || s.active) && (!q || `${s.name} ${s.city ?? ''} ${s.contact ?? ''}`.toLowerCase().includes(q.toLowerCase())));

  async function importNames() {
    const r = await api.post<{ created: number }>('/compras/fornecedores/do-estoque', { names: pick });
    setMsg(`${r.created} fornecedor(es) cadastrado(s). Complete o WhatsApp de cada um para mandar os pedidos.`);
    setPick([]);
    reload();
    names.reload();
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Fornecedores</h1>
          <p className="muted">Quem vende para a fábrica. O WhatsApp serve para mandar o pedido de compra com um clique.</p>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <Link className="btn" to="/compras">Compras</Link>
          {manage && <button className="primary" onClick={() => setEdit('new')}>Novo fornecedor</button>}
        </div>
      </div>
      <ErrorBox error={error} />
      {msg && <div className="notice small" style={{ marginBottom: 12 }}>{msg}</div>}
      {manage && !!names.data?.length && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h2 style={{ marginTop: 0 }}>Fornecedores escritos nas entradas do estoque</h2>
          <p className="muted small">Estes nomes aparecem nas notas lançadas no estoque e ainda não estão cadastrados. Marque os que quer cadastrar.</p>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {names.data.map((n) => (
              <button key={n.name} className={`chip${pick.includes(n.name) ? ' on' : ''}`} onClick={() => setPick(pick.includes(n.name) ? pick.filter((x) => x !== n.name) : [...pick, n.name])}>
                {n.name} <span className="muted">({n.entries})</span>
              </button>
            ))}
          </div>
          <button className="primary" disabled={!pick.length} onClick={importNames}>Cadastrar {pick.length || ''} fornecedor(es)</button>
        </div>
      )}
      <div className="panel" style={{ padding: 0 }}>
        <div className="row" style={{ padding: '12px 16px', gap: 10, alignItems: 'center' }}>
          <input placeholder="Buscar nome, cidade ou contato" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 280 }} />
          <label className="small"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> mostrar inativos</label>
        </div>
        <Loading show={loading && !data} />
        <table className="tbl">
          <thead><tr><th>Fornecedor</th><th>Contato</th><th>WhatsApp</th><th>Cidade</th><th className="num">Pedidos</th><th className="num">Em aberto</th><th></th></tr></thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id} className={manage ? 'clickable' : ''} onClick={() => manage && setEdit(s)}>
                <td><strong>{s.name}</strong>{s.document && <span className="muted small"> · {s.document}</span>}{!s.active && <span className="badge" style={{ marginLeft: 6 }}>inativo</span>}</td>
                <td>{s.contact ?? <span className="muted">—</span>}{s.email && <div className="muted small">{s.email}</div>}</td>
                <td>{s.phone ? <a href={waUrl(s.phone, '')} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{fmtPhone(s.phone)}</a> : <span className="muted">—</span>}</td>
                <td>{s.city ?? <span className="muted">—</span>}</td>
                <td className="num">{s.orders || <span className="muted">—</span>}</td>
                <td className="num">{s.openOrders ? <Link to={`/compras?aba=pedidos&status=abertos`} onClick={(e) => e.stopPropagation()}>{s.openOrders}</Link> : <span className="muted">—</span>}</td>
                <td className="small muted">{s.lastOrderAt ? `último pedido ${new Date(s.lastOrderAt).toLocaleDateString('pt-BR')}` : ''}</td>
              </tr>
            ))}
            {data && !list.length && <tr><td colSpan={7} className="muted">{data.length ? 'Nenhum fornecedor com essa busca.' : 'Nenhum fornecedor cadastrado ainda.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && <SupplierForm s={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); names.reload(); }} />}
    </div>
  );
}

function SupplierForm({ s, onClose, onSaved }: { s: Supplier | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: s?.name ?? '', document: s?.document ?? '', contact: s?.contact ?? '', phone: s ? fmtPhone(s.phone) : '', email: s?.email ?? '', city: s?.city ?? '', notes: s?.notes ?? '', active: s?.active ?? true,
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = (k: 'name' | 'document' | 'contact' | 'phone' | 'email' | 'city', label: string, ph = '') => (
    <label className="f">{label}<input value={f[k]} placeholder={ph} onChange={(e) => setF({ ...f, [k]: e.target.value })} autoFocus={k === 'name'} /></label>
  );
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      if (s) await api.patch(`/compras/fornecedores/${s.id}`, f);
      else await api.post('/compras/fornecedores', f);
      onSaved();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={s ? s.name : 'Novo fornecedor'} onClose={onClose}
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy || !f.name.trim()} onClick={save}>{busy ? 'Salvando…' : 'Salvar'}</button></>}>
      <div className="form-grid">
        {field('name', 'Nome')}
        {field('document', 'CNPJ / CPF')}
        {field('contact', 'Pessoa de contato')}
        {field('phone', 'WhatsApp', '(38) 99999-9999')}
        {field('email', 'E-mail')}
        {field('city', 'Cidade')}
      </div>
      <label className="f" style={{ marginTop: 12 }}>Observações<textarea rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Prazo de entrega, condição de pagamento, o que fornece…" /></label>
      {s && <label className="small" style={{ display: 'block', marginTop: 8 }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Fornecedor ativo (inativo some da escolha nos pedidos novos)</label>}
      <ErrorBox error={err} />
    </Modal>
  );
}
