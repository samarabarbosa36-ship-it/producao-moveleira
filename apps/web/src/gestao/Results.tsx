import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad, useSearchAsYouType } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { localMonth, monthName } from '../board/Sales';
import { day, money } from '../purchases/common';

type Summary = {
  cardId: string; project: { id: string; code: string; name: string } | null;
  sale: number; factoryPrice: number | null; planned: number | null; material: number; damage: number; other: number; real: number; pending: number;
  margin: number; marginPct: number | null; plannedMargin: number | null; plannedMarginPct: number | null; diff: number | null; warnings: string[];
};
type Row = Summary & { id: string; number: number; title: string; clientName: string | null; seller: string | null; dinaboxCode: string | null; soldAt: string | null; completedAt: string | null; cancelledAt: string | null };
type List = { rows: Row[]; categories: string[]; totals: { projects: number; sale: number; real: number; material: number; damage: number; other: number; margin: number; marginPct: number | null; loss: number; noSale: number; noCost: number; allSale: number } };
type Detail = Row & {
  categories: string[];
  materials: { date: string; type: string; product: string; name: string; unit: string; quantity: number; unitCost: number | null; value: number; note: string | null }[];
  pendingItems: { product: string; name: string; unit: string; quantity: number; unitCost: number | null; value: number }[];
  damages: { date: string; lot: string; piece: string; description: string; material: string; quantity: number; areaM2: number; reason: string; value: number }[];
  others: { id: string; date: string; category: string; description: string; amount: number }[];
};

const pct = (v: number | null) => (v == null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
/** Cor da margem: vermelho prejuízo, amarelo abaixo de 20%, verde a partir disso. */
const tone = (p: number | null) => (p == null ? '' : p < 0 ? 'err' : p < 20 ? 'warn' : 'ok');
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function csv(rows: Row[]) {
  const n = (v: number | null) => (v == null ? '' : String(v).replace('.', ','));
  const head = ['Nº', 'Projeto', 'Cliente', 'Vendedor', 'Dinabox', 'Venda', 'Custo previsto', 'Material baixado', 'Avarias', 'Outros custos', 'Custo real', 'Margem real', 'Margem real %', 'Margem prevista %', 'Falta baixar'];
  const lines = rows.map((r) => [r.number, r.title, r.clientName ?? '', r.seller ?? '', r.dinaboxCode ?? '', n(r.sale), n(r.planned), n(r.material), n(r.damage), n(r.other), n(r.real), n(r.margin), n(r.marginPct), n(r.plannedMarginPct), n(r.pending)]);
  const text = [head, ...lines].map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }));
  a.download = 'custo-real-x-orcado.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Quadro de Gestão › Custo real × orçado: quanto cada projeto vendido custou de verdade e quanto sobrou. */
