import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad, usePhone } from '../hooks';
import { ProjectSteps } from '../projects/Progress';
import { ClientSearch } from '../crm/common';
import { CardAgenda } from '../agenda/CardAgenda';
import { Timeline, TimelineBar, TimelineDetails } from './Timeline';
import { DeleteCardButton } from './DeleteCard';
import { DuplicateBanner } from './MergeCards';
import StageApprove from './StageApprove';
import { QueueConcludeModal, QueueReviewButtons } from './QueueReview';
import { ServiceBox } from '../service/CardService';
import { CardPortal } from './CardPortal';
import { DinaboxPreview } from './DinaboxPreview';
import { CANCEL_PENDING, FinanceBox, FinanceData, FinanceMissing } from './Finance';
import { CancelledBanner, CancelProjectButton, CancelRequestBanner } from '../projects/CancelProject';
import { ErrorBox, Loading } from '../ui';
import { Avatar, BoardData, DueBadge, fmtDate, LabelChip, NotifyTarget, Person, PersonSelect, Priority, PRIORITY_LABEL, moveAllowed, stageNeedsApproval, WhatsAppNotify } from './common';

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
type Tab = 'dados' | 'financeiro' | 'producao' | 'checklists' | 'conversa';
type Item = { id: string; text: string; done: boolean };
type Approval = {
  id?: string; status: 'PENDENTE' | 'APROVADO' | 'RECUSADO' | 'ESTORNADO' | null; requestedAt?: string; decidedAt?: string | null;
  decisionNote?: string | null; price?: number | null; deliveryDate?: string | null;
  decidedBy?: { name: string } | null; requestedBy?: { name: string } | null; canSend: boolean;
};
const APPROVAL_LABEL = { PENDENTE: ['Aguardando os chefes', 'warn'], APROVADO: ['Aprovado', 'ok'], RECUSADO: ['Recusado', 'err'], ESTORNADO: ['Aprovação desfeita', ''] } as const;

function ApprovalBox({ c, manage, dirty, act }: { c: Full; manage: boolean; dirty: boolean; act: (fn: () => Promise<unknown>) => void }) {
  const a = c.approval;
  if (!a) return null;
  const [label, tone] = a.status ? APPROVAL_LABEL[a.status] : ['Ainda não enviado', ''];
  const canSend = manage && a.canSend && a.status !== 'PENDENTE' && a.status !== 'APROVADO';
  return (
    <section>
      <h3>Aprovação dos chefes</h3>
      <p className="small" style={{ margin: '0 0 6px' }}>
        <span className={`badge ${tone}`}>{label}</span>
        {a.status && a.requestedAt && <span className="muted"> · enviado {fmtDate(a.requestedAt)}{a.requestedBy ? ` por ${a.requestedBy.name}` : ''}</span>}
        {a.decidedAt && <span className="muted"> · {a.status === 'RECUSADO' ? 'recusado' : 'decidido'} {fmtDate(a.decidedAt)}{a.decidedBy ? ` por ${a.decidedBy.name}` : ''}</span>}
      </p>
      {a.decisionNote && <p className="small" style={{ margin: '0 0 6px' }}>“{a.decisionNote}”</p>}
      {!a.canSend && <p className="muted small">Busque o projeto no Dinabox (Projetos Dinabox) para poder mandar para aprovação.</p>}
      {canSend && (
        <button className="primary" disabled={dirty} title={dirty ? 'Salve o cartão antes' : 'Vai com o valor e a data de entrega do cartão'}
          onClick={() => window.confirm('Mandar este projeto para a aprovação dos chefes, com o valor e a entrega do cartão?') && act(() => api.post(`/board/cards/${c.id}/aprovacao`, {}))}>
          {a.status === 'RECUSADO' || a.status === 'ESTORNADO' ? 'Mandar de novo para aprovação' : 'Enviar para aprovação'}
        </button>
      )}
      {a.id && <div><Link to={`/aprovacoes/${a.id}`} className="small">Ver a aprovação (estoque, falta) →</Link></div>}
    </section>
  );
}

