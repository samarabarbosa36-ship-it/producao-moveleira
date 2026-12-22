import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { localMonth, monthName, shift } from '../board/Sales';
import { day, money } from '../purchases/common';

type Line = { paymentId: string; description: string; amount: number; date: string; receivedAt: string; card: { id: string; number: number; title: string; clientName: string | null; pct: number | null }; pct: number; commission: number };
type Seller = {
  id: string; name: string; pct: number | null; base: number; amount: number; lines: Line[];
  closed: { id: string; base: number; amount: number; at: string; payable: { id: string; number: number; dueDate: string; paid: boolean; cancelled: boolean } | null } | null;
  diff: number | null;
};
type Data = { month: string; sellers: Seller[]; totals: { base: number; amount: number; closed: number }; all: boolean; manage: boolean };

const pctTxt = (v: number | null) => (v == null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`);
const toNum = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));
const lastDayNext = (m: string) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo, 10)); return d.toISOString().slice(0, 10); };

/** Comissão dos vendedores pelo que o cliente pagou no mês (pagamento marcado como recebido). */
export default function Commissions() {
  const [month, setMonth] = useState(localMonth());
  const { data, error, loading, reload } = useLoad<Data>(() => api.get(`/comissoes?mes=${month}`), [month]);
  const [open, setOpen] = useState<string | null>(null);
  const [closing, setClosing] = useState<Seller | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function act(p: Promise<unknown>) {
    setErr(null);
    try { await p; reload(); } catch (x) { setErr((x as Error).message); }
  }
  async function editPct(s: Seller) {
    const v = window.prompt(`% de comissão de ${s.name} (vazio = sem comissão)`, s.pct == null ? '' : String(s.pct).replace('.', ','));
    if (v === null) return;
    act(api.patch(`/comissoes/vendedor/${s.id}`, { pct: toNum(v) }));
  }
  async function editCardPct(l: Line) {
    const v = window.prompt(`% de comissão só do projeto #${l.card.number} (vazio = usar o % do vendedor)`, l.card.pct == null ? '' : String(l.card.pct).replace('.', ','));
    if (v === null) return;
    act(api.patch(`/comissoes/cartao/${l.card.id}`, { pct: toNum(v) }));
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Comissões · {monthName(month).toLowerCase()}</h1>
          <p className="muted">Comissão sobre o que o cliente pagou: conta o pagamento no mês em que foi marcado como recebido no cartão. Parcela que não foi marcada não gera comissão.</p>
        </div>
        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
          <button onClick={() => setMonth(shift(month, -1))} aria-label="Mês anterior">‹</button>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <button onClick={() => setMonth(shift(month, 1))} aria-label="Próximo mês">›</button>
        </div>
      </div>
      <ErrorBox error={error || err} />
      <Loading show={loading && !data} />
      {data && (
        <>
          <div className="ov-kpis stock-kpi-row">
            <div className="ov-kpi"><span className="ov-kpi-v">{money(data.totals.base)}</span><span className="ov-kpi-l">Recebido dos clientes</span><span className="ov-kpi-h">{data.all ? 'projetos com vendedor' : 'dos seus projetos'}</span></div>
            <div className="ov-kpi ok"><span className="ov-kpi-v">{money(data.totals.amount)}</span><span className="ov-kpi-l">Comissão do mês</span><span className="ov-kpi-h">pelo % de cada vendedor ou projeto</span></div>
            <div className="ov-kpi"><span className="ov-kpi-v">{money(data.totals.closed)}</span><span className="ov-kpi-l">Já fechado</span><span className="ov-kpi-h">lançado em Contas a pagar</span></div>
          </div>
          <div className="panel" style={{ padding: 0 }}>
            <table className="tbl">
              <thead><tr><th>Vendedor</th><th className="num">%</th><th className="num">Recebido</th><th className="num">Comissão</th><th>Situação</th><th></th></tr></thead>
              <tbody>
                {data.sellers.map((s) => (
                  <tr key={s.id}>
                    <td><button className="link" onClick={() => setOpen(open === s.id ? null : s.id)}><strong>{s.name}</strong></button><div className="muted small">{s.lines.length} pagamento(s) recebido(s)</div></td>
                    <td className="num">{data.manage ? <button className="link" onClick={() => editPct(s)}>{pctTxt(s.pct)}</button> : pctTxt(s.pct)}</td>
                    <td className="num">{money(s.base)}</td>
                    <td className="num"><strong>{money(s.amount)}</strong></td>
                    <td>
                      {s.closed ? (
                        <>
                          <span className={`badge ${s.closed.payable?.paid ? 'ok' : 'info'}`}>{s.closed.payable?.paid ? 'Paga' : 'Fechada'}</span>
                          <div className="muted small">{money(s.closed.amount)}{s.closed.payable && <> · <Link to="/contas-pagar">conta nº {s.closed.payable.number}</Link> vence {day(s.closed.payable.dueDate)}</>}</div>
                          {!!s.diff && <div className="small" style={{ color: 'var(--warn, #b45309)' }}>⚠ {money(s.diff)} recebido depois do fechamento</div>}
                        </>
                      ) : s.amount > 0 ? <span className="badge warn">Aberta</span> : <span className="muted small">—</span>}
                    </td>
                    <td><div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                      <button className="small-btn" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? 'Fechar detalhes' : 'Detalhes'}</button>
                      {data.manage && !s.closed && s.amount > 0 && <button className="primary small-btn" onClick={() => setClosing(s)}>Fechar mês</button>}
                      {data.manage && s.closed && !s.closed.payable?.paid && <button className="link" onClick={() => { if (window.confirm('Reabrir a comissão? A conta a pagar lançada é cancelada.')) act(api.del(`/comissoes/fechamento/${s.closed!.id}`)); }}>reabrir</button>}
                    </div></td>
                  </tr>
                )).flatMap((row, i) => {
                  const s = data.sellers[i];
                  if (open !== s.id) return [row];
                  return [row, (
                    <tr key={`${s.id}-d`}><td colSpan={6} style={{ background: 'var(--dk-bg-soft, #f8fafc)' }}>
                      <table className="tbl">
                        <thead><tr><th>Recebido em</th><th>Projeto</th><th>Pagamento</th><th className="num">Valor</th><th className="num">%</th><th className="num">Comissão</th></tr></thead>
                        <tbody>
                          {s.lines.map((l) => (
                            <tr key={l.paymentId}>
                              <td className="small">{new Date(l.receivedAt).toLocaleDateString('pt-BR')}</td>
                              <td><Link to={`/quadro?cartao=${l.card.id}`}>#{l.card.number} {l.card.title}</Link><div className="muted small">{l.card.clientName}</div></td>
                              <td className="small">{l.description}<div className="muted small">previsto {day(l.date)}</div></td>
                              <td className="num">{money(l.amount)}</td>
                              <td className="num">{data.manage ? <button className="link" title="% só deste projeto" onClick={() => editCardPct(l)}>{pctTxt(l.pct)}{l.card.pct != null ? ' *' : ''}</button> : pctTxt(l.pct)}</td>
                              <td className="num">{money(l.commission)}</td>
                            </tr>
                          ))}
                          {!s.lines.length && <tr><td colSpan={6} className="muted">Nenhum pagamento marcado como recebido neste mês.</td></tr>}
                        </tbody>
                      </table>
                      {data.manage && <p className="muted small">* % próprio do projeto. Clique no % para mudar só aquele projeto.</p>}
                    </td></tr>
                  )];
                })}
                {!data.sellers.length && <tr><td colSpan={6} className="muted">Nenhum vendedor cadastrado na equipe (Colunas e equipe › função Vendedor).</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      {closing && data && <CloseModal s={closing} month={data.month} onClose={() => setClosing(null)} onDone={() => { setClosing(null); reload(); }} />}
    </div>
  );
}

function CloseModal({ s, month, onClose, onDone }: { s: Seller; month: string; onClose: () => void; onDone: () => void }) {
  const [due, setDue] = useState(lastDayNext(month));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    setErr(null);
    setBusy(true);
    try { await api.post('/comissoes/fechar', { sellerId: s.id, month, dueDate: due }); onDone(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <Modal title={`Fechar comissão · ${s.name}`} onClose={onClose} actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy || !due} onClick={go}>Fechar e lançar em Contas a pagar</button></>}>
      <ErrorBox error={err} />
      <p>{pctTxt(s.pct)} sobre {money(s.base)} recebido em {monthName(month).toLowerCase()} = <strong>{money(s.amount)}</strong>.</p>
      <label className="f">Pagar em<input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
      <p className="muted small">Lança uma conta na categoria "Comissão". Se entrar mais pagamento deste mês depois, a tela avisa a diferença; para corrigir, reabra e feche de novo.</p>
    </Modal>
  );
}
