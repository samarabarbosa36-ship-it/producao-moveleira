import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { BigFeedback, type EasyFeedback } from '../easy';
import { beep } from '../production/Scan';
import { PICK_STATUS, day, q, when } from './common';
import './picking.css';

type Ordered = { orderId: string; number: number; status: string; supplier: string; expectedDate: string | null; pending: number; forThis: boolean };
type Item = {
  productId: string; reference: string; code: string; description: string; unit: string; operation: string; location: string | null;
  quantity: number; taken: number; missing: number; separated: number; toSeparate: number; delivered: number; toDeliver: number; ordered: Ordered[];
};
type Delivery = { id: string; number: number; receivedBy: string; note: string | null; by: string; createdAt: string; items: { productId: string; reference: string; description: string; unit: string; quantity: number }[] };
type Detail = {
  id: string; project: { id: string; code: string; name: string; client: string | null }; approvedAt: string | null; approvedBy: string | null; deliveryDate: string | null;
  status: string; need: number; separated: number; delivered: number; missing: number; items: Item[]; deliveries: Delivery[];
  history: { id: string; productId: string; quantity: number; note: string | null; by: string; createdAt: string }[];
};

const num = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'));

/** Separação de um projeto: lista pela prateleira, bipar/marcar, faltas com o que está pedido e entrega com quem recebeu. */
export default function PickingProject() {
  const { id } = useParams();
  const { can } = useAuth();
  const move = can('stock.move');
  const d = useLoad<Detail>(() => api.get(`/separacao/${id}`), [id]);
  const [data, setData] = useState<Detail | null>(null);
  const [code, setCode] = useState('');
  const [fb, setFb] = useState<EasyFeedback | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState<Record<string, string>>({});
  const [ops, setOps] = useState<string>('');
  const [deliver, setDeliver] = useState(false);
  const [print, setPrint] = useState<null | { kind: 'lista' } | { kind: 'entrega'; d: Delivery }>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (d.data) setData(d.data); }, [d.data]);
  useEffect(() => {
    if (!print) return;
    const t = setTimeout(() => { window.print(); setPrint(null); }, 50);
    return () => clearTimeout(t);
  }, [print]);

  const items = useMemo(() => (data?.items ?? []).filter((i) => !ops || i.operation === ops), [data, ops]);
  const operations = useMemo(() => [...new Set((data?.items ?? []).map((i) => i.operation))], [data]);
  if (d.loading && !data) return <Loading show />;
  if (d.error) return <ErrorBox error={d.error} />;
  if (!data) return null;
  const st = PICK_STATUS[data.status] ?? { label: data.status, cls: '' };
  const missing = data.items.filter((i) => i.missing > 0);
  const toDeliver = data.items.filter((i) => i.toDeliver > 0);

  const call = async (fn: () => Promise<Detail>) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fn();
      setData(r);
      return r;
    } catch (x) {
      setErr((x as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const separate = (it: Item, qty: number) => call(() => api.post<Detail>(`/separacao/${id}/separar`, { items: [{ productId: it.productId, quantity: qty }] }))
    .then((r) => { if (r) setAmount((a) => ({ ...a, [it.productId]: '' })); });
  const separateAll = () => {
    const list = items.filter((i) => i.toSeparate > 0).map((i) => ({ productId: i.productId, quantity: i.toSeparate }));
    if (!list.length) return;
    if (!confirm(`Marcar ${list.length} item(ns) como separados (tudo o que saiu do estoque)?`)) return;
    void call(() => api.post<Detail>(`/separacao/${id}/separar`, { items: list }));
  };
  const scan = async () => {
    const c = code.trim();
    if (!c) return;
    setCode('');
    try {
      const r = await api.post<Detail & { scanned: { reference: string; quantity: number; unit: string } }>(`/separacao/${id}/bipar`, { code: c });
      setData(r);
      const it = r.items.find((i) => i.reference === r.scanned.reference);
      setFb({ kind: 'ok', title: `${r.scanned.reference}: +${q(r.scanned.quantity)} ${r.scanned.unit}`, detail: it ? `${q(it.separated)} de ${q(it.taken)} separados${it.location ? ` · prateleira ${it.location}` : ''}` : undefined });
      beep('ok');
    } catch (x) {
      setFb({ kind: 'err', title: (x as Error).message });
      beep('err');
    }
    scanRef.current?.focus();
  };
  const takeMissing = () => call(async () => {
    const r = await api.post<{ changed: boolean }>(`/approvals/${id}/take-missing`, {});
    setFb(r.changed ? { kind: 'ok', title: 'Baixa feita do que chegou: já dá para separar.' } : { kind: 'warn', title: 'Nada novo no estoque para os itens em falta.' });
    return api.get<Detail>(`/separacao/${id}`);
  });

  return (
    <>
      <div className="no-print">
        <div className="spread">
          <div>
            <h1 style={{ marginBottom: 4 }}>{data.project.name} <span className="muted">· {data.project.code}</span></h1>
            <div className="muted">
              {data.project.client && <>Cliente {data.project.client} · </>}aprovado{data.approvedBy && <> por {data.approvedBy}</>}{data.approvedAt && <> em {day(data.approvedAt)}</>} · entrega {day(data.deliveryDate)}
            </div>
          </div>
          <div className="row">
            <Link to="/separacao"><button>← Voltar</button></Link>
            <Link to={`/aprovacoes/${data.id}`}><button>Ver aprovação</button></Link>
            <button onClick={() => setPrint({ kind: 'lista' })}>🖨 Imprimir lista</button>
            {move && <button className="primary" disabled={!toDeliver.length} title={toDeliver.length ? '' : 'Separe os itens antes'} onClick={() => setDeliver(true)}>📦 Entregar</button>}
          </div>
        </div>
        <div className="kpis">
          <div className="kpi"><div className="muted small">Situação</div><span className={`badge ${st.cls}`}>{st.label}</span></div>
          <div className="kpi"><div className="muted small">Separado</div><b>{data.need > 0 ? Math.round((data.separated / data.need) * 100) : 0}%</b></div>
          <div className="kpi"><div className="muted small">Falta separar</div><b>{data.items.filter((i) => i.toSeparate > 0).length}</b> itens</div>
          <div className="kpi"><div className="muted small">Separado, falta entregar</div><b>{toDeliver.length}</b> itens</div>
          <div className="kpi"><div className="muted small">Em falta (compra)</div><b style={{ color: missing.length ? 'var(--err)' : undefined }}>{missing.length}</b></div>
        </div>
        <ErrorBox error={err} />
        {move && (
          <div className="panel pk-scan">
            <label className="f">Bipe o código do produto (ou digite a referência e Enter)
              <input ref={scanRef} autoFocus value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void scan(); }} placeholder="Ex.: PAR40X45" />
            </label>
            {fb && <BigFeedback fb={fb} />}
            <p className="muted small">Cada bipada separa 1 (peças por unidade). Chapas, fitas e itens por metro separam tudo de uma vez.</p>
          </div>
        )}
        <div className="row" style={{ margin: '8px 0' }}>
          {operations.length > 1 && (
            <select value={ops} onChange={(e) => setOps(e.target.value)}>
              <option value="">Todos os grupos</option>
              {operations.map((o) => <option key={o}>{o}</option>)}
            </select>
          )}
          {move && <button disabled={busy || !items.some((i) => i.toSeparate > 0)} onClick={separateAll}>✓ Marcar tudo como separado</button>}
        </div>
        <div className="panel">
          <h2>Lista pela prateleira</h2>
          <div className="table-wrap">
            <table className="pk-table">
              <thead><tr><th>Prateleira</th><th>Referência</th><th>Descrição</th><th className="num">Precisa</th><th>Un.</th><th className="num">Saiu do estoque</th><th className="num">Separado</th><th className="num">Entregue</th>{move && <th>Separar</th>}</tr></thead>
              <tbody>
                {items.map((i) => {
                  const done = i.separated >= i.quantity - 1e-6;
                  return (
                    <tr key={i.productId} className={done ? 'pk-done' : i.missing > 0 ? 'row-missing' : ''}>
                      <td><b className="pk-loc">{i.location ?? '—'}</b></td>
                      <td><b>{i.reference}</b></td>
                      <td>{i.description}{i.missing > 0 && <div className="pk-miss small">Falta {q(i.missing)} {i.unit}{i.ordered.length ? ` · pedido nº ${i.ordered.map((o) => o.number).join(', ')}` : ' · ainda não pedido'}</div>}</td>
                      <td className="num">{q(i.quantity)}</td><td>{i.unit}</td>
                      <td className="num">{q(i.taken)}</td>
                      <td className="num"><b>{q(i.separated)}</b>{done && ' ✓'}</td>
                      <td className="num">{i.delivered ? q(i.delivered) : ''}</td>
                      {move && (
                        <td className="pk-act">
                          {i.toSeparate > 0 && <button className="primary" disabled={busy} onClick={() => separate(i, i.toSeparate)}>✓ {q(i.toSeparate)}</button>}
                          <input inputMode="decimal" placeholder="qtd." value={amount[i.productId] ?? ''} onChange={(e) => setAmount((a) => ({ ...a, [i.productId]: e.target.value }))} />
                          <button disabled={busy || !(num(amount[i.productId] ?? '') > 0)} onClick={() => separate(i, num(amount[i.productId]))}>+</button>
                          <button disabled={busy || !(num(amount[i.productId] ?? '') > 0) || i.separated <= i.delivered} title="Desfazer (voltou para a prateleira)" onClick={() => separate(i, -num(amount[i.productId]))}>↶</button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!data.items.length && <p className="muted">Este projeto não tem itens comprados com cadastro.</p>}
        </div>
        {missing.length > 0 && (
          <div className="panel">
            <div className="spread">
              <h2>Em falta: esperando compra</h2>
              <div className="row">
                {can('purchases.view') && <Link to="/compras?aba=comprar&tipo=projetos"><button>🛒 Abrir Compras</button></Link>}
                {move && <button disabled={busy} onClick={() => void takeMissing()}>Dar baixa do que chegou</button>}
              </div>
            </div>
            <p className="muted small">O que faltou na aprovação já aparece em Compras › O que comprar. Quando o pedido chega ("Chegou material"), a baixa no projeto é feita e o item libera aqui para separar.</p>
            <table>
              <thead><tr><th>Referência</th><th>Descrição</th><th className="num">Falta</th><th>Pedido de compra</th></tr></thead>
              <tbody>
                {missing.map((i) => (
                  <tr key={i.productId}>
                    <td><b>{i.reference}</b></td><td>{i.description}</td><td className="num">{q(i.missing)} {i.unit}</td>
                    <td>
                      {i.ordered.length ? i.ordered.map((o) => (
                        <div key={o.orderId}><Link to={`/compras/${o.orderId}`}>nº {o.number}</Link> · {o.supplier} · {o.status === 'RASCUNHO' ? 'rascunho' : o.status === 'PARCIAL' ? 'chegou parte' : 'pedido'}{o.expectedDate && <> · chega {day(o.expectedDate)}</>} · {q(o.pending)} {i.unit}</div>
                      )) : <span className="pk-miss">Ainda não pedido</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="panel">
          <h2>Entregas</h2>
          {data.deliveries.length ? (
            <table>
              <thead><tr><th>Nº</th><th>Quando</th><th>Quem recebeu</th><th>Itens</th><th>Entregou</th><th /></tr></thead>
              <tbody>
                {data.deliveries.map((x) => (
                  <tr key={x.id}>
                    <td>{x.number}</td><td>{when(x.createdAt)}</td><td><b>{x.receivedBy}</b>{x.note && <div className="muted small">{x.note}</div>}</td>
                    <td>{x.items.length}</td><td>{x.by}</td>
                    <td><button onClick={() => setPrint({ kind: 'entrega', d: x })}>🖨 Comprovante</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="muted">Nada entregue ainda.</p>}
        </div>
        {data.history.length > 0 && (
          <details className="panel">
            <summary>Histórico da separação</summary>
            <table>
              <tbody>
                {data.history.map((h) => {
                  const it = data.items.find((i) => i.productId === h.productId);
                  return <tr key={h.id}><td>{when(h.createdAt)}</td><td>{h.by}</td><td>{it?.reference}</td><td className="num">{h.quantity > 0 ? '+' : ''}{q(h.quantity)} {it?.unit}</td><td className="muted small">{h.note}</td></tr>;
                })}
              </tbody>
            </table>
          </details>
        )}
      </div>

      {print?.kind === 'lista' && <PrintList d={data} items={items} />}
      {print?.kind === 'entrega' && <PrintReceipt d={data} x={print.d} />}
      {deliver && <DeliverModal d={data} onClose={() => setDeliver(false)} onDone={(r, x) => { setData(r); setDeliver(false); if (x && confirm('Entrega registrada. Imprimir o comprovante para assinar?')) setPrint({ kind: 'entrega', d: x }); }} />}
    </>
  );
}

function PrintHead({ d, title }: { d: Detail; title: string }) {
  return (
    <header className="pk-phead">
      <img src="/logo.png" alt="" />
      <div>
        <h1>{title}</h1>
        <div><b>{d.project.code}</b> · {d.project.name}{d.project.client && <> · {d.project.client}</>}</div>
        <div>Entrega {day(d.deliveryDate)} · impresso em {new Date().toLocaleString('pt-BR')}</div>
      </div>
    </header>
  );
}

function PrintList({ d, items }: { d: Detail; items: Item[] }) {
  return (
    <div className="pk-print">
      <PrintHead d={d} title="Separação do almoxarifado" />
      <table>
        <thead><tr><th>✓</th><th>Prateleira</th><th>Referência</th><th>Descrição</th><th className="num">Separar</th><th>Un.</th><th>Obs.</th></tr></thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.productId}>
              <td className="pk-box">{i.toSeparate <= 0 && i.missing <= 0 ? '✓' : ''}</td>
              <td><b>{i.location ?? '—'}</b></td><td><b>{i.reference}</b></td><td>{i.description}</td>
              <td className="num"><b>{q(i.toSeparate)}</b>{i.separated > 0 && <small> (já {q(i.separated)})</small>}</td><td>{i.unit}</td>
              <td>{i.missing > 0 ? `FALTA ${q(i.missing)}` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="pk-sign"><div>Separado por: ______________________</div><div>Data: ___/___/______</div></div>
    </div>
  );
}

function PrintReceipt({ d, x }: { d: Detail; x: Delivery }) {
  return (
    <div className="pk-print">
      <PrintHead d={d} title={`Comprovante de entrega nº ${x.number}`} />
      <p>Entregue em {new Date(x.createdAt).toLocaleString('pt-BR')} por {x.by} a <b>{x.receivedBy}</b>.{x.note && <> Obs.: {x.note}</>}</p>
      <table>
        <thead><tr><th>Referência</th><th>Descrição</th><th className="num">Quantidade</th><th>Un.</th></tr></thead>
        <tbody>{x.items.map((i) => <tr key={i.productId}><td><b>{i.reference}</b></td><td>{i.description}</td><td className="num"><b>{q(i.quantity)}</b></td><td>{i.unit}</td></tr>)}</tbody>
      </table>
      <div className="pk-sign"><div>Recebido por: ______________________<br /><small>{x.receivedBy}</small></div><div>Entregue por: ______________________<br /><small>{x.by}</small></div></div>
    </div>
  );
}

function DeliverModal({ d, onClose, onDone }: { d: Detail; onClose: () => void; onDone: (r: Detail, x: Delivery | null) => void }) {
  const people = useLoad<{ id: string; name: string; functions: string[] }[]>(() => api.get('/separacao/pessoas'), []);
  const ready = d.items.filter((i) => i.toDeliver > 0);
  const [memberId, setMemberId] = useState('');
  const [who, setWho] = useState('');
  const [note, setNote] = useState('');
  const [pick, setPick] = useState<Record<string, string>>(() => Object.fromEntries(ready.map((i) => [i.productId, String(i.toDeliver).replace('.', ',')])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const name = memberId ? people.data?.find((p) => p.id === memberId)?.name ?? '' : who.trim();
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      const items = ready.map((i) => ({ productId: i.productId, quantity: num(pick[i.productId] ?? '0') })).filter((i) => i.quantity > 0);
      const r = await api.post<Detail & { delivery: Delivery }>(`/separacao/${d.id}/entregar`, { receivedBy: name, memberId: memberId || null, note: note.trim() || null, items });
      onDone(r, r.delivery ?? null);
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Entregar o que foi separado" onClose={onClose} wide actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy || !name} onClick={send}>{busy ? 'Salvando…' : '📦 Registrar entrega'}</button></>}>
      <ErrorBox error={err} />
      <div className="row">
        <label className="f">Quem recebeu
          <select value={memberId} onChange={(e) => setMemberId(e.target.value)}>
            <option value="">Outra pessoa (escrever)</option>
            {(people.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        {!memberId && <label className="f">Nome<input value={who} onChange={(e) => setWho(e.target.value)} placeholder="Nome de quem recebeu" autoFocus /></label>}
      </div>
      <label className="f">Observação<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: caixa 1, foi na van" /></label>
      <table style={{ marginTop: 8 }}>
        <thead><tr><th>Referência</th><th>Descrição</th><th className="num">Separado</th><th>Entregar</th></tr></thead>
        <tbody>
          {ready.map((i) => (
            <tr key={i.productId}>
              <td><b>{i.reference}</b></td><td>{i.description}</td><td className="num">{q(i.toDeliver)} {i.unit}</td>
              <td><input inputMode="decimal" style={{ width: 90 }} value={pick[i.productId] ?? ''} onChange={(e) => setPick((p) => ({ ...p, [i.productId]: e.target.value }))} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
