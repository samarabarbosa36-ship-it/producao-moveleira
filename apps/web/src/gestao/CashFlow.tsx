import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { day, money } from '../purchases/common';

type Item = { type: 'in' | 'out'; id: string; date: string; amount: number; description: string; who: string; card?: { id: string; number: number; title: string }; category?: string; number?: number };
type Row = { key: string; label: string; from: string; to: string; in: number; out: number; net: number; balance: number; items: Item[] };
type Data = {
  today: string; by: 'mes' | 'semana'; opening: { value: number; date: string; by?: string } | null;
  late: { in: number; out: number; items: Item[] }; rows: Row[];
  totals: { in: number; out: number; final: number }; firstNegative: { label: string; balance: number } | null;
};

/** Fluxo de caixa futuro: parcelas a receber dos projetos e contas a pagar, com o saldo projetado. */
export default function CashFlow() {
  const { can } = useAuth();
  const [by, setBy] = useState<'mes' | 'semana'>('mes');
  const { data, error, loading, reload } = useLoad<Data>(() => api.get(`/fluxo-caixa?por=${by}`), [by]);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const max = Math.max(1, ...(data?.rows ?? []).flatMap((r) => [r.in, r.out]));

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Fluxo de caixa</h1>
          <p className="muted">O que vai entrar (parcelas dos projetos ainda não recebidas) e sair (contas a pagar em aberto), e quanto deve sobrar no caixa em cada período.</p>
        </div>
        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
          <select value={by} onChange={(e) => setBy(e.target.value as 'mes' | 'semana')}>
            <option value="mes">Próximos 6 meses</option>
            <option value="semana">Próximas 12 semanas</option>
          </select>
        </div>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      {data && (
        <>
          <div className="ov-kpis stock-kpi-row">
            <button className="ov-kpi" onClick={() => can('payables.manage') && setEditing(true)} title={can('payables.manage') ? 'Atualizar o saldo em caixa' : undefined}>
              <span className="ov-kpi-v">{data.opening ? money(data.opening.value) : '—'}</span><span className="ov-kpi-l">Saldo em caixa</span>
              <span className="ov-kpi-h">{data.opening ? `informado em ${day(data.opening.date)}${data.opening.by ? ` por ${data.opening.by}` : ''}` : 'clique para informar'}{can('payables.manage') ? ' · atualizar' : ''}</span>
            </button>
            <div className={`ov-kpi${data.late.in || data.late.out ? ' warn' : ''}`}><span className="ov-kpi-v">{money(data.late.in - data.late.out)}</span><span className="ov-kpi-l">Atrasados</span><span className="ov-kpi-h">a receber {money(data.late.in)} · a pagar {money(data.late.out)}</span></div>
            <div className="ov-kpi"><span className="ov-kpi-v">{money(data.totals.in)}</span><span className="ov-kpi-l">Vai entrar</span><span className="ov-kpi-h">até o fim do período</span></div>
            <div className="ov-kpi"><span className="ov-kpi-v">{money(data.totals.out)}</span><span className="ov-kpi-l">Vai sair</span><span className="ov-kpi-h">até o fim do período</span></div>
            <div className={`ov-kpi ${data.firstNegative ? 'err' : 'ok'}`}><span className="ov-kpi-v">{money(data.totals.final)}</span><span className="ov-kpi-l">Saldo no fim</span><span className="ov-kpi-h">{data.firstNegative ? `fica negativo em ${data.firstNegative.label}` : 'não fica negativo'}</span></div>
          </div>
          {!data.opening && <div className="alert warn">Informe o saldo em caixa de hoje para o saldo projetado ficar certo (clique em "Saldo em caixa").</div>}
          <div className="panel" style={{ padding: 0 }}>
            <table className="tbl">
              <thead><tr><th>Período</th><th className="num">Entra</th><th className="num">Sai</th><th style={{ width: '28%' }}></th><th className="num">Resultado</th><th className="num">Saldo projetado</th></tr></thead>
              <tbody>
                {(data.late.items.length ? [{ key: 'late', label: 'Atrasados (vencidos)', from: '', to: '', in: data.late.in, out: data.late.out, net: data.late.in - data.late.out, balance: NaN, items: data.late.items } as Row] : []).concat(data.rows).map((r) => (
                  <Fragment key={r.key}>
                    <tr className={r.key === 'late' ? 'muted' : ''}>
                      <td><button className="link" onClick={() => setOpen(open === r.key ? null : r.key)}><strong>{r.label}</strong></button><div className="muted small">{r.items.length} lançamento(s)</div></td>
                      <td className="num" style={{ color: 'var(--ok, #15803d)' }}>{money(r.in)}</td>
                      <td className="num" style={{ color: 'var(--err, #b91c1c)' }}>{money(r.out)}</td>
                      <td>
                        <div style={{ height: 8, borderRadius: 4, background: '#16a34a', width: `${(r.in / max) * 100}%`, minWidth: r.in ? 2 : 0, marginBottom: 3 }} />
                        <div style={{ height: 8, borderRadius: 4, background: '#dc2626', width: `${(r.out / max) * 100}%`, minWidth: r.out ? 2 : 0 }} />
                      </td>
                      <td className="num">{money(r.net)}</td>
                      <td className="num">{Number.isNaN(r.balance) ? <span className="muted small">entra no 1º período</span> : <strong style={{ color: r.balance < 0 ? 'var(--err, #b91c1c)' : undefined }}>{money(r.balance)}</strong>}</td>
                    </tr>
                    {open === r.key && (
                      <tr><td colSpan={6} style={{ background: 'var(--dk-bg-soft, #f8fafc)' }}>
                        <table className="tbl">
                          <tbody>
                            {r.items.map((i) => (
                              <tr key={i.type + i.id}>
                                <td className="small">{day(i.date)}</td>
                                <td>{i.type === 'in' ? '⬆ ' : '⬇ '}{i.description}<div className="muted small">{i.card ? <Link to={`/quadro?cartao=${i.card.id}`}>#{i.card.number} {i.card.title}</Link> : `${i.category ?? ''}${i.who ? ` · ${i.who}` : ''}`}</div></td>
                                <td className="num" style={{ color: i.type === 'in' ? 'var(--ok, #15803d)' : 'var(--err, #b91c1c)' }}>{i.type === 'in' ? '+' : '−'} {money(i.amount)}</td>
                              </tr>
                            ))}
                            {!r.items.length && <tr><td className="muted">Nada previsto.</td></tr>}
                          </tbody>
                        </table>
                      </td></tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">Entradas: pagamentos lançados nos cartões dos projetos (aba Financeiro) e ainda não marcados como recebidos. Saídas: Contas a pagar em aberto (inclui comissões fechadas). Projetos cancelados ficam fora.</p>
        </>
      )}
      {editing && <OpeningModal current={data?.opening?.value ?? null} onClose={() => setEditing(false)} onDone={() => { setEditing(false); reload(); }} />}
    </div>
  );
}

function OpeningModal({ current, onClose, onDone }: { current: number | null; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState(current == null ? '' : String(current).replace('.', ','));
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setErr(null);
    try { await api.put('/fluxo-caixa/saldo', { value: v }); onDone(); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <Modal title="Saldo em caixa hoje" onClose={onClose} actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={!v.trim()} onClick={save}>💾 Salvar</button></>}>
      <ErrorBox error={err} />
      <label className="f">Quanto tem hoje nas contas e no caixa (R$)<input value={v} inputMode="decimal" autoFocus onChange={(e) => setV(e.target.value)} placeholder="0,00" /></label>
      <p className="muted small">Some o saldo de todas as contas do banco e o dinheiro em caixa. Atualize de tempos em tempos para a projeção ficar certa.</p>
    </Modal>
  );
}