export default function Results() {
  const [month, setMonth] = useState('todos');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [busca, setBusca] = useState('');
  useSearchAsYouType(q, setBusca);
  const [only, setOnly] = useState<'' | 'loss' | 'low'>('');
  const [params, setParams] = useSearchParams();
  const [open, setOpenState] = useState<string | null>(params.get('cartao'));
  const setOpen = (id: string | null) => { setOpenState(id); if (!id && params.get('cartao')) setParams({}, { replace: true }); };
  const { data, error, loading, reload } = useLoad<List>(
    () => api.get(`/resultados?mes=${month}&status=${status}&busca=${encodeURIComponent(busca)}`),
    [month, status, busca],
  );
  const t = data?.totals;
  const rows = (data?.rows ?? []).filter((r) => !only || (only === 'loss' ? r.sale > 0 && r.margin < 0 : r.marginPct != null && r.marginPct < 20));

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Custo real × orçado</h1>
          <p className="muted">Quanto cada projeto vendido custou de verdade: material que saiu do estoque, peças avariadas e custos lançados à mão. A margem é o valor da venda menos o custo real.</p>
        </div>
        <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <select value={month === 'todos' ? 'todos' : 'mes'} onChange={(e) => setMonth(e.target.value === 'todos' ? 'todos' : localMonth())}>
            <option value="todos">Vendidos em qualquer mês</option>
            <option value="mes">Vendidos no mês…</option>
          </select>
          {month !== 'todos' && <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />}
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Em andamento e concluídos</option>
            <option value="andamento">Só em andamento</option>
            <option value="concluidos">Só concluídos</option>
            <option value="cancelados">Cancelados</option>
          </select>
          {data && <button onClick={() => csv(rows)}>Exportar planilha</button>}
        </div>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      {t && (
        <div className="ov-kpis stock-kpi-row">
          <div className="ov-kpi"><span className="ov-kpi-v">{money(t.allSale)}</span><span className="ov-kpi-l">Vendido</span><span className="ov-kpi-h">{t.projects} projeto(s){month !== 'todos' ? ` · ${monthName(month).toLowerCase()}` : ''}</span></div>
          <div className="ov-kpi"><span className="ov-kpi-v">{money(t.real)}</span><span className="ov-kpi-l">Custo real</span><span className="ov-kpi-h">material {money(t.material)} · avarias {money(t.damage)} · outros {money(t.other)}</span></div>
          <div className={`ov-kpi ${tone(t.marginPct)}`}><span className="ov-kpi-v">{money(t.margin)}</span><span className="ov-kpi-l">Margem real</span><span className="ov-kpi-h">{pct(t.marginPct)} de {money(t.sale)}{t.noCost ? ` · ${t.noCost} projeto(s) ainda sem custo ficam fora` : ''}</span></div>
          <button className={`ov-kpi ${t.loss ? 'err' : 'ok'}${only === 'loss' ? ' on' : ''}`} onClick={() => setOnly(only === 'loss' ? '' : 'loss')}>
            <span className="ov-kpi-v">{t.loss}</span><span className="ov-kpi-l">Com prejuízo</span><span className="ov-kpi-h">custo real maior que a venda</span>
          </button>
          <button className={`ov-kpi warn${only === 'low' ? ' on' : ''}`} onClick={() => setOnly(only === 'low' ? '' : 'low')}>
            <span className="ov-kpi-v">{(data?.rows ?? []).filter((r) => r.marginPct != null && r.marginPct < 20).length}</span><span className="ov-kpi-l">Margem abaixo de 20%</span><span className="ov-kpi-h">para olhar com atenção</span>
          </button>
        </div>
      )}
      {data && (
        <div className="panel" style={{ padding: 0 }}>
          <div className="row" style={{ padding: '12px 16px 6px', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input placeholder="Buscar projeto, cliente, nº ou código do Dinabox" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 300 }} />
            {only && <button className="link" onClick={() => setOnly('')}>ver todos</button>}
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl">
              <thead><tr>
                <th>Projeto</th><th className="num">Venda</th><th className="num">Custo previsto</th><th className="num">Material</th><th className="num">Avarias</th><th className="num">Outros</th>
                <th className="num">Custo real</th><th className="num">Margem real</th><th className="num">Prevista</th><th></th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={r.cancelledAt ? 'muted' : ''}>
                    <td style={{ minWidth: 280 }}>
                      <button className="link" style={{ textAlign: 'left' }} onClick={() => setOpen(r.id)}><strong>#{r.number} {r.title}</strong></button>
                      <div className="muted small">
                        {r.clientName ?? '—'}{r.seller && ` · ${r.seller}`}{r.dinaboxCode ? ` · Dinabox ${r.dinaboxCode}` : ''}{r.soldAt && ` · vendido ${day(r.soldAt)}`}
                        {r.completedAt && ' · concluído'}{r.cancelledAt && ' · cancelado'}
                      </div>
                      {!!r.warnings.length && <div className="small" style={{ color: 'var(--warn, #b45309)' }} title={r.warnings.join('\n')}>⚠ {r.warnings[0]}{r.warnings.length > 1 ? ` (+${r.warnings.length - 1})` : ''}</div>}
                    </td>
                    <td className="num">{r.sale > 0 ? money(r.sale) : <span className="muted">sem valor</span>}</td>
                    <td className="num">{r.planned == null ? <span className="muted">—</span> : money(r.planned)}</td>
                    <td className="num">{money(r.material)}{r.pending > 0 && <div className="muted small">+ {money(r.pending)} a chegar</div>}</td>
                    <td className="num">{r.damage ? money(r.damage) : <span className="muted">—</span>}</td>
                    <td className="num">{r.other ? money(r.other) : <span className="muted">—</span>}</td>
                    <td className="num"><strong>{money(r.real)}</strong></td>
                    <td className="num">{r.sale > 0 && r.real <= 0 ? <span className="muted small">sem custo ainda</span> : r.sale > 0 ? <><span className={`badge ${tone(r.marginPct)}`}>{pct(r.marginPct)}</span><div className="small">{money(r.margin)}</div></> : <span className="muted">—</span>}</td>
                    <td className="num">{r.plannedMarginPct == null ? <span className="muted">—</span> : pct(r.plannedMarginPct)}</td>
                    <td><button className="small-btn" onClick={() => setOpen(r.id)}>Detalhes</button></td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={10} className="muted">Nenhum projeto vendido com esse filtro.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {open && <ResultModal cardId={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </div>
  );
}

/** Detalhe do custo de um projeto: de onde veio cada real e lançamento de custos à mão. */
export function ResultModal({ cardId, onClose, onChanged }: { cardId: string; onClose: () => void; onChanged?: () => void }) {
  const { can } = useAuth();
  const manage = can('results.manage');
  const { data: d, error, loading, reload } = useLoad<Detail>(() => api.get(`/resultados/${cardId}`), [cardId]);
  const [f, setF] = useState({ date: todayIso(), category: 'Mão de obra', description: '', amount: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function add() {
    setErr(null);
    setBusy(true);
    try {
      await api.post(`/resultados/${cardId}/custos`, f);
      setF({ ...f, description: '', amount: '' });
      reload();
      onChanged?.();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    if (!window.confirm('Excluir este custo?')) return;
    setErr(null);
    try {
      await api.del(`/resultados/${cardId}/custos/${id}`);
      reload();
      onChanged?.();
    } catch (x) {
      setErr((x as Error).message);
    }
  }

  return (
    <Modal title={d ? `Custo real × orçado · #${d.number} ${d.title}` : 'Custo real × orçado'} onClose={onClose} wide>
      <ErrorBox error={error || err} />
      <Loading show={loading && !d} />
      {d && (
        <div>
          <p className="muted" style={{ marginTop: 0 }}>
            {d.clientName ?? '—'}{d.seller && ` · ${d.seller}`}{d.project ? ` · Dinabox ${d.project.code}` : ''} · <Link to={`/quadro?cartao=${d.id}`}>abrir o cartão</Link>
          </p>
          <div className="ov-kpis stock-kpi-row">
            <div className="ov-kpi"><span className="ov-kpi-v">{d.sale > 0 ? money(d.sale) : '—'}</span><span className="ov-kpi-l">Venda</span><span className="ov-kpi-h">{d.factoryPrice != null ? `preço de fábrica ${money(d.factoryPrice)}` : 'valor do contrato no cartão'}</span></div>
            <div className="ov-kpi"><span className="ov-kpi-v">{d.planned == null ? '—' : money(d.planned)}</span><span className="ov-kpi-l">Custo previsto</span><span className="ov-kpi-h">material da aprovação</span></div>
            <div className="ov-kpi"><span className="ov-kpi-v">{money(d.real)}</span><span className="ov-kpi-l">Custo real</span><span className="ov-kpi-h">{d.diff != null ? `${d.diff > 0 ? '+' : ''}${money(d.diff)} no material e avarias vs. previsto` : 'material + avarias + outros'}</span></div>
            <div className={`ov-kpi ${tone(d.marginPct)}`}><span className="ov-kpi-v">{d.sale > 0 ? money(d.margin) : '—'}</span><span className="ov-kpi-l">Margem real</span><span className="ov-kpi-h">{pct(d.marginPct)}{d.plannedMarginPct != null ? ` (prevista ${pct(d.plannedMarginPct)})` : ''}</span></div>
          </div>
          {!!d.warnings.length && <div className="panel" style={{ background: 'var(--dk-warnbg, #fff7ed)' }}>{d.warnings.map((w) => <div key={w} className="small">⚠ {w}</div>)}</div>}

          <h3>Material que saiu do estoque · {money(d.material)}</h3>
          <table className="tbl">
            <thead><tr><th>Data</th><th>Produto</th><th className="num">Qtde</th><th className="num">Custo un.</th><th className="num">Valor</th></tr></thead>
            <tbody>
              {d.materials.map((m, i) => (
                <tr key={i}>
                  <td className="small">{new Date(m.date).toLocaleDateString('pt-BR')}{m.type === 'ENTRADA' && <div className="muted small">estorno</div>}</td>
                  <td><strong>{m.product}</strong> <span className="small">{m.name}</span>{m.note && <div className="muted small">{m.note}</div>}</td>
                  <td className="num">{m.quantity.toLocaleString('pt-BR')} {m.unit}</td>
                  <td className="num">{m.unitCost == null ? <span className="badge warn">sem custo</span> : money(m.unitCost)}</td>
                  <td className="num">{money(m.value)}</td>
                </tr>
              ))}
              {!d.materials.length && <tr><td colSpan={5} className="muted">Nada saiu do estoque para este projeto ainda (a baixa acontece quando o projeto é aprovado).</td></tr>}
            </tbody>
          </table>
          {!!d.pendingItems.length && (
            <>
              <h3>Ainda falta baixar (esperando compra) · {money(d.pending)}</h3>
              <table className="tbl">
                <thead><tr><th>Produto</th><th className="num">Falta</th><th className="num">Custo previsto</th></tr></thead>
                <tbody>{d.pendingItems.map((p, i) => <tr key={i}><td><strong>{p.product}</strong> <span className="small">{p.name}</span></td><td className="num">{p.quantity.toLocaleString('pt-BR')} {p.unit}</td><td className="num">{money(p.value)}</td></tr>)}</tbody>
              </table>
            </>
          )}

          <h3>Avarias · {money(d.damage)}</h3>
          <table className="tbl">
            <thead><tr><th>Data</th><th>Peça</th><th>Motivo</th><th className="num">Área</th><th className="num">Valor</th></tr></thead>
            <tbody>
              {d.damages.map((a, i) => (
                <tr key={i}>
                  <td className="small">{new Date(a.date).toLocaleDateString('pt-BR')}<div className="muted small">lote {a.lot}</div></td>
                  <td>{a.quantity}× {a.description} <div className="muted small">{a.piece} · {a.material}</div></td>
                  <td className="small">{a.reason}</td>
                  <td className="num">{a.areaM2.toLocaleString('pt-BR')} m²</td>
                  <td className="num">{money(a.value)}</td>
                </tr>
              ))}
              {!d.damages.length && <tr><td colSpan={5} className="muted">Nenhuma peça avariada nos lotes deste projeto.</td></tr>}
            </tbody>
          </table>
          <p className="muted small">A avaria é a área da peça × o custo do m² da chapa (custo da chapa no cadastro do material ÷ tamanho da chapa).</p>

          <h3>Outros custos · {money(d.other)}</h3>
          <table className="tbl">
            <thead><tr><th>Data</th><th>Categoria</th><th>Descrição</th><th className="num">Valor</th><th></th></tr></thead>
            <tbody>
              {d.others.map((o) => (
                <tr key={o.id}>
                  <td className="small">{day(o.date)}</td><td className="small">{o.category}</td><td>{o.description}</td><td className="num">{money(o.amount)}</td>
                  <td>{manage && <button className="link danger-link" onClick={() => remove(o.id)}>excluir</button>}</td>
                </tr>
              ))}
              {!d.others.length && <tr><td colSpan={5} className="muted">Nenhum custo lançado à mão (mão de obra, frete, montador terceirizado, comissão...).</td></tr>}
            </tbody>
          </table>
          {manage && (
            <div className="row" style={{ gap: 6, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 8 }}>
              <label>Data<input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
              <label>Categoria
                <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{d.categories.map((c) => <option key={c}>{c}</option>)}</select>
              </label>
              <label style={{ flex: 1, minWidth: 200 }}>Descrição<input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Ex.: frete da entrega, 2 diárias de montador" /></label>
              <label>Valor (R$)<input value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} inputMode="decimal" style={{ width: 120 }} /></label>
              <button className="primary" disabled={busy || !f.description.trim() || !f.amount.trim()} onClick={add}>Lançar custo</button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
