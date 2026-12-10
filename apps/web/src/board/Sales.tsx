import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { useAuth } from '../auth';
import { ErrorBox, Loading } from '../ui';
import CardModal from './CardModal';
import { BoardData, fmtDate, fmtMoney } from './common';

type Row = {
  id: string; number: number; title: string; clientName: string | null; seller: { id: string; name: string } | null; column: string;
  saleValue: number | null; paidValue: number | null; soldAt: string | null; enteredAt: string; dueDate: string | null;
};
type Seller = { id: string | null; name: string; soldCount: number; soldTotal: number; negCount: number; negTotal: number; receivable: number };
type Sales = {
  month: string; saleColumn: { id: string; name: string } | null;
  totals: { soldCount: number; soldTotal: number; soldNoValue: number; negCount: number; negTotal: number; negNoValue: number; receivableCount: number; receivable: number };
  sellers: Seller[]; months: { month: string; count: number; total: number }[];
  sold: Row[]; negotiating: Row[]; receivable: Row[];
};

export const localMonth = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
export const shift = (m: string, n: number) => {
  const [y, mm] = m.split('-').map(Number);
  return localMonth(new Date(y, mm - 1 + n, 1));
};
export const monthName = (m: string, short = false) => {
  const [y, mm] = m.split('-').map(Number);
  const s = new Date(y, mm - 1, 15).toLocaleDateString('pt-BR', short ? { month: 'short' } : { month: 'long', year: 'numeric' });
  return (s.charAt(0).toUpperCase() + s.slice(1)).replace('.', '');
};
export const compact = (v: number) => (v >= 1_000_000 ? `${(v / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : v >= 1000 ? `${Math.round(v / 1000)} mil` : String(Math.round(v)));

/** Painel de vendas: vendido no mês, por vendedor, em negociação e a receber. Só chefes e vendedores (board.values). */
export default function SalesPanel() {
  const [month, setMonth] = useState(localMonth());
  const [seller, setSeller] = useState<string>('');
  const [tab, setTab] = useState<'sold' | 'negotiating' | 'receivable'>('sold');
  const [open, setOpen] = useState<string | null>(null);
  const { data, error, loading, reload } = useLoad<Sales>(() => api.get(`/board/vendas?mes=${month}`), [month]);
  const board = useLoad<BoardData>(() => api.get('/board'), []);
  const { can } = useAuth();
  const [fill, setFill] = useState<string | null>(null);
  async function complete() {
    if (!window.confirm('Completar os cartões com o que está escrito no título (valor "R$ ...", data da compra e nome do vendedor)? Só preenche o que está vazio.')) return;
    try {
      const r = await api.post<{ values: number; sellers: number; soldAt: number; repeated: number }>('/board/vendas/completar', {});
      setFill(`Pronto: ${r.values} valor(es), ${r.sellers} vendedor(es) e ${r.soldAt} data(s) da venda preenchidos.${r.repeated ? ` ${r.repeated} parte(s) do mesmo contrato ficaram sem valor para não somar duas vezes (ficou na primeira parte; está anotado no cartão).` : ''}`);
      reload();
    } catch (e) {
      setFill((e as Error).message);
    }
  }
  const t = data?.totals;
  const bySeller = (l: Row[]) => (seller ? l.filter((r) => (r.seller?.id ?? '-') === seller) : l);
  const list = data ? bySeller(data[tab]) : [];

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Painel de vendas</h1>
          <p className="muted">
            A venda conta no mês em que o cartão entrou em “{data?.saleColumn?.name ?? 'coluna de venda'}” (ou na data da venda escrita no cartão).
            {!data?.saleColumn && data && <> <strong>Nenhuma coluna marcada como venda:</strong> marque em <Link to="/quadro/configurar">Colunas e equipe</Link>.</>}
          </p>
        </div>
        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
          <button onClick={() => setMonth(shift(month, -1))} aria-label="Mês anterior">‹</button>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <button onClick={() => setMonth(shift(month, 1))} aria-label="Próximo mês">›</button>
          <Link className="btn" to="/quadro">← Quadro</Link>
        </div>
      </div>
      {can('board.setup') && data && (data.totals.soldNoValue + data.totals.negNoValue > 0 || data.sellers.some((x) => !x.id)) && (
        <div className="notice small" style={{ marginBottom: 12 }}>
          Muitos cartões que vieram do Trello têm o valor e o vendedor só no título.{' '}
          <button className="link" onClick={complete}>Completar pelo título</button>
        </div>
      )}
      {fill && <div className="notice small" style={{ marginBottom: 12 }}>{fill}</div>}
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      {data && t && (
        <>
          <div className="sales-kpis">
            <button className={`stat${tab === 'sold' ? ' on' : ''}`} onClick={() => setTab('sold')}>
              <div className="l">Vendido em {monthName(month)}</div>
              <div className="v">{fmtMoney(t.soldTotal)}</div>
              <div className="l">{t.soldCount} projeto(s){t.soldNoValue ? ` · ${t.soldNoValue} sem valor` : ''}</div>
            </button>
            <button className={`stat${tab === 'negotiating' ? ' on' : ''}`} onClick={() => setTab('negotiating')}>
              <div className="l">Em negociação agora</div>
              <div className="v">{fmtMoney(t.negTotal)}</div>
              <div className="l">{t.negCount} projeto(s){t.negNoValue ? ` · ${t.negNoValue} sem valor` : ''}</div>
            </button>
            <button className={`stat${tab === 'receivable' ? ' on' : ''}`} onClick={() => setTab('receivable')}>
              <div className="l">A receber</div>
              <div className="v">{fmtMoney(t.receivable)}</div>
              <div className="l">{t.receivableCount} projeto(s) vendidos e não concluídos</div>
            </button>
          </div>

          <div className="sales-layout">
            <div className="panel">
              <h2 style={{ marginTop: 0 }}>Vendido nos últimos 12 meses</h2>
              <MonthBars months={data.months} selected={month} onPick={setMonth} />
            </div>
            <div className="panel" style={{ padding: 0 }}>
              <table className="tbl">
                <thead>
                  <tr><th>Vendedor</th><th className="num">Vendido no mês</th><th className="num">Em negociação</th><th className="num">A receber</th></tr>
                </thead>
                <tbody>
                  {data.sellers.map((s) => {
                    const k = s.id ?? '-';
                    return (
                      <tr key={k} className={`clickable${seller === k ? ' sel' : ''}`} onClick={() => setSeller(seller === k ? '' : k)} title="Clique para ver só os cartões deste vendedor">
                        <td>{s.id ? s.name : <span className="muted">{s.name}</span>}</td>
                        <td className="num">{s.soldCount ? <>{fmtMoney(s.soldTotal)} <span className="muted small">({s.soldCount})</span></> : <span className="muted">—</span>}</td>
                        <td className="num">{s.negCount ? <>{fmtMoney(s.negTotal)} <span className="muted small">({s.negCount})</span></> : <span className="muted">—</span>}</td>
                        <td className="num">{s.receivable ? fmtMoney(s.receivable) : <span className="muted">—</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel" style={{ padding: 0, marginTop: 12 }}>
            <div className="row" style={{ padding: '12px 16px 4px', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0 }}>
                {tab === 'sold' ? `Vendas de ${monthName(month)}` : tab === 'negotiating' ? 'Em negociação' : 'A receber'}
                {seller && <span className="muted small"> · {data.sellers.find((s) => (s.id ?? '-') === seller)?.name} <button className="link" onClick={() => setSeller('')}>ver todos</button></span>}
              </h2>
              {tab === 'receivable' && <span className="muted small">Abra o projeto e marque os pagamentos recebidos na seção Financeiro para baixar o que falta.</span>}
            </div>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Cartão</th><th>Vendedor</th><th>Etapa</th>
                  {tab === 'sold' && <th>Data da venda</th>}
                  {tab === 'negotiating' && <th>Na etapa desde</th>}
                  <th className="num">Valor</th>
                  {tab === 'receivable' && <><th className="num">Recebido</th><th className="num">Falta</th></>}
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => setOpen(r.id)}>
                    <td><span className="muted small">#{r.number}</span> {r.title}</td>
                    <td>{r.seller?.name ?? <span className="muted">—</span>}</td>
                    <td className="small">{r.column}</td>
                    {tab === 'sold' && <td>{r.soldAt ? fmtDate(r.soldAt) : ''}</td>}
                    {tab === 'negotiating' && <td>{fmtDate(r.enteredAt)}</td>}
                    <td className="num">{r.saleValue != null ? fmtMoney(r.saleValue) : <span className="muted">sem valor</span>}</td>
                    {tab === 'receivable' && <><td className="num">{r.paidValue ? fmtMoney(r.paidValue) : <span className="muted">—</span>}</td><td className="num"><strong>{fmtMoney((r.saleValue ?? 0) - (r.paidValue ?? 0))}</strong></td></>}
                  </tr>
                ))}
                {list.length === 0 && <tr><td colSpan={7} className="muted">Nada aqui.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      {open && board.data && <CardModal id={open} board={board.data} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}

/** Barras simples (uma série): o mês escolhido fica em destaque; passar o mouse mostra o valor. */
export function MonthBars({ months, selected, onPick }: { months: Sales['months']; selected: string; onPick: (m: string) => void }) {
  const max = Math.max(1, ...months.map((m) => m.total));
  const [hover, setHover] = useState<string | null>(null);
  return (
    <div className="mbars" onMouseLeave={() => setHover(null)}>
      {months.map((m) => {
        const show = !hover && m.month === selected;
        return (
          <button key={m.month} className={`mbar${m.month === selected ? ' sel' : ''}`} onClick={() => onPick(m.month)} onMouseEnter={() => setHover(m.month)}
            aria-label={`${monthName(m.month)}: ${fmtMoney(m.total)}, ${m.count} projeto(s)`}>
            <span className="mbar-val">{show ? (m.total ? `R$ ${compact(m.total)}` : '—') : ''}</span>
            <span className="mbar-track"><span className="mbar-fill" style={{ height: `${(m.total / max) * 100}%` }} /></span>
            <span className="mbar-lbl">{monthName(m.month, true)}</span>
            {hover === m.month && <span className="mbar-tip">{monthName(m.month)}<br /><strong>{fmtMoney(m.total)}</strong><br />{m.count} projeto(s)</span>}
          </button>
        );
      })}
    </div>
  );
}
