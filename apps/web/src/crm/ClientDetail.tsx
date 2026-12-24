import { ServiceBox } from '../service/CardService';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { fmtDate, fmtMoney, NotifyTarget, WhatsAppNotify } from '../board/common';
import { ClientSearch, Deal, fmtPhone, Meta, NextBadge, STAGE_TONE, toLocalInput, useMeta, waUrl } from './common';
import NewDeal from './NewDeal';
import { ClientChat } from './Chat';
import { LostModal } from './Funnel';

type Interaction = { id: string; type: string; text: string; at: string; userId: string | null; user: { name: string } | null; deal: { id: string; number: number; title: string } | null };
type Client = {
  id: string; number: number; name: string; kind: string; phone: string | null; phone2: string | null; email: string | null; document: string | null;
  city: string | null; address: string | null; source: string | null; sellerId: string | null; seller: { id: string; name: string } | null; tags: string[];
  notes: string | null; birthday: string | null; createdAt: string; deals: Deal[]; interactions: Interaction[]; totalBought: number | null;
  cards: { id: string; number: number; title: string; saleValue: number | null; soldAt: string | null; completedAt: string | null; dinaboxCode: string | null; column: { name: string; done: boolean } }[];
};
const KEYS = ['name', 'kind', 'phone', 'phone2', 'email', 'document', 'city', 'address', 'source', 'sellerId', 'notes'] as const;

