import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { parse } from '../agenda/common';
import { localMonth, monthName, shift } from '../board/Sales';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { MyRating, RatingForm, Stars } from './RatingForm';

type Row = { id: string; day: string; answeredAt: string; stars: number; problem: string | null; idea: string | null; user: { name: string; role: string } };
type Month = { month: string; average: number | null; counts: { stars: number; count: number }[]; rows: Row[] };

const dayText = (d: string) => parse(d).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });

/** Avaliação do sistema: qualquer pessoa responde a de hoje por aqui; quem tem ratings.view lê as respostas. */
export default function Ratings() {
  const { can } = useAuth();
  const mine = useLoad<MyRating>(() => api.get('/avaliacoes/hoje'), []);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(0);
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Avaliação do sistema</h1>
          <p className="muted">{mine.data?.stars ? <>Sua nota de hoje: <Stars n={mine.data.stars} /></> : 'Você ainda não avaliou hoje.'}</p>
        </div>
        <button className="primary" disabled={!mine.data} onClick={() => setOpen(true)}>{mine.data?.stars ? 'Mudar minha avaliação de hoje' : 'Avaliar agora'}</button>
      </div>
      <ErrorBox error={mine.error} />
      {can('ratings.view') && <Answers key={saved} />}
      {open && <RatingForm initial={mine.data} onClose={() => setOpen(false)} onSaved={() => { void mine.reload(); setSaved((n) => n + 1); }} />}
    </div>
  );
}

function Answers() {
  const [month, setMonth] = useState(localMonth());
  const [onlyText, setOnlyText] = useState(false);
  const { data, error, loading } = useLoad<Month>(() => api.get(`/avaliacoes?mes=${month}`), [month]);
  const rows = data?.rows.filter((r) => !onlyText || r.idea || r.problem) ?? [];
  const total = data?.rows.length ?? 0;
  return (
    <>
      <div className="spread">
        <h2 style={{ margin: 0 }}>Respostas de {monthName(month).toLowerCase()}</h2>
        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
          <button onClick={() => setMonth(shift(month, -1))} aria-label="Mês anterior">‹</button>
          <input type="month" aria-label="Mês" value={month} max={localMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <button disabled={month >= localMonth()} onClick={() => setMonth(shift(month, 1))} aria-label="Próximo mês">›</button>
        </div>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      {data && !total && <div className="panel muted">Ninguém avaliou neste mês.</div>}
      {data && total > 0 && (
        <>
          <div className="panel aval-sum">
            <div className="aval-avg"><b>{data.average!.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</b><Stars n={Math.round(data.average!)} /><span className="muted small">{total} {total === 1 ? 'avaliação' : 'avaliações'}</span></div>
            <div className="aval-bars">
              {data.counts.map((c) => (
                <div key={c.stars}><span>{c.stars} ★</span><div className="aval-bar"><i style={{ width: `${(c.count / total) * 100}%` }} /></div><span>{c.count}</span></div>
              ))}
            </div>
          </div>
          <label className="aval-filter"><input type="checkbox" checked={onlyText} onChange={(e) => setOnlyText(e.target.checked)} /> Mostrar só quem escreveu ideia ou problema</label>
          {!rows.length && <div className="panel muted">Ninguém escreveu ideia ou problema neste mês.</div>}
          {rows.map((r) => (
            <article key={r.id} className="panel aval-row">
              <div className="aval-row-head"><b>{r.user.name}</b><span className="muted small">{r.user.role}</span><Stars n={r.stars} /><span className="muted small aval-when">{dayText(r.day)}</span></div>
              {r.idea && <p><b>Ideia:</b> {r.idea}</p>}
              {r.problem && <p><b>Atrapalhou:</b> {r.problem}</p>}
            </article>
          ))}
        </>
      )}
    </>
  );
}
