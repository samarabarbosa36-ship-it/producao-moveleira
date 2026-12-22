import { useRef, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad, useSearchAsYouType } from '../hooks';
import { ErrorBox, Loading } from '../ui';

const FIELD: Record<string, string> = { REFERENCIA: 'A referência', DESCRICAO: 'A descrição', ACABAMENTO: 'O acabamento', PRIMEIRA_MEDIDA: 'A primeira medida (mm)' };
const MATCH: Record<string, string> = { IGUAL: 'é igual a', COMECA: 'começa com', CONTEM: 'contém' };
const num = (v: any) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 });

function ImportSpeedy({ onDone }: { onDone: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (f?: File) => {
    if (!f) return;
    setErr(null);
    setMsg(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await api.upload('/catalog/import-speedy', fd);
      setMsg(`Cadastro importado: ${r.productsCreated} produtos novos, ${r.productsUpdated} atualizados, ${r.rules} regras e ${r.operations} etapas.` +
        (r.inactiveRules.length ? ` Regras desativadas por critério desconhecido: ${r.inactiveRules.join(', ')}.` : ''));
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
      <button disabled={busy} onClick={() => ref.current?.click()}>{busy ? 'Importando…' : 'Importar cadastro do Speedy'}</button>
      <input ref={ref} type="file" accept=".json" hidden onChange={(e) => send(e.target.files?.[0])} />
      {(msg || err) && <div style={{ flexBasis: '100%' }}>{msg && <div className="alert ok">{msg}</div>}<ErrorBox error={err} /></div>}
    </>
  );
}

export default function Catalog() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'produtos' | 'regras' | 'etapas'>('produtos');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState({ q: '', kind: '' });
  useSearchAsYouType(q, (v) => setSearch((s) => ({ ...s, q: v.trim() })));
  const prods = useLoad(() => api.get<any[]>(`/catalog/products?q=${encodeURIComponent(search.q)}&kind=${search.kind}`), [search]);
  const rules = useLoad(() => api.get<any[]>('/catalog/rules'), []);
  const ops = useLoad(() => api.get<any[]>('/catalog/operations'), []);
  const reloadAll = () => { prods.reload(); rules.reload(); ops.reload(); };
  return (
    <>
      <div className="spread">
        <h1>Cadastro de produtos</h1>
        <div className="row">{can('catalog.manage') && <ImportSpeedy onDone={reloadAll} />}</div>
      </div>
      <div className="tabs">
        <button className={tab === 'produtos' ? 'on' : ''} onClick={() => setTab('produtos')}>Produtos ({prods.data?.length ?? 0})</button>
        <button className={tab === 'regras' ? 'on' : ''} onClick={() => setTab('regras')}>Regras de importação ({rules.data?.length ?? 0})</button>
        <button className={tab === 'etapas' ? 'on' : ''} onClick={() => setTab('etapas')}>Etapas ({ops.data?.length ?? 0})</button>
      </div>
      {tab === 'produtos' && (
        <div className="panel">
          <form className="row" onSubmit={(e) => { e.preventDefault(); setSearch({ q, kind }); }} style={{ marginBottom: 12 }}>
            <input placeholder="Referência, nome ou local" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260 }} />
            <select value={kind} onChange={(e) => { setKind(e.target.value); setSearch({ q, kind: e.target.value }); }}>
              <option value="">Fabricados e comprados</option><option value="COMPRADO">Comprados</option><option value="FABRICADO">Fabricados</option>
            </select>
            <button>🔍 Buscar</button>
          </form>
          <ErrorBox error={prods.error} />
          <Loading show={prods.loading} />
          {prods.data && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Referência</th><th>Produto</th><th>Tipo</th><th>Un.</th><th className="num">Estoque</th><th className="num">Reservado</th><th className="num">Disponível</th><th>Local</th><th>Vai para</th></tr></thead>
                <tbody>
                  {prods.data.map((p) => {
                    const disp = Number(p.stock) - Number(p.reserved);
                    return (
                      <tr key={p.id}>
                        <td><b>{p.code}</b>{p.duplicated && <div><span className="badge warn" title="A mesma referência está em mais de um produto no Speedy">Referência repetida</span></div>}</td>
                        <td>{p.name}</td>
                        <td>{p.kind === 'COMPRADO' ? 'Comprado' : 'Fabricado'}</td>
                        <td>{p.unit}</td>
                        <td className="num">{num(p.stock)}</td><td className="num">{num(p.reserved)}</td>
                        <td className={`num ${disp < 0 ? 'err-text' : ''}`}>{num(disp)}</td>
                        <td>{p.location}</td>
                        <td>{p.routes.length ? p.routes.map((r: any) => r.operation).join(' + ') : <span className="muted">sem roteiro</span>}</td>
                      </tr>
                    );
                  })}
                  {prods.data.length === 0 && <tr><td colSpan={9} className="muted">Nenhum produto. Importe o cadastro do Speedy (arquivo cadastro-speedy.json).</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {tab === 'regras' && (
        <div className="panel">
          <p className="muted small">Regras copiadas do Speedy ("alterar parâmetros de importação"). As que têm segunda condição valem antes das gerais.</p>
          <div className="table-wrap">
            <table>
              <thead><tr><th className="num">Nº</th><th>Quando</th><th>Faz</th><th>Descrição</th></tr></thead>
              <tbody>
                {(rules.data ?? []).map((r) => (
                  <tr key={r.id} style={r.active ? undefined : { opacity: 0.5 }}>
                    <td className="num">{r.sort}</td>
                    <td>{FIELD[r.field]} {MATCH[r.match]} "<b>{r.value}</b>"{r.field2 && <> e {FIELD[r.field2]?.toLowerCase()} {MATCH[r.match2]} "<b>{r.value2}</b>"</>}</td>
                    <td>
                      {r.block && <span className="badge err">Bloqueia</span>}
                      {r.newReference && <> referência → <b>{r.newReference}</b></>}
                      {r.newKind && <> ({r.newKind === 'COMPRADO' ? 'comprado' : 'fabricado'})</>}
                      {r.descFrom && <> descrição "{r.descFrom}" → "{r.descTo}"</>}
                      {r.newOperation && <> etapa → {r.newOperation}</>}
                      {!r.active && <span className="badge">desativada</span>}
                    </td>
                    <td className="small muted">{r.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {tab === 'etapas' && (
        <div className="panel">
          <table>
            <thead><tr><th>Etapa / lista</th><th>Setor</th></tr></thead>
            <tbody>{(ops.data ?? []).map((o) => <tr key={o.id}><td>{o.name}</td><td>{o.sector}</td></tr>)}</tbody>
          </table>
          <p className="muted small">Itens sem cadastro vão para "Conferir FABRICADO" ou "Conferir COMPRADO", como no Speedy.</p>
        </div>
      )}
    </>
  );
}