type Full = {
  id: string; number: number; columnId: string; title: string; clientName: string | null; phone: string | null; city: string | null;
  environments: string[]; sellerId: string | null; designerId: string | null; memberIds: string[]; materials: string | null;
  cancelledAt: string | null; cancelReason: string | null;
  handles: string | null; hardware: string | null; description: string | null; dinaboxCode: string | null; saleValue: number | null; budgetValue?: number | null;
  paymentTerms: string | null; paidValue: number | null; soldAt: string | null; dueDate: string | null; priority: Priority; labels: string[]; archived: boolean; trelloUrl: string | null;
  createdAt: string; completedAt: string | null; projectId: string | null;
  financeMissing: string[] | null; finance: FinanceData | null;
  client: { id: string; number: number; name: string } | null; deal: { id: string; number: number; stage: string } | null;
  approval: Approval | null;
  column: { id: string; name: string; done: boolean; queue: boolean };
  sourceCardId: string | null; queueDoneAt: string | null; queueSubmittedAt: string | null; queueSubmittedBy: string | null;
  stageApprovedColumnId: string | null; stageApprovedAt: string | null; stageApprovedBy: string | null;
  sourceCard: { id: string; number: number; title: string; column: { name: string } } | null;
  queueCopies: { id: string; number: number; queueDoneAt: string | null; archived: boolean; column: { id: string; name: string } }[];
  checklists: { id: string; name: string; items: Item[] }[];
  comments: { id: string; type: string; text: string; createdAt: string; authorName: string | null; user: { id: string; name: string } | null }[];
  attachments: { id: string; fileName: string; mimeType: string | null; sizeBytes: number | null; url: string | null; createdAt: string; createdBy: { name: string } | null }[];
  production: any;
  timeline: Timeline | null; modules: number | null; quote: { id: string; number: number; status: string } | null;
};

const FORM_KEYS = ['title', 'clientName', 'phone', 'city', 'sellerId', 'designerId', 'materials', 'handles', 'hardware', 'description', 'dinaboxCode', 'paymentTerms', 'priority'] as const;

