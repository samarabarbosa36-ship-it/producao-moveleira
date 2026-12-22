import { FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { AttachmentList, AttachmentPicker } from './attachments';
import { fmtDay, TicketStatus, tkNum, Urgent } from './common';

export default function TicketDetail() {
  const { id } = useParams();
  const { me, can } = useAuth();
  const t = useLoad(() => api.get<any>(`/tickets/${id}`), [id]);
  const handler = can('tickets.handle');
  const assignees = useLoad(() => api.get<{ id: string; name: string }[]>('/tickets/assignees'), []);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setErr(null);
    setBusy(true);
    try {
      await fn();
      await t.reload();
      return true;
    } catch (x) {
      setErr((x as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!t.data) return <><ErrorBox error={t.error} /><Loading show={t.loading} /></>;
  const d = t.data;
  const isAssignee = d.assignee.id === me?.id;
  const isRequester = d.requestedBy.id === me?.id;
  const canStatus = handler || isAssignee;
  const setStatus = (status: string, ask?: string) => {
    if (ask && !window.confirm(ask)) return;
    run(() => api.patch(`/tickets/${id}`, { status }));
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run(async () => {
      if (files.length) {
        const form = new FormData();
        for (const f of files) form.append('files', f, f.name);
        await api.upload(`/tickets/${id}/attachments`, form);
      }
      if (text.trim()) await api.post(`/tickets/${id}/comments`, { text });
    });
    if (ok) {
      setText('');
      setFiles([]);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Chamado {tkNum(d.number)} <TicketStatus status={d.status} /> <Urgent priority={d.priority} /></h1>
          <p className="muted">Pedido por {d.requestedBy.name} em {fmtDate(d.createdAt)}</p>
        </div>
        <div className="row">
          {canStatus && d.status === 'ABERTO' && <button className="primary big" disabled={busy} onClick={() => setStatus('EM_ANDAMENTO')}>Começar</button>}
          {canStatus && d.status === 'EM_ANDAMENTO' && <button className="primary big" disabled={busy} onClick={() => setStatus('CONCLUIDO', 'Marcar o chamado como concluído?')}>Concluir</button>}
          {canStatus && (d.status === 'CONCLUIDO' || d.status === 'CANCELADO') && <button disabled={busy} onClick={() => setStatus('ABERTO')}>Reabrir</button>}
          {(canStatus || (isRequester && d.status === 'ABERTO')) && (d.status === 'ABERTO' || d.status === 'EM_ANDAMENTO') && (
            <button className="danger" disabled={busy} onClick={() => setStatus('CANCELADO', 'Cancelar este chamado?')}>Cancelar chamado</button>
          )}
          <Link to="/chamados" className="button">← Voltar</Link>
        </div>
      </div>
      <ErrorBox error={err} />

      <div className="tk-detail">
        <div>
          <div className="card">
            <dl className="kv tk-kv">
              <dt>Cliente</dt><dd><b>{d.clientName}</b></dd>
              <dt>Projeto</dt><dd><b>{d.projectName}</b></dd>
              <dt>Material</dt><dd>{d.material}</dd>
              <dt>Espessura</dt><dd>{fmtMm(d.thicknessMm)} mm</dd>
              {d.quantity && <><dt>Quantidade</dt><dd>{d.quantity}</dd></>}
              {d.dueDate && <><dt>Precisa até</dt><dd>{fmtDay(d.dueDate)}</dd></>}
              <dt>Projetista</dt>
              <dd>
                {handler || isRequester ? (
                  <select value={d.assignee.id} disabled={busy} onChange={(e) => run(() => api.patch(`/tickets/${id}`, { assigneeId: e.target.value }))}>
                    {!(assignees.data ?? []).some((u) => u.id === d.assignee.id) && <option value={d.assignee.id}>{d.assignee.name}</option>}
                    {(assignees.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                ) : d.assignee.name}
              </dd>
              {d.startedAt && <><dt>Começou</dt><dd>{fmtDate(d.startedAt)}</dd></>}
              {d.finishedAt && <><dt>{d.status === 'CANCELADO' ? 'Cancelado' : 'Concluído'}</dt><dd>{fmtDate(d.finishedAt)}</dd></>}
            </dl>
            {d.description && <div className="tk-desc">{d.description}</div>}
          </div>
          <div className="card">
            <h2>Anexos</h2>
            <AttachmentList
              base={`/tickets/${id}/attachments`}
              items={d.attachments}
              canDelete={(a) => a.createdBy.id === me?.id || handler}
              onDeleted={t.reload}
            />
          </div>
        </div>

        <div className="card">
          <h2>Conversa</h2>
          <ul className="timeline">
            {d.comments.map((c: any) => (
              <li key={c.id} className={c.type === 'status' ? 'tk-ev' : ''}>
                <div className="small"><b>{c.user.name}</b> <span className="muted">{fmtDate(c.createdAt)}</span></div>
                <div className="tk-text">{c.text}</div>
              </li>
            ))}
            {d.comments.length === 0 && <li className="muted small">Ainda sem mensagens.</li>}
          </ul>
          <form onSubmit={send} style={{ marginTop: 12 }}>
            <textarea rows={3} style={{ width: '100%' }} placeholder="Escreva uma mensagem (dúvida, combinado, onde ficou o arquivo…)" value={text} onChange={(e) => setText(e.target.value)} />
            <div style={{ marginTop: 8 }}><AttachmentPicker files={files} setFiles={setFiles} /></div>
            <button className="primary" type="submit" style={{ marginTop: 10 }} disabled={busy || (!text.trim() && !files.length)}>Enviar</button>
          </form>
        </div>
      </div>
    </>
  );
}
