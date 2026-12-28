import { Fragment, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { AbrirProjeto3D } from '../design3d/AbrirProjeto3D';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { NeedsView } from './NeedsView';
import { useAuth } from '../auth';
import ProjectCardLink from '../board/ProjectCardLink';
import { DeleteProjectButton } from '../projects/DeleteProject';
import { ApprovalBadge, RequestApproval } from '../approvals/common';

const SOURCE: Record<string, string> = { MODULO: 'Módulo', PECA: 'Peça', CHAPA: 'Chapa', FITA: 'Fita', COMPRADO: 'Comprado' };

export default function DinaboxProject() {
  const { id } = useParams();
  const [view, setView] = useState<'pedir' | 'itens'>('pedir');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const nav = useNavigate();
  const { can } = useAuth();
  const approval = useLoad(() => api.get<any[]>('/approvals').then((all) => all.find((a) => a.project.id === id) ?? null), [id]);
  const { data, error, loading, reload } = useLoad(() => api.get<any>(`/dinabox/projects/${id}`), [id]);
  const modules = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const l of data?.lines ?? []) m.set(`${l.moduleRef} · ${l.moduleName}`, [...(m.get(`${l.moduleRef} · ${l.moduleName}`) ?? []), l]);
    return [...m.entries()];
  }, [data]);
  if (loading && !data) return <Loading show />;
  if (error) return <ErrorBox error={error} />;
  if (!data) return null;
  const p = data.project;
  const refetch = async () => {
    setErr(null);
    setBusy(true);
    try {
      await api.post('/dinabox/projects', { code: p.code });
      await reload();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="spread">
        <div>
          <h1 style={{ marginBottom: 4 }}>{p.name} <span className="muted">· {p.code}</span></h1>
          <div className="muted">
            {p.client && <>Cliente {p.client} · </>}{p.modules} módulos · versão {data.import.version ?? '?'} · {p.designId ? 'gerado no Projeto 3D em' : 'buscado em'} {fmtDate(data.import.createdAt)} por {data.import.createdBy}
            {data.import.source === 'arquivo' && ' (pedido.json)'}
          </div>
        </div>
        <div className="row">
          <Link to="/dinabox"><button>← Voltar</button></Link>
          <Link to={`/projetos/${p.id}`}><button>Lotes do projeto</button></Link>
          <ProjectCardLink projectId={p.id} />
          <button title="Baixa o arquivo do projeto como veio do Dinabox (igual ao pedido.json do Speedy), para conferir o que veio" onClick={() => api.download(`/dinabox/projects/${p.id}/json`, `pedido-${p.code}.json`).catch((x) => setErr((x as Error).message))}>⬇ JSON {p.designId ? 'do projeto' : 'do Dinabox'}</button>
          {p.designId ? <AbrirProjeto3D id={p.designId}><button className="primary">🧊 Abrir no Projeto 3D</button></AbrirProjeto3D>
            : <button className="primary" disabled={busy} onClick={refetch}>{busy ? 'Buscando…' : 'Buscar de novo no Dinabox'}</button>}
          {(!approval.data || ['RECUSADO', 'ESTORNADO'].includes(approval.data.status)) && can('dinabox.import') && (
            <button className="primary" onClick={() => setAsking(true)}>Enviar para aprovação</button>
          )}
          <DeleteProjectButton projectId={p.id} onDone={() => nav('/dinabox', { replace: true })} />
        </div>
      </div>
      {approval.data && (
        <div className="alert small">
          Aprovação: <ApprovalBadge status={approval.data.status} missing={approval.data.missingItems} /> · <Link to={`/aprovacoes/${approval.data.id}`}>ver</Link>
          {approval.data.dinaboxImport && approval.data.dinaboxImport.id !== data.import.id && approval.data.status !== 'RECUSADO' && approval.data.status !== 'ESTORNADO' && (
            <> · <b style={{ color: 'var(--warn)' }}>o projeto foi {p.designId ? 'gerado' : 'buscado'} de novo depois do envio (versão {approval.data.dinaboxImport.version ?? '?'} foi para aprovação)</b></>
          )}
        </div>
      )}
      {asking && <RequestApproval projectId={p.id} onClose={() => setAsking(false)} onDone={(aid) => nav(`/aprovacoes/${aid}`)} />}
      <ErrorBox error={err} />
      {data.catalogEmpty && <div className="alert warn">O cadastro de produtos está vazio: tudo cai em "Conferir". Importe o cadastro do Speedy em <Link to="/cadastro">Cadastro de produtos</Link>.</div>}
      <div className="tabs">
        <button className={view === 'pedir' ? 'on' : ''} onClick={() => setView('pedir')}>O que pedir (por etapa)</button>
        <button className={view === 'itens' ? 'on' : ''} onClick={() => setView('itens')}>Itens por módulo ({data.lines.length})</button>
      </div>
      {view === 'pedir' && <div className="panel"><NeedsView groups={data.groups} /></div>}
      {view === 'itens' && (
        <div className="panel">
          <div className="table-wrap">
            <table>
              <thead><tr><th>Tipo</th><th>Peça</th><th>Descrição</th><th>Referência</th><th className="num">Qtd</th><th>Un.</th><th className="num">Comp.</th><th className="num">Larg.</th><th className="num">Esp.</th><th>Acabamento</th><th>Etapa</th><th></th></tr></thead>
              <tbody>
                {modules.map(([mod, ls]) => (
                  <Fragment key={mod}>
                    <tr><td colSpan={12} style={{ background: 'var(--accent-soft)' }}><b>{mod}</b></td></tr>
                    {ls.map((l: any, i: number) => (
                      <tr key={`${mod}-${i}`} style={l.blocked ? { opacity: 0.5 } : undefined}>
                        <td>{SOURCE[l.source]}</td><td>{l.pieceRef}</td>
                        <td>{l.description}{l.description !== l.originalDescription && <div className="muted small">Dinabox: {l.originalDescription}</div>}</td>
                        <td>{l.reference}{l.reference !== l.originalReference && <div className="muted small">era {l.originalReference}</div>}</td>
                        <td className="num">{l.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}</td><td>{l.unit}</td>
                        <td className="num">{fmtMm(l.lengthMm)}</td><td className="num">{fmtMm(l.widthMm)}</td><td className="num">{fmtMm(l.thicknessMm)}</td>
                        <td>{l.finish}</td>
                        <td>{l.blocked ? <span className="badge">Bloqueado</span> : l.operation}</td>
                        <td className="small">{l.rules.length > 0 && <span className="muted" title="Regras de importação aplicadas">regra {l.rules.join(', ')}</span>}{l.warning && <span className="badge warn">{l.warning}</span>}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
