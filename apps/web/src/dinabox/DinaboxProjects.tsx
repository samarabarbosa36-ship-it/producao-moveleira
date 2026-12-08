import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { ApprovalBadge } from '../approvals/common';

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
  const [lot, setLot] = useState<{ code: string; busy: boolean; err: string | null } | null>(null);
  const openLot = async () => {
    setLot({ code: '', busy: false, err: null });
    try {
      const r = await api.get<{ code: string }>('/dinabox/next-lot-code');
      setLot((l) => (l && !l.code ? { ...l, code: r.code } : l));
    } catch { /* sem sugestão */ }
  };
  const createLot = async () => {
    if (!lot) return;
    setLot({ ...lot, busy: true, err: null });
    try {
      const r = await api.post('/dinabox/lot', { projectIds: sel, lotCode: lot.code.trim() });
      nav(`/importacoes/${r.importId}?projeto=${r.projectId}`);
    } catch (x) {
      setLot({ ...lot, busy: false, err: (x as Error).message });
    }
  };
  const rows = (data ?? []).filter((p) => !q || `${p.code} ${p.name} ${p.client ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  const notApproved = (data ?? []).filter((p) => sel.includes(p.id) && p.approval?.status !== 'APROVADO').map((p) => p.code);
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
            <button disabled={!sel.length} onClick={() => nav(`/dinabox/pedir?ids=${sel.join(',')}`)}>Ver o que pedir ({sel.length})</button>
            {can('imports.manage') && (
              <button
                className="primary"
                disabled={!sel.length || notApproved.length > 0}
                title={notApproved.length ? `Só projeto aprovado vira lote. Ainda não aprovado: ${notApproved.join(', ')}` : undefined}
                onClick={openLot}
              >Criar lote ({sel.length})</button>
            )}
          </div>
        </div>
        <ErrorBox error={error} />
        <Loading show={loading} />
        {data && (
          <div className="table-wrap">
            <table>
              <thead><tr><th></th><th>Código</th><th>Projeto</th><th>Cliente</th><th>Versão</th><th>Buscado em</th><th>Aprovação</th><th className="num">Lotes</th></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td><input type="checkbox" checked={sel.includes(p.id)} onChange={() => toggle(p.id)} aria-label={`Selecionar ${p.code}`} /></td>
                    <td><Link to={`/dinabox/${p.id}`}><b>{p.code}</b></Link></td>
                    <td>{p.name}</td><td>{p.client}</td>
                    <td>{p.lastImport?.version}{p.lastImport?.source === 'arquivo' && <span className="muted small"> (arquivo)</span>}</td>
                    <td>{fmtDate(p.lastImport?.createdAt)}</td>
                    <td>{p.approval ? <Link to={`/aprovacoes/${p.approval.id}`}><ApprovalBadge status={p.approval.status} missing={p.approval.missing} /></Link> : <span className="muted small">não enviado</span>}</td>
                    <td className="num">{p._count.lots}</td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={8} className="muted">Nenhum projeto buscado ainda.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {sel.length > 0 && notApproved.length > 0 && <div className="alert warn small">Só projeto aprovado pelos chefes vira lote. Ainda não aprovado: <b>{notApproved.join(', ')}</b>. Abra o projeto e use "Enviar para aprovação".</div>}
        <p className="muted small">Marque vários projetos (ex.: os cômodos do mesmo cliente) para ver tudo o que pedir junto ou para criar um lote com todos.</p>
        {lot && (
          <Modal title="Criar lote a partir do Dinabox" onClose={() => setLot(null)}
            actions={<><button onClick={() => setLot(null)}>Cancelar</button><button className="primary" disabled={lot.busy || !lot.code.trim()} onClick={createLot}>{lot.busy ? 'Gerando…' : 'Gerar peças e conferir'}</button></>}>
            <p>Projetos: <b>{(data ?? []).filter((p) => sel.includes(p.id)).map((p) => `${p.code} ${p.name}`).join(' · ')}</b></p>
            <label className="f">Número do lote<input value={lot.code} onChange={(e) => setLot({ ...lot, code: e.target.value })} autoFocus style={{ width: 140 }} /></label>
            <p className="muted small">
              As peças saem do Dinabox iguais ao CSV de corte do Speedy (medidas, material, fitas, furações e usinagens).
              Em seguida abre a mesma conferência da importação do CSV: confira e confirme para criar o lote; depois é só gerar o plano de corte.
            </p>
            <ErrorBox error={lot.err} />
          </Modal>
        )}
        {!can('catalog.view') && null}
      </div>
    </>
  );
}
