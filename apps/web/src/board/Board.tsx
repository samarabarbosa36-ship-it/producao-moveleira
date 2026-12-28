import { DragEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import BigAlert from '../BigAlert';
import { useAuth } from '../auth';
import { useLoad, usePhone, useSearchAsYouType } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import CardModal from './CardModal';
import { QueueConcludeModal, QueueReviewButtons } from './QueueReview';
import { QuickCard, TimelineDots } from './Timeline';
import HScroll from './HScroll';
import { LabelManager } from './Labels';
import { StageBadge } from './StageDays';
import { Avatar, BoardData, CardSummary, Column, daysIn, DueBadge, dueState, fmtMoney, LabelChip, LabelColors, NotifyTarget, Person, PersonSelect, PRIORITY_LABEL, moveAllowed, needsApproval, WhatsAppNotify } from './common';

type Prod = BoardData['production'][string];
type Toast = { people: NotifyTarget[]; text: string; cardId: string };

/** Quadro de projetos (comercial e projetistas), em colunas como o Trello, com a cara da Paracatu. */
const NO_COLORS: Record<string, string> = {};

export default function Board() {
  const { can, me } = useAuth();
  const { data, setData, error, loading, reload } = useLoad<BoardData>(() => api.get('/board'), []);
  const [concluding, setConcluding] = useState<{ card: CardSummary; column: Column } | null>(null);
  const [params, setParams] = useSearchParams();
  const open = params.get('cartao');
  const [quick, setQuick] = useState<string | null>(null);
  const setOpen = (id: string | null) => {
    const p = new URLSearchParams(params);
    if (id) p.set('cartao', id);
    else p.delete('cartao');
    setParams(p, { replace: true });
  };
  const [view, setView] = useState<'colunas' | 'pessoas'>(() => (localStorage.getItem('quadro.view') as any) || 'colunas');
  const [q, setQ] = useState('');
  const [personId, setPersonId] = useState('');
  const [label, setLabel] = useState('');
  const [onlyLate, setOnlyLate] = useState(() => params.get('filtro') === 'atrasados');
  const [onlyNoFinance, setOnlyNoFinance] = useState(() => params.get('filtro') === 'sem-financeiro');
  const [mine, setMine] = useState(() => localStorage.getItem('quadro.meus') === '1');
  const [toast, setToast] = useState<Toast | null>(null);
  const [jumpTo, setJumpTo] = useState<string | null>(null);
  const [adding, setAdding] = useState<Column | null>(null);
  // Celular: os filtros ficam guardados num botão e a tela mostra uma etapa por vez (‹ etapa ›).
  const phone = usePhone();
  const [showFilters, setShowFilters] = useState(false);
  const [at, setAt] = useState('');
  const jump = (id: string) => { setJumpTo(null); setTimeout(() => setJumpTo(id), 0); };
  const [err, setErr] = useState<string | null>(null);
  const manage = can('board.manage');
  // O quadro ocupa a tela até embaixo (sem passar): assim a barra de rolagem e a faixa de arrastar ficam visíveis.
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fit = () => {
      const el = pageRef.current;
      if (el) el.style.setProperty('--board-h', `${Math.max(360, window.innerHeight - el.getBoundingClientRect().top - window.scrollY - 14 - (document.querySelector<HTMLElement>('.mob-tabbar')?.offsetHeight ?? 0))}px`);
    };
    fit();
    window.addEventListener('resize', fit);
    const t = window.setTimeout(fit, 300);
    return () => { window.removeEventListener('resize', fit); window.clearTimeout(t); };
  }, [!!data]);

  const [tags, setTags] = useState(false);
  const doneCols = useMemo(() => new Set((data?.columns ?? []).filter((c) => c.done).map((c) => c.id)), [data]);
  // Atraso só conta para projeto em andamento: fora concluídos, perdidos, filas separadas e cancelados (mesma conta da Visão geral).
  const noLateCols = useMemo(() => new Set((data?.columns ?? []).filter((c) => c.done || c.lost || c.queue).map((c) => c.id)), [data]);
  const isLate = (c: { dueDate: string | null; columnId: string; cancelledAt?: string | null }) => !c.cancelledAt && dueState(c.dueDate, noLateCols.has(c.columnId)) === 'late';
  const cards = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.cards ?? []).filter((c) => {
      if (t && !`${c.number} ${c.title} ${c.clientName ?? ''} ${c.city ?? ''} ${c.dinaboxCode ?? ''} ${c.materials ?? ''} ${c.handles ?? ''}`.toLowerCase().includes(t)) return false;
      if (personId && c.sellerId !== personId && c.designerId !== personId && !c.memberIds.includes(personId)) return false;
      if (label && !c.labels.includes(label)) return false;
      if (mine && data?.meMemberId) {
        const me = data.meMemberId;
        const owner = data.columns.find((col) => col.id === c.columnId)?.ownerIds.includes(me);
        if (c.sellerId !== me && c.designerId !== me && !c.memberIds.includes(me) && !owner) return false;
      }
      if (onlyLate && !isLate(c)) return false;
      if (onlyNoFinance && !c.financeMissing) return false;
      return true;
    });
  }, [data, q, personId, label, onlyLate, onlyNoFinance, noLateCols, mine]);

  const lateCount = (data?.cards ?? []).filter(isLate).length;
  const noFinanceCount = (data?.cards ?? []).filter((c) => c.financeMissing).length;

  // Arrastou para a direita sem aprovar: pede a senha ali mesmo e, aprovado, move.
  const [pending, setPending] = useState<{ card: CardSummary; columnId: string | null; beforeId: string | null } | null>(null);
  async function move(card: CardSummary, columnId: string, beforeId: string | null) {
    if (!data || (card.columnId === columnId && beforeId === card.id)) return;
    if (needsApproval(data, card, columnId)) return setPending({ card, columnId, beforeId });
    // Mostra já na nova posição; a API confirma em seguida.
    const others = data.cards.filter((c) => c.id !== card.id);
    const idx = beforeId ? others.findIndex((c) => c.id === beforeId) : -1;
    const moved = { ...card, columnId };
    if (idx >= 0) others.splice(idx, 0, moved);
    else others.push(moved);
    setData({ ...data, cards: others });
    try {
      const r = await api.post<{ notify: NotifyTarget[]; notifyText: string }>(`/board/cards/${card.id}/move`, { columnId, beforeId });
      setErr(null);
      if (r.notify?.length) setToast({ people: r.notify, text: r.notifyText, cardId: card.id });
    } catch (e) {
      setErr((e as Error).message);
    }
    reload();
  }

  // Fila separada: "Pronto" tira o cartão da fila e guarda na pastinha "Prontos".
  const [showDone, setShowDone] = useState<Column | null>(null);
  const [doneKey, setDoneKey] = useState(0);
  async function ready(card: CardSummary) {
    try {
      const r = await api.post<{ notify: NotifyTarget[]; notifyText: string }>(`/board/cards/${card.id}/pronto`, { done: true });
      setErr(null);
      if (r.notify?.length) setToast({ people: r.notify, text: r.notifyText, cardId: card.sourceCardId ?? card.id });
    } catch (e) {
      setErr((e as Error).message);
    }
    setDoneKey((k) => k + 1);
    reload();
  }

  function setViewSaved(v: 'colunas' | 'pessoas') {
    setView(v);
    localStorage.setItem('quadro.view', v);
  }

  const filtersOn = [personId, label, mine && data?.meMemberId, onlyLate, onlyNoFinance, view === 'pessoas'].filter(Boolean).length;
  const filtering = !!(q.trim() || personId || label || onlyLate || onlyNoFinance || mine);
  // As mesmas colunas que o quadro mostra: com filtro ligado, só as que têm cartão.
  const stages = (data?.columns ?? []).filter((c) => !filtering || cards.some((x) => x.columnId === c.id) || (c.queue && data?.queueDone?.[c.id]));
  const atIdx = Math.max(0, stages.findIndex((c) => c.id === at));

  return (
    <LabelColors.Provider value={data?.labelColors ?? NO_COLORS}>
    <div className="board-page staged" ref={pageRef}>
      <div className="page-head">
        <div>
          <h1>Quadro de projetos</h1>
          <p className="muted">{data?.approveRule ? 'Da venda à entrega: nas etapas que pedem aprovação, clique no botão verde APROVAR do cartão (ou arraste para a direita) e digite a senha. O cartão não volta para a esquerda.' : 'Da venda à entrega: arraste o cartão para a próxima etapa. Clique no cartão para ver e editar tudo do projeto.'}</p>
        </div>
        <div className="row">
          <Link className="btn" to="/quadro/concluidos">Concluídos por mês</Link>
          <Link className="btn" to="/quadro/arquivados">Projetos arquivados</Link>
          {can('board.labels') && <button className="btn" onClick={() => setTags(true)}>🏷 Etiquetas</button>}
          {can('board.setup') && <Link className="btn" to="/quadro/configurar">Colunas e equipe</Link>}
        </div>
      </div>
      <ErrorBox error={error ?? err} />
      <Loading show={loading && !data} />
      {data && data.columns.length === 0 && (
        <div className="panel">
          <p>O quadro ainda não tem colunas.</p>
          {can('board.setup') ? <p><Link to="/quadro/configurar">Cadastre a equipe e importe o quadro do Trello</Link> ou crie as colunas.</p> : <p className="muted">Peça a um chefe para configurar o quadro.</p>}
        </div>
      )}
      {data && data.columns.length > 0 && (
        <>
          <div className={`board-filters${showFilters ? ' open' : ''}`}>
            <div className="btn-group bf-x">
              <button className={view === 'colunas' ? 'primary' : ''} onClick={() => setViewSaved('colunas')}>Etapas</button>
              <button className={view === 'pessoas' ? 'primary' : ''} onClick={() => setViewSaved('pessoas')}>Quem está fazendo o quê</button>
            </div>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente, projeto, Dinabox, material…" style={{ width: 260 }} />
            {phone && <button type="button" className={`bf-btn${filtersOn ? ' on' : ''}`} onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters}>{showFilters ? 'Fechar' : 'Filtros'}{filtersOn > 0 && <span className="nav-count">{filtersOn}</span>}</button>}
            <select className="bf-x" value={personId} onChange={(e) => setPersonId(e.target.value)}>
              <option value="">Todas as pessoas</option>
              {data.team.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <select className="bf-x" value={label} onChange={(e) => setLabel(e.target.value)}>
              <option value="">Todas as etiquetas</option>
              {data.labels.map((l) => <option key={l}>{l}</option>)}
            </select>
            {phone && can('board.labels') && <button type="button" className="bf-x" onClick={() => setTags(true)}>🏷 Etiquetas</button>}
            {data.meMemberId && (
              <label className="row small bf-x" style={{ alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={mine} onChange={(e) => { setMine(e.target.checked); localStorage.setItem('quadro.meus', e.target.checked ? '1' : '0'); }} /> meus projetos
              </label>
            )}
            <label className="row small bf-x" style={{ alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={onlyLate} onChange={(e) => setOnlyLate(e.target.checked)} /> só atrasados {lateCount > 0 && <span className="badge err">{lateCount}</span>}
            </label>
            {noFinanceCount > 0 && (
              <label className="row small bf-x" style={{ alignItems: 'center', gap: 6 }} title="Projetos vendidos sem valor do contrato ou sem pagamentos lançados">
                <input type="checkbox" checked={onlyNoFinance} onChange={(e) => setOnlyNoFinance(e.target.checked)} /> sem informações financeiras <span className="badge err">{noFinanceCount}</span>
              </label>
            )}
            {view === 'colunas' && phone && stages.length > 0 && (
              <div className="bf-pager">
                <button type="button" disabled={atIdx <= 0} onClick={() => jump(stages[atIdx - 1].id)} aria-label="Etapa anterior">‹</button>
                <select value={stages[atIdx].id} onChange={(e) => jump(e.target.value)} aria-label="Etapa na tela">
                  {stages.map((c) => <option key={c.id} value={c.id}>{c.name} ({cards.filter((x) => x.columnId === c.id).length})</option>)}
                </select>
                <button type="button" disabled={atIdx >= stages.length - 1} onClick={() => jump(stages[atIdx + 1].id)} aria-label="Próxima etapa">›</button>
              </div>
            )}
            {view === 'colunas' && !phone && (
              <select value="" onChange={(e) => jump(e.target.value)} title="Ir direto para uma etapa" style={{ maxWidth: 240 }}>
                <option value="">Ir para a etapa…</option>
                {data.columns.map((c) => <option key={c.id} value={c.id}>{c.phase ? `${c.phase.replace(/^ETAPA DE /, '')} › ` : ''}{c.name} ({cards.filter((x) => x.columnId === c.id).length})</option>)}
              </select>
            )}
            <span className="muted small">{cards.length} projetos · arraste o fundo ou use a roda do mouse para andar para os lados</span>
          </div>
          {view === 'colunas' ? (
            <Columns data={data} cards={cards} manage={manage} onOpen={setOpen} onQuick={setQuick} isAdmin={me?.role === 'ADMIN'} onConclude={(c, col) => setConcluding({ card: c, column: col })} onChanged={reload} onMove={move} onApprove={(c) => setPending({ card: c, columnId: null, beforeId: null })} onAdd={setAdding} hideEmpty={filtering} jumpTo={jumpTo} onAt={setAt}
              onReady={ready} onShowDone={setShowDone} />
          ) : (
            <People data={data} cards={cards} onOpen={setOpen} />
          )}
        </>
      )}
      {adding && data && <NewCard column={adding} data={data} onClose={() => setAdding(null)} onCreated={(id) => { setAdding(null); reload(); setOpen(id); }} />}
      {toast && !open && (
        <div className="board-toast">
          <WhatsAppNotify people={toast.people} text={toast.text} cardId={toast.cardId} onClose={() => setToast(null)} />
        </div>
      )}
      {pending && data && (
        <ApproveToMove card={pending.card} to={pending.columnId ? data.columns.find((c) => c.id === pending.columnId)?.name ?? '' : null} onClose={() => setPending(null)}
          onApproved={() => { const p = pending; setPending(null); if (p.columnId) move({ ...p.card, stageApprovedColumnId: p.card.columnId }, p.columnId, p.beforeId); else reload(); }} />
      )}
      {concluding && data && <QueueConcludeModal card={concluding.card} column={concluding.column} team={data.team} onClose={() => setConcluding(null)} onDone={() => { setConcluding(null); reload(); }} />}
      {showDone && data && <QueueDone column={showDone} data={data} onOpen={setOpen} onClose={() => setShowDone(null)} reloadKey={doneKey} />}
      {quick && data && !open && <QuickCard id={quick} canValues={data.canValues} board={data} onClose={() => setQuick(null)} onOpenFull={() => { setOpen(quick); setQuick(null); }} onChanged={reload} />}
      {open && data && <CardModal id={open} board={data} onClose={() => setOpen(null)} onChanged={() => { reload(); setDoneKey((k) => k + 1); }} onOpen={setOpen} />}
      {tags && <LabelManager onClose={() => setTags(false)} onChanged={reload} />}
    </div>
    </LabelColors.Provider>
  );
}

function Columns({ data, cards, manage, isAdmin, onOpen, onQuick, onMove, onApprove, onConclude, onChanged, onAdd, hideEmpty, jumpTo, onAt, onReady, onShowDone }: {
  data: BoardData; cards: CardSummary[]; manage: boolean; isAdmin: boolean; onConclude: (c: CardSummary, col: Column) => void; onChanged: () => void; onOpen: (id: string) => void; onQuick: (id: string) => void; hideEmpty: boolean; jumpTo: string | null; onAt: (col: string) => void;
  onMove: (c: CardSummary, columnId: string, beforeId: string | null) => void; onApprove: (c: CardSummary) => void; onAdd: (c: Column) => void;
  onReady: (c: CardSummary) => void; onShowDone: (c: Column) => void;
}) {
  // Na fila separada nada sai nem entra arrastado: só muda de lugar dentro dela.
  const cols = new Map(data.columns.map((c) => [c.id, c]));
  const canDrop = (d: CardSummary | null, colId: string) =>
    !!d && (d.columnId === colId || (!d.sourceCardId && !cols.get(d.columnId)?.queue && !cols.get(colId)?.queue && moveAllowed(data, d, colId, true)));
  // Ref além do estado: o navegador dispara dragover antes de o React redesenhar.
  const dragRef = useRef<CardSummary | null>(null);
  const overRef = useRef<{ col: string; before: string | null } | null>(null);
  const [drag, setDragState] = useState<CardSummary | null>(null);
  const [over, setOverState] = useState<{ col: string; before: string | null } | null>(null);
  const setDrag = (c: CardSummary | null) => { dragRef.current = c; setDragState(c); };
  const setOver = (o: { col: string; before: string | null } | null) => { overRef.current = o; setOverState(o); };
  const team = new Map(data.team.map((p) => [p.id, p]));
  // Próxima etapa de cada coluna (para o botão "Mover ➜" do cartão aprovado).
  const flow = data.columns.filter((c) => !c.queue && !c.lost);
  // Fases (ETAPA DE VENDA, EXECUTIVO...): cada fase tem uma cor; linha pontilhada onde a fase muda.
  const phaseIdx = new Map<string, number>();
  data.columns.forEach((c) => { if (c.phase && !phaseIdx.has(c.phase)) phaseIdx.set(c.phase, phaseIdx.size); });
  let lastPhase: string | null | undefined;
  const nextOf = new Map(flow.map((c, i) => [c.id, flow[i + 1] ?? null] as const));
  const drop = (e: DragEvent, col: string) => {
    e.preventDefault();
    const d = dragRef.current;
    const o = overRef.current;
    if (d && canDrop(d, col)) onMove(d, col, o?.col === col ? o.before : null);
    setDrag(null);
    setOver(null);
  };
  return (
    <HScroll className="board" storeKey="quadro.scroll" jumpTo={jumpTo} onAt={onAt}>
      {data.columns.map((col) => {
        const list = cards.filter((c) => c.columnId === col.id);
        // Com filtro ligado, só as colunas que têm cartão (fica fácil achar o que se procura).
        const doneCount = col.queue ? data.queueDone?.[col.id] ?? 0 : 0;
        if (hideEmpty && !list.length && !drag && !doneCount) return null;
        const owners = col.ownerIds.map((id) => team.get(id)).filter((p): p is Person => !!p);
        const phase = col.phase ?? null;
        const phaseStart = lastPhase !== undefined && phase !== lastPhase;
        lastPhase = phase;
        const ph = phase ? ` ph-${phaseIdx.get(phase)! % 6}` : '';
        return (
          <section
            key={col.id}
            data-col={col.id}
            className={`board-col${ph}${phaseStart ? ' phase-start' : ''}${col.done ? ' done' : ''}${col.queue ? ' queue' : ''}${over?.col === col.id ? ' over' : ''}`}
            onDragOver={(e) => { if (!canDrop(dragRef.current, col.id)) return; e.preventDefault(); if (overRef.current?.col !== col.id) setOver({ col: col.id, before: null }); }}
            onDrop={(e) => drop(e, col.id)}
          >
            {phase && <div className="col-phase" title={phase}>{phase}</div>}
            <header>
              <div className="col-title">
                <span>{col.name}</span>
                <span className="col-count">{list.length}</span>
              </div>
              {owners.length > 0 && (
                <div className="col-owners" title={`Responsável: ${owners.map((o) => o.name).join(', ')}`}>
                  {owners.map((o) => <Avatar key={o.id} name={o.name} size={20} />)}
                  <span className="muted small">{owners.map((o) => o.name.split(' ')[0]).join(', ')}</span>
                </div>
              )}
              {col.done && <div className="muted small">Concluídos dos últimos {data.doneDays} dias</div>}
              {col.queue && (
                <div className="muted small" title="Os cartões desta fila são cópias: o cartão do projeto continua andando no quadro.">
                  Fila separada{col.queueFromColumnId && cols.get(col.queueFromColumnId) ? `: entra uma cópia quando o cartão vai para "${cols.get(col.queueFromColumnId)!.name}"` : col.autoStages.length ? `: entra sozinho quando ${col.autoStages.map((s) => (data.autoStages[s] ?? s).toLowerCase()).join(' ou ')}` : ''}
                </div>
              )}
            </header>
            <div className="board-list" onDragOver={(e) => { if (canDrop(dragRef.current, col.id)) { e.preventDefault(); if (e.target === e.currentTarget && overRef.current?.before !== null) setOver({ col: col.id, before: null }); } }}>
              {list.map((c) => (
                <div
                  key={c.id}
                  onDragOver={(e) => { if (!canDrop(dragRef.current, col.id)) return; e.preventDefault(); e.stopPropagation(); if (overRef.current?.before !== c.id) setOver({ col: col.id, before: c.id }); }}
                >
                  {over?.col === col.id && over.before === c.id && drag?.id !== c.id && <div className="drop-mark" />}
                  <CardTile
                    c={c} done={col.done} maxDays={col.maxDays} daysBefore={col.daysBefore} canValues={data.canValues} draggable={manage} dragging={drag?.id === c.id} prod={c.dinaboxCode ? data.production[c.dinaboxCode] : undefined}
                    onClick={() => onOpen(c.id)} onQuick={() => onQuick(c.id)}
                    onDragStart={() => setDrag(c)} onDragEnd={() => { setDrag(null); setOver(null); }}
                    onReady={manage && col.queue && c.sourceCardId && !col.reviewerIds?.length ? () => onReady(c) : undefined}
                    extra={col.queue && c.sourceCardId && col.reviewerIds?.length ? (
                      <QueueReviewButtons compact c={c} column={col} team={data.team} manage={manage} onChanged={() => onChanged()}
                        canReview={isAdmin || (!!data.meMemberId && col.reviewerIds.includes(data.meMemberId))} onConclude={() => onConclude(c, col)} />
                    ) : undefined}
                    approve={manage && !c.sourceCardId && !c.cancelledAt && !col.queue && data.approveRule ? {
                      needs: !!col.approval, next: nextOf.get(col.id) ?? null, onApprove: () => onApprove(c), onAdvance: (to) => onMove({ ...c }, to, null),
                    } : undefined}
                  />
                </div>
              ))}
              {over?.col === col.id && over.before === null && drag && <div className="drop-mark" />}
            </div>
            {col.queue ? (
              <button className="queue-done-tab" onClick={() => onShowDone(col)} title="Cartões que já ficaram prontos nesta fila">
                ✓ Prontos <span>{doneCount}</span>
              </button>
            ) : manage && <button className="col-add" onClick={() => onAdd(col)}>+ Novo projeto</button>}
          </section>
        );
      })}
    </HScroll>
  );
}

export function CardTile({ c, done, maxDays, daysBefore, canValues, draggable, dragging, onClick, onDragStart, onDragEnd, columnName, prod, onReady, onQuick, approve, extra }: {
  c: CardSummary; done: boolean; maxDays?: number | null; daysBefore?: number | null; canValues: boolean; draggable?: boolean; dragging?: boolean; onClick: () => void;
  onDragStart?: () => void; onDragEnd?: () => void; columnName?: string; prod?: Prod; onReady?: () => void; onQuick?: () => void;
  extra?: ReactNode;
  approve?: { needs: boolean; next: Column | null; onApprove: () => void; onAdvance: (columnId: string) => void };
}) {
  const stuck = !done && maxDays != null && c.enteredAt ? daysIn(c.enteredAt) : null;
  const isStuck = stuck != null && maxDays != null && stuck > maxDays;
  return (
    <article
      className={`tile${isStuck ? ' stuck' : ''} prio-${c.priority.toLowerCase()}${dragging ? ' dragging' : ''}`}
      draggable={draggable}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.id); onDragStart?.(); }}
      onDragEnd={onDragEnd}
      onClick={onClick}
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && onClick()}
    >
      {columnName && <div className="tile-col">{columnName}</div>}
      {c.labels.length > 0 && <div className="tile-tags">{c.labels.map((l) => <LabelChip key={l} name={l} />)}</div>}
      {(c.priority === 'URGENTE' || c.priority === 'ALTA') && (
        <div className="tile-labels">
          {(c.priority === 'URGENTE' || c.priority === 'ALTA') && <span className={`badge ${c.priority === 'URGENTE' ? 'err' : 'warn'}`}>{PRIORITY_LABEL[c.priority]}</span>}
        </div>
      )}
      {c.stageApprovedColumnId && c.stageApprovedColumnId === c.columnId && <div className="tile-approved" title={`Aprovado por ${c.stageApprovedBy ?? '—'}: pode ir para a próxima etapa`}>✓ APROVADO · pode avançar</div>}
      {c.financeMissing && <div className="tile-alert" title={`Falta: ${c.financeMissing.join(' e ')}`}>⚠ SEM INFORMAÇÕES FINANCEIRAS</div>}
      <div className="tile-title">{c.title}</div>
      {(c.clientName || c.city || c.environments.length > 0) && (
        <div className="tile-sub">{[c.clientName, c.city].filter(Boolean).join(' · ')}{c.environments.length > 0 && <>{(c.clientName || c.city) && ' · '}{c.environments.join(', ')}</>}</div>
      )}
      {(c.materials || c.handles) && (
        <div className="tile-spec">
          {c.materials && <span title="Material">▦ {c.materials.split('\n')[0]}</span>}
          {c.handles && <span title="Puxadores">⌐ {c.handles.split('\n')[0]}</span>}
        </div>
      )}
      {prod && (
        <div className="tile-prod" title="Etapa na fábrica (Acompanhamento)">
          <span>🏭 {prod.current}</span>
          <span className="tile-prod-bar"><span style={{ width: `${prod.overall}%` }} /></span>
          <span className="small">{prod.overall}%</span>
        </div>
      )}
      {c.timeline && !c.cancelledAt && <TimelineDots tl={c.timeline} onClick={onQuick ?? onClick} />}
      <div className="tile-foot">
        <DueBadge due={c.dueDate} done={done} />
        {!done && !c.sourceCardId && <StageBadge due={c.dueDate} daysBefore={daysBefore} />}
        {isStuck && <span className="badge err" title={`Limite desta etapa: ${maxDays} dias`}>⏱ parado há {stuck} dias</span>}
        {c.dinaboxCode && <span className="badge" title="Nº do Dinabox">DBX {c.dinaboxCode}</span>}
        {c.checkTotal > 0 && <span className={`badge${c.checkDone === c.checkTotal ? ' ok' : ''}`} title="Checklist">✓ {c.checkDone}/{c.checkTotal}</span>}
        {c._count.attachments > 0 && <span className="muted small" title="Anexos">📎 {c._count.attachments}</span>}
        {c._count.comments > 0 && <span className="muted small" title="Comentários">💬 {c._count.comments}</span>}
        {canValues && c.saleValue != null && <span className="tile-value">{fmtMoney(c.saleValue)}</span>}
        <span className="tile-people">
          {c.designer && <Avatar name={c.designer.name} title={`Projetista: ${c.designer.name}`} size={22} />}
          {c.seller && <Avatar name={c.seller.name} title={`Vendedor: ${c.seller.name}`} size={22} />}
        </span>
      </div>
      {approve && (!approve.needs || c.stageApprovedColumnId === c.columnId
        ? approve.next && <button className="tile-approve" onClick={(e) => { e.stopPropagation(); if (window.confirm(`Mover "${c.title}" para "${approve.next!.name}"? Depois não volta.`)) approve.onAdvance(approve.next!.id); }}>Mover ➜ {approve.next.name}</button>
        : <button className="tile-approve" onClick={(e) => { e.stopPropagation(); approve.onApprove(); }}>✓ APROVAR</button>)}
      {extra}
      {onReady && <button className="tile-ready" onClick={(e) => { e.stopPropagation(); onReady(); }} title="Terminei: vai para a pastinha Prontos">✓ Pronto</button>}
      {c.queueDoneAt && <div className="tile-done-at">✓ Pronto em {new Date(c.queueDoneAt).toLocaleDateString('pt-BR')}</div>}
    </article>
  );
}

