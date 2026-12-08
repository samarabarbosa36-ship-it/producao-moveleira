import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import CardModal from './CardModal';
import { BoardData, CardSummary, fmtDate, fmtMoney } from './common';

const monthName = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  const s = new Date(Date.UTC(y, mm - 1, 15)).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Concluídos por mês, com o total do mês calculado sozinho (antes ficava escrito no nome da lista do Trello). */
export default function BoardDone() {
  const months = useLoad<{ month: string; count: number; total: number | null }[]>(() => api.get('/board/concluidos'), []);
  const board = useLoad<BoardData>(() => api.get('/board'), []);
  const [month, setMonth] = useState<string | null>(null);
  const cards = useLoad<CardSummary[]>(() => (month ? api.get(`/board/concluidos/${month}`) : Promise.resolve([])), [month]);
  const [open, setOpen] = useState<string | null>(null);
  const values = board.data?.canValues;
  const years = new Map<string, { count: number; total: number }>();
  for (const m of months.data ?? []) {
    const y = m.month.slice(0, 4);
    const e = years.get(y) ?? { count: 0, total: 0 };
    e.count += m.count;
    e.total += m.total ?? 0;
    years.set(y, e);
  }
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Concluídos por mês</h1>
          <p className="muted">Projetos entregues, pelo mês em que o cartão entrou na coluna de concluídos.{values ? ' O total soma o valor do contrato de cada cartão.' : ''}</p>
        </div>
        <Link className="btn" to="/quadro">← Quadro</Link>
      </div>
      <ErrorBox error={months.error} />
      <Loading show={months.loading} />
      <div className="done-layout">
        <div className="panel" style={{ padding: 0 }}>
          <table className="tbl">
            <thead><tr><th>Mês</th><th className="num">Projetos</th>{values && <th className="num">Total</th>}</tr></thead>
            <tbody>
              {(months.data ?? []).map((m, i, all) => (
                <Fragment key={m.month}>
                  {(i === 0 || all[i - 1].month.slice(0, 4) !== m.month.slice(0, 4)) && (
                    <tr className="year-row"><td>{m.month.slice(0, 4)}</td><td className="num">{years.get(m.month.slice(0, 4))!.count}</td>{values && <td className="num">{fmtMoney(years.get(m.month.slice(0, 4))!.total)}</td>}</tr>
                  )}
                  <tr className={`clickable${month === m.month ? ' sel' : ''}`} onClick={() => setMonth(m.month)}>
                    <td>{monthName(m.month)}</td><td className="num">{m.count}</td>{values && <td className="num">{m.total ? fmtMoney(m.total) : <span className="muted">—</span>}</td>}
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <div className="panel">
          {!month ? <p className="muted">Escolha um mês para ver os projetos.</p> : (
            <>
              <h2>{monthName(month)}</h2>
              <Loading show={cards.loading} />
              <table className="tbl">
                <thead><tr><th>Projeto</th><th>Projetista</th><th>Vendedor</th><th>Concluído</th>{values && <th className="num">Valor</th>}</tr></thead>
                <tbody>
                  {(cards.data ?? []).map((c) => (
                    <tr key={c.id} className="clickable" onClick={() => setOpen(c.id)}>
                      <td>{c.title}</td><td>{c.designer?.name ?? ''}</td><td>{c.seller?.name ?? ''}</td><td>{fmtDate(c.completedAt)}</td>
                      {values && <td className="num">{fmtMoney(c.saleValue)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>
      {open && board.data && <CardModal id={open} board={board.data} onClose={() => setOpen(null)} onChanged={() => { cards.reload(); months.reload(); }} />}
    </div>
  );
}
