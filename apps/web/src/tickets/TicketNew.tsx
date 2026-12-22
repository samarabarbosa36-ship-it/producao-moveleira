import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtMm } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox } from '../ui';
import { AttachmentPicker } from './attachments';

/** Abrir chamado: dados obrigatórios, projetista, descrição, fotos e áudios. */
export default function TicketNew() {
  const nav = useNavigate();
  const assignees = useLoad(() => api.get<{ id: string; name: string }[]>('/tickets/assignees'), []);
  const materials = useLoad(() => api.get<any[]>('/materials').catch(() => []), []);
  const [f, setF] = useState({ clientName: '', projectName: '', material: '', thicknessMm: '', assigneeId: '', description: '', quantity: '', dueDate: '', priority: 'NORMAL' });
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  // Material escolhido da lista preenche a espessura sozinho.
  const onMaterial = (v: string) => {
    const m = (materials.data ?? []).find((x) => x.name === v);
    setF({ ...f, material: v, thicknessMm: m && !f.thicknessMm ? fmtMm(m.thicknessMm) : f.thicknessMm });
  };

  const missing = [
    !f.clientName.trim() && 'nome do cliente',
    !f.projectName.trim() && 'nome do projeto',
    !f.material.trim() && 'material',
    !f.thicknessMm.trim() && 'espessura da chapa',
    !f.assigneeId && 'projetista',
  ].filter(Boolean) as string[];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (missing.length) return setErr(`Preencha: ${missing.join(', ')}.`);
    setErr(null);
    setBusy(true);
    try {
      const form = new FormData();
      for (const [k, v] of Object.entries(f)) if (v.trim()) form.append(k, v.trim());
      for (const file of files) form.append('files', file, file.name);
      const t = await api.upload<{ id: string }>('/tickets', form);
      nav(`/chamados/${t.id}`);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };

  // Se só existe um projetista, já vem escolhido.
  useEffect(() => {
    if (assignees.data?.length === 1) setF((x) => (x.assigneeId ? x : { ...x, assigneeId: assignees.data![0].id }));
  }, [assignees.data]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Novo chamado</h1>
          <p className="muted">Descreva a peça que precisa. Mande foto, desenho ou grave um áudio explicando.</p>
        </div>
        <Link to="/chamados" className="button">← Voltar</Link>
      </div>
      <ErrorBox error={err || assignees.error} />
      <form className="card tk-form" onSubmit={submit}>
        <div className="tk-grid">
          <label className="f">Nome do cliente *<input value={f.clientName} onChange={set('clientName')} autoFocus /></label>
          <label className="f">Nome do projeto *<input value={f.projectName} onChange={set('projectName')} /></label>
          <label className="f">Material *
            <input list="tk-materiais" value={f.material} onChange={(e) => onMaterial(e.target.value)} placeholder="escolha ou digite" />
            <datalist id="tk-materiais">{(materials.data ?? []).filter((m) => m.active !== false).map((m) => <option key={m.id} value={m.name} />)}</datalist>
          </label>
          <label className="f">Espessura da chapa (mm) *<input value={f.thicknessMm} onChange={set('thicknessMm')} inputMode="decimal" placeholder="ex.: 15" /></label>
          <label className="f">Projetista *
            <select value={f.assigneeId} onChange={set('assigneeId')}>
              <option value="">Escolha…</option>
              {(assignees.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
          <label className="f">Quantidade de peças<input value={f.quantity} onChange={set('quantity')} inputMode="numeric" /></label>
          <label className="f">Precisa até<input type="date" value={f.dueDate} onChange={set('dueDate')} /></label>
          <label className="f">Prioridade
            <select value={f.priority} onChange={set('priority')}><option value="NORMAL">Normal</option><option value="URGENTE">Urgente</option></select>
          </label>
        </div>
        <label className="f" style={{ marginTop: 12 }}>O que precisa (medidas, formato, detalhes)
          <textarea rows={5} value={f.description} onChange={set('description')} placeholder="ex.: painel com recorte orgânico, 1200 x 600, cantos arredondados…" />
        </label>
        <div style={{ marginTop: 12 }}>
          <div className="f" style={{ marginBottom: 6 }}>Fotos, áudios e arquivos</div>
          <AttachmentPicker files={files} setFiles={setFiles} />
        </div>
        <div className="row" style={{ marginTop: 16 }}>
          <button className="primary big" type="submit" disabled={busy}>{busy ? 'Enviando…' : 'Abrir chamado'}</button>
          {missing.length > 0 && <span className="muted small">Falta: {missing.join(', ')}</span>}
        </div>
      </form>
    </>
  );
}