function toForm(c: Full) {
  const f: Record<string, any> = {};
  for (const k of FORM_KEYS) f[k] = (c as any)[k] ?? '';
  f.environments = c.environments.join(', ');
  f.dueDate = c.dueDate ? c.dueDate.slice(0, 10) : '';
  const money = (v: number | null) => (v != null ? v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
  f.saleValue = money(c.saleValue);
  f.budgetValue = money(c.budgetValue ?? null);
  f.soldAt = c.soldAt ? c.soldAt.slice(0, 10) : '';
  f.labels = c.labels;
  f.memberIds = c.memberIds;
  return f;
}

/** Cartão do projeto: dados da venda e do projeto, produção, checklists, anexos e conversa. */
export default function CardModal({ id, board, onClose, onChanged, onOpen }: { id: string; board: BoardData; onClose: () => void; onChanged: () => void; onOpen?: (id: string) => void }) {
  const { can, me } = useAuth();
  const manage = can('board.manage');
  const phone = usePhone();
  const [concluding, setConcluding] = useState(false);
  const { data: c, setData, error, reload } = useLoad<Full>(() => api.get(`/board/cards/${id}`), [id]);
  const [f, setF] = useState<Record<string, any> | null>(null);
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [tab, setTab] = useState<Tab>('dados');
  const [wa, setWa] = useState<{ people: NotifyTarget[]; text: string } | null>(null);
  const showWa = (r: any) => { if (r?.notify?.length) setWa({ people: r.notify, text: r.notifyText }); };
  const dbx = useLoad<{ id: string; code: string; name: string; client: string | null }[]>(() => api.get('/board/projetos-dinabox'), []);
  // Abriu o cartão: os avisos dele contam como lidos.
  useEffect(() => {
    api.post('/board/avisos/lidos', { cardId: id }).then(() => window.dispatchEvent(new Event('pm-board-read'))).catch(() => undefined);
  }, [id]);
  useEffect(() => {
    if (c && !dirty) setF(toForm(c));
  }, [c, dirty]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const set = (k: string, v: any) => {
    setF((x) => ({ ...x!, [k]: v }));
    setDirty(true);
    setSaved(false);
  };
  function close() {
    if (dirty && !window.confirm('Há alterações não salvas no cartão. Sair mesmo assim?')) return;
    onClose();
  }
  async function save() {
    if (!f) return;
    try {
      const body: Record<string, any> = { ...f, environments: String(f.environments).split(/[,;]/).map((s) => s.trim()).filter(Boolean) };
      for (const k of ['sellerId', 'designerId', 'dueDate']) body[k] = body[k] || null;
      if (!board.canValues) {
        delete body.saleValue;
        delete body.paymentTerms;
        delete body.soldAt;
      }
      const next = await api.patch<Full & { notify?: NotifyTarget[]; notifyText?: string }>(`/board/cards/${id}`, body);
      setDirty(false);
      setData(next);
      showWa(next);
      setErr(null);
      setSaved(true);
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  async function act(fn: () => Promise<unknown>) {
    try {
      showWa(await fn());
      setErr(null);
      await reload();
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const team = board.team.filter((p) => p.active);
  const qcol = c ? board.columns.find((col) => col.id === c.columnId) : undefined;
  const checkDone = c ? c.checklists.reduce((n, cl) => n + cl.items.filter((i) => i.done).length, 0) : 0;
  const checkAll = c ? c.checklists.reduce((n, cl) => n + cl.items.length, 0) : 0;
  const showFin = !!c && board.canValues && !c.sourceCardId;
  const tabs: [Tab, string, React.ReactNode][] = c ? [
    ['dados', 'Dados do projeto', null],
    ...(showFin ? [['financeiro', 'Financeiro', c.financeMissing && !c.cancelledAt ? <span className="cm-tab-alert" title="Faltam informações financeiras">!</span> : null] as [Tab, string, React.ReactNode]] : []),
    ['producao', 'Produção e entrega', null],
    ['checklists', 'Checklists', checkAll ? <span className="cm-tab-n">{checkDone}/{checkAll}</span> : null],
    ['conversa', 'Conversa e arquivos', <span className="cm-tab-n">{c.comments.length + c.attachments.length}</span>],
  ] : [];
  const people = new Map(board.team.map((p) => [p.id, p]));

  const danger = c && (
    <>
      {manage && !c.cancelledAt && !c.sourceCardId && !c.labels.includes(CANCEL_PENDING) && <CancelProjectButton cardId={c.id} className="danger-solid" onDone={() => { reload(); onChanged?.(); }} />}
      {manage && <DeleteCardButton cardId={c.id} onDone={() => { onChanged(); onClose(); }} />}
    </>
  );

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal card-modal" role="dialog" aria-label="Cartão do projeto">
        {!c || !f ? (
          <><ErrorBox error={error} /><Loading show={!error} /></>
        ) : (
          <>
            {phone && (
              <div className="cm-bar">
                <button type="button" className="cm-bar-x" onClick={close} aria-label="Fechar">✕</button>
                <div><b>{f.title || 'Sem título'}</b><span>#{c.number} · {c.column.name}</span></div>
                {manage && <button type="button" className="primary" disabled={!dirty} onClick={save}>{saved && !dirty ? 'Salvo ✓' : 'Salvar'}</button>}
              </div>
            )}
            <div className="cm-head">
              <div className="cm-title">
                <span className="muted small">#{c.number} · em <strong>{c.column.name}</strong>{c.completedAt && ` · concluído em ${fmtDate(c.completedAt)}`}</span>
                {!phone && <input className="cm-title-input" value={f.title} disabled={!manage} onChange={(e) => set('title', e.target.value)} />}
                <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                  <DueBadge due={c.dueDate} done={c.column.done} />
                  {c.priority !== 'NORMAL' && <span className={`badge ${c.priority === 'URGENTE' ? 'err' : c.priority === 'ALTA' ? 'warn' : ''}`}>Prioridade {PRIORITY_LABEL[c.priority].toLowerCase()}</span>}
                  {c.labels.map((l) => <LabelChip key={l} name={l} />)}
                  {c.archived && <span className="badge warn">Arquivado</span>}
                </div>
                {c.sourceCard && (
                  <div className="queue-banner">
                    <span>
                      Cartão da fila <b>{c.column.name}</b>{c.queueDoneAt ? <> · <b>pronto em {fmtDate(c.queueDoneAt)}</b></> : ' · fica aqui até ficar pronto'}.
                      {' '}O projeto (#{c.sourceCard.number}) está em <b>{c.sourceCard.column.name}</b>.
                    </span>
                    {onOpen ? <button className="link" onClick={() => onOpen(c.sourceCard!.id)}>Abrir o cartão do projeto →</button> : <Link to={`/quadro?cartao=${c.sourceCard.id}`}>Abrir o cartão do projeto →</Link>}
                  </div>
                )}
                {manage && !c.sourceCardId && !c.cancelledAt && !c.archived && !c.column.done && <DuplicateBanner cardId={c.id} number={c.number} dirty={dirty} onDone={() => { reload(); onChanged(); }} />}
                {c.cancelledAt && <CancelledBanner reason={c.cancelReason} cardId={c.id} onChanged={() => { reload(); onChanged?.(); }} />}
                {!c.cancelledAt && !c.sourceCardId && c.labels.includes(CANCEL_PENDING) && <CancelRequestBanner cardId={c.id} onChanged={() => { reload(); onChanged?.(); }} />}
                {c.financeMissing && board.canValues && !c.cancelledAt && <FinanceMissing why={c.financeMissing} />}
                <dl className="cm-facts">
                  <div><dt>Etapa</dt><dd>{c.column.name}</dd></div>
                  <div><dt>Cliente</dt><dd>{c.clientName || '—'}</dd></div>
                  <div><dt>Vendedor</dt><dd>{(c.sellerId && people.get(c.sellerId)?.name) || '—'}</dd></div>
                  <div><dt>Projetista</dt><dd>{(c.designerId && people.get(c.designerId)?.name) || '—'}</dd></div>
                  <div><dt>Entrega</dt><dd>{c.dueDate ? fmtDate(c.dueDate) : '—'}</dd></div>
                  {c.budgetValue != null && <div><dt>Quer investir</dt><dd>{brl(c.budgetValue)}</dd></div>}
                  {showFin && <div><dt>Contrato</dt><dd>{c.saleValue != null ? brl(c.saleValue) : '—'}</dd></div>}
                  {showFin && <div><dt>Recebido</dt><dd>{c.finance ? brl(c.finance.received) : '—'}</dd></div>}
                  {can('results.view') && (c.saleValue ?? 0) > 0 && <div><dt>Margem</dt><dd><Link to={`/resultados?cartao=${c.id}`}>ver custo real ›</Link></dd></div>}
                  {c.dinaboxCode && <div><dt>Dinabox</dt><dd>{c.dinaboxCode}</dd></div>}
                </dl>
              </div>
              <div className="row" style={{ alignItems: 'center' }}>
                {c.sourceCardId && qcol?.reviewerIds?.length ? (
                  c.queueDoneAt
                    ? manage && <button onClick={() => act(() => api.post(`/board/cards/${id}/pronto`, { done: false }))} title="Volta para a fila (não estava pronto)">Voltar para a fila</button>
                    : <QueueReviewButtons c={c} column={qcol} team={board.team} manage={manage} onConclude={() => setConcluding(true)} onChanged={(r) => { showWa(r); reload(); onChanged(); }}
                        canReview={me?.role === 'ADMIN' || (!!board.meMemberId && qcol.reviewerIds.includes(board.meMemberId))} />
                ) : manage && c.sourceCardId && (
                  c.queueDoneAt
                    ? <button onClick={() => act(() => api.post(`/board/cards/${id}/pronto`, { done: false }))} title="Volta para a fila (não estava pronto)">Voltar para a fila</button>
                    : <button className="ok-solid" onClick={() => act(() => api.post(`/board/cards/${id}/pronto`, { done: true }))}>✓ Marcar como pronto</button>
                )}
                {manage && !c.sourceCardId && !c.cancelledAt && stageNeedsApproval(board, c.columnId) && (
                  <StageApprove c={c} board={board} onApproved={(next) => { setData(next as Full); onChanged(); }} onMove={(columnId) => act(() => api.post(`/board/cards/${id}/move`, { columnId }))} />
                )}
                {manage && !c.sourceCardId && !qcol?.queue && (
                  <select value={c.columnId} onChange={(e) => act(() => api.post(`/board/cards/${id}/move`, { columnId: e.target.value }))} title={board.approveRule ? 'Mover para a etapa (só para frente, depois de aprovar)' : 'Mover para a etapa'}>
                    {board.columns.filter((col) => (!col.queue || col.id === c.columnId) && moveAllowed(board, c, col.id)).map((col) => { const own = col.ownerIds.map((o) => people.get(o)?.name.split(' ')[0]).filter(Boolean); return <option key={col.id} value={col.id}>{col.name}{own.length ? ` (${own.join(', ')})` : ''}</option>; })}
                  </select>
                )}
                {manage && !phone && <button className="primary" disabled={!dirty} onClick={save}>{saved && !dirty ? 'Salvo ✓' : 'Salvar'}</button>}
                {!phone && danger}
                {!phone && <button className="cm-close" onClick={close} aria-label="Fechar">✕</button>}
              </div>
            </div>
            {c.timeline && !c.cancelledAt && (
              <div className="cm-timeline">
                <TimelineBar tl={c.timeline} />
                <TimelineDetails c={c} canValues={board.canValues} onChanged={() => { reload(); onChanged(); }} />
              </div>
            )}
            <ErrorBox error={err} />
            {concluding && qcol && <QueueConcludeModal card={c} column={qcol} team={board.team} onClose={() => setConcluding(false)} onDone={() => { setConcluding(false); reload(); onChanged(); }} />}
            {wa && <div style={{ padding: '10px 20px 0' }}><WhatsAppNotify people={wa.people} text={wa.text} cardId={id} onClose={() => setWa(null)} /></div>}
            <nav className="cm-tabs" aria-label="Partes do cartão">
              {tabs.map(([k, label, extra]) => (
                <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)} aria-current={tab === k ? 'page' : undefined}>{label}{extra}</button>
              ))}
            </nav>
            {tab === 'dados' && (
              <div className="cm-body">
                <div className="cm-main">
                  <fieldset disabled={!manage} className="cm-fields">
                  <h3>Cliente e projeto</h3>
                  {phone && <label className="f">Nome do projeto<input value={f.title} onChange={(e) => set('title', e.target.value)} /></label>}
                  {can('crm.view') && <CrmLink c={c} manage={can('crm.manage') && manage} reload={reload} />}
                  <div className="form-grid">
                    <label className="f">Cliente<input value={f.clientName} onChange={(e) => set('clientName', e.target.value)} /></label>
                    <label className="f">Telefone<input value={f.phone} onChange={(e) => set('phone', e.target.value)} placeholder="(34) 9…" /></label>
                    <label className="f">Cidade<input value={f.city} onChange={(e) => set('city', e.target.value)} /></label>
                    <label className="f">Ambientes<input value={f.environments} onChange={(e) => set('environments', e.target.value)} placeholder="Cozinha, Suíte, Closet" /></label>
                    <label className="f">Vendedor<PersonSelect value={f.sellerId} onChange={(v) => set('sellerId', v)} team={board.team} fn="VENDEDOR" fnLabel="Vendedores" /></label>
                    <label className="f">Projetista<PersonSelect value={f.designerId} onChange={(v) => set('designerId', v)} team={board.team} fn="PROJETISTA" fnLabel="Projetistas" /></label>
                    <label className="f">Entrega<input type="date" value={f.dueDate} onChange={(e) => set('dueDate', e.target.value)} /></label>
                    <label className="f">Prioridade
                      <select value={f.priority} onChange={(e) => set('priority', e.target.value)}>
                        {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
                      </select>
                    </label>
                    <label className="f">Projeto no Dinabox
                      <input list="dbx-projects" value={f.dinaboxCode} onChange={(e) => set('dinaboxCode', e.target.value.split(' ')[0])} placeholder="nº do Dinabox ou escolha" />
                      <datalist id="dbx-projects">{(dbx.data ?? []).map((p) => <option key={p.id} value={p.code}>{[p.client, p.name].filter(Boolean).join(' - ')}</option>)}</datalist>
                    </label>
                  </div>
                  <PeoplePicker ids={f.memberIds} team={team} people={people} onChange={(v) => set('memberIds', v)} />

                  <h3>Especificação</h3>
                  <div className="form-grid two">
                    <label className="f">Quanto o cliente quer investir (R$)<input value={f.budgetValue} onChange={(e) => set('budgetValue', e.target.value)} placeholder="0,00" inputMode="decimal" /></label>
                    <label className="f">Material e cores<textarea rows={3} value={f.materials} onChange={(e) => set('materials', e.target.value)} placeholder="MDF Branco TX 18 mm, Freijó com manteiga de cacau…" /></label>
                    <label className="f">Puxadores<textarea rows={3} value={f.handles} onChange={(e) => set('handles', e.target.value)} placeholder="Cava 45°, perfil Gola preto, puxador ponto…" /></label>
                    <label className="f">Ferragens e acessórios<textarea rows={3} value={f.hardware} onChange={(e) => set('hardware', e.target.value)} placeholder="Corrediça telescópica, dobradiça com amortecedor, LED…" /></label>
                    <label className="f">Etiquetas<LabelsEditor labels={f.labels} all={board.labels} onChange={(v) => set('labels', v)} /></label>
                  </div>

                  <h3>Detalhes e observações</h3>
                  <textarea className="cm-desc" rows={5} value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="Particularidades do projeto, medidas, combinados com o cliente…" />
                  </fieldset>
                </div>
                <aside className="cm-side">
                  {!c.sourceCardId && <ApprovalBox c={c} manage={manage} dirty={dirty} act={act} />}
                <section>
                  <h3>Produção</h3>
                  {c.production ? (
                    <div className="cm-prod-mini">
                      <div>Etapa atual: <b>{c.production.current}</b></div>
                      <div className="overall"><div style={{ width: `${c.production.overall}%` }} /><span>{c.production.overall}%</span></div>
                      {c.production.openDamages > 0 && <span className="badge err">{c.production.openDamages} avaria(s) aberta(s)</span>}
                    </div>
                  ) : <p className="muted small">{c.dinaboxCode ? `O projeto ${c.dinaboxCode} ainda não foi buscado do Dinabox no sistema.` : 'Preencha o nº do Dinabox para acompanhar o corte, a montagem e a entrega.'}</p>}
                  <button type="button" className="link" onClick={() => setTab('producao')}>Ver produção e entrega →</button>
                </section>
                </aside>
              </div>
            )}
            {tab === 'financeiro' && (
              <div className="cm-body one">
                <fieldset disabled={!manage} className="cm-fields">
                      <h3>Contrato <span className="muted small">(só chefes e vendedores veem)</span></h3>
                      <div className="form-grid two">
                        <label className="f">Valor do contrato (R$)<input value={f.saleValue} onChange={(e) => set('saleValue', e.target.value)} placeholder="0,00" inputMode="decimal" /></label>
                        <label className="f">Data da venda<input type="date" value={f.soldAt} onChange={(e) => set('soldAt', e.target.value)} title="Preenchida sozinha quando o cartão entra na coluna de venda fechada" /></label>
                        <label className="f span2">Forma de pagamento<textarea rows={2} value={f.paymentTerms} onChange={(e) => set('paymentTerms', e.target.value)} placeholder="Entrada + 5x no boleto…" /></label>
                      </div>
                      {can('crm.manage') && <p className="small" style={{ margin: '6px 0 0' }}><Link to={`/orcamentos?cartao=${c.id}`}>Fazer orçamento para o cliente deste projeto</Link></p>}
                      <h4 className="fin-title">Pagamentos</h4>
                      {c.finance && <FinanceBox cardId={c.id} data={c.finance} saleValue={c.saleValue} manage={manage} onChanged={(d) => { setData({ ...c, finance: d }); reload(); onChanged(); }} />}
                </fieldset>
              </div>
            )}
            {tab === 'producao' && (
              <div className="cm-body">
                <div className="cm-main">
                  {c.dinaboxCode ? <DinaboxPreview cardId={c.id} code={c.dinaboxCode} /> : <p className="muted">Preencha o nº do Dinabox em "Dados do projeto" para ver aqui os módulos e materiais.</p>}
                  {can('agenda.view') && !c.sourceCardId && <CardAgenda key={c.cancelledAt ?? 'ativo'} card={c} reloadCard={reload} />}
                  {can('service.view') && !c.sourceCardId && <ServiceBox cardId={c.id} label={`#${c.number} ${c.title}`} />}
                  {!c.sourceCardId && <CardPortal cardId={c.id} />}
                </div>
                <aside className="cm-side">
                  {!c.sourceCardId && <ApprovalBox c={c} manage={manage} dirty={dirty} act={act} />}
                  {!c.sourceCardId && <QueuesBox c={c} board={board} manage={manage} act={act} onOpen={onOpen} />}
                <section>
                  <h3>Produção</h3>
                  {c.production ? (
                    <>
                      <ProjectSteps p={c.production} />
                      <Link to={`/projetos/${c.production.project.id}`} className="small">Abrir o projeto na produção →</Link>
                    </>
                  ) : (
                    <p className="muted small">{c.dinaboxCode ? `O projeto ${c.dinaboxCode} ainda não foi buscado do Dinabox no sistema.` : 'Preencha o nº do Dinabox para acompanhar aqui o corte, a montagem e a entrega.'}</p>
                  )}
                </section>
                </aside>
              </div>
            )}
            {tab === 'checklists' && (
              <div className="cm-body one">
                <Checklists c={c} manage={manage} act={act} />
                {!c.checklists.length && <p className="muted">Este projeto não tem checklist.</p>}
              </div>
            )}
            {tab === 'conversa' && (
              <div className="cm-body">
                <div className="cm-main"><Comments c={c} act={act} /></div>
                <aside className="cm-side">
                  <Attachments c={c} manage={manage} act={act} />
                <section className="small muted">
                  Criado em {fmtDate(c.createdAt)}{c.trelloUrl && <> · <a href={c.trelloUrl} target="_blank" rel="noreferrer">ver no Trello</a></>}
                  {manage && (
                    <div style={{ marginTop: 8 }}>
                      <button className="link" onClick={() => act(() => api.patch(`/board/cards/${id}`, { archived: !c.archived }))}>{c.archived ? 'Restaurar cartão' : 'Arquivar cartão'}</button>
                    </div>
                  )}
                </section>
                </aside>
              </div>
            )}
            {phone && tab === 'dados' && <div className="cm-danger">{danger}</div>}
          </>
        )}
      </div>
    </div>
  );
}

function PeoplePicker({ ids, team, people, onChange }: { ids: string[]; team: Person[]; people: Map<string, Person>; onChange: (v: string[]) => void }) {
  return (
    <div className="cm-people">
      <span className="muted small">Outras pessoas no cartão:</span>
      {ids.map((pid) => {
        const p = people.get(pid);
        return p ? <span key={pid} className="person-chip"><Avatar name={p.name} size={18} />{p.name}<button type="button" className="lbl-x" onClick={() => onChange(ids.filter((x) => x !== pid))} aria-label={`Tirar ${p.name}`}>×</button></span> : null;
      })}
      <select value="" onChange={(e) => e.target.value && onChange([...ids, e.target.value])} style={{ width: 'auto' }}>
        <option value="">+ pessoa</option>
        {team.filter((p) => !ids.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </div>
  );
}

function LabelsEditor({ labels, all, onChange }: { labels: string[]; all: string[]; onChange: (v: string[]) => void }) {
  const [t, setT] = useState('');
  const add = () => {
    const v = t.trim();
    if (v && !labels.includes(v)) onChange([...labels, v]);
    setT('');
  };
  return (
    <div className="labels-edit">
      {labels.map((l) => <LabelChip key={l} name={l} onRemove={() => onChange(labels.filter((x) => x !== l))} />)}
      <input list="board-labels" value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} onBlur={add} placeholder="+ etiqueta" style={{ width: 140 }} />
      <datalist id="board-labels">{all.filter((l) => !labels.includes(l)).map((l) => <option key={l} value={l} />)}</datalist>
    </div>
  );
}

function Checklists({ c, manage, act }: { c: Full; manage: boolean; act: (fn: () => Promise<unknown>) => void }) {
  const [newItem, setNewItem] = useState<Record<string, string>>({});
  return (
    <div className="cm-checklists">
      {c.checklists.map((cl) => {
        const done = cl.items.filter((i) => i.done).length;
        return (
          <section key={cl.id} className="checklist">
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0 }}>{cl.name} <span className="muted small">{done}/{cl.items.length}</span></h3>
              {manage && <button className="link small" onClick={() => window.confirm(`Apagar o checklist "${cl.name}"?`) && act(() => api.del(`/board/checklists/${cl.id}`))}>apagar</button>}
            </div>
            <div className="progress-bar"><span style={{ width: `${cl.items.length ? (done / cl.items.length) * 100 : 0}%` }} /></div>
            {cl.items.map((it) => (
              <label key={it.id} className={`check-item${it.done ? ' done' : ''}`}>
                <input type="checkbox" checked={it.done} disabled={!manage} onChange={(e) => act(() => api.patch(`/board/items/${it.id}`, { done: e.target.checked }))} />
                <span>{it.text}</span>
                {manage && <button type="button" className="lbl-x" onClick={(e) => { e.preventDefault(); act(() => api.del(`/board/items/${it.id}`)); }} aria-label="Apagar item">×</button>}
              </label>
            ))}
            {manage && (
              <form className="row" style={{ marginTop: 4 }} onSubmit={(e) => { e.preventDefault(); const t = (newItem[cl.id] ?? '').trim(); if (t) { setNewItem({ ...newItem, [cl.id]: '' }); act(() => api.post(`/board/checklists/${cl.id}/items`, { text: t })); } }}>
                <input value={newItem[cl.id] ?? ''} onChange={(e) => setNewItem({ ...newItem, [cl.id]: e.target.value })} placeholder="+ item" style={{ flex: 1 }} />
              </form>
            )}
          </section>
        );
      })}
      {manage && <button className="small" onClick={() => { const n = window.prompt('Nome do checklist'); if (n?.trim()) act(() => api.post(`/board/cards/${c.id}/checklists`, { name: n.trim() })); }}>+ Checklist</button>}
    </div>
  );
}

function Attachments({ c, manage, act }: { c: Full; manage: boolean; act: (fn: () => Promise<unknown>) => void }) {
  const [busy, setBusy] = useState(false);
  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    const form = new FormData();
    for (const f of Array.from(files)) form.append('files', f);
    await act(() => api.upload(`/board/cards/${c.id}/attachments`, form));
    setBusy(false);
  }
  // Arquivo guardado no sistema abre por um link temporário (vídeo toca sem baixar tudo).
  async function open(a: Full['attachments'][number]) {
    if (a.url) return window.open(a.url, '_blank', 'noopener');
    await api.openFile(`/board/attachments/${a.id}`).catch((e) => window.alert((e as Error).message));
  }
  return (
    <section>
      <h3>Anexos <span className="muted small">{c.attachments.length}</span></h3>
      {manage && (
        <div className="row" style={{ marginBottom: 6 }}>
          <label className="btn small-btn">{busy ? 'Enviando…' : '+ Arquivo'}<input type="file" multiple hidden onChange={(e) => upload(e.target.files)} /></label>
          <button className="small" onClick={() => { const u = window.prompt('Cole o link (Google Drive, documento de venda…)'); if (u?.trim()) act(() => api.post(`/board/cards/${c.id}/attachments`, { url: u.trim() })); }}>+ Link</button>
        </div>
      )}
      <ul className="att-list">
        {c.attachments.map((a) => (
          <li key={a.id}>
            <button className="link" onClick={() => open(a)} title={a.url && a.url.includes('trello.com') ? 'Anexo do Trello: abre no Trello (precisa estar logado lá)' : undefined}>
              {a.mimeType?.includes('pdf') || a.fileName.toLowerCase().endsWith('.pdf') ? '📄' : a.mimeType?.startsWith('image/') ? '🖼' : a.mimeType?.startsWith('video/') ? '🎬' : a.url ? '🔗' : '📎'} {a.fileName}
            </button>
            {a.url?.includes('trello.com') && <span className="badge" style={{ marginLeft: 4 }}>Trello</span>}
            {manage && <button className="lbl-x" onClick={() => window.confirm(`Tirar o anexo "${a.fileName}"?`) && act(() => api.del(`/board/attachments/${a.id}`))} aria-label="Tirar anexo">×</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Conversa do cartão no jeito do WhatsApp: o que eu mandei fica à direita (verde), o resto à esquerda;
 *  avisos automáticos (movido, fábrica, financeiro) aparecem como faixa cinza; mais antigo em cima, campo embaixo. */
function Comments({ c, act }: { c: Full; act: (fn: () => Promise<unknown>) => void }) {
  const { me } = useAuth();
  const [t, setT] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const list = [...c.comments].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const norm = (x?: string | null) => (x ?? '').trim().toLowerCase();
  const mine = (m: Full['comments'][number]) => !!me && (m.user ? m.user.id === me.id : m.type === 'trello' && norm(m.authorName) === norm(me.name));
  const auto = (m: Full['comments'][number]) => m.type !== 'comentario' && m.type !== 'trello';
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [list.length]);
  const send = () => { const text = t.trim(); if (!text) return; setT(''); act(() => api.post(`/board/cards/${c.id}/comments`, { text })); };
  const day = (d: string) => {
    const x = new Date(d); const today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1);
    if (x.toDateString() === today.toDateString()) return 'Hoje';
    if (x.toDateString() === y.toDateString()) return 'Ontem';
    return x.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  };
  let lastDay = '';
  return (
    <section>
      <h3>Conversa e histórico</h3>
      <div className="chat-box" ref={box}>
        {list.length === 0 && <div className="chat-empty">Nenhuma mensagem ainda. Escreva a primeira aqui embaixo.</div>}
        {list.map((m, i) => {
          const d = day(m.createdAt); const showDay = d !== lastDay; lastDay = d;
          const hora = new Date(m.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          const who = m.user?.name ?? m.authorName ?? 'Sistema';
          const prev = list[i - 1];
          const sameAuthor = !showDay && prev && !auto(prev) && !auto(m) && (prev.user?.id ?? prev.authorName) === (m.user?.id ?? m.authorName);
          const side = auto(m) ? 'auto' : mine(m) ? 'me' : 'other';
          return (
            <div key={m.id}>
              {showDay && <div className="chat-day"><span>{d}</span></div>}
              {side === 'auto' ? (
                <div className="chat-row other"><div className="chat-bubble auto">
                  <div className="chat-who">⚙️ {who === 'Sistema' ? 'Sistema' : `${who} (sistema)`}</div>
                  <div className="chat-text">{m.text}</div>
                  <div className="chat-time">{hora}</div>
                </div></div>
              ) : (
                <div className={`chat-row ${side}${sameAuthor ? ' cont' : ''}`}><div className={`chat-bubble ${side}`}>
                  {side === 'other' && !sameAuthor && <div className="chat-who">{who}</div>}
                  <div className="chat-text">{m.text}</div>
                  <div className="chat-time">{m.type === 'trello' && <span className="chat-tag">Trello</span>}{hora}</div>
                </div></div>
              )}
            </div>
          );
        })}
      </div>
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <textarea rows={2} value={t} onChange={(e) => setT(e.target.value)} placeholder="Escreva uma mensagem…"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button className="primary" disabled={!t.trim()} title="Enviar (Enter). Shift + Enter pula linha.">Enviar ➤</button>
      </form>
      <p className="small muted" style={{ margin: '4px 0 0' }}>Enter envia · Shift + Enter pula linha</p>
    </section>
  );
}

/** Ligação do cartão com o cliente do CRM. */
function CrmLink({ c, manage, reload }: { c: Full; manage: boolean; reload: () => void }) {
  const [pick, setPick] = useState(false);
  if (c.client) {
    return (
      <p className="small" style={{ margin: '0 0 8px' }}>
        Cliente no CRM: <Link to={`/crm/clientes/${c.client.id}${c.deal ? `?atendimento=${c.deal.id}` : ''}`}>#{c.client.number} {c.client.name} →</Link>
        {manage && <> · <button className="link small" onClick={() => api.patch(`/crm/cartao/${c.id}`, { clientId: null }).then(reload)}>desligar</button></>}
      </p>
    );
  }
  if (!manage) return null;
  return (
    <div className="small" style={{ margin: '0 0 8px' }}>
      {pick ? (
        <>
          <ClientSearch onPick={(x) => api.patch(`/crm/cartao/${c.id}`, { clientId: x.id }).then(() => { setPick(false); reload(); })} />
          <button className="link small" onClick={() => setPick(false)}>cancelar</button>
        </>
      ) : <button className="link small" onClick={() => setPick(true)}>Ligar a um cliente do CRM</button>}
    </div>
  );
}

/** Filas separadas (ex.: Caderno de montagem): onde a cópia deste projeto está e se já ficou pronta. */
function QueuesBox({ c, board, manage, act, onOpen }: { c: Full; board: BoardData; manage: boolean; act: (fn: () => Promise<unknown>) => void; onOpen?: (id: string) => void }) {
  const queues = board.columns.filter((col) => col.queue);
  if (!queues.length) return null;
  return (
    <section>
      <h3>Filas separadas</h3>
      {queues.map((q) => {
        const copy = c.queueCopies.find((x) => x.column.id === q.id && !x.archived);
        return (
          <div key={q.id} className="row small" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span>{q.name}</span>
            {copy ? (
              <span className="row" style={{ gap: 6, alignItems: 'center' }}>
                {copy.queueDoneAt ? <span className="badge ok">pronto {fmtDate(copy.queueDoneAt)}</span> : <span className="badge warn">na fila</span>}
                {onOpen ? <button className="link" onClick={() => onOpen(copy.id)}>#{copy.number}</button> : <Link to={`/quadro?cartao=${copy.id}`}>#{copy.number}</Link>}
              </span>
            ) : manage && !c.cancelledAt ? (
              <button className="small" onClick={() => act(() => api.post(`/board/cards/${c.id}/fila`, { columnId: q.id }))}>Mandar para a fila</button>
            ) : <span className="muted">ainda não entrou</span>}
          </div>
        );
      })}
    </section>
  );
}
