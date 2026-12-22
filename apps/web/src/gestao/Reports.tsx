import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import CardModal from '../board/CardModal';
import { BoardData, fmtDate, fmtMoney } from '../board/common';
import { localMonth, monthName, MonthBars, shift } from '../board/Sales';

type Section = 'vendas' | 'financeiro' | 'producao' | 'avarias';
type CardRef = { id: string; number: number; title: string; clientName: string | null };
type Seller = { id: string | null; name: string; soldCount: number; soldTotal: number; negCount: number; negTotal: number; receivable: number };
type Vendas = {
  totals: { soldCount: number; soldTotal: number; soldNoValue: number; negCount: number; negTotal: number; receivableCount: number; receivable: number };
  sellers: Seller[]; months: { month: string; count: number; total: number }[];
  sold: (CardRef & { seller: { name: string } | null; column: string; saleValue: number | null; paidValue: number | null; soldAt: string | null })[];
  saleColumn: { name: string } | null;
};
type Financeiro = {
  payables: { paid: number; paidCount: number; toPay: number; overdue: number; dueTotal: number; balance: number } | null;
  totals: { expected: number; received: number; toReceive: number; overdue: number; count: number; openTotal: number; overdueTotal: number; unscheduledCount: number; unscheduledTotal: number };
  payments: { id: string; date: string; description: string; amount: number; receivedAt: string | null; status: 'RECEBIDO' | 'A_RECEBER' | 'ATRASADO'; card: CardRef & { seller: string | null; cancelled: boolean } }[];
  unscheduled: (CardRef & { seller: string | null; saleValue: number; launched: number; missing: number })[];
};
type Producao = {
  totals: { sheets: number; offcuts: number; areaM2: number; usedM2: number; usePct: number | null; lotsCreated: number; replacementLotsCreated: number; lotsFinished: number };
  materials: { id: string; name: string; sheets: number; offcuts: number; areaM2: number; usedM2: number; usePct: number | null }[];
  stages: { stage: string; records: number; pieces: number }[];
  days: { day: string; sheets: number; pieces: number }[];
  finished: { id: string; code: string; client: string | null; replacement: boolean; at: string }[];
  agenda: { kind: string; count: number }[] | null;
};
type Group = { key: string; label: string; records: number; pieces: number };
type Avarias = {
  totals: { records: number; pieces: number; open: number; replaced: number; fromService: number };
  byReason: Group[]; byLot: Group[];
  list: { id: string; createdAt: string; lot: { id: string; code: string; client: string | null }; piece: { code: string; name: string; lengthMm: number; widthMm: number; material: string }; quantity: number; reason: string; notes: string | null; status: string; reportedBy: string; replacementLot: string | null; fromService: boolean }[];
};
type Report = { month: string; sections: Section[]; vendas?: Vendas; financeiro?: Financeiro; producao?: Producao; avarias?: Avarias };

const LABEL: Record<Section, string> = { vendas: 'Vendas', financeiro: 'Financeiro', producao: 'Produção', avarias: 'Avarias' };
const num = (v: number, d = 0) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const dt = (s: string) => new Date(s).toLocaleDateString('pt-BR');
const KIND: Record<string, string> = { ENTREGA: 'Entregas', MONTAGEM: 'Montagens', ASSISTENCIA: 'Assistências', MEDICAO: 'Medições' };