/** Ficha do cliente: dados, atendimentos (com etapa, valor e retorno), histórico de contatos e projetos do quadro. */
export default function ClientDetail() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const { can, me } = useAuth();
  const manage = can('crm.manage');
  const meta = useMeta();
  const { data: c, error, reload } = useLoad<Client>(() => api.get(`/crm/clientes/${id}`), [id]);
  const [f, setF] = useState<Record<string, string> | null>(null);
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [newDeal, setNewDeal] = useState(false);
  const [merge, setMerge] = useState(false);
  const [wa, setWa] = useState<{ people: NotifyTarget[]; text: string; cardId: string } | null>(null);
  const sel = sp.get('atendimento');
  const [tab, setTab] = useState('atend');

  useEffect(() => {
    if (c && !dirty) {
      const x: Record<string, string> = {};
      for (const k of KEYS) x[k] = (c as any)[k] ?? '';
      x.phone = fmtPhone(c.phone); x.phone2 = fmtPhone(c.phone2);
      x.tags = c.tags.join(', ');
      setF(x);
    }
  }, [c, dirty]);
  const set = (k: string, v: string) => { setF((x) => ({ ...x!, [k]: v })); setDirty(true); };
  async function act(fn: () => Promise<any>) {
    try { const r = await fn(); setErr(null); await reload(); return r; } catch (e) { setErr((e as Error).message); return null; }
  }
  async function save() {
    const r = await act(() => api.patch(`/crm/clientes/${id}`, { ...f, sellerId: f!.sellerId || null, tags: f!.tags.split(',').map((t) => t.trim()).filter(Boolean) }));
    if (r) setDirty(false);
  }
  const m = meta.data;
  if (!c || !f || !m) return <><ErrorBox error={error ?? meta.error} /><Loading show /></>;
  const open = c.deals.filter((d) => m.openStages.includes(d.stage));
  const closed = c.deals.filter((d) => !m.openStages.includes(d.stage));

  const lateFollow = open.filter((d) => d.nextAt && new Date(d.nextAt) < new Date()).length;
  const tabBtn = (k: string, label: ReactNode) => <button type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>;
  return (
    <div>
      <div className="lot-head">
        <div className="page-head" style={{ marginBottom: 10 }}>
          <div>
            <h1>{c.name} <span className="muted small">cliente nº {c.number}</span></h1>
            <p className="muted">
              {c.kind === 'PJ' ? 'Empresa' : 'Pessoa física'} · desde {fmtDate(c.createdAt)}
              {c.tags.length > 0 && <> · {c.tags.map((t) => <span key={t} className="badge" style={{ marginLeft: 4 }}>{t}</span>)}</>}
            </p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {c.phone && <a className="btn" href={waUrl(c.phone, `Olá ${c.name.split(' ')[0]}, tudo bem? Aqui é ${me?.name.split(' ')[0] ?? ''} da Paracatu Madeiras.`)} target="_blank" rel="noreferrer">WhatsApp</a>}
            <Link className="btn" to="/crm">Funil</Link>
            {manage && can('board.values') && <Link className="btn" to={`/orcamentos?cliente=${c.id}`}>Fazer orçamento</Link>}
            {manage && <button className="primary" onClick={() => setNewDeal(true)}>+ Atendimento</button>}
          </div>
        </div>
        <dl className="cm-facts lot-facts">
          <div><dt>WhatsApp</dt><dd>{c.phone ? fmtPhone(c.phone) : '—'}</dd></div>
          <div><dt>Cidade</dt><dd>{c.city || '—'}</dd></div>
          <div><dt>Vendedor</dt><dd>{c.seller?.name ?? '—'}</dd></div>
          <div><dt>De onde veio</dt><dd>{c.source || '—'}</dd></div>
          <div><dt>Atendimentos abertos</dt><dd>{open.length}</dd></div>
          <div><dt>Projetos</dt><dd>{c.cards.length}</dd></div>
          {c.totalBought ? <div><dt>Já comprou</dt><dd>{fmtMoney(c.totalBought)}</dd></div> : null}
        </dl>
        <nav className="cm-tabs lot-tabs" aria-label="Partes da ficha do cliente">
          {tabBtn('atend', <>Atendimentos <span className="cm-tab-n">{open.length}</span>{lateFollow > 0 && <span className="cm-tab-alert" title="Retorno atrasado">!</span>}</>)}
          {tabBtn('conversa', <>💬 Conversa</>)}
          {tabBtn('contatos', <>Contatos <span className="cm-tab-n">{c.interactions.length}</span></>)}
          {tabBtn('projetos', <>Projetos{can('service.view') ? ' e assistência' : ''} <span className="cm-tab-n">{c.cards.length}</span></>)}
          {tabBtn('dados', <>Dados do cliente{dirty && <span className="cm-tab-alert" title="Alterações não salvas">!</span>}</>)}
        </nav>
      </div>
      <ErrorBox error={err} />
      {wa && <div style={{ marginBottom: 10 }}><WhatsAppNotify people={wa.people} text={wa.text} cardId={wa.cardId} onClose={() => setWa(null)} /></div>}

      {tab === 'atend' && (
        <div className="lot-two">
          <div className="panel">
            <h2 style={{ marginTop: 0 }}>Em aberto</h2>
            {open.length === 0 && <p className="muted small">Nenhum atendimento em aberto.{manage ? ' Use “+ Atendimento” no topo.' : ''}</p>}
            {open.map((d) => <DealBox key={d.id} d={d} meta={m} sel={sel === d.id} manage={manage} values={can('board.values')} canBoard={can('board.manage')} act={act} onWa={setWa} />)}
            {closed.length > 0 && (
              <details>
                <summary className="small">Encerrados ({closed.length})</summary>
                {closed.map((d) => <DealBox key={d.id} d={d} meta={m} sel={sel === d.id} manage={manage} values={can('board.values')} canBoard={can('board.manage')} act={act} onWa={setWa} />)}
              </details>
            )}
          </div>
          <div className="panel">
            <h2 style={{ marginTop: 0 }}>Registrar contato</h2>
            {manage ? <AddContact c={c} meta={m} act={act} /> : <p className="muted small">Sem permissão para registrar contatos.</p>}
            <h2>Últimos contatos</h2>
            <Timeline items={c.interactions.slice(0, 5)} m={m} manage={manage} meId={me?.id} act={act} />
            {c.interactions.length > 5 && <button className="link small" onClick={() => setTab('contatos')}>ver todos os {c.interactions.length} contatos</button>}
          </div>
        </div>
      )}

      {tab === 'conversa' && (
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Conversa no WhatsApp</h2>
          <ClientChat clientId={c.id} />
        </div>
      )}

      {tab === 'contatos' && (
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Histórico de contatos</h2>
          {manage && <AddContact c={c} meta={m} act={act} />}
          <Timeline items={c.interactions} m={m} manage={manage} meId={me?.id} act={act} />
        </div>
      )}

      {tab === 'projetos' && (
        <div className="lot-two">
          <div className="panel">
            <h2 style={{ marginTop: 0 }}>Projetos no quadro</h2>
            {c.cards.length === 0 && <p className="muted small">Nenhum ainda. Use “Virar projeto” no atendimento.</p>}
            <ul className="timeline">
              {c.cards.map((k) => (
                <li key={k.id}>
                  <Link to={`/quadro?cartao=${k.id}`}>#{k.number} {k.title}</Link>
                  <div className="small muted">{k.column.name}{k.soldAt ? ` · vendido ${fmtDate(k.soldAt)}` : ''}{k.saleValue != null ? ` · ${fmtMoney(k.saleValue)}` : ''}</div>
                </li>
              ))}
            </ul>
          </div>
          {can('service.view') && <div className="panel"><ServiceBox clientId={c.id} label={c.name} /></div>}
        </div>
      )}

      {tab === 'dados' && (
        <div className="panel" style={{ maxWidth: 760 }}>
          <fieldset disabled={!manage} style={{ border: 0, padding: 0, margin: 0 }}>
            <label className="f">Nome<input value={f.name} onChange={(e) => set('name', e.target.value)} /></label>
            <div className="form-grid two">
              <label className="f">WhatsApp<input value={f.phone} onChange={(e) => set('phone', e.target.value)} inputMode="tel" /></label>
              <label className="f">Outro telefone<input value={f.phone2} onChange={(e) => set('phone2', e.target.value)} inputMode="tel" /></label>
              <label className="f">Tipo<select value={f.kind} onChange={(e) => set('kind', e.target.value)}><option value="PF">Pessoa física</option><option value="PJ">Empresa</option></select></label>
              <label className="f">{f.kind === 'PJ' ? 'CNPJ' : 'CPF'}<input value={f.document} onChange={(e) => set('document', e.target.value)} /></label>
              <label className="f">E-mail<input value={f.email} onChange={(e) => set('email', e.target.value)} /></label>
              <label className="f">Cidade<input value={f.city} onChange={(e) => set('city', e.target.value)} /></label>
            </div>
            <label className="f">Endereço<input value={f.address} onChange={(e) => set('address', e.target.value)} /></label>
            <div className="form-grid two">
              <label className="f">De onde veio<input list="crm-src3" value={f.source} onChange={(e) => set('source', e.target.value)} /><datalist id="crm-src3">{m.sources.map((s) => <option key={s} value={s} />)}</datalist></label>
              <label className="f">Vendedor<select value={f.sellerId} onChange={(e) => set('sellerId', e.target.value)}><option value="">— ninguém —</option>{m.team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            </div>
            <label className="f">Etiquetas (separe por vírgula)<input value={f.tags} onChange={(e) => set('tags', e.target.value)} placeholder="arquiteto, VIP, obra nova…" /></label>
            <label className="f">Observações<textarea rows={4} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></label>
          </fieldset>
          {manage && (
            <div className="row" style={{ gap: 8, marginTop: 8, alignItems: 'center' }}>
              <button className="primary" disabled={!dirty || !f.name.trim()} onClick={save}>💾 Salvar</button>
              {dirty && <span className="small muted">Alterações não salvas</span>}
              <button className="link small" style={{ marginLeft: 'auto' }} onClick={() => setMerge(true)}>Cliente repetido? Juntar</button>
            </div>
          )}
        </div>
      )}
      {newDeal && <NewDeal meta={m} clientId={c.id} clientName={c.name} onClose={() => setNewDeal(false)} onDone={() => { setNewDeal(false); reload(); }} />}
      {merge && (
        <Modal title={`Juntar "${c.name}" com outro cliente`} onClose={() => setMerge(false)}>
          <p className="small muted">Escolha o cliente que fica. Os atendimentos, contatos e projetos deste passam para ele, e este cadastro é apagado.</p>
          <ClientSearch onPick={async (o) => {
            if (o.id === c.id) return;
            if (!window.confirm(`Juntar "${c.name}" em "${o.name}"?`)) return;
            const r = await act(() => api.post(`/crm/clientes/${c.id}/juntar`, { intoId: o.id }));
            if (r) nav(`/crm/clientes/${o.id}`);
          }} />
        </Modal>
      )}
    </div>
  );
}

