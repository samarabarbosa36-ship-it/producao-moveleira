import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad, useSearchAsYouType } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { fmtDate } from '../board/common';
import { fmtPhone, Meta, useMeta } from './common';

type Row = {
  id: string; number: number; name: string; kind: string; phone: string | null; city: string | null; source: string | null; tags: string[]; updatedAt: string;
  seller: { id: string; name: string } | null; _count: { cards: number }; deals: { id: string; stage: string; nextAt: string | null }[];
  interactions: { at: string; type: string }[];
};

/** Lista de clientes com busca por nome, telefone, cidade ou nº. */
export default function Clients() {
  const meta = useMeta();
  const { can } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  useSearchAsYouType(q, (v) => setQuery(v.trim()));
  const [seller, setSeller] = useState('');
  const { data, error, loading, reload } = useLoad<{ total: number; rows: Row[] }>(
    () => api.get(`/crm/clientes?q=${encodeURIComponent(query)}${seller ? `&sellerId=${seller}` : ''}`), [query, seller]);
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [rest, setRest] = useState(0);
  async function fromBoard(titulo = false) {
    if (!window.confirm(titulo
      ? 'Para os cartões sem o campo "cliente", usar o começo do título como nome do cliente (ex.: "VALERIA MARIA VINHAL - LOTE 01" vira "Valeria Maria Vinhal")? Pode sair algum nome estranho: dá para corrigir ou juntar depois.'
      : 'Criar clientes a partir dos cartões do quadro que têm o nome do cliente preenchido? Cartões do mesmo telefone ou nome ficam no mesmo cliente.')) return;
    try {
      const r = await api.post<{ created: number; linked: number; withoutName: number }>('/crm/clientes/do-quadro', { titulo });
      setMsg(`${r.created} cliente(s) criados e ${r.linked} cartão(ões) ligados.${r.withoutName ? ` ${r.withoutName} cartão(ões) ficaram sem cliente.` : ''}`);
      setRest(r.withoutName);
      reload();
    } catch (e) { setErr((e as Error).message); }
  }

  return (
    <div>
      <div className="page-head">
        <div><h1>Clientes</h1><p className="muted">Todos os clientes, com o vendedor, os atendimentos e os projetos de cada um. Clique na linha para abrir a ficha.</p></div>
        <div className="row" style={{ gap: 8 }}>
          <Link className="btn" to="/crm">Funil</Link>
          {can('crm.manage') && <button onClick={() => fromBoard()}>Trazer clientes dos cartões</button>}
          {can('crm.manage') && <button className="primary" onClick={() => setAdding(true)}>+ Cliente</button>}
        </div>
      </div>
      {msg && <div className="alert ok">{msg}{rest > 0 && <> <button className="link" onClick={() => fromBoard(true)}>Usar o começo do título desses cartões</button></>}</div>}
      <ErrorBox error={error ?? err} />
      <div className="panel">
      <div className="row" style={{ gap: 8, marginBottom: 12, alignItems: 'center' }}>
        <form onSubmit={(e) => { e.preventDefault(); setQuery(q); }} className="row" style={{ gap: 6, flex: 1 }}>
          <input style={{ flex: 1, maxWidth: 420 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nome, telefone, cidade ou nº" />
          <button type="submit">🔍 Buscar</button>
        </form>
        {meta.data && (
          <select value={seller} onChange={(e) => setSeller(e.target.value)}>
            <option value="">Todos os vendedores</option>
            {meta.data.team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="-">Sem vendedor</option>
          </select>
        )}
        {data && <span className="small muted" style={{ marginLeft: 'auto' }}>{data.total} cliente(s)</span>}
      </div>
      <Loading show={loading && !data} />
      {data && (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Nº</th><th>Cliente</th><th>WhatsApp</th><th>Cidade</th><th>Vendedor</th><th>Origem</th><th className="num">Atendimentos</th><th className="num">Projetos</th><th>Último contato</th></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => nav(`/crm/clientes/${r.id}`)}>
                  <td className="muted">{r.number}</td>
                  <td><strong>{r.name}</strong>{r.tags.map((t) => <span key={t} className="badge" style={{ marginLeft: 4 }}>{t}</span>)}</td>
                  <td>{fmtPhone(r.phone)}</td>
                  <td>{r.city}</td>
                  <td>{r.seller?.name ?? <span className="muted">—</span>}</td>
                  <td className="small">{r.source}</td>
                  <td className="num">{r.deals.length || <span className="muted">—</span>}</td>
                  <td className="num">{r._count.cards || <span className="muted">—</span>}</td>
                  <td className="small">{r.interactions[0] ? fmtDate(r.interactions[0].at) : <span className="muted">—</span>}</td>
                </tr>
              ))}
              {data.rows.length === 0 && <tr><td colSpan={9} className="muted">Nenhum cliente{query ? ' encontrado' : ' ainda. Cadastre ou traga dos cartões do quadro'}.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      </div>
      {adding && meta.data && <NewClient meta={meta.data} onClose={() => setAdding(false)} onDone={(id) => nav(`/crm/clientes/${id}`)} />}
    </div>
  );
}

export function NewClient({ meta, onClose, onDone }: { meta: Meta; onClose: () => void; onDone: (id: string) => void }) {
  const [f, setF] = useState({ name: '', kind: 'PF', phone: '', email: '', city: '', source: '', sellerId: meta.meMemberId ?? '' });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  async function save() {
    try { onDone((await api.post<{ id: string }>('/crm/clientes', { ...f, sellerId: f.sellerId || null })).id); } catch (e) { setErr((e as Error).message); }
  }
  return (
    <Modal title="Novo cliente" onClose={onClose} actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={!f.name.trim()} onClick={save}>💾 Salvar</button></>}>
      <ErrorBox error={err} />
      <div className="form-grid two">
        <label className="f">Nome<input autoFocus value={f.name} onChange={(e) => set('name', e.target.value)} /></label>
        <label className="f">Tipo<select value={f.kind} onChange={(e) => set('kind', e.target.value)}><option value="PF">Pessoa física</option><option value="PJ">Empresa</option></select></label>
        <label className="f">WhatsApp<input value={f.phone} onChange={(e) => set('phone', e.target.value)} placeholder="(38) 99999-1234" inputMode="tel" /></label>
        <label className="f">E-mail<input value={f.email} onChange={(e) => set('email', e.target.value)} /></label>
        <label className="f">Cidade<input value={f.city} onChange={(e) => set('city', e.target.value)} /></label>
        <label className="f">De onde veio<input list="crm-sources2" value={f.source} onChange={(e) => set('source', e.target.value)} /><datalist id="crm-sources2">{meta.sources.map((s) => <option key={s} value={s} />)}</datalist></label>
        <label className="f">Vendedor
          <select value={f.sellerId} onChange={(e) => set('sellerId', e.target.value)}><option value="">— ninguém —</option>{meta.team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
      </div>
    </Modal>
  );
}
