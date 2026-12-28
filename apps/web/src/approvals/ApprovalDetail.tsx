import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { ApprovalBadge, money, qty, WhatsAppNotify } from './common';

export default function ApprovalDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const a = useLoad(() => api.get<any>(`/approvals/${id}`), [id]);
  const prev = useLoad(() => api.get<any[]>(`/approvals/${id}/preview`), [id]);
  const [ask, setAsk] = useState<null | 'approve' | 'reject' | 'reverse'>(null);
  const [wa, setWa] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const byId = useMemo(() => new Map((prev.data ?? []).map((p) => [p.productId, p])), [prev.data]);
  if (a.loading && !a.data) return <Loading show />;
  if (a.error) return <ErrorBox error={a.error} />;
  if (!a.data) return null;
  const d = a.data;
  const pending = d.status === 'PENDENTE';
  const items: any[] = d.items;
  const willMiss = pending ? items.filter((i) => (byId.get(i.productId)?.missing ?? 0) > 0).length : d.missingItems;
  const ops = [...new Set(items.map((i) => i.operation))];

  const act = async (what: 'approve' | 'reject' | 'reverse' | 'take-missing') => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await api.post<any>(`/approvals/${id}/${what}`, { note: note.trim() || null });
      if (what === 'take-missing') setMsg(r.changed ? 'Baixa feita do que chegou.' : 'Nada novo no estoque para estes itens.');
      setAsk(null);
      setNote('');
      await Promise.all([a.reload(), prev.reload()]);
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
          <h1 style={{ marginBottom: 4 }}>{d.project.name} <span className="muted">· {d.project.code}</span></h1>
          <div className="muted">
            {d.project.client && <>Cliente {d.project.client} · </>}versão {d.dinaboxImport?.version ?? '?'} do Dinabox · enviado por {d.requestedBy.name} em {fmtDate(d.requestedAt)}
          </div>
        </div>
        <div className="row">
          <Link to="/aprovacoes"><button>← Voltar</button></Link>
          <Link to={`/dinabox/${d.project.id}`}><button>Ver projeto</button></Link>
          {pending && <button onClick={() => setWa(true)}>Avisar no WhatsApp</button>}
          {pending && can('projects.approve') && <>
            <button onClick={() => setAsk('reject')}>Recusar</button>
            <button className="primary" onClick={() => setAsk('approve')}>Aprovar e dar baixa</button>
          </>}
          {d.status === 'APROVADO' && can('stock.view') && <Link to={`/separacao/${d.id}`}><button>📦 Separação</button></Link>}
          {d.status === 'APROVADO' && d.missingItems > 0 && can('stock.move') && <button disabled={busy} onClick={() => act('take-missing')}>Dar baixa do que chegou</button>}
          {d.status === 'APROVADO' && can('projects.approve') && <button onClick={() => setAsk('reverse')}>Estornar</button>}
        </div>
      </div>
      <ErrorBox error={err} />
      {msg && <div className="alert ok small">{msg}</div>}
      <div className="kpis">
        <div className="kpi"><div className="muted small">Situação</div><ApprovalBadge status={d.status} missing={d.missingItems} /></div>
        <div className="kpi"><div className="muted small">Preço de fábrica</div><b>{money(d.price)}</b></div>
        <div className="kpi"><div className="muted small">Custo dos materiais</div><b>{money(d.materialCost)}</b><div className="muted small">pelo custo do cadastro</div></div>
        <div className="kpi"><div className="muted small">Entrega</div><b>{d.deliveryDate ? new Date(d.deliveryDate).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '—'}</b></div>
        <div className="kpi"><div className="muted small">{pending ? 'Itens que vão faltar' : 'Itens em falta'}</div><b style={{ color: willMiss ? 'var(--err)' : undefined }}>{willMiss}</b> de {items.length}</div>
      </div>
      {d.note && <div className="alert small"><b>Observação:</b> {d.note}</div>}
      {d.decidedBy && <div className="alert small">{APPROVAL_TEXT[d.status] ?? 'Decidido'} por <b>{d.decidedBy.name}</b> em {fmtDate(d.decidedAt)}{d.decisionNote && <> · {d.decisionNote}</>}</div>}
      {pending && <p className="muted small">Previsão com o estoque de agora (disponível = estoque − reservado). Ao aprovar, sai do estoque o que houver; o resto fica em falta.</p>}
      {ops.map((op) => (
        <div className="panel" key={op}>
          <h2>{op}</h2>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Referência</th><th>Descrição</th><th>Local</th><th className="num">Precisa</th><th>Un.</th><th className="num">Disponível agora</th><th className="num">{pending ? 'Vai sair' : 'Saiu do estoque'}</th><th className="num">Falta</th><th className="num">Custo</th></tr></thead>
              <tbody>
                {items.filter((i) => i.operation === op).map((i) => {
                  const p = byId.get(i.productId);
                  const out = pending ? p?.take ?? 0 : i.taken;
                  const miss = pending ? p?.missing ?? 0 : i.missing;
                  return (
                    <tr key={`${i.productId}-${i.description}`} className={miss > 0 ? 'row-missing' : ''}>
                      <td><b>{i.reference}</b></td><td>{i.description}</td><td>{p?.location}</td>
                      <td className="num">{qty(i.quantity)}</td><td>{i.unit}</td>
                      <td className="num" style={{ color: (p?.available ?? 0) < 0 ? 'var(--err)' : undefined }}>{p ? qty(p.available) : ''}</td>
                      <td className="num">{qty(out)}</td>
                      <td className="num">{miss > 0 ? <b style={{ color: 'var(--err)' }}>{qty(miss)}</b> : ''}</td>
                      <td className="num">{i.unitCost !== null ? money(i.unitCost * i.quantity) : <span className="muted small">sem custo</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      {items.length === 0 && <div className="panel muted">Este projeto não tem itens comprados com cadastro (confira o cadastro de produtos).</div>}
      {wa && <Modal title="Avisar no WhatsApp" onClose={() => setWa(false)} actions={<button onClick={() => setWa(false)}>✕ Fechar</button>}><WhatsAppNotify approval={d} /></Modal>}
      {ask && (
        <Modal
          title={ask === 'approve' ? 'Aprovar o projeto' : ask === 'reject' ? 'Recusar o projeto' : 'Estornar a aprovação'}
          onClose={() => setAsk(null)}
          actions={<><button onClick={() => setAsk(null)}>✕ Cancelar</button><button className="primary" disabled={busy || (ask !== 'approve' && !note.trim())} onClick={() => act(ask)}>{busy ? 'Salvando…' : ask === 'approve' ? 'Aprovar e dar baixa' : ask === 'reject' ? 'Recusar' : 'Estornar'}</button></>}
        >
          {ask === 'approve' && <p>Sai do estoque o que houver de cada item{willMiss > 0 && <> e <b style={{ color: 'var(--err)' }}>{willMiss} item(ns) ficam em falta</b></>}. O projeto fica liberado para produzir.</p>}
          {ask === 'reject' && <p>O projeto volta para quem enviou; nada sai do estoque.</p>}
          {ask === 'reverse' && <p>Tudo o que saiu do estoque para este projeto volta (entrada). Depois dá para enviar de novo.</p>}
          <label className="f">{ask === 'approve' ? 'Observação (opcional)' : 'Motivo'}<textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} autoFocus /></label>
        </Modal>
      )}
    </>
  );
}

const APPROVAL_TEXT: Record<string, string> = { APROVADO: 'Aprovado', RECUSADO: 'Recusado', ESTORNADO: 'Aprovado e depois estornado' };
