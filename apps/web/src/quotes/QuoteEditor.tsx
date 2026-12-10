import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { fmtMoney } from '../board/common';
import { useMeta, waUrl } from '../crm/common';
import { QUOTE_STATUS, Quote, QuoteConfig, QuoteItem } from './Quotes';

type Row = QuoteItem & { k: number; price: string; qty: string };
type DinaboxRef = { code: string; title: string; customer: string | null; description: string; reference: { parts: number; hardware: number; total: number }; modules: unknown[] };

const toNum = (s: string) => Number(String(s).trim().replace(/\./g, String(s).includes(',') ? '' : '.').replace(',', '.')) || 0;
const numText = (v: number) => (v ? String(Math.round(v * 100) / 100).replace('.', ',') : '');
const dateBr = (s: string | null) => (s ? new Date(`${s.slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR') : '');
const phoneBr = (p: string | null) => (p ? p.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '');

/** Um orçamento: editar (cliente, ambientes, valores, condições) e a proposta pronta para imprimir/salvar em PDF. */
export default function QuoteEditor() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const manage = can('crm.manage');
  const { data: q, error, loading, setData } = useLoad<Quote>(() => api.get(`/orcamentos/${id}`), [id]);
  const cfg = useLoad<QuoteConfig>(() => api.get('/orcamentos/config'), []);
  const meta = useMeta();
  const [rows, setRows] = useState<Row[]>([]);
  const [f, setF] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [dina, setDina] = useState(false);
  const [decide, setDecide] = useState<boolean | null>(null);

  useEffect(() => {
    if (!q) return;
    setRows(q.items.map((i, k) => ({ ...i, k: k + 1, price: numText(i.unitPrice), qty: String(i.quantity).replace('.', ',') })));
    setF({
      clientName: q.clientName, phone: phoneBr(q.phone), email: q.email ?? '', city: q.city ?? '', address: q.address ?? '', sellerId: q.seller?.id ?? '',
      validUntil: q.validUntil ?? '', deliveryDays: q.deliveryDays ? String(q.deliveryDays) : '', paymentTerms: q.paymentTerms ?? '',
      discount: numText(q.discount), notes: q.notes ?? '', internalNote: q.internalNote ?? '',
    });
    setDirty(false);
  }, [q]);

  if (!q) return <><ErrorBox error={error} /><Loading show={loading} /></>;
  const editable = manage && (q.status === 'RASCUNHO' || q.status === 'ENVIADO');
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setDirty(true); };
  const setRow = (k: number, patch: Partial<Row>) => { setRows((r) => r.map((x) => (x.k === k ? { ...x, ...patch } : x))); setDirty(true); };
  const move = (k: number, d: -1 | 1) => {
    const i = rows.findIndex((x) => x.k === k);
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    const n = [...rows];
    [n[i], n[j]] = [n[j], n[i]];
    setRows(n);
    setDirty(true);
  };
  const addRow = (r?: Partial<Row>) => { setRows([...rows, { k: Math.max(0, ...rows.map((x) => x.k)) + 1, title: '', description: '', quantity: 1, unitPrice: 0, price: '', qty: '1', ...r }]); setDirty(true); };
  // Prévia usa o que está na tela (mesmo antes de salvar).
  const items = rows.map((r) => ({ ...r, quantity: toNum(r.qty) || 0, unitPrice: toNum(r.price), total: Math.round((toNum(r.qty) || 0) * toNum(r.price) * 100) / 100 }));
  const subtotal = items.reduce((a, i) => a + i.total, 0);
  const discount = toNum(f.discount ?? '');
  const total = subtotal - discount;

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const n = await api.patch<Quote>(`/orcamentos/${q!.id}`, {
        ...f, deliveryDays: f.deliveryDays || null, validUntil: f.validUntil || null, sellerId: f.sellerId || null, discount: f.discount || 0,
        items: rows.map((r) => ({ title: r.title, description: r.description, quantity: r.qty || 1, unitPrice: r.price || 0 })),
      });
      setData(n);
      setMsg('Salvo.');
      return n;
    } catch (x) {
      setErr((x as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function act(fn: () => Promise<Quote>, done: string) {
    setErr(null);
    try {
      if (dirty && !(await save())) return;
      setData(await fn());
      setMsg(done);
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  async function whatsapp() {
    if (dirty && !(await save())) return;
    const c = cfg.data?.company;
    const text = [`Olá, ${q!.clientName.split(' ')[0]}! Segue o orçamento nº ${q!.number}${c?.name ? ` da ${c.name}` : ''}:`, '',
      ...items.map((i) => `• ${i.title}: ${fmtMoney(i.total)}`), discount ? `Desconto: ${fmtMoney(discount)}` : '', `*Total: ${fmtMoney(total)}*`,
      f.paymentTerms ? `\nPagamento: ${f.paymentTerms}` : '', f.validUntil ? `Válido até ${dateBr(f.validUntil)}.` : '', '', 'Envio a proposta completa em PDF em seguida.'].filter((l) => l !== '').join('\n');
    const phone = q!.phone;
    if (phone) window.open(waUrl(phone, text), '_blank', 'noopener');
    else {
      await navigator.clipboard?.writeText(text).catch(() => undefined);
      setMsg('O cliente não tem telefone no orçamento: o texto foi copiado.');
    }
  }

  const st = QUOTE_STATUS[q.status];
  return (
    <div className="quote-page">
      <div className="page-head no-print">
        <div>
          <h1>Orçamento nº {q.number} <span className={`badge ${st[1]}`}>{st[0]}</span>{q.expired && <span className="badge warn" style={{ marginLeft: 6 }}>validade vencida</span>}</h1>
          <p className="muted">
            {q.client ? <Link to={`/crm/clientes/${q.client.id}`}>{q.clientName}</Link> : q.clientName}
            {q.card && <> · <Link to={`/quadro?cartao=${q.card.id}`}>projeto #{q.card.number}</Link></>}
            {' · '}feito por {q.createdBy} em {new Date(q.createdAt).toLocaleDateString('pt-BR')}
            {q.decisionNote && <> · {q.decisionNote}</>}
          </p>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Link className="btn" to="/orcamentos">← Orçamentos</Link>
          {editable && <button className="primary" disabled={busy || !dirty} onClick={save}>{busy ? 'Salvando…' : dirty ? 'Salvar' : 'Salvo'}</button>}
          <button onClick={async () => { if (!dirty || (await save())) window.print(); }}>Imprimir / PDF</button>
          <button onClick={whatsapp}>WhatsApp</button>
          {editable && q.status === 'RASCUNHO' && <button onClick={() => act(() => api.post(`/orcamentos/${q.id}/enviar`, {}), 'Marcado como enviado ao cliente.')}>Marcar como enviado</button>}
          {editable && <button className="primary" onClick={() => setDecide(true)}>Cliente aprovou</button>}
          {editable && <button className="danger" onClick={() => setDecide(false)}>Recusou</button>}
          {manage && <button onClick={() => act(async () => { const n = await api.post<Quote>(`/orcamentos/${q.id}/copiar`, {}); nav(`/orcamentos/${n.id}`); return n; }, 'Cópia criada.')}>Fazer cópia</button>}
        </div>
      </div>
      <ErrorBox error={err} />
      {msg && <div className="notice small no-print" style={{ marginBottom: 12 }}>{msg} <button className="link" onClick={() => setMsg(null)}>fechar</button></div>}

      {editable && (
        <div className="panel no-print quote-edit">
          <div className="form-grid">
            <label className="f">Cliente<input value={f.clientName ?? ''} onChange={(e) => set('clientName', e.target.value)} /></label>
            <label className="f">Telefone / WhatsApp<input value={f.phone ?? ''} onChange={(e) => set('phone', e.target.value)} /></label>
            <label className="f">E-mail<input value={f.email ?? ''} onChange={(e) => set('email', e.target.value)} /></label>
            <label className="f">Cidade<input value={f.city ?? ''} onChange={(e) => set('city', e.target.value)} /></label>
            <label className="f">Endereço da obra<input value={f.address ?? ''} onChange={(e) => set('address', e.target.value)} /></label>
            <label className="f">Vendedor
              <select value={f.sellerId ?? ''} onChange={(e) => set('sellerId', e.target.value)}>
                <option value="">—</option>
                {(meta.data?.team ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
          </div>
          <h2>Ambientes e valores</h2>
          <table className="quote-items">
            <thead><tr><th>Ambiente / móvel</th><th style={{ width: 80 }}>Qtd</th><th style={{ width: 140 }}>Valor (R$)</th><th className="num" style={{ width: 120 }}>Total</th><th style={{ width: 90 }}></th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.k}>
                  <td>
                    <input value={r.title} onChange={(e) => setRow(r.k, { title: e.target.value })} placeholder="Ex.: Cozinha" style={{ width: '100%', fontWeight: 600 }} />
                    <textarea value={r.description ?? ''} onChange={(e) => setRow(r.k, { description: e.target.value })} rows={Math.min(8, Math.max(2, (r.description ?? '').split('\n').length))} placeholder="O que vai: módulos, materiais, acabamento, ferragens" style={{ width: '100%', marginTop: 4 }} />
                  </td>
                  <td><input value={r.qty} onChange={(e) => setRow(r.k, { qty: e.target.value })} inputMode="decimal" style={{ width: 64 }} /></td>
                  <td><input value={r.price} onChange={(e) => setRow(r.k, { price: e.target.value })} inputMode="decimal" style={{ width: 120 }} /></td>
                  <td className="num">{fmtMoney(items[i].total)}</td>
                  <td>
                    <button className="link" onClick={() => move(r.k, -1)} aria-label="Subir">↑</button>
                    <button className="link" onClick={() => move(r.k, 1)} aria-label="Descer">↓</button>
                    <button className="link danger-link" onClick={() => { setRows(rows.filter((x) => x.k !== r.k)); setDirty(true); }}>tirar</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row" style={{ gap: 6, marginTop: 8 }}>
            <button onClick={() => addRow()}>+ Ambiente</button>
            <button onClick={() => setDina(true)}>Trazer do Dinabox</button>
          </div>
          <div className="form-grid" style={{ marginTop: 14 }}>
            <label className="f">Desconto (R$)<input value={f.discount ?? ''} onChange={(e) => set('discount', e.target.value)} inputMode="decimal" /></label>
            <label className="f">Válido até<input type="date" value={f.validUntil ?? ''} onChange={(e) => set('validUntil', e.target.value)} /></label>
            <label className="f">Prazo de entrega (dias úteis)<input type="number" min={1} value={f.deliveryDays ?? ''} onChange={(e) => set('deliveryDays', e.target.value)} /></label>
          </div>
          <label className="f" style={{ marginTop: 10 }}>Forma de pagamento<textarea rows={2} value={f.paymentTerms ?? ''} onChange={(e) => set('paymentTerms', e.target.value)} /></label>
          <label className="f" style={{ marginTop: 10 }}>Observações e condições (aparecem na proposta)<textarea rows={3} value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></label>
          <label className="f" style={{ marginTop: 10 }}>Anotação interna (não aparece na proposta)<input value={f.internalNote ?? ''} onChange={(e) => set('internalNote', e.target.value)} /></label>
        </div>
      )}

      <Proposal q={q} f={f} items={items} subtotal={subtotal} discount={discount} total={total} cfg={cfg.data} />

      {dina && <DinaboxPick codes={q.dinaboxCodes} onClose={() => setDina(false)} onAdd={(r, useRef) => {
        setDina(false);
        addRow({ title: r.title, description: r.description, price: useRef ? numText(r.reference.total) : '' });
      }} />}
      {decide !== null && <Decide approved={decide} q={q} total={total} onClose={() => setDecide(null)} onSend={(note, setCardValue) => {
        const approved = decide;
        setDecide(null);
        act(() => api.post(`/orcamentos/${q.id}/decidir`, { approved, note, setCardValue }), approved ? 'Orçamento aprovado.' : 'Orçamento marcado como recusado.');
      }} />}
    </div>
  );
}

/** A proposta em A4: é o que sai na impressão / PDF. */
function Proposal({ q, f, items, subtotal, discount, total, cfg }: {
  q: Quote; f: Record<string, string>; items: (QuoteItem & { total: number })[]; subtotal: number; discount: number; total: number; cfg: QuoteConfig | null;
}) {
  const c = cfg?.company;
  const seller = q.seller;
  return (
    <div className="proposal">
      <header className="prop-head">
        <img src="/logo.png" alt="" className="prop-logo" />
        <div className="prop-company">
          <strong>{c?.name}</strong>
          {[c?.document && `CNPJ ${c.document}`, c?.phone, c?.email, c?.instagram].filter(Boolean).map((x) => <div key={String(x)}>{x}</div>)}
          {(c?.address || c?.city) && <div>{[c?.address, c?.city].filter(Boolean).join(' · ')}</div>}
        </div>
        <div className="prop-num">
          <div className="prop-title">PROPOSTA</div>
          <div>nº {q.number}</div>
          <div>{new Date(q.sentAt ?? q.createdAt).toLocaleDateString('pt-BR')}</div>
        </div>
      </header>
      <section className="prop-client">
        <div><span>Cliente</span><strong>{f.clientName || q.clientName}</strong></div>
        {(f.phone || q.phone) && <div><span>Telefone</span>{f.phone || phoneBr(q.phone)}</div>}
        {(f.city || f.address) && <div><span>Endereço</span>{[f.address, f.city].filter(Boolean).join(' · ')}</div>}
        {seller && <div><span>Vendedor</span>{seller.name}</div>}
      </section>
      <table className="prop-items">
        <thead><tr><th>Ambiente</th><th className="num">Qtd</th><th className="num">Valor</th><th className="num">Total</th></tr></thead>
        <tbody>
          {items.map((i, k) => (
            <tr key={k}>
              <td><strong>{i.title || '—'}</strong>{i.description && <div className="prop-desc">{i.description}</div>}</td>
              <td className="num">{String(i.quantity).replace('.', ',')}</td>
              <td className="num">{fmtMoney(i.unitPrice)}</td>
              <td className="num">{fmtMoney(i.total)}</td>
            </tr>
          ))}
          {!items.length && <tr><td colSpan={4} className="muted">Inclua os ambientes acima.</td></tr>}
        </tbody>
        <tfoot>
          {discount > 0 && <tr><td colSpan={3} className="num">Subtotal</td><td className="num">{fmtMoney(subtotal)}</td></tr>}
          {discount > 0 && <tr><td colSpan={3} className="num">Desconto</td><td className="num">− {fmtMoney(discount)}</td></tr>}
          <tr className="prop-total"><td colSpan={3} className="num">TOTAL</td><td className="num">{fmtMoney(total)}</td></tr>
        </tfoot>
      </table>
      <section className="prop-terms">
        {f.paymentTerms && <div><h4>Forma de pagamento</h4><p>{f.paymentTerms}</p></div>}
        {f.deliveryDays && <div><h4>Prazo de entrega</h4><p>{f.deliveryDays} dias úteis após a aprovação do projeto executivo e da medição final.</p></div>}
        {f.validUntil && <div><h4>Validade</h4><p>Proposta válida até {dateBr(f.validUntil)}.</p></div>}
        {f.notes && <div className="prop-notes"><h4>Observações</h4><p>{f.notes}</p></div>}
      </section>
      <footer className="prop-sign">
        <div><span />Cliente</div>
        <div><span />{c?.name}{seller ? ` · ${seller.name}` : ''}</div>
      </footer>
    </div>
  );
}

function DinaboxPick({ codes, onClose, onAdd }: { codes: string[]; onClose: () => void; onAdd: (r: DinaboxRef, useRef: boolean) => void }) {
  const [code, setCode] = useState(codes[0] ?? '');
  const [r, setR] = useState<DinaboxRef | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function load() {
    setErr(null);
    setR(null);
    try {
      setR(await api.get<DinaboxRef>(`/orcamentos/dinabox/${encodeURIComponent(code.trim())}`));
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  return (
    <Modal title="Trazer do Dinabox" onClose={onClose} wide actions={<>
      <button onClick={onClose}>Cancelar</button>
      {r && r.reference.total > 0 && <button onClick={() => onAdd(r, true)}>Incluir com o valor do Dinabox</button>}
      {r && <button className="primary" onClick={() => onAdd(r, false)}>Incluir sem valor</button>}
    </>}>
      <div className="row" style={{ gap: 6 }}>
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Número do projeto no Dinabox" autoFocus onKeyDown={(e) => e.key === 'Enter' && load()} />
        <button onClick={load} disabled={!code.trim()}>Buscar</button>
      </div>
      <p className="muted small">Usa o projeto como foi buscado por último em Projetos Dinabox. Vira um ambiente com a lista de módulos, materiais e ferragens na descrição.</p>
      <ErrorBox error={err} />
      {r && (
        <>
          <h3 style={{ marginBottom: 4 }}>{r.title}{r.customer && <span className="muted small"> · {r.customer}</span>}</h3>
          <pre className="dina-desc">{r.description}</pre>
          {r.reference.total > 0 && (
            <p className="small">Preço de venda que vem nas tabelas do Dinabox: <strong>{fmtMoney(r.reference.total)}</strong> <span className="muted">(peças {fmtMoney(r.reference.parts)} + ferragens {fmtMoney(r.reference.hardware)}). Use só se as tabelas do Dinabox estiverem com os preços de vocês.</span></p>
          )}
        </>
      )}
    </Modal>
  );
}

function Decide({ approved, q, total, onClose, onSend }: { approved: boolean; q: Quote; total: number; onClose: () => void; onSend: (note: string | null, setCardValue: boolean) => void }) {
  const [note, setNote] = useState('');
  const [card, setCard] = useState(true);
  return (
    <Modal title={approved ? 'Cliente aprovou o orçamento' : 'Cliente recusou'} onClose={onClose}
      actions={<><button onClick={onClose}>Voltar</button><button className={approved ? 'primary' : 'danger'} disabled={!approved && !note.trim()} onClick={() => onSend(note.trim() || null, card)}>{approved ? `Aprovar ${fmtMoney(total)}` : 'Marcar como recusado'}</button></>}>
      <label className="f">{approved ? 'Observação (opcional)' : 'Motivo'}<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} autoFocus placeholder={approved ? 'Ex.: fechou com entrada no PIX' : 'Ex.: achou caro, fechou com outro'} /></label>
      {approved && q.card && (
        <label className="small" style={{ display: 'block', marginTop: 8 }}>
          <input type="checkbox" checked={card} onChange={(e) => setCard(e.target.checked)} /> Pôr {fmtMoney(total)} como valor do contrato no projeto #{q.card.number}{q.card.saleValue ? ` (hoje ${fmtMoney(q.card.saleValue)})` : ''}
        </label>
      )}
      {approved && !q.card && <p className="muted small">Este orçamento não está ligado a um projeto do quadro: o valor fica só aqui{q.deal ? ' e no atendimento do CRM' : ''}.</p>}
    </Modal>
  );
}
