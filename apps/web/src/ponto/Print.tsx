import { dayLabel } from '../agenda/common';
import { Day, hm, longDay, missing, Month, punchLabel } from './common';

const Foot = ({ name }: { name: string }) => (
  <>
    <div className="pt-sign"><div>{name}</div><div>Visto do responsável</div></div>
    <p className="pt-legal">Controle interno da empresa. Emitido em {new Date().toLocaleString('pt-BR')}.</p>
  </>
);
const Head = ({ title, sub }: { title: string; sub: string }) => (
  <header className="pt-head"><img src="/logo.png" alt="Paracatu Madeiras" /><div><h1>{title}</h1><div>{sub}</div></div></header>
);
const Adjusts = ({ rows }: { rows: { key: string; text: string }[] }) => (rows.length ? <ul className="pt-notes">{rows.map((r) => <li key={r.key}>{r.text}</li>)}</ul> : null);

/** Folha A4 do relatório do dia (só aparece na impressão). */
export function DaySheet({ d }: { d: Day }) {
  const items = d.report?.items ?? [];
  return (
    <div className="print-only pt-sheet">
      <Head title="Relatório do dia" sub={longDay(d.day)} />
      <table className="pt-facts"><tbody>
        <tr><th>Nome</th><td>{d.user.name}</td><th>Função</th><td>{d.user.role}</td></tr>
      </tbody></table>
      <h2>Horários</h2>
      {d.punches.length ? (
        <table className="pt-table"><thead><tr>{d.punches.map((p, i) => <th key={p.id}>{punchLabel(i)}</th>)}<th>Total</th></tr></thead>
          <tbody><tr>{d.punches.map((p) => <td key={p.id}>{p.time}{p.manual && ' *'}</td>)}<td><b>{hm(d.minutes)}</b></td></tr></tbody></table>
      ) : <p>Nenhuma batida neste dia.</p>}
      {d.openAt && <p>{missing(d, d.day, d.today) ? 'Falta uma batida neste dia: o total conta só os pares completos.' : 'Dia ainda em aberto na hora da impressão.'}</p>}
      <Adjusts rows={d.punches.filter((p) => p.manual).map((p) => ({ key: p.id, text: `* ${p.time} lançada como ajuste: ${p.reason}` }))} />
      <h2>Atividades realizadas</h2>
      {items.length ? (
        <table className="pt-table pt-act"><thead><tr><th style={{ width: '10mm' }}>#</th><th>Atividade</th><th style={{ width: '58mm' }}>Cliente ou projeto</th></tr></thead>
          <tbody>{items.map((x, i) => <tr key={i}><td>{i + 1}</td><td>{x.text}</td><td>{x.ref}</td></tr>)}</tbody></table>
      ) : <p>Nenhuma atividade escrita.</p>}
      {d.report?.pending && <><h2>Pendências para o próximo dia</h2><p className="pt-pre">{d.report.pending}</p></>}
      <Foot name={d.user.name} />
    </div>
  );
}

/** Folha A4 com os horários do mês. */
export function MonthSheet({ m, title }: { m: Month; title: string }) {
  return (
    <div className="print-only pt-sheet pt-month">
      <Head title="Ponto do mês" sub={title} />
      <table className="pt-facts"><tbody>
        <tr><th>Nome</th><td>{m.user.name}</td><th>Função</th><td>{m.user.role}</td></tr>
        <tr><th>Dias com ponto</th><td>{m.worked}</td><th>Total de horas</th><td><b>{hm(m.minutes)}</b></td></tr>
      </tbody></table>
      <table className="pt-table"><thead><tr><th>Dia</th><th>Horários</th><th>Total</th></tr></thead>
        <tbody>{m.days.map((d) => (
          <tr key={d.day}><td>{dayLabel(d.day)}</td><td>{d.punches.map((p) => `${p.time}${p.manual ? ' *' : ''}`).join('   ')}{missing(d, d.day, m.today) && '   (falta uma batida)'}</td><td>{d.punches.length ? hm(d.minutes) : ''}</td></tr>
        ))}</tbody></table>
      <Adjusts rows={m.days.flatMap((d) => d.punches.filter((p) => p.manual).map((p) => ({ key: p.id, text: `* ${dayLabel(d.day)} ${p.time}, ajuste: ${p.reason}` })))} />
      <Foot name={m.user.name} />
    </div>
  );
}
