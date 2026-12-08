import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';

export default function DinaboxProjects() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const { data, error, loading } = useLoad(() => api.get<any[]>('/dinabox/projects'), []);

  const fetchCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const r = await api.post('/dinabox/projects', { code });
      nav(`/dinabox/${r.projectId}`);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };
  const upload = async (f?: File) => {
    if (!f) return;
    setErr(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await api.upload('/dinabox/projects/file', fd);
      nav(`/dinabox/${r.projectId}`);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };
  const rows = (data ?? []).filter((p) => !q || `${p.code} ${p.name} ${p.client ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);

  return (
    <>
      <h1>Projetos do Dinabox</h1>
      <div className="panel">
        <h2>Buscar projeto</h2>
        <ErrorBox error={err} />
        <form className="row" onSubmit={fetchCode}>
          <label className="f">Código do projeto no Dinabox<input value={code} onChange={(e) => setCode(e.target.value)} placeholder="ex.: 0717815036" inputMode="numeric" autoFocus /></label>
          <button className="primary" disabled={busy || !code.trim()}>{busy ? 'Buscando…' : 'Buscar no Dinabox'}</button>
          <span className="muted">ou</span>
          <button type="button" disabled={busy} onClick={() => file.current?.click()}>Enviar pedido.json</button>
          <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => upload(e.target.files?.[0])} />
        </form>
        <p className="muted small">
          O sistema entra no Dinabox com o login cadastrado em <Link to="/configuracoes/dinabox">Configurações › Dinabox</Link>.
          O pedido.json é o arquivo que o Speedy grava em C:\SPEEDY Factory\Arquivos\ ao importar um projeto.
          Buscar de novo o mesmo código atualiza o projeto e guarda a versão anterior.
        </p>
      </div>
      <div className="panel">
        <div className="spread">
          <h2 style={{ margin: 0 }}>Projetos buscados</h2>
          <div className="row">
            <input placeholder="Código, nome ou cliente" value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="primary" disabled={!sel.length} onClick={() => nav(`/dinabox/pedir?ids=${sel.join(',')}`)}>Ver o que pedir ({sel.length})</button>
          </div>
        </div>
        <ErrorBox error={error} />
        <Loading show={loading} />
        {data && (
          <div className="table-wrap">
            <table>
              <thead><tr><th></th><th>Código</th><th>Projeto</th><th>Cliente</th><th>Versão</th><th>Buscado em</th><th className="num">Lotes</th></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td><input type="checkbox" checked={sel.includes(p.id)} onChange={() => toggle(p.id)} aria-label={`Selecionar ${p.code}`} /></td>
                    <td><Link to={`/dinabox/${p.id}`}><b>{p.code}</b></Link></td>
                    <td>{p.name}</td><td>{p.client}</td>
                    <td>{p.lastImport?.version}{p.lastImport?.source === 'arquivo' && <span className="muted small"> (arquivo)</span>}</td>
                    <td>{fmtDate(p.lastImport?.createdAt)}</td>
                    <td className="num">{p._count.lots}</td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={7} className="muted">Nenhum projeto buscado ainda.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">Marque vários projetos (ex.: os cômodos do mesmo cliente) para ver tudo o que pedir junto.</p>
        {!can('catalog.view') && null}
      </div>
    </>
  );
}
