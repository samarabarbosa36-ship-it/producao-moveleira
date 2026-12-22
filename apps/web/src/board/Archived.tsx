import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad, useSearchAsYouType } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import CardModal from './CardModal';
import { BoardData, fmtDate, fmtMoney } from './common';

type Row = {
  id: string; number: number; title: string; clientName: string | null; city: string | null; dinaboxCode: string | null;
  completedAt: string | null; archivedAt: string | null; cancelledAt: string | null; saleValue: number | null;
  column: { name: string }; seller: { name: string } | null; designer: { name: string } | null;
  _count: { attachments: number; payments: number; comments: number };
};
type Page = { total: number; page: number; pages: number; days: number; rows: Row[] };

/** Projetos arquivados: saem do quadro 30 dias depois de concluídos, mas tudo continua guardado aqui. */
export default function Archived() {
  const [q, setQ] = useState('');
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState({ q: '', de: '', ate: '' });
  const qs = new URLSearchParams({ ...search, page: String(page) }).toString();
  const list = useLoad<Page>(() => api.get(`/board/arquivados?${qs}`), [qs]);
  const board = useLoad<BoardData>(() => api.get('/board'), []);
  const [open, setOpen] = useState<string | null>(null);
  const values = board.data?.canValues;
  const d = list.data;
  const go = (e?: React.FormEvent) => { e?.preventDefault(); setPage(1); setSearch({ q: q.trim(), de, ate }); };
  useSearchAsYouType({ q, de, ate }, () => go());
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Projetos arquivados</h1>
          <p className="muted">O projeto sai do quadro {d?.days ?? 30} dias depois de entrar nos Concluídos. Nada é apagado: documentos, fotos, pagamentos e histórico continuam aqui.</p>
        </div>
        <Link className="btn" to="/quadro">← Quadro</Link>
      </div>
      <form className="panel filter-bar" onSubmit={go}>
        <label className="f grow">Buscar<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome do projeto, cliente, nº do cartão ou do Dinabox" /></label>
        <label className="f">Concluído / arquivado de<input type="date" value={de} onChange={(e) => setDe(e.target.value)} /></label>
        <label className="f">até<input type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></label>
        <button className="primary" type="submit">🔍 Buscar</button>
        {(search.q || search.de || search.ate) && <button type="button" onClick={() => { setQ(''); setDe(''); setAte(''); setPage(1); setSearch({ q: '', de: '', ate: '' }); }}>Limpar</button>}
      </form>
      <ErrorBox error={list.error} />
      <Loading show={list.loading && !d} />
      {d && (
        <div className="panel" style={{ padding: 0 }}>
          <div className="panel-head"><b>{d.total} projeto(s) arquivado(s)</b>{d.pages > 1 && <span className="muted small">página {d.page} de {d.pages}</span>}</div>
          {d.rows.length === 0 ? <p className="muted" style={{ padding: 16 }}>Nenhum projeto arquivado {search.q || search.de || search.ate ? 'com essa busca' : 'ainda'}.</p> : (
            <table className="tbl">
              <thead><tr><th>Nº</th><th>Projeto</th><th>Cliente</th><th>Vendedor</th><th>Projetista</th><th>Concluído</th><th>Arquivado</th><th>Guardado</th>{values && <th className="num">Valor</th>}</tr></thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => setOpen(r.id)}>
                    <td>#{r.number}</td>
                    <td>{r.title}{r.cancelledAt && <span className="badge err" style={{ marginLeft: 6 }}>Cancelado</span>}{r.dinaboxCode && <div className="muted small">Dinabox {r.dinaboxCode}</div>}</td>
                    <td>{r.clientName ?? ''}{r.city && <div className="muted small">{r.city}</div>}</td>
                    <td>{r.seller?.name ?? ''}</td>
                    <td>{r.designer?.name ?? ''}</td>
                    <td>{r.completedAt ? fmtDate(r.completedAt) : <span className="muted">—</span>}</td>
                    <td>{r.archivedAt ? fmtDate(r.archivedAt) : <span className="muted">—</span>}</td>
                    <td className="small muted">{r._count.attachments} anexo(s) · {r._count.payments} pagamento(s) · {r._count.comments} histórico</td>
                    {values && <td className="num">{fmtMoney(r.saleValue)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {d.pages > 1 && (
            <div className="row" style={{ padding: 12, justifyContent: 'flex-end' }}>
              <button disabled={page <= 1} onClick={() => setPage(page - 1)}>← Anterior</button>
              <button disabled={page >= d.pages} onClick={() => setPage(page + 1)}>Próxima →</button>
            </div>
          )}
        </div>
      )}
      {open && board.data && <CardModal id={open} board={board.data} onClose={() => setOpen(null)} onChanged={() => list.reload()} />}
    </div>
  );
}
