import { dayLabel } from '../agenda/common';
import { Day, hm, longDay, missing, Month, Punch, punchLabel } from './common';

const Foot = ({ name }: { name: string }) => (
  <>
    <div className="pto-sign"><div>{name}</div><div>Visto do responsável</div></div>
    <p className="pto-legal">Controle interno da empresa. Emitido em {new Date().toLocaleString('pt-BR')}.</p>
  </>
);
const Head = ({ title, sub }: { title: string; sub: string }) => (
  <header className="pto-head"><img src="/logo.png" alt="Paracatu Madeiras" /><div><h1>{title}</h1><div>{sub}</div></div></header>
);
const Fact = ({ l, v }: { l: string; v: string | number }) => <div><span>{l}</span><b>{v}</b></div>;

/** Ajustes com o mesmo motivo saem juntos numa linha só. */
function Adjusts({ rows }: { rows: { when: string; punch: Punch }[] }) {
  const by = new Map<string, string[]>();
  for (const r of rows) if (r.punch.manual) by.set(r.punch.reason ?? '', [...(by.get(r.punch.reason ?? '') ?? []), r.when]);
  if (!by.size) return null;
  return <ul className="pto-notes">{[...by].map(([reason, when]) => <li key={reason}>* Lançado depois ({when.join(', ')}): {reason}</li>)}</ul>;
}

/** Folha A4 do relatório do dia (só aparece na impressão). */
export function DaySheet({ d }: { d: Day }) {
  const items = d.report?.items ?? [];
  const refs = items.some((i) => i.ref);
  return (
    <div className="print-only pto-sheet">
      <Head title="Relatório do dia" sub={longDay(d.day)} />
      <div className="pto-facts"><Fact l="Nome" v={d.user.name} /><Fact l="Função" v={d.user.role} /></div>
      <h2>Horários</h2>
      {d.punches.length ? (
        <div className="pto-hours">
          {d.punches.map((p, i) => <Fact key={p.id} l={punchLabel(i)} v={`${p.time}${p.manual ? '*' : ''}`} />)}
          <div className="pto-sum"><span>Total</span><b>{hm(d.minutes)}</b></div>
        </div>
      ) : <p>Nenhuma batida neste dia.</p>}
      {d.openAt && <p>{missing(d, d.day, d.today) ? 'Falta uma batida neste dia: o total conta só os pares completos.' : 'Dia ainda em aberto na hora da impressão.'}</p>}
      <Adjusts rows={d.punches.map((punch) => ({ when: punch.time, punch }))} />
      <h2>Atividades realizadas</h2>
      {items.length ? (
        <table className="pto-table"><thead><tr><th style={{ width: '9mm' }}>#</th><th>Atividade</th>{refs && <th style={{ width: '60mm' }}>Cliente ou projeto</th>}</tr></thead>
          <tbody>{items.map((x, i) => <tr key={i}><td>{i + 1}</td><td>{x.text}</td>{refs && <td>{x.ref}</td>}</tr>)}</tbody></table>
      ) : <p>Nenhuma atividade escrita.</p>}
      {d.report?.pending && <><h2>Pendências para o próximo dia</h2><p className="pto-pre">{d.report.pending}</p></>}
      <Foot name={d.user.name} />
    </div>
  );
}

/** Folha A4 com os horários do mês. */
export function MonthSheet({ m, title }: { m: Month; title: string }) {
  return (
    <div className="print-only pto-sheet pto-month">
      <Head title="Ponto do mês" sub={title} />
      <div className="pto-facts"><Fact l="Nome" v={m.user.name} /><Fact l="Função" v={m.user.role} /><Fact l="Dias com ponto" v={m.worked} /><Fact l="Total de horas" v={hm(m.minutes)} /></div>
      <table className="pto-table"><thead><tr><th style={{ width: '28mm' }}>Dia</th><th>Horários</th><th style={{ width: '25mm' }}>Total</th></tr></thead>
        <tbody>{m.days.map((d) => (
          <tr key={d.day}><td>{dayLabel(d.day)}</td><td>{d.punches.map((p) => `${p.time}${p.manual ? '*' : ''}`).join('     ')}{missing(d, d.day, m.today) && '     (falta uma batida)'}</td><td>{d.punches.length ? hm(d.minutes) : ''}</td></tr>
        ))}</tbody></table>
      <Adjusts rows={m.days.flatMap((d) => d.punches.map((punch) => ({ when: `${dayLabel(d.day)} ${punch.time}`, punch })))} />
      <Foot name={m.user.name} />
    </div>
  );
}