function Timeline({ items, m, manage, meId, act }: { items: Interaction[]; m: Meta; manage: boolean; meId?: string; act: (fn: () => Promise<any>) => Promise<any> }) {
  if (items.length === 0) return <p className="muted small">Nenhum contato registrado.</p>;
  return (
    <ul className="timeline">
      {items.map((i) => (
        <li key={i.id}>
          <div className="when">
            {new Date(i.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · {m.interactionTypes[i.type] ?? i.type}
            {i.user ? ` · ${i.user.name}` : ''}{i.deal ? ` · atendimento #${i.deal.number}` : ''}
            {manage && i.type !== 'SISTEMA' && i.userId === meId && <> · <button className="link small" onClick={() => window.confirm('Apagar este contato?') && act(() => api.del(`/crm/contatos/${i.id}`))}>apagar</button></>}
          </div>
          <div className={i.type === 'SISTEMA' ? 'sys' : ''} style={{ whiteSpace: 'pre-wrap' }}>{i.text}</div>
        </li>
      ))}
    </ul>
  );
}

function DealBox({ d, meta, sel, manage, values, canBoard, act, onWa }: {
  d: Deal; meta: Meta; sel: boolean; manage: boolean; values: boolean; canBoard: boolean;
  act: (fn: () => Promise<any>) => Promise<any>; onWa: (w: { people: NotifyTarget[]; text: string; cardId: string }) => void;
}) {
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ title: d.title, value: d.value != null ? d.value.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '', nextAt: toLocalInput(d.nextAt), nextText: d.nextText ?? '', sellerId: d.sellerId ?? '', source: d.source ?? '' });
  const [losing, setLosing] = useState(false);
  const isOpen = meta.openStages.includes(d.stage);
  const patch = (body: object) => act(() => api.patch(`/crm/atendimentos/${d.id}`, body));
  return (
    <div className={`deal-box${sel ? ' sel' : ''}`}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <strong>#{d.number} {d.title}</strong>
        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
          {d.value != null && <span className="tile-value">{fmtMoney(d.value)}</span>}
          {manage ? (
            <select value={d.stage} onChange={(e) => (e.target.value === 'PERDIDO' ? setLosing(true) : patch({ stage: e.target.value }))}>
              {Object.entries(meta.stages).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          ) : <span className={`badge ${STAGE_TONE[d.stage] ?? ''}`}>{meta.stages[d.stage]}</span>}
        </div>
      </div>
      <div className="small muted" style={{ marginTop: 4, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {isOpen && <NextBadge at={d.nextAt} text={d.nextText} />}
        {d.nextText && isOpen && <span>{d.nextText}</span>}
        {d.seller && <span>· {d.seller.name}</span>}
        {d.source && <span>· {d.source}</span>}
        {d.lostReason && <span>· motivo: {d.lostReason}</span>}
        <span>· aberto {fmtDate(d.createdAt)}</span>
      </div>
      <div className="row" style={{ gap: 8, marginTop: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        {d.card ? (
          <Link to={`/quadro?cartao=${d.card.id}`} className="small">🗂 Cartão #{d.card.number} · {d.card.column.name} →</Link>
        ) : manage && canBoard && isOpen ? (
          <button className="small" onClick={async () => {
            if (!window.confirm('Criar o cartão deste atendimento no quadro de projetos (primeira coluna), com o cliente, o vendedor e o valor? Se este projeto já tiver cartão, uso o que existe.')) return;
            const r = await act(() => api.post(`/crm/atendimentos/${d.id}/projeto`, {}));
            if (r?.linked) window.alert(`Este projeto já tinha o cartão #${r.linked} no quadro. O atendimento foi ligado a ele.`);
            if (r?.notify?.length && r.card) onWa({ people: r.notify, text: r.notifyText, cardId: r.card.id });
          }}>Virar projeto no quadro</button>
        ) : null}
        {manage && <button className="link small" onClick={() => setEdit(!edit)}>{edit ? 'fechar' : 'editar / retorno'}</button>}
      </div>
      {edit && (
        <div style={{ marginTop: 8 }}>
          <div className="form-grid two">
            <label className="f">O que o cliente quer<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
            {values && <label className="f">Valor estimado (R$)<input value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} inputMode="decimal" /></label>}
            <label className="f">Próximo retorno<input type="datetime-local" value={f.nextAt} onChange={(e) => setF({ ...f, nextAt: e.target.value })} /></label>
            <label className="f">O que fazer no retorno<input value={f.nextText} onChange={(e) => setF({ ...f, nextText: e.target.value })} /></label>
            <label className="f">Vendedor<select value={f.sellerId} onChange={(e) => setF({ ...f, sellerId: e.target.value })}><option value="">— ninguém —</option>{meta.team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label className="f">De onde veio<input value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></label>
          </div>
          <button className="primary" style={{ marginTop: 6 }} onClick={async () => {
            const r = await patch({ ...f, value: values ? f.value || null : undefined, nextAt: f.nextAt ? new Date(f.nextAt).toISOString() : null, sellerId: f.sellerId || null });
            if (r) setEdit(false);
          }}>Salvar atendimento</button>
        </div>
      )}
      {losing && <LostModal meta={meta} deal={d} onClose={() => setLosing(false)} onSave={(r) => { setLosing(false); patch({ stage: 'PERDIDO', lostReason: r }); }} />}
    </div>
  );
}

function AddContact({ c, meta, act }: { c: Client; meta: Meta; act: (fn: () => Promise<any>) => Promise<any> }) {
  const open = c.deals.filter((d) => meta.openStages.includes(d.stage));
  const [type, setType] = useState('WHATSAPP');
  const [text, setText] = useState('');
  const [dealId, setDealId] = useState(open[0]?.id ?? '');
  const [nextAt, setNextAt] = useState('');
  const [nextText, setNextText] = useState('');
  async function save() {
    const body: any = { type, text, dealId: dealId || null };
    if (dealId && (nextAt || nextText)) { body.nextAt = nextAt ? new Date(nextAt).toISOString() : null; body.nextText = nextText || null; }
    const r = await act(() => api.post(`/crm/clientes/${c.id}/contatos`, body));
    if (r) { setText(''); setNextAt(''); setNextText(''); }
  }
  return (
    <div style={{ marginBottom: 10 }}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
        {Object.entries(meta.interactionTypes).filter(([k]) => k !== 'SISTEMA').map(([k, v]) => (
          <button key={k} className={`small${type === k ? ' primary' : ''}`} onClick={() => setType(k)}>{v}</button>
        ))}
      </div>
      <textarea rows={2} style={{ width: '100%' }} value={text} onChange={(e) => setText(e.target.value)} placeholder="O que foi conversado…" />
      {open.length > 0 && (
        <div className="form-grid" style={{ marginTop: 6 }}>
          <label className="f">Atendimento<select value={dealId} onChange={(e) => setDealId(e.target.value)}><option value="">— nenhum —</option>{open.map((d) => <option key={d.id} value={d.id}>#{d.number} {d.title}</option>)}</select></label>
          {dealId && <label className="f">Próximo retorno<input type="datetime-local" value={nextAt} onChange={(e) => setNextAt(e.target.value)} /></label>}
          {dealId && <label className="f">O que fazer<input value={nextText} onChange={(e) => setNextText(e.target.value)} placeholder="Mandar a proposta" /></label>}
        </div>
      )}
      <button className="primary" style={{ marginTop: 6 }} disabled={!text.trim()} onClick={save}>Registrar contato</button>
    </div>
  );
}