/** Relatórios do mês: vendas, financeiro, produção e avarias, cada um com exportar planilha. */
export default function Reports() {
  const [month, setMonth] = useState(localMonth());
  const [tab, setTab] = useState<Section | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const { data, error, loading, reload } = useLoad<Report>(() => api.get(`/relatorios?mes=${month}`), [month]);
  const board = useLoad<BoardData | null>(() => (card ? api.get('/board') : Promise.resolve(null)), [card]);
  const cur: Section | null = data ? (tab && data.sections.includes(tab) ? tab : data.sections[0] ?? null) : null;
  const [busy, setBusy] = useState(false);
  async function exportCsv() {
    if (!cur) return;
    setBusy(true);
    try {
      await api.download(`/relatorios/${cur}.csv?mes=${month}`, `Relatorio ${LABEL[cur]} ${month}.csv`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="reports">
      <div className="page-head">
        <div>
          <h1>Relatórios de {monthName(month).toLowerCase()}</h1>
          <p className="muted">Números lidos do sistema agora. Cada aba exporta uma planilha que abre no Excel.</p>
        </div>
        <div className="row no-print" style={{ gap: 6, alignItems: 'center' }}>
          <button onClick={() => setMonth(shift(month, -1))} aria-label="Mês anterior">‹</button>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <button onClick={() => setMonth(shift(month, 1))} aria-label="Próximo mês">›</button>
          <button onClick={() => window.print()}>🖨️ Imprimir</button>
          <button className="primary" disabled={!cur || busy} onClick={exportCsv}>{busy ? 'Gerando…' : `Exportar planilha${cur ? ` de ${LABEL[cur].toLowerCase()}` : ''}`}</button>
        </div>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      {data && !data.sections.length && <p className="muted">Seu usuário não tem acesso a nenhum relatório.</p>}
      {data && cur && (
        <>
          <nav className="cm-tabs stock-tabs no-print" aria-label="Relatórios">
            {data.sections.map((s) => (
              <button key={s} type="button" className={cur === s ? 'on' : ''} onClick={() => setTab(s)}>{LABEL[s]}</button>
            ))}
          </nav>
          {cur === 'vendas' && data.vendas && <SalesReport d={data.vendas} month={month} onMonth={setMonth} onCard={setCard} />}
          {cur === 'financeiro' && data.financeiro && <FinanceReport d={data.financeiro} month={month} onCard={setCard} />}
          {cur === 'producao' && data.producao && <ProductionReport d={data.producao} />}
          {cur === 'avarias' && data.avarias && <DamageReport d={data.avarias} />}
        </>
      )}
      {card && board.data && <CardModal id={card} board={board.data} onClose={() => setCard(null)} onChanged={reload} />}
    </div>
  );
}

function Kpi({ v, l, h, tone, txt }: { v: React.ReactNode; l: string; h?: React.ReactNode; tone?: 'ok' | 'warn' | 'err'; txt?: boolean }) {
  return <div className={`ov-kpi${tone ? ` ${tone}` : ''}`}><span className={`ov-kpi-v${txt ? ' ov-kpi-txt' : ''}`}>{v}</span><span className="ov-kpi-l">{l}</span>{h != null && <span className="ov-kpi-h">{h}</span>}</div>;
}

function Bars({ rows, fmt = (v) => num(v), empty }: { rows: { key: string; label: React.ReactNode; value: number; to?: string }[]; fmt?: (v: number) => string; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="muted small">{empty}</p>;
  return (
    <div className="dash-bars">
      {rows.map((r) => {
        const inner = (<><span className="dash-bar-l">{r.label}</span><span className="dash-bar-t"><span style={{ width: `${(r.value / max) * 100}%` }} /></span><span className="dash-bar-v">{fmt(r.value)}</span></>);
        return r.to ? <Link key={r.key} to={r.to} className={`dash-bar rep-bar${r.value ? '' : ' zero'}`}>{inner}</Link> : <div key={r.key} className={`dash-bar rep-bar${r.value ? '' : ' zero'}`}>{inner}</div>;
      })}
    </div>
  );
}

function SalesReport({ d, month, onMonth, onCard }: { d: Vendas; month: string; onMonth: (m: string) => void; onCard: (id: string) => void }) {
  const t = d.totals;
  const withValue = t.soldCount - t.soldNoValue;
  return (
    <>
      <div className="ov-kpis stock-kpi-row">
        <Kpi v={fmtMoney(t.soldTotal)} l="Vendido no mês" h={`${t.soldCount} projeto(s)${t.soldNoValue ? `, ${t.soldNoValue} sem valor` : ''}`} tone={t.soldCount ? 'ok' : undefined} />
        <Kpi v={withValue ? fmtMoney(t.soldTotal / withValue) : '—'} l="Valor médio por projeto" h="só os que têm valor" />
        <Kpi v={fmtMoney(t.negTotal)} l="Em negociação hoje" h={`${t.negCount} projeto(s)`} />
        <Kpi v={fmtMoney(t.receivable)} l="Falta receber dos vendidos" h={`${t.receivableCount} projeto(s) não concluídos`} tone={t.receivable ? 'warn' : undefined} />
      </div>
      {!d.saleColumn && <div className="notice small" style={{ marginBottom: 12 }}>Nenhuma coluna do quadro está marcada como venda fechada: marque em <Link to="/quadro/configurar">Colunas e equipe</Link>.</div>}
      <div className="lot-two">
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Vendido por vendedor</h2>
          <Bars rows={d.sellers.filter((s) => s.soldCount).map((s) => ({ key: s.id ?? '-', label: `${s.name} (${s.soldCount})`, value: s.soldTotal }))} fmt={(v) => fmtMoney(v)} empty="Nenhuma venda neste mês." />
        </div>
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Últimos 12 meses</h2>
          <MonthBars months={d.months} selected={month} onPick={onMonth} />
        </div>
      </div>
      <div className="panel" style={{ padding: 0, marginTop: 12 }}>
        <h2 style={{ margin: 0, padding: '12px 16px 4px' }}>Projetos vendidos em {monthName(month).toLowerCase()}</h2>
        <table className="tbl">
          <thead><tr><th>Projeto</th><th>Cliente</th><th>Vendedor</th><th>Data da venda</th><th>Etapa agora</th><th className="num">Valor</th><th className="num">Recebido</th></tr></thead>
          <tbody>
            {d.sold.map((r) => (
              <tr key={r.id} className="clickable" onClick={() => onCard(r.id)}>
                <td><span className="muted small">#{r.number}</span> {r.title}</td>
                <td>{r.clientName ?? <span className="muted">—</span>}</td>
                <td>{r.seller?.name ?? <span className="muted">—</span>}</td>
                <td>{fmtDate(r.soldAt)}</td>
                <td className="small">{r.column}</td>
                <td className="num">{r.saleValue != null ? fmtMoney(r.saleValue) : <span className="muted">sem valor</span>}</td>
                <td className="num">{r.paidValue != null ? fmtMoney(r.paidValue) : <span className="muted">—</span>}</td>
              </tr>
            ))}
            {!d.sold.length && <tr><td colSpan={7} className="muted">Nenhuma venda neste mês.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

const PAY: Record<string, [string, string]> = { RECEBIDO: ['Recebido', 'ok'], A_RECEBER: ['A receber', 'info'], ATRASADO: ['Atrasado', 'err'] };

function FinanceReport({ d, month, onCard }: { d: Financeiro; month: string; onCard: (id: string) => void }) {
  const t = d.totals;
  const [filter, setFilter] = useState<'' | 'RECEBIDO' | 'A_RECEBER' | 'ATRASADO'>('');
  const list = filter ? d.payments.filter((p) => p.status === filter) : d.payments;
  const pick = (f: typeof filter) => setFilter(filter === f ? '' : f);
  return (
    <>
      <div className="ov-kpis stock-kpi-row">
        <button className={`ov-kpi${filter === '' ? ' on' : ''}`} onClick={() => setFilter('')}><span className="ov-kpi-v">{fmtMoney(t.expected)}</span><span className="ov-kpi-l">Parcelas do mês</span><span className="ov-kpi-h">{t.count} pagamento(s) com data no mês</span></button>
        <button className={`ov-kpi ok${filter === 'RECEBIDO' ? ' on' : ''}`} onClick={() => pick('RECEBIDO')}><span className="ov-kpi-v">{fmtMoney(t.received)}</span><span className="ov-kpi-l">Recebido</span><span className="ov-kpi-h">marcado como recebido</span></button>
        <button className={`ov-kpi${filter === 'A_RECEBER' ? ' on' : ''}`} onClick={() => pick('A_RECEBER')}><span className="ov-kpi-v">{fmtMoney(t.toReceive)}</span><span className="ov-kpi-l">A receber</span><span className="ov-kpi-h">vence até o fim do mês</span></button>
        <button className={`ov-kpi ${t.overdue ? 'err' : ''}${filter === 'ATRASADO' ? ' on' : ''}`} onClick={() => pick('ATRASADO')}><span className="ov-kpi-v">{fmtMoney(t.overdue)}</span><span className="ov-kpi-l">Atrasado</span><span className="ov-kpi-h">data passou e não foi recebido</span></button>
      </div>
      <div className="ov-kpis stock-kpi-row">
        <Kpi v={fmtMoney(t.openTotal)} l="Em aberto hoje (todos os meses)" h="lançado e ainda não recebido" />
        <Kpi v={fmtMoney(t.overdueTotal)} l="Atrasado hoje (todos os meses)" tone={t.overdueTotal ? 'err' : 'ok'} />
        <Kpi v={fmtMoney(t.unscheduledTotal)} l="Vendido sem parcela lançada" h={`${t.unscheduledCount} projeto(s): contrato maior que os pagamentos`} tone={t.unscheduledCount ? 'warn' : 'ok'} />
      </div>
      {d.payables && (
        <div className="ov-kpis stock-kpi-row">
          <Kpi v={fmtMoney(d.payables.paid)} l="Pago no mês (contas a pagar)" h={`${d.payables.paidCount} conta(s) paga(s) no mês`} />
          <Kpi v={fmtMoney(d.payables.balance)} l="Saldo do mês" h="recebido − pago" tone={d.payables.balance < 0 ? 'err' : 'ok'} />
          <Kpi v={fmtMoney(d.payables.toPay + d.payables.overdue)} l="Contas do mês ainda não pagas" h={d.payables.overdue ? `${fmtMoney(d.payables.overdue)} vencidas` : <Link to="/contas-pagar">abrir Contas a pagar</Link>} tone={d.payables.overdue ? 'err' : undefined} />
        </div>
      )}
      <div className="panel" style={{ padding: 0 }}>
        <h2 style={{ margin: 0, padding: '12px 16px 4px' }}>
          Pagamentos com data em {monthName(month).toLowerCase()}{filter && <span className="muted small"> · {PAY[filter][0]} <button className="link" onClick={() => setFilter('')}>ver todos</button></span>}
        </h2>
        <table className="tbl">
          <thead><tr><th>Data</th><th>Projeto</th><th>Cliente</th><th>Vendedor</th><th>Descrição</th><th className="num">Valor</th><th>Situação</th></tr></thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} className="clickable" onClick={() => onCard(p.card.id)}>
                <td>{fmtDate(p.date)}</td>
                <td><span className="muted small">#{p.card.number}</span> {p.card.title}{p.card.cancelled && <span className="badge err" style={{ marginLeft: 6 }}>cancelado</span>}</td>
                <td>{p.card.clientName ?? <span className="muted">—</span>}</td>
                <td>{p.card.seller ?? <span className="muted">—</span>}</td>
                <td>{p.description}</td>
                <td className="num">{fmtMoney(p.amount)}</td>
                <td><span className={`badge ${PAY[p.status][1]}`}>{PAY[p.status][0]}</span>{p.receivedAt && <span className="muted small"> em {dt(p.receivedAt)}</span>}</td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={7} className="muted">{d.payments.length ? 'Nada com esse filtro.' : 'Nenhum pagamento lançado com data neste mês. Os pagamentos são lançados no projeto, aba Financeiro.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {d.unscheduled.length > 0 && (
        <div className="panel" style={{ padding: 0, marginTop: 12 }}>
          <h2 style={{ margin: 0, padding: '12px 16px 0' }}>Vendidos sem todas as parcelas lançadas</h2>
          <p className="muted small" style={{ margin: 0, padding: '2px 16px 6px' }}>O valor do contrato é maior que a soma dos pagamentos lançados. Abra o projeto e lance as parcelas que faltam.</p>
          <table className="tbl">
            <thead><tr><th>Projeto</th><th>Cliente</th><th>Vendedor</th><th className="num">Contrato</th><th className="num">Lançado</th><th className="num">Falta lançar</th></tr></thead>
            <tbody>
              {d.unscheduled.map((c) => (
                <tr key={c.id} className="clickable" onClick={() => onCard(c.id)}>
                  <td><span className="muted small">#{c.number}</span> {c.title}</td>
                  <td>{c.clientName ?? <span className="muted">—</span>}</td>
                  <td>{c.seller ?? <span className="muted">—</span>}</td>
                  <td className="num">{fmtMoney(c.saleValue)}</td>
                  <td className="num">{c.launched ? fmtMoney(c.launched) : <span className="muted">—</span>}</td>
                  <td className="num"><strong>{fmtMoney(c.missing)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function ProductionReport({ d }: { d: Producao }) {
  const t = d.totals;
  const cut = d.stages.find((s) => s.stage === 'Corte')?.pieces ?? 0;
  const maxDay = Math.max(1, ...d.days.map((x) => x.sheets));
  const [hover, setHover] = useState<string | null>(null);
  return (
    <>
      <div className="ov-kpis stock-kpi-row">
        <Kpi v={num(t.sheets)} l="Chapas cortadas" h={`${num(t.areaM2, 1)} m²${t.offcuts ? ` · mais ${t.offcuts} retalho(s)` : ''}`} tone={t.sheets ? 'ok' : undefined} />
        <Kpi v={t.usePct != null ? `${num(t.usePct, 1)}%` : '—'} l="Aproveitamento" h={`${num(t.usedM2, 1)} m² viraram peça`} />
        <Kpi v={num(cut)} l="Peças no Corte" h="bipadas ou pela chapa cortada" />
        <Kpi v={num(t.lotsFinished)} l="Lotes finalizados" h={`${t.lotsCreated} criado(s)${t.replacementLotsCreated ? ` + ${t.replacementLotsCreated} de reposição` : ''}`} />
      </div>
      <div className="lot-two">
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Peças apontadas em cada etapa</h2>
          <Bars rows={d.stages.map((s) => ({ key: s.stage, label: s.stage, value: s.pieces }))} empty="" />
          {d.agenda && (
            <>
              <h2>Concluídos na agenda</h2>
              <Bars rows={d.agenda.map((a) => ({ key: a.kind, label: KIND[a.kind] ?? a.kind, value: a.count, to: '/agenda' }))} empty="" />
            </>
          )}
        </div>
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Chapas cortadas por dia</h2>
          <div className="day-bars" style={{ gridTemplateColumns: `repeat(${d.days.length}, 1fr)` }} onMouseLeave={() => setHover(null)}>
            {d.days.map((x) => (
              <div key={x.day} className={`day-bar${x.sheets ? '' : ' zero'}`} onMouseEnter={() => setHover(x.day)} aria-label={`${fmtDate(x.day)}: ${x.sheets} chapa(s), ${x.pieces} peça(s) no corte`}>
                <span className="mbar-track"><span className="mbar-fill" style={{ height: `${(x.sheets / maxDay) * 100}%` }} /></span>
                <span className="mbar-lbl">{Number(x.day.slice(8))}</span>
                {hover === x.day && <span className="mbar-tip">{fmtDate(x.day)}<br /><strong>{x.sheets} chapa(s)</strong><br />{x.pieces} peça(s) no corte</span>}
              </div>
            ))}
          </div>
          <p className="muted small" style={{ marginBottom: 0 }}>Conta a chapa marcada como cortada em Apontamento › Corte › Por chapa.</p>
        </div>
      </div>
      <div className="panel" style={{ padding: 0, marginTop: 12 }}>
        <h2 style={{ margin: 0, padding: '12px 16px 4px' }}>Chapas por material</h2>
        <table className="tbl">
          <thead><tr><th>Material</th><th className="num">Chapas</th><th className="num">Retalhos usados</th><th className="num">Área (m²)</th><th className="num">Viraram peça (m²)</th><th className="num">Aproveitamento</th></tr></thead>
          <tbody>
            {d.materials.map((m) => (
              <tr key={m.id}>
                <td>{m.name}</td><td className="num">{m.sheets}</td><td className="num">{m.offcuts || <span className="muted">—</span>}</td>
                <td className="num">{num(m.areaM2, 2)}</td><td className="num">{num(m.usedM2, 2)}</td><td className="num">{m.usePct != null ? `${num(m.usePct, 1)}%` : '—'}</td>
              </tr>
            ))}
            {!d.materials.length && <tr><td colSpan={6} className="muted">Nenhuma chapa marcada como cortada neste mês.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="panel" style={{ padding: 0, marginTop: 12 }}>
        <h2 style={{ margin: 0, padding: '12px 16px 4px' }}>Lotes finalizados</h2>
        <table className="tbl">
          <thead><tr><th>Lote</th><th>Cliente</th><th>Finalizado em</th></tr></thead>
          <tbody>
            {d.finished.map((l) => (
              <tr key={l.id}><td><Link to={`/lotes/${l.id}`}>{l.code}</Link>{l.replacement && <span className="badge info" style={{ marginLeft: 6 }}>reposição</span>}</td><td>{l.client ?? <span className="muted">—</span>}</td><td>{dt(l.at)}</td></tr>
            ))}
            {!d.finished.length && <tr><td colSpan={3} className="muted">Nenhum lote finalizado neste mês.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

function DamageReport({ d }: { d: Avarias }) {
  const t = d.totals;
  const top = d.byReason[0];
  return (
    <>
      <div className="ov-kpis stock-kpi-row">
        <Kpi v={num(t.pieces)} l="Peças avariadas" h={`${t.records} registro(s)${t.fromService ? `, ${t.fromService} da assistência` : ''}`} tone={t.pieces ? 'warn' : 'ok'} />
        <Kpi txt v={top ? top.label : '—'} l="Motivo mais comum" h={top ? `${top.pieces} peça(s)` : 'nenhuma avaria'} />
        <Kpi v={num(t.open)} l="Ainda aguardando reposição" tone={t.open ? 'err' : 'ok'} h={<Link to="/avarias">abrir Avarias</Link>} />
        <Kpi v={num(t.replaced)} l="Já em lote de reposição" />
      </div>
      <div className="lot-two">
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Por motivo (peças)</h2>
          <Bars rows={d.byReason.map((r) => ({ key: r.key, label: r.label, value: r.pieces }))} empty="Nenhuma avaria neste mês." />
        </div>
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Por lote (peças)</h2>
          <Bars rows={d.byLot.slice(0, 12).map((r) => ({ key: r.key, label: r.label, value: r.pieces, to: `/lotes/${r.key}` }))} empty="Nenhuma avaria neste mês." />
        </div>
      </div>
      <div className="panel" style={{ padding: 0, marginTop: 12 }}>
        <h2 style={{ margin: 0, padding: '12px 16px 4px' }}>Avarias registradas</h2>
        <table className="tbl">
          <thead><tr><th>Data</th><th>Lote</th><th>Peça</th><th>Material</th><th className="num">Qtd</th><th>Motivo</th><th>Registrou</th><th>Situação</th></tr></thead>
          <tbody>
            {d.list.map((x) => (
              <tr key={x.id}>
                <td>{dt(x.createdAt)}</td>
                <td><Link to={`/lotes/${x.lot.id}`}>{x.lot.code}</Link>{x.lot.client && <div className="muted small">{x.lot.client}</div>}</td>
                <td>{x.piece.name} <span className="muted small">{x.piece.code} · {num(x.piece.lengthMm)}×{num(x.piece.widthMm)}</span></td>
                <td className="small">{x.piece.material}</td>
                <td className="num">{x.quantity}</td>
                <td>{x.reason}{x.notes && <div className="muted small">{x.notes}</div>}</td>
                <td>{x.reportedBy}</td>
                <td>{x.status === 'ABERTA' ? <span className="badge err">Aguardando</span> : <span className="badge ok">Reposição{x.replacementLot ? ` ${x.replacementLot}` : ''}</span>}</td>
              </tr>
            ))}
            {!d.list.length && <tr><td colSpan={8} className="muted">Nenhuma avaria registrada neste mês.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
