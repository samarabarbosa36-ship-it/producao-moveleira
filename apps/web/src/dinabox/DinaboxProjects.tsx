import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { DeleteProjectButton } from '../projects/DeleteProject';
import { ApprovalBadge } from '../approvals/common';

export default function DinaboxProjects() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [st, setSt] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const { data, error, loading, reload } = useLoad(() => api.get<any[]>('/dinabox/projects'), []);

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
      nav(`/importacoes/${r.importId}?projeto=${(r.projectIds ?? [r.projectId]).join(',')}`);
    } catch (x) {
      setLot({ ...lot, busy: false, err: (x as Error).message });
    }
  };
  const groupOf = (p: any) => (!p.approval ? 'NAO_ENVIADO' : p.approval.status === 'APROVADO' ? (p._count.lots ? 'COM_LOTE' : 'PRONTO') : p.approval.status === 'PENDENTE' ? 'PENDENTE' : 'OUTRO');
  const n = (g: string) => (data ?? []).filter((p) => groupOf(p) === g).length;
  const rows = (data ?? []).filter((p) => (!st || groupOf(p) === st) && (!q || `${p.code} ${p.name} ${p.client ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  const tile = (g: string, v: number, label: string, hint: string, tone: string) => (
    <button type="button" className={`ov-kpi ${tone}${st === g ? ' on' : ''}`} onClick={() => setSt(st === g ? '' : g)}>
      <span className="ov-kpi-v">{v}</span><span className="ov-kpi-l">{label}</span><span className="ov-kpi-h">{hint}</span>
    </button>
  );
  const notApproved = (data ?? []).filter((p) => sel.includes(p.id) && p.approval?.status !== 'APROVADO').map((p) => p.code);
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Projetos do Dinabox</h1>
          <p className="muted">Busque o projeto pelo código, mande para aprovação dos chefes e, depois de aprovado, crie o lote. Clique num quadro para filtrar.</p>
        </div>
      </div>
      <div className="panel dbx-search">
        <ErrorBox error={err} />
        <form className="row" onSubmit={fetchCode} style={{ alignItems: 'flex-end' }}>
          <label className="f">Código do projeto no Dinabox<input value={code} onChange={(e) => setCode(e.target.value)} placeholder="ex.: 0717815036" inputMode="numeric" autoFocus /></label>
          <button className="primary" disabled={busy || !code.trim()}>{busy ? 'Buscando…' : 'Buscar no Dinabox'}</button>
          <span className="muted">ou</span>
          <button type="button" disabled={busy} onClick={() => file.current?.click()}>Enviar pedido.json</button>
          <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => upload(e.target.files?.[0])} />
        </form>
        <p className="muted small" style={{ marginBottom: 0 }}>
          O sistema entra no Dinabox com o login cadastrado em <Link to="/configuracoes/dinabox">Configurações › Dinabox</Link>.
          O pedido.json é o arquivo que o Speedy grava em C:\SPEEDY Factory\Arquivos\ ao importar um projeto.
          Buscar de novo o mesmo código atualiza o projeto e guarda a versão anterior.
        </p>
      </div>
      {data && (
        <div className="ov-kpis stock-kpi-row">
          {tile('', data.length, 'Projetos buscados', 'mostrar todos', '')}
          {tile('NAO_ENVIADO', n('NAO_ENVIADO'), 'Não enviados', 'falta mandar para aprovação', n('NAO_ENVIADO') ? 'warn' : 'ok')}
          {tile('PENDENTE', n('PENDENTE'), 'Aguardando aprovação', 'com os chefes', n('PENDENTE') ? 'warn' : 'ok')}
          {tile('PRONTO', n('PRONTO'), 'Aprovados sem lote', 'prontos para criar o lote', 'ok')}
          {tile('COM_LOTE', n('COM_LOTE'), 'Já com lote', 'foram para a produção', '')}
        </div>
      )}
      <div className="panel">
        <div className="spread" style={{ marginBottom: 10 }}>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <input placeholder="Código, nome ou cliente" value={q} onChange={(e) => setQ(e.target.value)} />
            {(st || q) && <button className="link small" onClick={() => { setSt(''); setQ(''); }}>limpar filtros</button>}
            <span className="small muted">{rows.length} projeto(s){sel.length ? ` · ${sel.length} marcado(s)` : ''}</span>
          </div>
          <div className="row">
            {sel.length > 0 && <button className="link small" onClick={() => setSel([])}>desmarcar</button>}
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
              <thead><tr><th></th><th>Código</th><th>Projeto</th><th>Cliente</th><th>Versão</th><th>Buscado em</th><th>Aprovação</th><th className="num">Lotes</th>{can('projects.delete') && <th></th>}</tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className={sel.includes(p.id) ? 'row-sel' : ''}>
                    <td><input type="checkbox" checked={sel.includes(p.id)} onChange={() => toggle(p.id)} aria-label={`Selecionar ${p.code}`} /></td>
                    <td><Link to={`/dinabox/${p.id}`}><b>{p.code}</b></Link></td>
                    <td>{p.name}</td><td>{p.client}</td>
                    <td>{p.lastImport?.version}{p.lastImport?.source === 'arquivo' && <span className="muted small"> (arquivo)</span>}</td>
                    <td>{fmtDate(p.lastImport?.createdAt)}</td>
                    <td>{p.approval ? <Link to={`/aprovacoes/${p.approval.id}`}><ApprovalBadge status={p.approval.status} missing={p.approval.missing} /></Link> : <span className="muted small">não enviado</span>}</td>
                    <td className="num">{p._count.lots}</td>
                    {can('projects.delete') && <td><DeleteProjectButton compact projectId={p.id} onDone={() => { setSel((s) => s.filter((x) => x !== p.id)); reload(); }} /></td>}
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={9} className="muted">{data.length ? 'Nenhum projeto com esse filtro.' : 'Nenhum projeto buscado ainda.'}</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {sel.length > 0 && notApproved.length > 0 && <div className="alert warn small">Só projeto aprovado pelos chefes vira lote. Ainda não aprovado: <b>{notApproved.join(', ')}</b>. Abra o projeto e use "Enviar para aprovação".</div>}
        <p className="muted small">Marque vários projetos (ex.: os cômodos do mesmo cliente) para ver tudo o que pedir junto ou para criar um lote com todos.</p>
        {lot && (
          <Modal title="Criar lote a partir do Dinabox" onClose={() => setLot(null)}
            actions={<><button onClick={() => setLot(null)}>✕ Cancelar</button><button className="primary" disabled={lot.busy || !lot.code.trim()} onClick={createLot}>{lot.busy ? 'Gerando…' : 'Gerar peças e conferir'}</button></>}>
            <p>Projetos: <b>{(data ?? []).filter((p) => sel.includes(p.id)).map((p) => `${p.code} ${p.name}`).join(' · ')}</b></p>
            <label className="f">Número do lote<input value={lot.code} onChange={(e) => setLot({ ...lot, code: e.target.value })} autoFocus style={{ width: 140 }} /></label>
            <p className="muted small">
              As peças saem do Dinabox iguais ao CSV de corte do Speedy (medidas, material, fitas, furações e usinagens).
              Em seguida abre a mesma conferência da importação do CSV: confira e confirme para criar o lote; depois é só gerar o plano de corte.
            </p>
            <ErrorBox error={lot.err} />
          </Modal>
        )}
      </div>
    </>
  );
}
