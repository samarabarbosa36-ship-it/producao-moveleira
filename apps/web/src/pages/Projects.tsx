import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useAuth } from '../auth';
import { useLoad, useSearchAsYouType } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { DeleteProjectButton } from '../projects/DeleteProject';

export function ProjectForm({ project, onClose, onSaved }: { project?: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ code: project?.code ?? '', name: project?.name ?? '', client: project?.client ?? '', notes: project?.notes ?? '' });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      if (project) await api.patch(`/projects/${project.id}`, f);
      else await api.post('/projects', f);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title={project ? `Editar projeto ${project.code}` : 'Novo projeto'} onClose={onClose}
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" onClick={save}>💾 Salvar</button></>}>
      <ErrorBox error={error} />
      <div className="row">
        <label className="f">Código (identificador Dinabox)<input value={f.code} onChange={set('code')} /></label>
        <label className="f" style={{ flex: 1 }}>Nome<input value={f.name} onChange={set('name')} /></label>
      </div>
      <label className="f" style={{ marginTop: 8 }}>Cliente<input value={f.client} onChange={set('client')} /></label>
      <label className="f" style={{ marginTop: 8 }}>Observações<textarea rows={3} value={f.notes} onChange={set('notes')} /></label>
    </Modal>
  );
}

export default function Projects() {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  useSearchAsYouType(q, (v) => setSearch(v.trim()));
  const [creating, setCreating] = useState(false);
  const { data, error, loading, reload } = useLoad(() => api.get<any[]>(`/projects?q=${encodeURIComponent(search)}`), [search]);
  return (
    <>
      <div className="spread">
        <h1>Projetos</h1>
        <div className="row">
          <form onSubmit={(e) => { e.preventDefault(); setSearch(q); }}><input placeholder="Código, nome ou cliente" value={q} onChange={(e) => setQ(e.target.value)} /></form>
          {can('projects.manage') && <button className="primary" onClick={() => setCreating(true)}>Novo projeto</button>}
        </div>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading} />
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Código</th><th>Nome</th><th>Cliente</th><th className="num">Lotes</th><th>Criado em</th>{can('projects.delete') && <th></th>}</tr></thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id}>
                  <td><Link to={`/projetos/${p.id}`}><b>{p.code}</b></Link></td>
                  <td>{p.name}</td><td>{p.client}</td><td className="num">{p._count.lots}</td><td>{fmtDate(p.createdAt)}</td>
                  {can('projects.delete') && <td><DeleteProjectButton compact projectId={p.id} onDone={reload} /></td>}
                </tr>
              ))}
              {data.length === 0 && <tr><td colSpan={6} className="muted">Nenhum projeto.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {creating && <ProjectForm onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload(); }} />}
    </>
  );
}