/** Visão por pessoa: o que cada projetista e vendedor tem nas mãos agora. */
function People({ data, cards, onOpen }: { data: BoardData; cards: CardSummary[]; onOpen: (id: string) => void }) {
  const colName = new Map(data.columns.map((c) => [c.id, c]));
  // Só cartões de colunas que estão no quadro (cartão de coluna que não veio quebrava a tela inteira).
  const active = cards.filter((c) => { const col = colName.get(c.columnId); return !!col && !col.done; });
  const order = new Map(data.columns.map((c, i) => [c.id, i]));
  const people = data.team
    .map((p) => {
      const mine = active.filter((c) => c.designerId === p.id || c.sellerId === p.id || c.memberIds.includes(p.id) || colName.get(c.columnId)?.ownerIds.includes(p.id));
      return { p, mine: mine.sort((a, b) => (order.get(a.columnId)! - order.get(b.columnId)!) || a.position - b.position) };
    })
    .filter((x) => x.mine.length > 0)
    .sort((a, b) => b.mine.length - a.mine.length);
  const nobody = active.filter((c) => !c.designerId && !c.sellerId && c.memberIds.length === 0 && !colName.get(c.columnId)?.ownerIds.length);
  return (
    <HScroll className="people-grid" storeKey="quadro.scroll.pessoas">
      {people.map(({ p, mine }) => (
        <section key={p.id} className="person-col">
          <header>
            <Avatar name={p.name} size={30} />
            <div>
              <strong>{p.name}</strong>
              <div className="muted small">{p.functions.map((f) => data.functions[f] ?? f).join(', ') || 'Sem função'}</div>
            </div>
            <span className="col-count">{mine.length}</span>
          </header>
          <div className="board-list">
            {mine.map((c) => {
              const col = colName.get(c.columnId)!;
              const role = c.designerId === p.id ? 'projetista' : c.sellerId === p.id ? 'vendedor' : c.memberIds.includes(p.id) ? 'no cartão' : 'responsável pela etapa';
              return <CardTile key={c.id} c={c} done={col.done} canValues={data.canValues} onClick={() => onOpen(c.id)} columnName={`${col.name} · ${role}`} prod={c.dinaboxCode ? data.production[c.dinaboxCode] : undefined} />;
            })}
          </div>
        </section>
      ))}
      {nobody.length > 0 && (
        <section className="person-col">
          <header><span className="avatar" style={{ width: 30, height: 30 }}>?</span><div><strong>Sem responsável</strong><div className="muted small">Cartões sem projetista, vendedor ou dono da etapa</div></div><span className="col-count">{nobody.length}</span></header>
          <div className="board-list">
            {nobody.map((c) => <CardTile key={c.id} c={c} done={false} canValues={data.canValues} onClick={() => onOpen(c.id)} columnName={colName.get(c.columnId)?.name} />)}
          </div>
        </section>
      )}
    </HScroll>
  );
}

