import { Link, useSearchParams } from 'react-router-dom';
import { addDays } from '../agenda/common';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { hm, longDay, missing, PunchTimes, Team } from './common';

/** Ponto de todas as pessoas no dia (permissão ponto.view). Clicar no nome abre o dia e o mês da pessoa. */
export default function PontoTeam() {
  const [sp, setSp] = useSearchParams();
  const day = sp.get('dia') ?? '';
  const { data: t, error, loading } = useLoad<Team>(() => api.get(`/ponto/equipe?dia=${day}`), [day]);
  const go = (d: string) => setSp({ dia: d });
  if (!t) return <><ErrorBox error={error} /><Loading show={loading} /></>;
  const situation = (r: Team['rows'][number]) => {
    if (!r.punches.length) return <span className="muted">Sem ponto</span>;
    if (missing(r, t.day, t.today)) return <span className="badge warn">Falta batida</span>;
    return r.openAt ? <span className="badge ok">Trabalhando</span> : <span className="badge info">{t.day === t.today ? 'Fora agora' : 'Completo'}</span>;
  };
  return (
    <div>
      <div className="page-head">
        <div><h1>Ponto da equipe</h1><p className="muted">{longDay(t.day)} · {t.rows.filter((r) => r.punches.length).length} de {t.rows.length} bateram ponto</p></div>
        <div className="row no-print" style={{ gap: 6, alignItems: 'center' }}>
          <button onClick={() => go(addDays(t.day, -1))} aria-label="Dia anterior">‹</button>
          <input type="date" aria-label="Dia" value={t.day} max={t.today} onChange={(e) => e.target.value && go(e.target.value)} />
          <button disabled={t.day >= t.today} onClick={() => go(addDays(t.day, 1))} aria-label="Próximo dia">›</button>
        </div>
      </div>
      <ErrorBox error={error} />
      <div className="panel" style={{ padding: 0, overflowX: 'auto' }}>
        <table className="tbl">
          <thead><tr><th>Pessoa</th><th>Horários</th><th className="num">Total</th><th>Situação</th><th>Relatório</th></tr></thead>
          <tbody>
            {t.rows.map((r) => (
              <tr key={r.user.id}>
                <td><Link to={`/ponto/equipe/${r.user.id}?dia=${t.day}`}><b>{r.user.name}</b></Link><div className="muted small">{r.user.role}</div></td>
                <td><PunchTimes s={r} />{r.cancelled.length > 0 && <div className="muted small">{r.cancelled.length} cancelada(s)</div>}</td>
                <td className="num">{r.punches.length ? hm(r.minutes) : ''}</td>
                <td>{situation(r)}</td>
                <td>{r.activities ? <Link to={`/ponto/equipe/${r.user.id}?dia=${t.day}`}>{r.activities} atividade(s)</Link> : <span className="muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">* batida lançada depois como ajuste. O total soma só os pares completos de entrada e saída.</p>
    </div>
  );
}
