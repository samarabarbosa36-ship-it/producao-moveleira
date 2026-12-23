import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, isAvariaLot, Loading, LotKindBadge, StatusBadge } from '../ui';
import { ProjectForm } from './Projects';
import { Progress, ProjectSteps } from '../projects/Progress';
import ProjectCardLink from '../board/ProjectCardLink';
import { DeleteProjectButton } from '../projects/DeleteProject';
import { CancelledBanner, CancelProjectButton, CancelRequestBanner } from '../projects/CancelProject';

export default function ProjectDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const nav = useNavigate();
  const [editing, setEditing] = useState(false);
  const { data, error, loading, reload } = useLoad(() => api.get(`/projects/${id}`), [id]);
  const prog = useLoad<Progress>(() => api.get(`/projects/${id}/progress`), [id]);
  const p = data as any;
  if (loading && !p) return <Loading show />;
  if (error) return <ErrorBox error={error} />;
  if (!p) return null;
  return (
    <>
      <div className="spread">
        <div><h1 style={{ marginBottom: 4 }}>Projeto {p.code}</h1><div className="muted">{p.name}{p.client ? ` · ${p.client}` : ''}</div></div>
        <div className="row">
          <ProjectCardLink projectId={p.id} />
          {can('projects.manage') && <button onClick={() => setEditing(true)}>✏️ Editar</button>}
          {!p.cancelledAt && <CancelProjectButton projectId={p.id} className="danger-solid" onDone={() => { reload(); prog.reload(); }} />}
          <DeleteProjectButton projectId={p.id} onDone={() => nav('/projetos', { replace: true })} />
        </div>
      </div>
      {p.cancelledAt && <CancelledBanner reason={p.cancelReason} projectId={p.id} onChanged={() => { reload(); prog.reload(); }} />}
      {!p.cancelledAt && <CancelRequestBanner projectId={p.id} onChanged={() => { reload(); prog.reload(); }} />}
      {prog.data && <ProjectSteps p={prog.data} />}
      {p.notes && <div className="panel">{p.notes}</div>}
      <div className="panel">
        <h2>Lotes</h2>
        <table>
          <thead><tr><th>Lote</th><th>Tipo</th><th>Status</th><th className="num">Peças</th><th>Criado em</th></tr></thead>
          <tbody>
            {p.lots.map((l: any) => (
              <tr key={l.id} className={isAvariaLot(l) ? 'lot-avaria' : ''}><td><Link to={`/lotes/${l.id}`}>{l.code}</Link></td><td><LotKindBadge lot={l} /></td><td><StatusBadge status={l.status} /></td><td className="num">{l._count.pieces}</td><td>{fmtDate(l.createdAt)}</td></tr>
            ))}
            {p.lots.length === 0 && <tr><td colSpan={5} className="muted">Nenhum lote.</td></tr>}
          </tbody>
        </table>
      </div>
      {editing && <ProjectForm project={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
    </>
  );
}
