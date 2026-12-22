import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad, useSearchAsYouType } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { fmtDate } from '../board/common';
import { fmtPhone, waUrl } from '../crm/common';
import { dayLabel } from '../agenda/common';
import { CaseRow, CaseStatus, daysSince, NewCaseModal, TYPE_ICON, useServiceMeta } from './common';

/** Chamados de assistência: abertos primeiro, com filtro por situação, tipo e busca. */
export default function ServiceList() {
  const meta = useServiceMeta();
  const { can } = useAuth();
  const [tab, setTab] = useState<'abertos' | 'RESOLVIDO' | 'todos'>('abertos');
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  useSearchAsYouType(q, (v) => setQuery(v.trim()));
  const [adding, setAdding] = useState(false);
  const { data, error, loading } = useLoad<{ rows: CaseRow[]; counts: Record<string, number> }>(
    () => api.get(`/assistencia?status=${tab}${type ? `&tipo=${type}` : ''}${query ? `&q=${encodeURIComponent(query)}` : ''}`), [tab, type, query]);
  const m = meta.data;
  const c = data?.counts ?? {};
  const openN = (c.ABERTO ?? 0) + (c.AGENDADO ?? 0) + (c.AGUARDANDO_PECA ?? 0);
  return (
    <div>
      <div className="page-head">
        <div><h1>Assistência</h1><p className="muted">Chamados dos clientes depois da entrega: ajustes, peças, defeitos e visitas de pós-venda.</p></div>
        <div className="row" style={{ gap: 8 }}>
          <Link className="btn" to="/assistencia/pos-venda">Pós-venda a fazer</Link>
          {can('service.manage') && <button className="primary" onClick={() => setAdding(true)}>+ Abrir chamado</button>}
        </div>
      </div>
      <ErrorBox error={error ?? meta.error} />
      {data && (
        <div className="ov-kpis stock-kpi-row">
          <div className={`ov-kpi ${c.ABERTO ? 'warn' : 'ok'}`}><span className="ov-kpi-v">{c.ABERTO ?? 0}</span><span className="ov-kpi-l">Abertos</span><span className="ov-kpi-h">falta marcar a visita</span></div>
          <div className="ov-kpi"><span className="ov-kpi-v">{c.AGENDADO ?? 0}</span><span className="ov-kpi-l">Visita agendada</span><span className="ov-kpi-h">na agenda</span></div>
          <div className={`ov-kpi ${c.AGUARDANDO_PECA ? 'err' : 'ok'}`}><span className="ov-kpi-v">{c.AGUARDANDO_PECA ?? 0}</span><span className="ov-kpi-l">Aguardando peça</span><span className="ov-kpi-h">a fábrica precisa cortar</span></div>
          <div className="ov-kpi ok"><span className="ov-kpi-v">{c.RESOLVIDO ?? 0}</span><span className="ov-kpi-l">Resolvidos</span><span className="ov-kpi-h">chamados fechados</span></div>
        </div>
      )}
      <div className="row" style={{ gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <div className="seg mini">
          <button className={tab === 'abertos' ? 'on' : ''} onClick={() => setTab('abertos')}>Em aberto ({openN})</button>
          <button className={tab === 'RESOLVIDO' ? 'on' : ''} onClick={() => setTab('RESOLVIDO')}>Resolvidos</button>
          <button className={tab === 'todos' ? 'on' : ''} onClick={() => setTab('todos')}>Todos</button>
        </div>
        {m && (
          <select value={type} onChange={(e) => setType(e.target.value)} style={{ width: 'auto' }} aria-label="Tipo">
            <option value="">Todos os tipos</option>
            {Object.entries(m.types).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        )}
        <form onSubmit={(e) => { e.preventDefault(); setQuery(q); }} className="row" style={{ gap: 6, flex: 1 }}>
          <input style={{ flex: 1, maxWidth: 360 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por cliente, cidade, assunto ou nº" />
          <button type="submit">🔍 Buscar</button>
        </form>
      </div>
      <Loading show={loading && !data} />
      {data && (
        <div className="panel" style={{ padding: 0 }}>
          <table className="tbl">
            <thead><tr><th>Nº</th><th>Cliente / assunto</th><th>Tipo</th><th>Situação</th><th>Responsável</th><th>Visita</th><th className="num">Aberto há</th></tr></thead>
            <tbody>
              {data.rows.map((r) => {
                const next = r.events.find((e) => e.status === 'AGENDADO' || e.status === 'EM_ANDAMENTO');
                const age = daysSince(r.createdAt);
                return (
                  <tr key={r.id}>
                    <td><Link to={`/assistencia/${r.id}`}><b>#{r.number}</b></Link></td>
                    <td>
                      <Link to={`/assistencia/${r.id}`}><b>{r.clientName ?? '—'}</b></Link>
                      {r.priority === 'URGENTE' && <span className="badge err" style={{ marginLeft: 6 }}>Urgente</span>}
                      {r.warranty && <span className="badge ok" style={{ marginLeft: 6 }}>Garantia</span>}
                      <div className="small">{r.title}</div>
                      <div className="muted small">{[r.city, r.card ? `cartão #${r.card.number}` : null, r.phone ? fmtPhone(r.phone) : null].filter(Boolean).join(' · ')}{r._count.files > 0 && ` · 📷 ${r._count.files}`}</div>
                    </td>
                    <td className="small">{TYPE_ICON[r.type]} {m?.types[r.type]}</td>
                    <td><CaseStatus s={r.status} meta={m} /></td>
                    <td className="small">{r.responsible?.name ?? <span className="muted">—</span>}</td>
                    <td className="small">{next ? dayLabel(next.date.slice(0, 10)) + (next.time ? ` ${next.time}` : '') : r.status === 'RESOLVIDO' && r.resolvedAt ? `resolvido ${fmtDate(r.resolvedAt)}` : <span className="muted">—</span>}</td>
                    <td className={`num ${age > 15 && m?.open.includes(r.status) ? 'warn-text' : ''}`}>{age} d</td>
                  </tr>
                );
              })}
              {data.rows.length === 0 && <tr><td colSpan={7} className="muted">Nenhum chamado aqui.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {adding && m && <NewCaseModal meta={m} onClose={() => setAdding(false)} />}
    </div>
  );
}

type Todo = {
  id: string; number: number; title: string; clientName: string | null; phone: string | null; city: string | null; clientId: string | null;
  seller: { name: string } | null; column: { name: string }; serviceCases: { id: string; number: number }[]; assembledAt: string; days: number;
};

/** Pós-venda a fazer: projetos montados/concluídos nos últimos 6 meses ainda sem visita de pós-venda. */
export function PostSale() {
  const meta = useServiceMeta();
  const { can } = useAuth();
  const { data, error, loading } = useLoad<Todo[]>(() => api.get('/assistencia/pos-venda'), []);
  const [open, setOpen] = useState<Todo | null>(null);
  const msg = (t: Todo) => `Olá${t.clientName ? `, ${t.clientName.split(/\s+/)[0]}` : ''}! Aqui é da Paracatu Madeiras. Já faz um tempo que montamos seus móveis: está tudo certinho? Podemos marcar uma visita rápida para conferir portas, gavetas e regulagens?`;
  return (
    <div>
      <div className="page-head">
        <div><h1>Pós-venda a fazer</h1><p className="muted">Projetos montados ou concluídos nos últimos 6 meses que ainda não tiveram visita de pós-venda.</p></div>
        <Link className="btn" to="/assistencia">Chamados</Link>
      </div>
      <ErrorBox error={error ?? meta.error} />
      <Loading show={loading && !data} />
      {data && (
        <div className="ov-kpis stock-kpi-row">
          <div className={`ov-kpi ${data.length ? 'warn' : 'ok'}`}><span className="ov-kpi-v">{data.length}</span><span className="ov-kpi-l">Visitas a fazer</span><span className="ov-kpi-h">projetos montados sem pós-venda</span></div>
          <div className={`ov-kpi ${data.filter((t) => t.days > 30).length ? 'err' : 'ok'}`}><span className="ov-kpi-v">{data.filter((t) => t.days > 30).length}</span><span className="ov-kpi-l">Há mais de 30 dias</span><span className="ov-kpi-h">cliente esperando contato</span></div>
          <div className="ov-kpi"><span className="ov-kpi-v">{data.filter((t) => t.serviceCases.length > 0).length}</span><span className="ov-kpi-l">Com chamado aberto</span><span className="ov-kpi-h">já tem assistência em andamento</span></div>
        </div>
      )}
      {data && (
        <div className="panel" style={{ padding: 0 }}>
          <table className="tbl">
            <thead><tr><th>Cartão</th><th>Cliente</th><th>Vendedor</th><th>Montado em</th><th className="num">Há</th><th></th></tr></thead>
            <tbody>
              {data.map((t) => (
                <tr key={t.id}>
                  <td><Link to={`/quadro?cartao=${t.id}`}>#{t.number}</Link> <span className="small">{t.title}</span></td>
                  <td>{t.clientName ?? '—'}<div className="muted small">{t.city}</div>{t.serviceCases.length > 0 && <div className="small warn-text">Tem chamado aberto: {t.serviceCases.map((s) => <Link key={s.id} to={`/assistencia/${s.id}`}>#{s.number} </Link>)}</div>}</td>
                  <td className="small">{t.seller?.name ?? '—'}</td>
                  <td className="small">{fmtDate(t.assembledAt)}</td>
                  <td className={`num ${t.days >= 30 ? 'warn-text' : ''}`}>{t.days} d</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {t.phone && <a className="wa-btn" href={waUrl(t.phone, msg(t))} target="_blank" rel="noreferrer">WhatsApp</a>}{' '}
                    {can('service.manage') && <button className="small" onClick={() => setOpen(t)}>🤝 Criar visita</button>}
                  </td>
                </tr>
              ))}
              {data.length === 0 && <tr><td colSpan={6} className="muted">Nenhum projeto esperando pós-venda.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {open && meta.data && <NewCaseModal meta={meta.data} preset={{ cardId: open.id, label: `#${open.number} ${open.title}`, type: 'POS_VENDA' }} onClose={() => setOpen(null)} />}
    </div>
  );
}