function NewCard({ column, data, onClose, onCreated }: { column: Column; data: BoardData; onClose: () => void; onCreated: (id: string) => void }) {
  const [f, setF] = useState({ title: '', clientName: '', city: '', environments: '', sellerId: '', designerId: '', dueDate: '', priority: '' });
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [alert, setAlert] = useState<string[] | null>(null);
  const [tried, setTried] = useState(false);
  // Este cliente já tem cartão deste projeto: abre o que existe em vez de repetir.
  const [dup, setDup] = useState<{ id: string; number: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const envs = f.environments.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  // Mesma lista do servidor: sem tudo isso o cartão não é criado.
  const missing = [
    !f.clientName.trim() && 'Cliente', !envs.length && 'Ambiente', !f.sellerId && 'Vendedor', !f.dueDate && 'Data de entrega',
    !files.length && 'Pelo menos um anexo', !f.priority && 'Prioridade', !f.designerId && 'Projetista',
  ].filter(Boolean) as string[];
  const bad = (label: string) => (tried && missing.includes(label) ? 'field-missing' : '');
  async function save() {
    setTried(true);
    if (missing.length) return setAlert(missing);
    setBusy(true);
    setDup(null);
    try {
      const form = new FormData();
      form.append('dados', JSON.stringify({ ...f, title: f.title.trim() || `${f.clientName.trim()} - ${envs.join(', ')}`, columnId: column.id, environments: envs }));
      for (const x of files) form.append('files', x, x.name);
      const c = await api.upload<{ id: string }>('/board/cards', form);
      onCreated(c.id);
    } catch (e) {
      const info = (e as ApiError).data;
      const miss = info?.missing;
      if ((e as ApiError).status === 409 && info?.cardId) setDup({ id: info.cardId, number: info.number });
      if (Array.isArray(miss) && miss.length) setAlert(miss);
      else setErr((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal title={`Novo projeto em "${column.name}"`} onClose={onClose} wide actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy} onClick={save}>{busy ? 'Criando…' : 'Criar projeto'}</button></>}>
      <ErrorBox error={err} />
      {dup && <button type="button" className="primary" style={{ marginBottom: 10 }} onClick={() => onCreated(dup.id)}>Abrir o cartão #{dup.number}</button>}
      <p className="muted small" style={{ marginTop: 0 }}>Campos com <b className="err-text">*</b> são obrigatórios: sem eles o cartão não é criado.</p>
      <div className="form-grid two">
        <label className="f" style={{ gridColumn: '1 / -1' }}>Nome do cartão <span className="muted small">(se deixar vazio: cliente - ambientes)</span><input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Cozinha e painel da sala - Carla" /></label>
        <label className="f">Cliente <b className="err-text">*</b><input className={bad('Cliente')} value={f.clientName} onChange={(e) => setF({ ...f, clientName: e.target.value })} /></label>
        <label className="f">Cidade<input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
        <label className="f" style={{ gridColumn: '1 / -1' }}>Ambientes <b className="err-text">*</b><input className={bad('Ambiente')} value={f.environments} onChange={(e) => setF({ ...f, environments: e.target.value })} placeholder="Cozinha, Lavanderia (separe por vírgula)" /></label>
        <label className={`f ${bad('Vendedor')}`}>Vendedor <b className="err-text">*</b><PersonSelect value={f.sellerId} onChange={(v) => setF({ ...f, sellerId: v })} team={data.team} fn="VENDEDOR" fnLabel="Vendedores" /></label>
        <label className={`f ${bad('Projetista')}`}>Projetista <b className="err-text">*</b><PersonSelect value={f.designerId} onChange={(v) => setF({ ...f, designerId: v })} team={data.team} fn="PROJETISTA" fnLabel="Projetistas" /></label>
        <label className="f">Data de entrega <b className="err-text">*</b><input className={bad('Data de entrega')} type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></label>
        <label className="f">Prioridade <b className="err-text">*</b>
          <select className={bad('Prioridade')} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
            <option value="">Escolha…</option>
            {(Object.keys(PRIORITY_LABEL) as (keyof typeof PRIORITY_LABEL)[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </select>
        </label>
        <div className={`f ${bad('Pelo menos um anexo')}`} style={{ gridColumn: '1 / -1', padding: 4, borderRadius: 8 }}>Anexos <b className="err-text">*</b> <span className="muted small">(documento de venda, fotos, medição…)</span>
          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
            <button type="button" onClick={() => fileRef.current?.click()}>📎 Escolher arquivos</button>
            <input ref={fileRef} type="file" multiple hidden onChange={(e) => { setFiles([...files, ...Array.from(e.target.files ?? [])].slice(0, 20)); e.target.value = ''; }} />
            {files.map((x, i) => <span key={i} className="badge">{x.name} <button type="button" className="lbl-x" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label="Tirar">×</button></span>)}
            {!files.length && <span className="muted small">Nenhum arquivo ainda.</span>}
          </div>
        </div>
      </div>
      <p className="muted small">O cartão já nasce com o checklist de venda e o de produção. O resto (material, puxadores, valor...) você completa ao abrir o cartão.</p>
      {alert && <BigAlert title="O cartão não foi criado!" items={alert} onClose={() => setAlert(null)} />}
    </Modal>
  );
}

/** Pastinha "Prontos" da fila separada: tudo que já foi feito, para conferir (os cartões não andam no quadro). */
function QueueDone({ column, data, onOpen, onClose, reloadKey }: { column: Column; data: BoardData; onOpen: (id: string) => void; onClose: () => void; reloadKey: number }) {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  useSearchAsYouType(q, (v) => setSearch(v.trim()));
  const list = useLoad<(CardSummary & { sourceCard: { number: number; column: { name: string } } | null })[]>(
    () => api.get(`/board/columns/${column.id}/prontos?q=${encodeURIComponent(search)}`), [column.id, search, reloadKey],
  );
  return (
    <Modal title={`✓ Prontos: ${column.name}`} onClose={onClose} wide actions={<button onClick={onClose}>✕ Fechar</button>}>
      <form className="row" onSubmit={(e) => { e.preventDefault(); setSearch(q); }} style={{ marginBottom: 12 }}>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente, projeto, nº ou Dinabox" style={{ flex: 1 }} />
        <button type="submit">🔍 Buscar</button>
      </form>
      <ErrorBox error={list.error} />
      <Loading show={list.loading} />
      {list.data && list.data.length === 0 && <p className="muted">{search ? 'Nada encontrado.' : 'Nenhum cartão pronto ainda.'}</p>}
      <div className="queue-done-grid">
        {list.data?.map((c) => (
          <CardTile key={c.id} c={c} done canValues={false} onClick={() => onOpen(c.id)}
            columnName={c.sourceCard ? `Projeto #${c.sourceCard.number} está em "${c.sourceCard.column.name}"` : undefined}
            prod={c.dinaboxCode ? data.production[c.dinaboxCode] : undefined} />
        ))}
      </div>
      {list.data && list.data.length >= 300 && <p className="muted small">Mostrando os 300 mais recentes. Use a busca para achar os mais antigos.</p>}
    </Modal>
  );
}

/** Senha pedida ao arrastar para a direita um cartão que ainda não foi aprovado. */
function ApproveToMove({ card, to, onClose, onApproved }: { card: CardSummary; to: string | null; onClose: () => void; onApproved: () => void }) {
  const [pwd, setPwd] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function confirm() {
    if (!pwd || busy) return;
    setBusy(true);
    try {
      await api.post(`/board/cards/${card.id}/aprovar`, { password: pwd });
      onApproved();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal title={to ? 'Aprovar para mover' : 'Aprovar cartão'} onClose={onClose} actions={<>
      <button onClick={onClose}>✕ Cancelar</button>
      <button className="ok-solid" disabled={!pwd || busy} onClick={confirm}>{busy ? 'Conferindo…' : to ? `✓ Aprovar e mover para ${to}` : '✓ Aprovar'}</button>
    </>}>
      <p>{to ? <>Para mover <strong>{card.title}</strong> para <strong>{to}</strong>, digite a senha de aprovação.</> : <>Aprovar <strong>{card.title}</strong>: digite a senha de aprovação. Depois aparece o botão para mover para a próxima etapa.</>}</p>
      <label className="f">Senha de aprovação
        <input type="password" autoFocus value={pwd} onChange={(e) => setPwd(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && confirm()} autoComplete="off" />
      </label>
      {err && <div className="alert err" style={{ marginTop: 8 }}>{err}</div>}
      <p className="muted small">Depois de mover, o cartão não volta para a esquerda.</p>
    </Modal>
  );
}
