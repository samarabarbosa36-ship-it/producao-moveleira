import { PointerEvent as RPointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad, usePhone } from '../hooks';
import { ErrorBox, Loading, Modal, LotKindBadge, StatusBadge } from '../ui';
import { PieceModal } from './LotDetail';
import { MachiningShapes } from '../MachiningView';
import { faceUp } from '../faceUp';
import GcodeModal from '../GcodeModal';
import OffcutPicker from '../lots/OffcutPicker';
import { BandColors, EdgeBands, EdgeCell, EdgeLegend, bandColors, edgeSummary, planSides, screenSides } from './PlanEdges';

const CAN_GENERATE = ['IMPORTADO', 'EM_CONFERENCIA', 'AGUARDANDO_PLANO', 'PLANO_GERADO', 'COM_PENDENCIAS'];
const PLAN_STATUS: Record<string, [string, string]> = {
  RASCUNHO: ['Aguardando aprovação', 'warn'],
  APROVADO: ['Aprovado', 'ok'],
  SUBSTITUIDO: ['Substituído', ''],
};
const GRAIN: Record<string, string> = { NONE: 'Material sem veio', LENGTH: 'Veio no comprimento', WIDTH: 'Veio na largura' };
const pct = (n: number) => `${(n * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
/** O que o desenho mostra. */
type View = 'full' | 'tape' | 'plain' | 'A' | 'B';
const VIEWS: [View, string, string][] = [
  ['full', 'Completo', 'Fitas e usinagens como a peça vai na máquina (peça com usinagem só na face B vai virada)'],
  ['tape', 'Só fitagem', 'Esconde as usinagens e apaga as peças sem fita (também na impressão)'],
  ['plain', 'Sem furos', 'Esconde as usinagens'],
  ['A', 'Face A', 'Usinagens da face A, como no projeto'],
  ['B', 'Face B', 'Usinagens da face B, como no projeto'],
];
/** Setas da tela → direção no plano ([comprimento, largura]), com a chapa em pé ou deitada. */
const ARROWS: Record<'up' | 'side', Record<string, [number, number]>> = {
  up: { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] },
  side: { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] },
};
const LAND_KEY = 'pm_plano_deitado';
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

export default function CutPlan() {
  const { id } = useParams();
  const { can, me } = useAuth();
  const lot = useLoad(() => api.get(`/lots/${id}`), [id]);
  const versions = useLoad(() => api.get<any[]>(`/lots/${id}/cut-plans`), [id]);
  const [selected, setSelected] = useState<string | null>(null);
  const planId = selected ?? versions.data?.[0]?.id ?? null;
  const plan = useLoad(() => (planId ? api.get(`/cut-plans/${planId}`) : Promise.resolve(null)), [planId]);
  const other = useLoad(() => (planId ? api.get(`/cut-plans/${planId}/other-side`) : Promise.resolve(null)), [planId]);
  const [showOther, setShowOther] = useState(false);
  const [material, setMaterial] = useState('');
  const [sheetIdx, setSheetIdx] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [tab, setTab] = useState<'pecas' | 'chapas' | 'retalhos'>('pecas');
  const [showGenerate, setShowGenerate] = useState(false);
  const [showApprove, setShowApprove] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [piece, setPiece] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [selPl, setSelPl] = useState<string | null>(null);
  const [pendingSheet, setPendingSheet] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showLabels, setShowLabels] = useState(false);
  const [showGcode, setShowGcode] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [view, setView] = useState<View>('full');
  // No celular a chapa em 100% ocupa a largura da tela; o zoom aumenta a partir daí.
  const phone = usePhone();
  const [land, setLandState] = useState(() => localStorage.getItem(LAND_KEY) === '1');
  const setLand = (v: boolean) => { localStorage.setItem(LAND_KEY, v ? '1' : '0'); setLandState(v); };

  const p = plan.data as any;
  const sheets: any[] = useMemo(() => (p ? p.sheets.filter((s: any) => !material || s.material.id === material) : []), [p, material]);
  const colors = useMemo(() => bandColors(p?.sheets ?? []), [p]);
  useEffect(() => setSheetIdx(0), [planId, material]);
  const sheet = sheets[Math.min(sheetIdx, sheets.length - 1)];
  useEffect(() => {
    if (!pendingSheet) return;
    const i = sheets.findIndex((s) => s.id === pendingSheet);
    if (i >= 0) setSheetIdx(i);
    setPendingSheet(null);
  }, [sheets, pendingSheet]);

  // Setas do teclado no modo "Mover peças" (com uma peça escolhida): encostam a peça, como os botões.
  const pushRef = useRef<((d: [number, number]) => void) | null>(null);
  useEffect(() => {
    if (!editMode) return;
    const keys = ARROWS[land ? 'side' : 'up'];
    const onKey = (e: KeyboardEvent) => {
      const d = keys[e.key];
      const tag = (e.target as HTMLElement)?.tagName;
      if (!d || !pushRef.current || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      e.preventDefault();
      pushRef.current(d);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editMode, land]);
  if ((lot.loading && !lot.data) || (versions.loading && !versions.data)) return <Loading show />;
  if (lot.error || versions.error) return <ErrorBox error={lot.error ?? versions.error} />;
  const l = lot.data as any;
  const canGenerate = can('cutplans.manage') && CAN_GENERATE.includes(l.status);
  const canApprove = p?.status === 'RASCUNHO' && can('cutplans.approve') && l.status === 'PLANO_GERADO';
  const materials: any[] = p ? [...new Map(p.sheets.map((s: any) => [s.material.id, s.material])).values()] : [];
  const offcuts: { sheet: any; o: any; n: number }[] = sheets.flatMap((s) => (s.offcuts ?? []).map((o: any, i: number) => ({ sheet: s, o, n: i + 1 })));

  const canEdit = p?.status === 'RASCUNHO' && can('cutplans.manage') && l.status === 'PLANO_GERADO';
  // Conferência antes de aprovar (Michael 21/12): quem aprova abre e marca cada chapa.
  const checkedByMe = (s: any) => !!me && s.checkedBy?.id === me.id;
  const checkedCount = p ? p.sheets.filter(checkedByMe).length : 0;
  const nextUnchecked = p ? p.sheets.find((s: any) => !checkedByMe(s)) : null;
  const goToSheet = (s: any) => { setMaterial(''); setPendingSheet(s.id); };
  const toggleCheck = async (s: any) => {
    const wasChecked = checkedByMe(s);
    setErr(null);
    if (!wasChecked && s.material.glossySide && s.glossyUp == null) {
      setErr(`Chapa ${s.index}: escolha antes se o lado brilhante fica PARA CIMA ou PARA BAIXO na mesa da CNC.`);
      return;
    }
    try {
      await api.post(`/cut-plans/${planId}/sheets/${s.index}/check`, { checked: !wasChecked });
      await plan.reload();
      // Marcou: vai sozinho para a próxima chapa ainda não conferida.
      if (!wasChecked) {
        const nxt = p.sheets.find((x: any) => x.id !== s.id && !checkedByMe(x) && x.index > s.index) ?? p.sheets.find((x: any) => x.id !== s.id && !checkedByMe(x));
        if (nxt) goToSheet(nxt);
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  // Lado brilhante na mesa da CNC (Michael 22/12): pode mudar até depois de aprovado (a fábrica decide na hora).
  const canGloss = !!p && (p.status === 'RASCUNHO' || p.status === 'APROVADO') && can('cutplans.manage');
  const setGlossy = async (s: any, up: boolean | null, all: boolean) => {
    setErr(null);
    try {
      await api.post(`/cut-plans/${planId}/sheets/${s.index}/glossy`, { up, all });
      await plan.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const glossMissing = p ? p.sheets.filter((s: any) => s.material.glossySide && s.glossyUp == null) : [];
  const selIdx = sheet ? sheet.placements.findIndex((x: any) => x.id === selPl) : -1;
  const sel = selIdx >= 0 ? sheet.placements[selIdx] : null;
  const move = async (pl: any, body: Record<string, unknown>) => {
    setSaving(true);
    setErr(null);
    try {
      const r = await api.patch(`/cut-plans/${planId}/placements/${pl.id}`, body);
      setSelPl(pl.id);
      if (r.sheetId) setPendingSheet(r.sheetId);
      await Promise.all([plan.reload(), versions.reload()]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  // Setas: encosta a peça na direção (ver ARROWS) até a fresa de distância.
  const push = (dir: [number, number]) => {
    if (!sel || !sheet || saving) return;
    const to = slide(sel, sheet, dir);
    if (!to) {
      setErr('A peça já está encostada nessa direção.');
      return;
    }
    move(sel, { xMm: to.x, yMm: to.y });
  };
  const reset = async (all: boolean) => {
    if (!sheet) return;
    const ask = all
      ? 'Voltar o plano todo para como o sistema gerou? Todas as peças que você mexeu voltam para o lugar original.'
      : `Voltar a chapa ${sheet.index} para como o sistema gerou? As peças que você mexeu nela voltam para o lugar original.`;
    if (!window.confirm(ask)) return;
    setSaving(true);
    setErr(null);
    try {
      const r = await api.post(`/cut-plans/${planId}/reset`, all ? {} : { sheetId: sheet.id });
      setSelPl(null);
      if (r.sheetId) setPendingSheet(r.sheetId);
      await Promise.all([plan.reload(), versions.reload()]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  pushRef.current = sel ? push : null;

  const tapeOnly = view === 'tape';
  const drawnFace = view === 'full' ? 'UP' : view === 'A' || view === 'B' ? view : undefined;
  const arrows = ARROWS[land ? 'side' : 'up'];

  const afterChange = async (newPlan?: string) => {
    if (newPlan) setSelected(newPlan);
    await Promise.all([versions.reload(), lot.reload(), plan.reload(), other.reload()]);
  };

  return (
    <div className="cp">
      <div className="cp-head no-print">
        <div>
          <div className="cp-title">
            Lote <b>{l.code}</b> · Plano de corte <StatusBadge status={l.status} />
          </div>
          <div className="muted small">
            <Link to={`/lotes/${id}`}>← Voltar ao lote</Link> · {l.project.code} · {l.project.name}{l.client ? ` · ${l.client}` : ''}
          </div>
        </div>
        <div className="cp-actions">
          {versions.data && versions.data.length > 0 && (
            <select value={planId ?? ''} onChange={(e) => setSelected(e.target.value)} aria-label="Versão do plano">
              {versions.data.map((v) => (
                <option key={v.id} value={v.id}>v{v.version} · {PLAN_STATUS[v.status][0]} · {v.sheetCount} chapas · {pct(v.utilization)}</option>
              ))}
            </select>
          )}
          {canGenerate && <button className={p ? '' : 'primary'} onClick={() => setShowGenerate(true)}>⚡ Otimizar automaticamente</button>}
          {canApprove && (
            <button className="primary" onClick={() => setShowApprove(true)} title="Só aprova depois de conferir todas as chapas">
              ✔ Aprovar plano <span className="cp-check-count">{checkedCount}/{p.sheets.length} conferidas</span>
            </button>
          )}
          {p && (
            <div className="btn-group" role="group" aria-label="Saídas do plano">
              <button onClick={() => window.print()} title="Imprimir o plano (uma chapa por folha)">🖨 Imprimir</button>
              <button onClick={() => setShowLabels(true)} title="Etiquetas das peças e dos retalhos">🏷 Etiqueta</button>
              <button onClick={() => setShowExport(true)} title="G-code, ZIP, CSV e outras saídas">⇪ Exportar</button>
            </div>
          )}
        </div>
      </div>
      <ErrorBox error={err ?? plan.error} />

      {!p && !plan.loading && (
        <div className="panel no-print">
          <h2>Nenhum plano gerado</h2>
          {canGenerate ? (
            <p>Clique em <b>⚡ Otimizar automaticamente</b>. O sistema posiciona todas as peças sozinho, testando centenas de combinações, e fica com a que usa menos chapas e deixa as sobras mais inteiras. Ele usa o tamanho de chapa, a margem (refilo), o kerf (fresa) e o veio cadastrados em cada material.</p>
          ) : (
            <p className="muted">Você não tem permissão para gerar o plano, ou o lote está em uma etapa em que o plano não pode ser gerado.</p>
          )}
        </div>
      )}

      {p && (
        <>
          <div className="cp-info no-print">
            <div className="st cp-ver">
              <span>Versão</span>
              <b>v{p.version} <span className={`badge ${PLAN_STATUS[p.status][1]}`}>{p.approvedBy ? '✔ ' : '⏳ '}{PLAN_STATUS[p.status][0]}</span></b>
            </div>
            <div className="st"><span>Chapas</span><b>{p.sheets.length}</b></div>
            <div className="st"><span>Aproveitamento</span><b>{pct(p.utilization)}</b></div>
            <div className="st">
              <span>Peças no plano</span>
              <b>{p.sheets.reduce((s: number, x: any) => s + x.placements.length, 0)}{p.unplaced.length > 0 && <button className="link warn-text small" onClick={() => setShowSummary(true)}> + {p.unplaced.length} fora</button>}</b>
            </div>
            <div className="st grow">
              <span>Responsáveis</span>
              <div className="small">
                Gerado por <b>{p.createdBy.name}</b> em {fmtDate(p.createdAt)}
                {p.approvedBy && <> · aprovado por <b>{p.approvedBy.name}</b> em {fmtDate(p.approvedAt)}</>}
              </div>
            </div>
            <button className="link" onClick={() => setShowSummary(true)}>Resumo por material</button>
          </div>

          {glossMissing.length > 0 && (p.status === 'RASCUNHO' || p.status === 'APROVADO') && (
            <div className="alert warn no-print cp-check-banner">
              <div>✨ <b>{glossMissing.length} chapa{glossMissing.length > 1 ? 's' : ''} de material com lado brilhante sem escolha</b> de brilhante para cima ou para baixo na CNC (chapa{glossMissing.length > 1 ? 's' : ''} {glossMissing.slice(0, 12).map((x: any) => x.index).join(', ')}{glossMissing.length > 12 ? '…' : ''}).</div>
              <button className="primary" onClick={() => goToSheet(glossMissing[0])}>Ir para a chapa {glossMissing[0].index} →</button>
            </div>
          )}
          {canApprove && p.sheets.length > 0 && (
            checkedCount < p.sheets.length ? (
              <div className="alert warn no-print cp-check-banner">
                <div>
                  <b>Antes de aprovar, confira chapa por chapa.</b> Abra cada chapa, olhe as peças e as usinagens e clique em <b>“☐ Conferi esta chapa”</b>.
                  {' '}Conferidas por você: <b>{checkedCount} de {p.sheets.length}</b>.
                </div>
                {nextUnchecked && <button className="primary" onClick={() => goToSheet(nextUnchecked)}>Ir para a chapa {nextUnchecked.index} →</button>}
              </div>
            ) : (
              <div className="alert ok small no-print">✔ Você conferiu as {p.sheets.length} chapas. Já pode aprovar o plano.</div>
            )
          )}

          <OtherSideBanner data={other.data as any} plan={p} onOpen={() => setShowOther(true)} />

          <div className="cp-body no-print">
            <div className="cp-main">
              {sheet && (
                <div className="cp-sheetbar">
                  <div className="cp-nav">
                    <button disabled={sheetIdx <= 0} onClick={() => setSheetIdx(sheetIdx - 1)} aria-label="Chapa anterior">‹</button>
                    <span>Chapa <b>{sheet.index}</b> de {p.sheets.length}</span>
                    <button disabled={sheetIdx >= sheets.length - 1} onClick={() => setSheetIdx(sheetIdx + 1)} aria-label="Próxima chapa">›</button>
                  </div>
                  <div className="cp-sheetinfo">
                    <b>{sheet.material.name}</b>
                    <span>{fmtMm(sheet.widthMm)} × {fmtMm(sheet.lengthMm)} mm</span>
                    <span>{sheet.placements.length} peças</span>
                    <span>aproveitamento <b>{pct(Number(sheet.usedAreaMm2) / (Number(sheet.lengthMm) * Number(sheet.widthMm)))}</b></span>
                    {(sheet.offcuts ?? []).length > 0 && <span>{sheet.offcuts.length} retalho(s)</span>}
                    {sheet.material.grain !== 'NONE' && <span>{GRAIN[sheet.material.grain]}</span>}
                    {sheet.offcut && <span className="badge ok">Retalho {sheet.offcut.code}{sheet.offcut.location ? ` (${sheet.offcut.location})` : ''}</span>}
                    {sheet.offcut?.takenFromLotId === p.lot.id && <span className="badge err">⚠ {sheet.offcut.usedBy ? `${sheet.offcut.usedBy} usou este retalho${sheet.offcut.usedNote ? `: ${sheet.offcut.usedNote}` : ''}` : 'Este retalho foi liberado'}. Gere o plano de novo.</span>}
                  </div>
                  {canApprove ? (
                    <button className={checkedByMe(sheet) ? 'cp-check on' : 'cp-check'} onClick={() => toggleCheck(sheet)}
                      title={checkedByMe(sheet) ? `Conferida por você em ${fmtDate(sheet.checkedAt)}. Clique para desmarcar.` : 'Marque depois de olhar esta chapa'}>
                      {checkedByMe(sheet) ? '✔ Chapa conferida' : '☐ Conferi esta chapa'}
                    </button>
                  ) : sheet.checkedBy && p.status === 'RASCUNHO' ? (
                    <span className="badge ok small">✔ Conferida por {sheet.checkedBy.name}</span>
                  ) : null}
                  {canEdit && (
                    <button className={editMode ? 'primary' : ''} onClick={() => { setEditMode(!editMode); setSelPl(null); }}>
                      {editMode ? '✓ Concluir ajustes' : '✋ Mover peças'}
                    </button>
                  )}
                </div>
              )}
              {sheet?.material.glossySide && <GlossyBar sheet={sheet} sameMaterial={p.sheets.filter((x: any) => x.material.id === sheet.material.id).length} canSet={canGloss} onSet={setGlossy} />}
              <div className="cp-tools">
                <div className="cp-ctl">
                  <span>Mostrar</span>
                  <div className="seg mini" role="group" aria-label="Mostrar no desenho">
                    {VIEWS.map(([v, label, title]) => <button key={v} className={view === v ? 'on' : ''} title={title} onClick={() => setView(v)}>{label}</button>)}
                  </div>
                </div>
                <div className="cp-ctl">
                  <span>Chapa</span>
                  <div className="seg mini" role="group" aria-label="Posição da chapa">
                    <button className={land ? '' : 'on'} title="Em pé, como fica na máquina" onClick={() => setLand(false)}>Em pé</button>
                    <button className={land ? 'on' : ''} title="Deitada, como no Dinabox" onClick={() => setLand(true)}>Deitada</button>
                  </div>
                </div>
                <div className="cp-ctl">
                  <span>Zoom</span>
                  <div className="zoom">
                    <button aria-label="Diminuir zoom" onClick={() => setZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)])}>−</button>
                    <span>{Math.round(zoom * 100)}%</span>
                    <button aria-label="Aumentar zoom" onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)])}>+</button>
                  </div>
                </div>
              </div>
              {editMode && sheet && (
                <div className="cp-edit">
                  {sel ? (
                    <>
                      <b>Peça {sheet.index}.{selIdx + 1}</b>
                      <span className="small">{sel.piece.externalId}{sel.piece.pieceCode ? ` · ${sel.piece.pieceCode}` : ''} · {sel.piece.name} · {fmtMm(sel.piece.lengthMm)} × {fmtMm(sel.piece.widthMm)}</span>
                      <span className="cp-arrows" title="Encosta a peça na direção, a uma fresa de distância da vizinha ou na borda (também pelas setas do teclado)">
                        <button disabled={saving} onClick={() => push(arrows.ArrowLeft)} aria-label="Encostar para a esquerda">←</button>
                        <button disabled={saving} onClick={() => push(arrows.ArrowUp)} aria-label="Encostar para cima">↑</button>
                        <button disabled={saving} onClick={() => push(arrows.ArrowDown)} aria-label="Encostar para baixo">↓</button>
                        <button disabled={saving} onClick={() => push(arrows.ArrowRight)} aria-label="Encostar para a direita">→</button>
                      </span>
                      <button disabled={saving} onClick={() => move(sel, {})} title="O sistema procura o melhor espaço livre desta chapa para a peça">✨ Melhor lugar</button>
                      <button disabled={saving} onClick={() => move(sel, { rotated: !sel.rotated })}>↻ Girar 90°</button>
                      {sel.outline && <button disabled={saving} onClick={() => move(sel, { turned: !sel.turned })} title="Peça com formato real: girar 180° para encaixar em outra">↻ Girar 180°</button>}
                      <select disabled={saving} value="" onChange={(e) => e.target.value && move(sel, { sheetId: e.target.value })} aria-label="Mover para outra chapa">
                        <option value="">Mover para chapa…</option>
                        {p.sheets.filter((s: any) => s.material.id === sheet.material.id && s.id !== sheet.id).map((s: any) => (
                          <option key={s.id} value={s.id}>Chapa {s.index}</option>
                        ))}
                        <option value="new">Nova chapa</option>
                      </select>
                      <button className="link" onClick={() => setPiece(sel.piece.id)}>Detalhes</button>
                    </>
                  ) : (
                    <span className="small">Arraste uma peça para mover: ela encosta sozinha nas bordas e nas outras peças, na distância da fresa, e o contorno verde mostra onde ela vai ficar. Clique numa peça para usar as setas (encostar), o melhor lugar, girar ou mandar para outra chapa.</span>
                  )}
                  <span className="cp-reset">
                    <button disabled={saving || !p.hasOriginal || !sheet.changed} onClick={() => reset(false)}
                      title={!p.hasOriginal ? 'Este plano foi gerado antes desta opção: gere o plano de novo para poder redefinir.' : sheet.changed ? 'Volta esta chapa para como o sistema gerou' : 'Esta chapa está como o sistema gerou'}>↺ Redefinir chapa</button>
                    {p.hasOriginal && p.sheets.some((x: any) => x.changed) && <button className="link" disabled={saving} onClick={() => reset(true)}>Voltar o plano todo</button>}
                  </span>
                  {saving && <span className="muted small">Salvando…</span>}
                </div>
              )}
              {sheet ? (
                <>
                  <div className="cp-canvas">
                    <SheetSvg sheet={sheet} onPiece={setPiece} detailed land={land} colors={colors} tapeOnly={tapeOnly} machFace={drawnFace} hoverId={hover} onHover={setHover}
                      height={land || phone ? undefined : `max(460px, calc(${zoom} * (100vh - 190px)))`} width={land || phone ? `${zoom * 100}%` : undefined}
                      edit={editMode ? { selectedId: selPl, onSelect: (pl) => setSelPl(pl.id), onDrop: (pl, x, y) => move(pl, { xMm: x, yMm: y }) } : undefined} />
                  </div>
                  <EdgeLegend sheet={sheet} colors={colors} />
                  <div className="legend">
                    <span><i className="lg-pc" />Peça</span>
                    <span><i className="lg-flip" />Peça virada (face B para cima)</span>
                    {tapeOnly && <span><i className="lg-notape" />Peça sem fita</span>}
                    <span><i className="lg-off" />Sobra (retalho)</span>
                    <span><i className="lg-zero" />Zero da máquina</span>
                    {drawnFace && <HoleLegend />}
                    <details>
                      <summary>Como ler o desenho</summary>
                      {land
                        ? 'Chapa deitada, como no Dinabox: comprimento na horizontal, largura na vertical, zero da máquina em cima à esquerda.'
                        : 'Chapa em pé, como fica na máquina: largura na horizontal, comprimento na vertical, zero embaixo à esquerda (igual ao G-code).'}
                      {' '}No meio de cada peça fica o número dela; em cima e à direita, as medidas. Peça estreita: tudo numa linha só. Linha grossa colorida = lado com fita. Passe o mouse numa peça para ver código e nome, e clique para abrir os detalhes.
                      {view === 'full' && ' Em vermelho, as usinagens do lado que fica para cima: peça com usinagem só na face B vai VIRADA (fundo amarelo).'}
                      {(view === 'A' || view === 'B') && ` Em vermelho, as usinagens da face ${view}, como no projeto (sem virar a peça).`}
                    </details>
                  </div>
                </>
              ) : (
                <p className="muted">Nenhuma chapa para este material.</p>
              )}
            </div>

            <aside className="cp-side">
              <div className="seg mini cp-tabs" role="tablist">
                <button className={tab === 'pecas' ? 'on' : ''} onClick={() => setTab('pecas')}>Peças ({sheet?.placements.length ?? 0})</button>
                <button className={tab === 'chapas' ? 'on' : ''} onClick={() => setTab('chapas')}>Chapas ({sheets.length})</button>
                <button className={tab === 'retalhos' ? 'on' : ''} onClick={() => setTab('retalhos')}>Retalhos ({offcuts.length})</button>
              </div>
              {tab === 'pecas' && sheet && (
                <>
                  <div className="cp-side-h"><b>Chapa {sheet.index}</b> · {sheet.material.name}</div>
                  <SidePieces sheet={sheet} colors={colors} land={land} hoverId={hover} onHover={setHover} onPiece={editMode ? undefined : setPiece} />
                </>
              )}
              {tab !== 'pecas' && materials.length > 1 && (
                <select className="cp-mat" value={material} onChange={(e) => setMaterial(e.target.value)} aria-label="Material">
                  <option value="">Todos os materiais</option>
                  {materials.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              )}
              {tab !== 'pecas' && <div className="cp-list">
                {tab === 'chapas' && sheets.map((s, i) => (
                  <button key={s.id} className={`cp-thumb ${s === sheet ? 'on' : ''}`} onClick={() => setSheetIdx(i)}
                    title={`${s.material.name} · ${fmtMm(s.lengthMm)} × ${fmtMm(s.widthMm)} mm${s.material.grain !== 'NONE' ? ` · ${GRAIN[s.material.grain]}` : ''}`}>
                    <SheetSvg sheet={s} />
                    <div className="cp-thumb-info">
                      <b>Chapa {s.index}{canApprove && (checkedByMe(s) ? <span className="cp-thumb-ok" title="Conferida"> ✔</span> : <span className="cp-thumb-no" title="Falta conferir"> ☐</span>)}</b>
                      <span className="small">{s.material.name}</span>
                      <span className="small muted">{s.placements.length} peças · {pct(Number(s.usedAreaMm2) / (Number(s.lengthMm) * Number(s.widthMm)))}</span>
                      {s.offcut && <span className="badge ok small">Retalho {s.offcut.code}</span>}
                    </div>
                  </button>
                ))}
                {tab === 'retalhos' && (offcuts.length ? offcuts.map(({ sheet: s, o, n }) => (
                  <button key={`${s.id}-${n}`} className={`cp-thumb ${s === sheet ? 'on' : ''}`} onClick={() => setSheetIdx(sheets.indexOf(s))}>
                    <div className="cp-thumb-info">
                      <b>R {s.index}.{n} · {fmtMm(o.length)} × {fmtMm(o.width)} mm</b>
                      <span className="small">{s.material.name}</span>
                      <span className="small muted">Sobra da chapa {s.index}</span>
                    </div>
                  </button>
                )) : <p className="muted small">Nenhuma sobra acima do tamanho mínimo informado na geração.</p>)}
              </div>}
            </aside>
          </div>

          {/* Impressão: uma chapa por página A4 em pé, no estilo do Dinabox. */}
          <div className="print-only">
            {p.sheets.map((s: any) => (
              <div key={s.id} className={`print-sheet${s.material.glossySide ? ' gloss' : ''}`}>
                <div className="print-head">
                  <img src="/logo.png" alt="" />
                  <div>
                    <b>Paracatu Madeiras Production · Plano de corte</b>
                    <div className="small">Gerado por {p.createdBy.name} em {fmtDate(p.createdAt)} · {p.approvedBy ? <>Aprovado por <b>{p.approvedBy.name}</b> em {fmtDate(p.approvedAt)}</> : <b>NÃO APROVADO</b>}</div>
                  </div>
                </div>
                {s.material.glossySide && <GlossyPrint up={s.glossyUp} />}
                <InfoBoxes lot={l} plan={p} sheet={s} />
                <div className={`print-work${s.placements.length > 16 ? ' dense' : ''}`}>
                  <div><PieceTable sheet={s} colors={colors} /></div>
                  <div className="print-draw"><SheetSvg sheet={s} detailed print colors={colors} tapeOnly={tapeOnly} machFace={drawnFace} /><EdgeLegend sheet={s} colors={colors} />{drawnFace && <HoleLegend />}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {showGenerate && <GenerateModal lotId={id!} hasPlan={!!p} onClose={() => setShowGenerate(false)} onDone={(newId) => { setShowGenerate(false); setErr(null); afterChange(newId); }} />}
      {showOther && p && other.data && (
        <OtherSideModal plan={p} data={other.data as any} canEdit={can('cutplans.manage')} onPiece={setPiece}
          onClose={() => setShowOther(false)} onSaved={() => { setShowOther(false); other.reload(); }} />
      )}
      {showApprove && p && <ApproveModal plan={p} otherSide={(other.data as any)?.pending ?? 0} missing={p.sheets.filter((s: any) => !checkedByMe(s))}
        onGo={(s) => { setShowApprove(false); goToSheet(s); }} onClose={() => setShowApprove(false)} onDone={() => { setShowApprove(false); afterChange(); }} />}
      {showSummary && p && <SummaryModal plan={p} onPiece={(pid) => { setShowSummary(false); setPiece(pid); }} onClose={() => setShowSummary(false)} />}
      {showLabels && p && <LabelsModal plan={p} sheetIndex={sheet?.index} sheetCount={sheet?.placements.length ?? 0} onClose={() => setShowLabels(false)} />}
      {showExport && p && (
        <ExportModal sheetIndex={sheet?.index} onClose={() => setShowExport(false)}
          onPrint={() => { setShowExport(false); setTimeout(() => window.print(), 100); }}
          onLabels={() => { setShowExport(false); setShowLabels(true); }}
          onCam={() => { setShowExport(false); setShowGcode(true); }}
          onZip={() => api.download(`/cut-plans/${p.id}/gcode.zip`, `Lote ${l.code} - G-code.zip`).catch((e) => setErr((e as Error).message))}
          onCsv={() => { setShowExport(false); exportCsv(l, p); }} />
      )}
      {showGcode && p && sheet && <GcodeModal plan={p} sheetIndex={sheet.index} onClose={() => setShowGcode(false)} />}
      {piece && <PieceModal lotId={id!} pieceId={piece} onClose={() => setPiece(null)} onChanged={() => plan.reload()} />}
    </div>
  );
}

/**
 * Desenho de uma chapa em retrato (como a máquina vê). No plano guardado, x = comprimento e y = largura.
 * No modo detalhado mostra o número da peça (chapa.ordem), as medidas nas bordas e os lados com fita.
 */
interface EditProps {
  selectedId: string | null;
  onSelect: (pl: any) => void;
  onDrop: (pl: any, x: number, y: number) => void;
}

type R = { x: number; y: number; length: number; width: number; parts?: R[]; outline?: number[][] };
const rectsOf = (sheet: any, exceptId?: string): R[] =>
  sheet.placements.filter((o: any) => o.id !== exceptId).map((o: any) => ({ x: Number(o.xMm), y: Number(o.yMm), length: Number(o.lengthMm), width: Number(o.widthMm), parts: o.parts, outline: o.outline }));
/** Retângulos que a peça ocupa de fato (formato real: os do formato; senão, ela inteira). */
const occ = (r: R): R[] => (r.parts?.length ? r.parts : [r]);

/** Mesma conferência do servidor: dentro da área útil e com a fresa de distância das outras peças. */
function fits(r: R, others: R[], sheet: any) {
  const L = Number(sheet.lengthMm), W = Number(sheet.widthMm), m = Number(sheet.marginMm), k = Number(sheet.kerfMm);
  const t = 1e-3;
  if (r.x < m - t || r.y < m - t || r.x + r.length > L - m + t || r.y + r.width > W - m + t) return false;
  if (r.outline) {
    // Peça com contorno exato (ex.: par de trapézios encaixados): contra outra com contorno, confere pelo contorno.
    const poly = r.outline;
    if (!others.every((o) => !o.outline || polyDistance(poly, o.outline) >= k - t)) return false;
    others = others.filter((o) => !o.outline);
  }
  return others.every((o) => occ(o).every((q) => occ(r).every((a) =>
    a.x + a.length + k <= q.x + t || q.x + q.length + k <= a.x + t || a.y + a.width + k <= q.y + t || q.y + q.width + k <= a.y + t)));
}

/** Menor distância entre dois contornos (0 se se cruzam ou um está dentro do outro); igual ao servidor. */
function polyDistance(A: number[][], B: number[][]): number {
  const cr = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const crosses = (a: number[], b: number[], c: number[], d: number[]) => {
    const d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  };
  const inside = (poly: number[][], p: number[]) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  };
  const seg = (p: number[], a: number[], b: number[]) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const u = l2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    return Math.hypot(a[0] + dx * u - p[0], a[1] + dy * u - p[1]);
  };
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) if (crosses(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length])) return 0;
  if (inside(A, B[0]) || inside(B, A[0])) return 0;
  let d = Infinity;
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) d = Math.min(d, seg(A[i], B[j], B[(j + 1) % B.length]), seg(B[j], A[i], A[(i + 1) % A.length]));
  return d;
}

/** A peça (posição salva) levada para (x, y): retângulo, retângulos do formato e contorno juntos. */
function placedAt(pl: any, x: number, y: number): R {
  const dx = x - Number(pl.xMm), dy = y - Number(pl.yMm);
  return {
    x, y, length: Number(pl.lengthMm), width: Number(pl.widthMm),
    parts: pl.parts?.map((q: R) => ({ ...q, x: q.x + dx, y: q.y + dy })),
    outline: pl.outline?.map(([a, b]: number[]) => [a + dx, b + dy]),
  };
}

/**
 * Seta: empurra a peça na direção (dir no plano) até encostar, a uma fresa de distância, em outra peça ou no refilo.
 * Se ela está num lugar inválido (torta, em cima de outra), primeiro anda até o primeiro lugar livre.
 */
function slide(pl: any, sheet: any, dir: [number, number]): { x: number; y: number } | null {
  const others = rectsOf(sheet, pl.id);
  const x0 = Number(pl.xMm), y0 = Number(pl.yMm);
  const max = Math.max(Number(sheet.lengthMm), Number(sheet.widthMm));
  const ok = (t: number) => fits(placedAt(pl, x0 + dir[0] * t, y0 + dir[1] * t), others, sheet);
  let good = 0;
  if (!ok(0)) {
    while (good <= max && !ok(good)) good += 1;
    if (good > max) return null;
  }
  // Passos de 5 mm até bater (peça mais fina + 2 fresas é maior que isso) e depois busca até 0,01 mm.
  const step = 5;
  while (good + step <= max && ok(good + step)) good += step;
  let bad = good + step;
  while (bad - good > 0.01) {
    const mid = (good + bad) / 2;
    if (ok(mid)) good = mid;
    else bad = mid;
  }
  good = Math.floor(good * 100) / 100;
  if (good < 0.05) return null;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const to = { x: r3(x0 + dir[0] * good), y: r3(y0 + dir[1] * good) };
  return fits(placedAt(pl, to.x, to.y), others, sheet) ? to : null;
}

/**
 * Onde a peça arrastada fica: encosta nas bordas/vizinhas quando perto e, se o lugar não serve (em cima de outra
 * ou sem a fresa de distância), procura o lugar livre mais perto do mouse entre as posições "encostadas".
 */
function bestDrop(pl: any, rawX: number, rawY: number, sheet: any, others: R[]): { x: number; y: number; ok: boolean } {
  const L = Number(sheet.lengthMm), W = Number(sheet.widthMm), m = Number(sheet.marginMm), k = Number(sheet.kerfMm);
  const w = Number(pl.lengthMm), h = Number(pl.widthMm);
  // Bordas que contam: as dos retângulos que as peças ocupam de fato (peça em L: as do formato).
  const occs = others.flatMap(occ);
  const myParts = occ(placedAt(pl, 0, 0)); // retângulos da peça em relação ao canto dela
  const xs = [m, L - m, ...occs.flatMap((o) => [o.x - k, o.x + o.length + k])];
  const ys = [m, W - m, ...occs.flatMap((o) => [o.y - k, o.y + o.width + k])];
  // Candidatos: o canto da peça (ou de uma parte do formato) encostado em cada borda.
  const candX = new Set<number>([rawX]), candY = new Set<number>([rawY]);
  for (const q of myParts) {
    for (const e of xs) [e - q.x, e - q.x - q.length].forEach((v) => candX.add(Math.round(v * 1000) / 1000));
    for (const e of ys) [e - q.y, e - q.y - q.width].forEach((v) => candY.add(Math.round(v * 1000) / 1000));
  }
  const tol = Math.max(L, W) / 90;
  const sx = snap(rawX, w, xs, tol), sy = snap(rawY, h, ys, tol);
  if (fits(placedAt(pl, sx, sy), others, sheet)) return { x: sx, y: sy, ok: true };
  const radius = Math.max(L, W) / 8;
  const nx = [...candX].filter((v) => Math.abs(v - rawX) <= radius);
  const ny = [...candY].filter((v) => Math.abs(v - rawY) <= radius);
  let best: { x: number; y: number; d: number } | null = null;
  for (const x of nx) for (const y of ny) {
    const d = Math.hypot(x - rawX, y - rawY);
    if (best && d >= best.d) continue;
    if (fits(placedAt(pl, x, y), others, sheet)) best = { x, y, d };
  }
  return best ? { x: best.x, y: best.y, ok: true } : { x: sx, y: sy, ok: false };
}

/** Encosta na borda útil ou a uma fresa de distância das outras peças, quando estiver perto. */
function snap(v: number, size: number, edges: number[], tol: number) {
  let best = v, d = tol;
  for (const e of edges) for (const c of [e, e - size]) if (Math.abs(c - v) < d) [best, d] = [c, Math.abs(c - v)];
  return Math.round(best * 10) / 10;
}

function SheetSvg({ sheet, detailed, onPiece, edit, machFace, hoverId, onHover, height, width, print, colors, tapeOnly, land }: {
  sheet: any; detailed?: boolean; onPiece?: (id: string) => void; edit?: EditProps; machFace?: 'UP' | 'A' | 'B';
  hoverId?: string | null; onHover?: (id: string | null) => void; height?: string; width?: string; print?: boolean;
  colors?: BandColors; tapeOnly?: boolean; land?: boolean;
}) {
  // Em retrato, como a máquina vê a chapa: largura na horizontal (X da CNC), comprimento na vertical (Y da CNC, para cima),
  // origem no canto de baixo à esquerda. O plano continua guardado com x = comprimento e y = largura;
  // o grupo de baixo gira esse sistema: (x, y) → (y, L − x). É o mesmo posicionamento do G-code.
  // Deitada (land, como no Dinabox) é o próprio sistema do plano, sem giro: zero em cima à esquerda.
  const L = Number(sheet.lengthMm);
  const W = Number(sheet.widthMm);
  const m = Number(sheet.marginMm);
  const k = Number(sheet.kerfMm);
  // No papel as letras saem maiores (pedido do Michael 10/12: o pessoal não conseguia ler).
  const font = (Math.max(L, W) / 56) * (print ? 1.2 : 1);
  // Faixa da fita: larga o bastante para ver de longe, sem tomar a peça estreita.
  const bandOf = (pl: any) => Math.min(Math.max(L, W) / 130, Math.min(Number(pl.lengthMm), Number(pl.widthMm)) / 7);
  // O mesmo desenho existe na tela e na impressão: ids separados, senão o recorte some no papel.
  const clipPrefix = print ? 'clip-p' : 'clip';
  const svgRef = useRef<SVGSVGElement>(null);
  const planRef = useRef<SVGGElement>(null);
  const [drag, setDrag] = useState<{ pl: any; ox: number; oy: number; x: number; y: number; moved: boolean; ok?: boolean } | null>(null);

  const toMm = (e: RPointerEvent) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(planRef.current!.getScreenCTM()!.inverse());
  };
  const startDrag = (e: RPointerEvent, pl: any) => {
    if (!edit) return;
    e.preventDefault();
    const p = toMm(e);
    svgRef.current!.setPointerCapture(e.pointerId);
    setDrag({ pl, ox: p.x - Number(pl.xMm), oy: p.y - Number(pl.yMm), x: Number(pl.xMm), y: Number(pl.yMm), moved: false });
  };
  const others = drag ? rectsOf(sheet, drag.pl.id) : [];
  const moveDrag = (e: RPointerEvent) => {
    if (!drag) return;
    const p = toMm(e);
    const b = bestDrop(drag.pl, p.x - drag.ox, p.y - drag.oy, sheet, others);
    setDrag({ ...drag, x: b.x, y: b.y, ok: b.ok, moved: true });
  };
  const endDrag = () => {
    if (!drag || !edit) return;
    if (drag.moved && drag.ok === false) {
      // Sem lugar livre perto do mouse: a peça fica onde estava.
    } else if (drag.moved && (Math.abs(drag.x - Number(drag.pl.xMm)) > 0.05 || Math.abs(drag.y - Number(drag.pl.yMm)) > 0.05)) {
      edit.onDrop(drag.pl, drag.x, drag.y);
    } else {
      edit.onSelect(drag.pl);
    }
    setDrag(null);
  };
  const gdx = drag ? drag.x - Number(drag.pl.xMm) : 0, gdy = drag ? drag.y - Number(drag.pl.yMm) : 0;
  const ghost: R | null = drag && placedAt(drag.pl, drag.x, drag.y);
  const ghostOk = drag ? (drag.ok ?? fits(ghost!, others, sheet)) : false;
  // Retângulo do plano (x, y, comprimento, largura) na tela.
  const scr = (x: number, y: number, w: number, h: number) => (land ? { sx: x, sy: y, sw: w, sh: h } : { sx: y, sy: L - x - w, sw: h, sh: w });
  const VW = land ? L : W, VH = land ? W : L;
  // Espaço em cima e à direita para as medidas da chapa.
  const cota = detailed ? font * 1.9 : 0, brd = detailed ? font * 0.25 : 0;

  return (
    <svg ref={svgRef} viewBox={`${-brd} ${-cota} ${VW + brd + cota} ${VH + cota + brd}`} className={`${detailed ? 'sheet-svg' : 'sheet-svg mini'}${edit ? ' editing' : ''}`} role="img" aria-label={`Chapa ${sheet.index}`} preserveAspectRatio="xMidYMin meet"
      style={height ? { height, width: 'auto' } : width ? { width, maxWidth: 'none' } : undefined}
      onPointerMove={edit ? moveDrag : undefined} onPointerUp={edit ? endDrag : undefined} onPointerCancel={() => setDrag(null)}>
      <g ref={planRef} transform={land ? undefined : `matrix(0 -1 1 0 0 ${L})`}>
        <rect x={0} y={0} width={L} height={W} className="sheet" />
        {m > 0 && <rect x={m} y={m} width={L - 2 * m} height={W - 2 * m} className="trim" />}
        {(sheet.offcuts ?? []).map((o: any, i: number) => <rect key={`o${i}`} x={o.x} y={o.y} width={o.length} height={o.width} className="off" />)}
        {sheet.placements.map((pl: any) => {
          const x = Number(pl.xMm), y = Number(pl.yMm), w = Number(pl.lengthMm), h = Number(pl.widthMm);
          const pc = pl.piece;
          const flipped = faceUp(pc.machining) === 'B';
          const pcClass = `pc${flipped ? ' flip' : ''}${tapeOnly && !edgeSummary(pc) ? ' no-tape' : ''}`;
          return (
            <g key={pl.id} onClick={!edit && onPiece ? () => onPiece(pl.piece.id) : undefined}
              onPointerDown={edit ? (e) => startDrag(e, pl) : undefined}
              onMouseEnter={onHover ? () => onHover(pl.id) : undefined} onMouseLeave={onHover ? () => onHover(null) : undefined}
              className={`${onPiece || edit ? 'clickable' : ''}${edit?.selectedId === pl.id || hoverId === pl.id ? ' selected' : ''}${drag?.pl.id === pl.id ? ' dragging' : ''}`}>
              {pl.outline ? (
                // Formato real (peça em L, canto cortado): o canto que sobra fica livre para outras peças.
                <polygon points={pl.outline.map((q: number[]) => q.join(',')).join(' ')} className={pcClass}>
                  {detailed && <title>{pieceTitle(pl)}</title>}
                </polygon>
              ) : (
                <rect x={x} y={y} width={w} height={h} className={pcClass}>
                  {detailed && <title>{pieceTitle(pl)}</title>}
                </rect>
              )}
              {detailed && pl.outline && (
                <clipPath id={`${clipPrefix}-${pl.id}`}><polygon points={pl.outline.map((q: number[]) => q.join(',')).join(' ')} /></clipPath>
              )}
              {detailed && (
                <g clipPath={pl.outline ? `url(#${clipPrefix}-${pl.id})` : undefined}>
                  <EdgeBands pl={pl} flipped={flipped} t={bandOf(pl)} colors={colors} />
                </g>
              )}
              {detailed && machFace && (
                // Sistema da peça (X = comprimento, Y = largura). Girada: mesmo giro usado nas fitas e no G-code.
                <g transform={machTransform(pl, x, y, w, h)} className="mach">
                  <g transform={machFace === 'UP' && flipped ? `matrix(-1 0 0 -1 ${Number(pc.lengthMm)} ${Number(pc.widthMm)})` : undefined}>
                    <MachiningShapes machining={pc.machining} face={machFace === 'UP' ? (flipped ? 'B' : 'A') : machFace} L={Number(pc.lengthMm)} W={Number(pc.widthMm)} strokeMm={Math.max(L, W) / 700} minR={Math.max(L, W) / 260} sized ncPaths={pc.ncPaths} />
                  </g>
                </g>
              )}
            </g>
          );
        })}
        {ghost && drag?.moved && (
          drag.pl.outline
            ? <polygon points={drag.pl.outline.map(([a, b]: number[]) => `${a + gdx},${b + gdy}`).join(' ')} className={`ghost ${ghostOk ? 'ok' : 'bad'}`} />
            : <rect x={ghost.x} y={ghost.y} width={ghost.length} height={ghost.width} className={`ghost ${ghostOk ? 'ok' : 'bad'}`} />
        )}
      </g>
      {detailed && (sheet.offcuts ?? []).map((o: any, i: number) => {
        const r = scr(o.x, o.y, o.length, o.width);
        const vertical = r.sh > r.sw * 1.5;
        const cx = r.sx + r.sw / 2, cy = r.sy + r.sh / 2;
        const label = `R ${sheet.index}.${i + 1} · ${fmtMm(o.length)} × ${fmtMm(o.width)}`;
        const fs = Math.min(font, (Math.max(r.sw, r.sh) * 0.9) / (label.length * 0.56), Math.min(r.sw, r.sh) * 0.5);
        return (
          <text key={`ot${i}`} x={cx} y={cy} fontSize={fs} textAnchor="middle" dominantBaseline="middle" className="off-t" transform={vertical ? `rotate(-90 ${cx} ${cy})` : undefined}>{label}</text>
        );
      })}
      {detailed && sheet.placements.map((pl: any, i: number) => {
        // Formato real: número e nome no maior retângulo do formato (o meio do retângulo pode ser o canto vazio).
        const big = pl.parts?.length ? pl.parts.reduce((m: R, q: R) => (q.length * q.width > m.length * m.width ? q : m)) : null;
        const pc = pl.piece;
        const flipped = faceUp(pc.machining) === 'B';
        const taped = (land ? planSides : screenSides)(pl, flipped);
        const band = bandOf(pl) * 1.5; // a faixa e a folga dela até a borda
        const r = big ? scr(big.x, big.y, big.length, big.width) : scr(Number(pl.xMm), Number(pl.yMm), Number(pl.lengthMm), Number(pl.widthMm));
        // Os textos ficam no espaço livre, sem encostar nas faixas de fita.
        if (taped.left) { r.sx += band; r.sw -= band; }
        if (taped.right) r.sw -= band;
        if (taped.top) { r.sy += band; r.sh -= band; }
        if (taped.bottom) r.sh -= band;
        const full = scr(Number(pl.xMm), Number(pl.yMm), Number(pl.lengthMm), Number(pl.widthMm));
        const hDim = fmtMm(full.sw), vDim = fmtMm(full.sh); // medidas da peça (retângulo do CSV), mesmo no formato real
        const num = `${sheet.index}.${i + 1}`;
        const cx = r.sx + r.sw / 2, cy = r.sy + r.sh / 2;
        const wide = (t: string) => t.length * 0.58; // largura aproximada do texto, em tamanhos de letra

        // Como no Dinabox: número no meio, medida de cima e medida da direita.
        const f = Math.min(font, r.sh / 3.2, r.sw / (wide(num) * 1.15 + 2.6), (r.sw * 0.9) / wide(hDim), (r.sh * 0.9) / wide(vDim));
        if (f >= font * 0.8) {
          const showB = flipped && r.sh > f * 5;
          const rx = r.sx + r.sw - f * 0.75;
          // Peça estreita: o número sai um pouco do meio para não encostar na medida da direita.
          const nx = Math.min(cx, rx - f * 0.75 - (f * 1.15 * wide(num)) / 2);
          return (
            <g key={`t${pl.id}`}>
              <text x={cx} y={r.sy + f * 0.8} fontSize={f} textAnchor="middle" dominantBaseline="middle" className="dim">{hDim}</text>
              <text x={rx} y={cy} fontSize={f} textAnchor="middle" dominantBaseline="middle" className="dim" transform={`rotate(-90 ${rx} ${cy})`}>{vDim}</text>
              <text x={nx} y={cy + (r.sh < f * 4.5 ? f * 0.45 : 0)} fontSize={f * 1.15} textAnchor="middle" dominantBaseline="middle" fontWeight={700}>{num}</text>
              {showB && <text x={nx} y={cy + f * 1.25} fontSize={f * 0.7} textAnchor="middle" dominantBaseline="middle" fontWeight={700} className="flip-t">VIRADA</text>}
            </g>
          );
        }
        // Peça estreita: uma linha só ao longo dela, número e medidas; se não couber legível, só o número, maior.
        const vertical = r.sh > r.sw;
        const long = vertical ? r.sh : r.sw, short = vertical ? r.sw : r.sh;
        const dims = `${fmtMm(Math.max(full.sw, full.sh))} × ${fmtMm(Math.min(full.sw, full.sh))}`;
        const fNum = Math.min(font * 1.15, short * 0.9, (long * 0.92) / wide(num));
        const fLine = Math.min(font, short * 0.9, (long * 0.94) / (wide(num) + wide(dims) + 1.2));
        const withDims = fLine >= Math.min(font * 0.5, fNum * 0.8);
        return (
          <text key={`t${pl.id}`} x={cx} y={cy} fontSize={withDims ? fLine : fNum} textAnchor="middle" dominantBaseline="middle" transform={vertical ? `rotate(-90 ${cx} ${cy})` : undefined}>
            <tspan fontWeight={700}>{num}</tspan>
            {withDims && <tspan className="dim" dx={fLine * 0.9}>{dims}</tspan>}
          </text>
        );
      })}
      {detailed && (
        <g className="cota">
          <line x1={0} y1={-font * 0.45} x2={VW} y2={-font * 0.45} />
          <text x={VW / 2} y={-font * 1.15} fontSize={font} textAnchor="middle" dominantBaseline="middle">{fmtMm(VW)} mm</text>
          <line x1={VW + font * 0.45} y1={0} x2={VW + font * 0.45} y2={VH} />
          <text x={VW + font * 1.15} y={VH / 2} fontSize={font} textAnchor="middle" dominantBaseline="middle" transform={`rotate(-90 ${VW + font * 1.15} ${VH / 2})`}>{fmtMm(VH)} mm</text>
        </g>
      )}
      {detailed && <circle cx={0} cy={land ? 0 : L} r={font * 0.4} className="origin-dot" />}
    </svg>
  );
}

function pieceTitle(pl: any) {
  const pc = pl.piece;
  const giro = pl.rotated ? (pl.turned ? ' (girada 270°)' : ' (girada 90°)') : pl.turned ? ' (girada 180°)' : '';
  return `${pc.externalId} · ${pc.pieceCode ?? ''} ${pc.name}\n${fmtMm(pc.lengthMm)} × ${fmtMm(pc.widthMm)} mm${giro}${pl.outline ? ' · formato real' : ''}\n${pc.furnitureName ?? ''} ${pc.moduleCode ?? ''}`;
}

/** Sistema da peça → chapa, com giro de 90° (rotated) e/ou 180° (turned), igual ao G-code. */
function machTransform(pl: any, x: number, y: number, w: number, h: number) {
  if (pl.rotated) return pl.turned ? `translate(${x + w} ${y}) rotate(90)` : `translate(${x} ${y + h}) rotate(-90)`;
  return pl.turned ? `translate(${x + w} ${y + h}) rotate(180)` : `translate(${x} ${y})`;
}

/** Aba Peças: medidas, nome, código e fita de cada peça da chapa. */
function SidePieces({ sheet, colors, land, hoverId, onHover, onPiece }: {
  sheet: any; colors: BandColors; land: boolean; hoverId: string | null; onHover: (id: string | null) => void; onPiece?: (id: string) => void;
}) {
  return (
    <ul className="cp-plist">
      {sheet.placements.map((pl: any, i: number) => {
        const pc = pl.piece;
        const flipped = faceUp(pc.machining) === 'B';
        return (
          <li key={pl.id} className={`${hoverId === pl.id ? 'sel' : ''}${onPiece ? ' clickable' : ''}`} title={onPiece ? 'Clique para ver detalhes e fitas' : undefined}
            onMouseEnter={() => onHover(pl.id)} onMouseLeave={() => onHover(null)} onClick={onPiece ? () => onPiece(pc.id) : undefined}>
            <b className="n">{sheet.index}.{i + 1}</b>
            <div>
              <div className="m"><b>{fmtMm(pc.lengthMm)} × {fmtMm(pc.widthMm)}</b>{flipped && <span className="v">virada</span>}</div>
              <div className="nm">{pc.pieceCode ? `${pc.pieceCode} - ` : ''}{pc.name}</div>
              <div className="c">{pc.externalId}{pc.moduleCode ? ` · ${pc.moduleCode}` : ''}</div>
            </div>
            <EdgeCell pl={pl} flipped={flipped} colors={colors} land={land} />
          </li>
        );
      })}
    </ul>
  );
}

/** Lista das peças no plano impresso, ao lado do desenho (como no Dinabox). */
function PieceTable({ sheet, colors }: { sheet: any; colors: BandColors }) {
  return (
    <table className="cp-ptable">
      <thead><tr><th>Nº</th><th>Código</th><th>Peça</th><th className="num">C</th><th className="num">L</th><th>Fita</th><th title="Face para cima na máquina">F</th></tr></thead>
      <tbody>
        {sheet.placements.map((pl: any, i: number) => {
          const pc = pl.piece;
          const up = faceUp(pc.machining);
          return (
            <tr key={pl.id}>
              <td><b>{sheet.index}.{i + 1}</b></td>
              <td>{pc.externalId}</td>
              <td className="nm">{pc.pieceCode ? `${pc.pieceCode} - ` : ''}{pc.name}{pc.moduleCode ? <span className="muted"> · {pc.moduleCode}</span> : null}</td>
              <td className="num">{fmtMm(pc.lengthMm)}</td>
              <td className="num">{fmtMm(pc.widthMm)}</td>
              <td><EdgeCell pl={pl} flipped={up === 'B'} colors={colors} /></td>
              <td>{up === 'B' ? <b className="warn-text">B</b> : 'A'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Legenda dos tamanhos de furo no desenho. */
function HoleLegend() {
  return (
    <div className="hole-legend">
      <span><svg viewBox="-12 -12 24 24"><circle r={3.5} /></svg> furo até 6 mm</span>
      <span><svg viewBox="-12 -12 24 24"><circle r={6.5} /></svg> furo de 8 a 20 mm</span>
      <span><svg viewBox="-12 -12 24 24"><circle r={10.5} /></svg> furo de 25 mm ou mais</span>
      <span><i className="cut-swatch" /> rasgo e contorno</span>
      <span><i className="aspire-swatch" /> programa do Aspire</span>
      <span><i className="out-swatch" /> fora da peça (conferir)</span>
    </div>
  );
}

/** Peças da chapa com furo ou rasgo que não atravessa na face que fica para cima: essa furação sai no lado de cima. */
function topDrilled(sheet: any): number {
  let n = 0;
  for (const pl of sheet.placements) {
    const m = pl.piece.machining;
    if (!m || typeof m !== 'object') continue;
    const ops = (m as any)[faceUp(m)];
    if (!Array.isArray(ops)) continue;
    const th = Number(pl.piece.thicknessMm ?? sheet.material.thicknessMm);
    if (ops.some((op: any) => /^[FR]/.test(String(op?.t ?? '')) && !(typeof op.z === 'number' && op.z * 10 >= th - 0.01))) n++;
  }
  return n;
}

/** Escolha do lado brilhante da chapa na mesa da CNC (material marcado com lado brilhante). */
function GlossyBar({ sheet, sameMaterial, canSet, onSet }: { sheet: any; sameMaterial: number; canSet: boolean; onSet: (s: any, up: boolean | null, all: boolean) => Promise<void> }) {
  const [all, setAll] = useState(false);
  const up = sheet.glossyUp;
  const holes = topDrilled(sheet);
  return (
    <div className={`gloss-bar${up == null ? ' need' : ''}`}>
      <div className="gloss-title">✨ Lado brilhante na mesa da CNC</div>
      {canSet ? (
        <div className="seg gloss-seg" role="group" aria-label="Lado brilhante">
          <button className={up === true ? 'on' : ''} onClick={() => onSet(sheet, true, all)}>⬆ Para cima</button>
          <button className={up === false ? 'on' : ''} onClick={() => onSet(sheet, false, all)}>⬇ Para baixo</button>
        </div>
      ) : (
        <b>{up == null ? 'Não escolhido' : up ? '⬆ Para cima' : '⬇ Para baixo'}</b>
      )}
      {canSet && sameMaterial > 1 && (
        <label className="small"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> aplicar nas {sameMaterial} chapas de {sheet.material.name}</label>
      )}
      <span className="small muted">
        {up == null ? 'Escolha antes de conferir a chapa. ' : ''}
        {holes > 0 ? <>A furação que não atravessa ({holes} peça{holes > 1 ? 's' : ''}) sai no lado de <b>CIMA</b>.</> : 'Nenhuma peça desta chapa tem furação que não atravessa.'}
      </span>
    </div>
  );
}

/** Aviso grande no plano impresso para o operador da CNC. */
function GlossyPrint({ up }: { up: boolean | null }) {
  return (
    <div className={`print-gloss${up == null ? ' none' : ''}`}>
      {up == null ? 'LADO BRILHANTE: NÃO ESCOLHIDO — PERGUNTE ANTES DE CORTAR' : up ? '⬆ LADO BRILHANTE PARA CIMA ⬆' : '⬇ LADO BRILHANTE PARA BAIXO ⬇'}
    </div>
  );
}

/** Quadros de informação do topo (Lote · Material · Chapa), como no Dinabox. */
function InfoBoxes({ lot, plan, sheet }: { lot: any; plan: any; sheet: any }) {
  const area = Number(sheet.lengthMm) * Number(sheet.widthMm);
  return (
    <div className="cp-boxes">
      <div>
        <h4>Lote</h4>
        <div>Lote <b>{lot.code}</b> · plano v{plan.version} <LotKindBadge lot={lot} /></div>
        <div>{lot.project.name}{lot.client ? ` · ${lot.client}` : ''}</div>
        <div>{plan.approvedBy ? <>Aprovado por <b>{plan.approvedBy.name}</b></> : <b className="warn-text">Plano não aprovado</b>}</div>
      </div>
      <div>
        <h4>Material</h4>
        <div><b>{sheet.material.name}</b></div>
        <div>Espessura: {fmtMm(sheet.material.thicknessMm)} mm</div>
        <div>{GRAIN[sheet.material.grain] ?? ''}</div>
        {sheet.material.glossySide && <div><b>{sheet.glossyUp == null ? '✨ Brilhante: NÃO ESCOLHIDO' : `✨ Brilhante para ${sheet.glossyUp ? 'CIMA' : 'BAIXO'}`}</b></div>}
      </div>
      <div>
        <h4>Chapa {sheet.index} de {plan.sheets.length}{sheet.offcut ? <span className="badge ok" style={{ marginLeft: 6 }}>Retalho {sheet.offcut.code}</span> : null}</h4>
        <div>{fmtMm(sheet.widthMm)} × {fmtMm(sheet.lengthMm)} mm{sheet.offcut ? ` · retalho do estoque${sheet.offcut.location ? ` (${sheet.offcut.location})` : ''}` : ''}</div>
        <div>Aproveitamento: <b>{pct(Number(sheet.usedAreaMm2) / area)}</b></div>
        <div>{sheet.placements.length} peças · {(sheet.offcuts ?? []).length} retalho(s)</div>
      </div>
    </div>
  );
}

function GenerateModal({ lotId, hasPlan, onClose, onDone }: { lotId: string; hasPlan: boolean; onClose: () => void; onDone: (id: string) => void }) {
  const [minL, setMinL] = useState('500');
  const [minW, setMinW] = useState('500');
  const [useStock, setUseStock] = useState(true);
  const [useShapes, setUseShapes] = useState(true);
  const [stock, setStock] = useState<number | null>(null);
  // Retalhos escolhidos para este lote (os já reservados vêm marcados).
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [pickOpen, setPickOpen] = useState(false);
  useEffect(() => {
    api.get<any[]>(`/offcuts?status=DISPONIVEL&livresPara=${lotId}`).then((r) => setChosen(r.filter((o) => o.reservedLot?.id === lotId && !o.reservedAuto).map((o) => o.id))).catch(() => setChosen([]));
  }, [lotId]);
  // Sobra mínima padrão e "trabalhar com retalhos" vêm da máquina (Configurações).
  useEffect(() => {
    api.get<any>('/machines/default').then((m) => { setMinL(String(Number(m.minOffcutLengthMm))); setMinW(String(Number(m.minOffcutWidthMm))); setUseStock(m.useOffcuts !== false); }).catch(() => undefined);
    api.get<any>('/offcuts?status=DISPONIVEL').then((r) => setStock((Array.isArray(r) ? r : r.items ?? []).length)).catch(() => undefined);
  }, []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [options, setOptions] = useState<any[] | null>(null);
  const settings = { minOffcutLengthMm: minL, minOffcutWidthMm: minW, useOffcuts: useStock, useShapes, offcutIds: chosen ?? [] };
  // Guarda a escolha no lote (o retalho fica reservado e outros lotes não usam).
  const saveChosen = async () => { if (chosen) await api.put(`/lots/${lotId}/retalhos`, { offcutIds: chosen }); };
  const run = async (strategy?: string, alternative?: number) => {
    setBusy(true);
    setErr(null);
    try {
      await saveChosen();
      const r = await api.post(`/lots/${lotId}/cut-plans`, { ...settings, ...(strategy ? { strategy, alternative } : {}) });
      onDone(r.id);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  // Monta as opções (nada é salvo); o Michael compara e escolhe uma.
  const compare = async () => {
    setBusy(true);
    setErr(null);
    try {
      setOptions(await api.post<any[]>(`/lots/${lotId}/cut-plans/options`, settings));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (options) {
    const fewest = Math.min(...options.map((o) => o.sheetCount));
    // Selo "menos chapas" só quando as opções não empatam.
    const tie = options.every((o) => o.sheetCount === fewest);
    return (
      <Modal title="Escolha a organização do plano" onClose={onClose} wide
        actions={<><button onClick={() => setOptions(null)} disabled={busy}>← Voltar</button><button onClick={onClose}>Cancelar</button></>}>
        <ErrorBox error={err} />
        <p className="small">
          Cada opção é o lote inteiro organizado de um jeito. Compare as chapas e clique em <b>Usar esta</b>; ela vira a nova versão do plano
          (dá para mover peças depois, como sempre).{options.length < 3 && ' Opções que deram o mesmo plano aparecem uma vez só.'}
        </p>
        <div className="opt-grid">
          {options.map((o) => (
            <div key={`${o.strategy}${o.alternative}`} className={`opt-card${o.sheetCount === fewest && !tie ? ' best' : ''}`}>
              <h3>{o.label}{o.sheetCount === fewest && !tie && <span className="badge ok" style={{ marginLeft: 8 }}>menos chapas</span>}</h3>
              <span className="muted small">{o.description}</span>
              <div className="opt-stats">
                <div>Chapas<b>{o.sheetCount}</b></div>
                <div>Aproveitamento<b>{pct(o.utilization)}</b></div>
                <div>Retalhos<b>{o.offcutCount}</b>{o.largestOffcut ? <span className="muted">maior {fmtMm(o.largestOffcut.length)} × {fmtMm(o.largestOffcut.width)}</span> : null}</div>
              </div>
              {o.unplacedCount > 0 && <span className="warn-text small">{o.unplacedCount} peça(s) fora do plano</span>}
              <div className="opt-thumbs">
                {o.sheets.map((sh: any) => <SheetThumb key={sh.index} sheet={sh} />)}
              </div>
              <button className="primary" disabled={busy} onClick={() => run(o.strategy, o.alternative)}>{busy ? 'Salvando…' : 'Usar esta'}</button>
            </div>
          ))}
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="Otimização automática" onClose={onClose}
      actions={<><button onClick={onClose}>Cancelar</button><button disabled={busy} onClick={() => run()}>Otimizar direto</button><button className="primary" disabled={busy} onClick={compare}>{busy ? 'Montando opções…' : 'Ver opções'}</button></>}>
      <ErrorBox error={err} />
      <p className="small">
        O sistema posiciona todas as peças sozinho: testa centenas de combinações e escolhe a que usa menos chapas e deixa as sobras mais inteiras.
        Usa, de cada material, o tamanho da chapa, a margem (refilo), o kerf (fresa) e o veio. Para mudar esses valores, edite o material em <Link to="/materiais">Materiais</Link>.
        {hasPlan && ' A versão atual fica guardada no histórico.'}
      </p>
      <div className="gen-chosen">
        <div>
          <b>♻ Retalhos escolhidos para este lote</b>
          <span className="muted small" style={{ display: 'block' }}>
            {chosen?.length ? `${chosen.length} retalho(s) marcado(s): recebem peças primeiro. O que não couber vai para chapa inteira.` : 'Nenhum. Marque retalhos específicos que você quer usar neste lote.'}
          </span>
        </div>
        <button onClick={() => setPickOpen(true)} disabled={chosen === null}>{chosen?.length ? 'Trocar retalhos' : 'Escolher retalhos'}</button>
      </div>
      {pickOpen && chosen && (
        <Modal title="Retalhos para este lote" onClose={() => setPickOpen(false)} wide actions={<button className="primary" onClick={() => setPickOpen(false)}>Pronto ({chosen.length})</button>}>
          <OffcutPicker lotId={lotId} selected={chosen} onChange={setChosen} />
        </Modal>
      )}
      <label className="switch" style={{ margin: '8px 0 12px', display: 'block' }}>
        <input type="checkbox" checked={useStock} onChange={(e) => setUseStock(e.target.checked)} /> <b>Usar também outros retalhos do estoque</b>
        <span className="muted small" style={{ display: 'block', marginLeft: 24 }}>
          Antes de abrir chapa nova, o sistema tenta encaixar peças nos retalhos disponíveis do mesmo material (do menor para o maior){stock !== null ? ` · ${stock} retalho(s) disponível(is) agora` : ''}.
          O retalho usado fica reservado para este lote na hora e sai do estoque quando a chapa for cortada.
        </span>
      </label>
      <label className="switch" style={{ margin: '0 0 12px', display: 'block' }}>
        <input type="checkbox" checked={useShapes} onChange={(e) => setUseShapes(e.target.checked)} /> <b>Encaixar pelo formato real da peça</b>
        <span className="muted small" style={{ display: 'block', marginLeft: 24 }}>
          Peça em L ou com canto cortado (contorno passante do Speedy) ocupa só o formato dela; o canto que sobra recebe outras peças
          e duas peças em L podem ser giradas 180° para se encaixarem. A CNC corta o contorno real.
        </span>
      </label>
      <div className="row">
        <label className="f">Retalho mínimo: comprimento (mm)<input value={minL} onChange={(e) => setMinL(e.target.value)} inputMode="decimal" style={{ width: 140 }} /></label>
        <label className="f">largura (mm)<input value={minW} onChange={(e) => setMinW(e.target.value)} inputMode="decimal" style={{ width: 140 }} /></label>
      </div>
    </Modal>
  );
}

/** Chapa pequena da comparação de opções: em retrato, como o plano (largura na horizontal). */
function SheetThumb({ sheet }: { sheet: any }) {
  const L = sheet.lengthMm, W = sheet.widthMm;
  return (
    <svg viewBox={`0 0 ${W} ${L}`} aria-label={`Chapa ${sheet.index}`}>
      <title>{`Chapa ${sheet.index} · ${sheet.material} · ${sheet.placements.length} peças · ${pct(sheet.usedAreaMm2 / (L * W))}`}</title>
      <g transform={`matrix(0 -1 1 0 0 ${L})`}>
        {sheet.offcuts.map((o: any, i: number) => <rect key={`o${i}`} x={o.x} y={o.y} width={o.length} height={o.width} className="t-off" />)}
        {sheet.placements.map((p: any, i: number) =>
          p.outline
            ? <polygon key={i} points={p.outline.map((q: number[]) => q.join(',')).join(' ')} className="t-pc" />
            : <rect key={i} x={p.x} y={p.y} width={p.length} height={p.width} className="t-pc" />)}
      </g>
      <text x={W / 2} y={L - 40} fontSize={130} textAnchor="middle" fill="#374151">{sheet.index}</text>
    </svg>
  );
}

/** Opções de exportação, como no Dinabox. */
function ExportModal({ sheetIndex, onClose, onPrint, onLabels, onCam, onZip, onCsv }: {
  sheetIndex?: number; onClose: () => void; onPrint: () => void; onLabels: () => void; onCam: () => void; onZip: () => void; onCsv: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Opções de exportação" onClose={onClose}>
      <div className="opt-list">
        <button onClick={onPrint}><b>🖨 Imprimir plano de corte</b><span className="muted small">Uma chapa por folha A4 em pé, com a lista de peças</span></button>
        <button onClick={onLabels}><b>🏷 Gerar etiquetas</b><span className="muted small">Peças e retalhos, no modelo escolhido</span></button>
        <button onClick={onCam}><b>⚙ Exportar CAM: chapa {sheetIndex ?? ''}</b><span className="muted small">Ver o caminho da fresa e baixar o .nc de uma chapa</span></button>
        <button disabled={busy} onClick={async () => { setBusy(true); try { await onZip(); } finally { setBusy(false); } }}>
          <b>🗜 Exportar CAM: todas as chapas (ZIP)</b><span className="muted small">{busy ? 'Gerando…' : 'Um .nc por chapa num arquivo .zip, com um LEIA-ME dos avisos'}</span>
        </button>
        <button onClick={onCsv}><b>📄 Planilha do plano (CSV)</b><span className="muted small">Posição de cada peça em cada chapa</span></button>
      </div>
    </Modal>
  );
}

function LabelsModal({ plan, sheetIndex, sheetCount, onClose }: { plan: any; sheetIndex?: number; sheetCount: number; onClose: () => void }) {
  const total = plan.sheets.reduce((s: number, x: any) => s + x.placements.length, 0);
  const offcuts = plan.sheets.reduce((s: number, x: any) => s + (x.offcuts?.length ?? 0), 0);
  const open = (q: string) => {
    window.open(`/etiquetas/imprimir?${q}`, '_blank');
    onClose();
  };
  const approved = plan.status === 'APROVADO';
  return (
    <Modal title="Geração de etiquetas" onClose={onClose} actions={<><Link to="/etiquetas">Editar modelos</Link><button onClick={onClose}>Fechar</button></>}>
      <div className="opt-list">
        <button onClick={() => open(`tipo=PECA&plano=${plan.id}`)}>
          <b>Etiquetas de peças</b><span className="muted small">Todas as {total} peças do plano, na ordem das chapas</span>
        </button>
        {sheetIndex && (
          <button onClick={() => open(`tipo=PECA&plano=${plan.id}&chapa=${sheetIndex}`)}>
            <b>Etiquetas de peças da chapa {sheetIndex}</b><span className="muted small">{sheetCount} peças da chapa que está na tela</span>
          </button>
        )}
        <button disabled={!approved} onClick={() => open(`tipo=RETALHO&plano=${plan.id}`)}>
          <b>Etiquetas de retalhos</b>
          <span className="muted small">{approved ? `Retalhos que este plano gerou no estoque` : `${offcuts} sobra(s) aproveitável(is). Entram no estoque e ganham código quando o plano é aprovado.`}</span>
        </button>
      </div>
      <p className="muted small">Abre numa aba nova, com uma etiqueta por página no tamanho do modelo (padrão 100 × 50 mm).</p>
    </Modal>
  );
}

function ApproveModal({ plan, otherSide, missing, onGo, onClose, onDone }: {
  plan: any; otherSide: number; missing: any[]; onGo: (sheet: any) => void; onClose: () => void; onDone: () => void;
}) {
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const n = plan.unplaced.length;
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/cut-plans/${plan.id}/approve`, { acceptUnplaced: accept });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title={`Aprovar plano v${plan.version}`} onClose={onClose}
      actions={<><button onClick={onClose}>Cancelar</button><button className="primary" disabled={busy || missing.length > 0 || (n > 0 && !accept)} onClick={run}>Aprovar</button></>}>
      <ErrorBox error={err} />
      {missing.length > 0 && (
        <div className="alert err">
          <b>Falta conferir {missing.length} de {plan.sheets.length} chapa(s).</b> Só dá para aprovar depois de abrir e marcar cada chapa como conferida.
          <div className="row" style={{ marginTop: 8, flexWrap: 'wrap', gap: 6 }}>
            {missing.slice(0, 30).map((s) => <button key={s.id} onClick={() => onGo(s)}>Chapa {s.index}</button>)}
            {missing.length > 30 && <span className="small">e mais {missing.length - 30}…</span>}
          </div>
        </div>
      )}
      <p>Depois de aprovado, o lote segue para <b>Aguardando liberação</b> e o plano não pode mais ser regerado sem voltar o lote.</p>
      <p className="small">As sobras aproveitáveis do plano entram no estoque de <b>Retalhos</b>, cada uma com seu código.</p>
      {otherSide > 0 && <p className="small">{otherSide} peça(s) vão para <b>Usinar do outro lado</b> e os gestores de produção são avisados.</p>}
      {n > 0 && (
        <label className="small"><input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} /> As {n} peças fora do plano serão cortadas por fora (ex.: de retalho)</label>
      )}
    </Modal>
  );
}

const opsText = (o: { holes: number; grooves: number; contours: number }) =>
  [o.holes && `${o.holes} furo(s)`, o.grooves && `${o.grooves} rasgo(s)`, o.contours && `${o.contours} contorno(s)`].filter(Boolean).join(', ') || '—';

/** Aviso no plano: peças com usinagem nas faces A e B. O plano faz a A; a B vai para "Usinar do outro lado". */
function OtherSideBanner({ data, plan, onOpen }: { data: any; plan: any; onOpen: () => void }) {
  if (!data || (data.both === 0 && data.pending === 0)) return null;
  if (plan.status !== 'RASCUNHO') {
    const sent = data.items.filter((x: any) => x.inList).length;
    return (
      <div className="alert ok small no-print">
        {sent} peça(s) deste plano estão em <Link to="/outro-lado">Usinar do outro lado</Link>.{' '}
        <button className="link" onClick={onOpen}>Ver peças</button>
      </div>
    );
  }
  if (data.reviewed) {
    return (
      <div className="alert info small no-print">
        ✔ Conferido por <b>{data.reviewed.by}</b> em {fmtDate(data.reviewed.at)}: {data.pending} peça(s) vão para <b>Usinar do outro lado</b> quando o plano for aprovado.{' '}
        <button className="link" onClick={onOpen}>Ver ou alterar</button>
      </div>
    );
  }
  return (
    <div className="alert warn no-print os-banner">
      <div>
        <b>⚠ Atenção:</b> {data.both} peça(s) têm usinagem nos dois lados (faces A e B). O plano faz a <b>face A</b>; a <b>face B</b> vai
        para <b>Usinar do outro lado</b> quando o plano for aprovado.
      </div>
      <button className="primary" onClick={onOpen}>Conferir peças</button>
    </div>
  );
}

function OtherSideModal({ plan, data, canEdit, onPiece, onClose, onSaved }: {
  plan: any; data: any; canEdit: boolean; onPiece: (id: string) => void; onClose: () => void; onSaved: () => void;
}) {
  const editable = data.editable && canEdit;
  const [items, setItems] = useState<any[]>(data.items);
  const [send, setSend] = useState<Record<string, boolean>>(() => Object.fromEntries(data.items.map((x: any) => [x.id, x.send])));
  const [notes, setNotes] = useState<Record<string, string>>(() => Object.fromEntries(data.items.map((x: any) => [x.id, x.notes ?? ''])));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const found = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    return data.others
      .filter((o: any) => !items.some((x) => x.id === o.id))
      .filter((o: any) => `${o.externalId} ${o.name} ${o.furnitureName ?? ''}`.toLowerCase().includes(t))
      .slice(0, 8);
  }, [q, data.others, items]);
  const add = (o: any) => {
    setItems([...items, { ...o, both: false, added: true }]);
    setSend({ ...send, [o.id]: true });
    setQ('');
  };
  const count = items.filter((x) => send[x.id]).length;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.put(`/cut-plans/${plan.id}/other-side`, { send: items.filter((x) => send[x.id]).map((x) => ({ pieceId: x.id, notes: notes[x.id]?.trim() || undefined })) });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Peças dos dois lados" onClose={onClose}
      actions={editable
        ? <><button onClick={onClose}>Cancelar</button><button className="primary" disabled={busy} onClick={save}>Confirmar ({count} peça(s))</button></>
        : <><Link to="/outro-lado">Abrir Usinar do outro lado</Link><button onClick={onClose}>Fechar</button></>}>
      <ErrorBox error={err} />
      <p className="small">
        O plano sempre faz a <b>face A</b>. As peças marcadas vão para <b>Usinar do outro lado</b> para fazer a <b>face B</b>, e os
        gestores de produção são avisados{data.editable ? ' quando o plano for aprovado' : ''}.
      </p>
      <div className="table-wrap">
        <table>
          <thead><tr><th></th><th>Peça</th><th className="num">Comp. × Larg.</th><th>Face A (no plano)</th><th>Face B (outro lado)</th><th>Observação</th><th></th></tr></thead>
          <tbody>
            {items.map((x) => (
              <tr key={x.id} className={send[x.id] ? '' : 'muted'}>
                <td><input type="checkbox" aria-label={`Mandar a peça ${x.externalId}`} disabled={!editable} checked={!!send[x.id]} onChange={(e) => setSend({ ...send, [x.id]: e.target.checked })} /></td>
                <td><span className="mono">{x.externalId}</span> {x.name}<div className="small muted">{x.furnitureName}{x.added || !x.both ? ' · acrescentada à mão' : ''}</div></td>
                <td className="num">{x.lengthMm ? `${fmtMm(x.lengthMm)} × ${fmtMm(x.widthMm)}` : ''}</td>
                <td className="small">{x.ops ? opsText(x.ops.A) : ''}</td>
                <td className="small">{x.ops ? opsText(x.ops.B) : ''}</td>
                <td>
                  {editable && send[x.id]
                    ? <input value={notes[x.id] ?? ''} placeholder="ex.: suporte invisível" onChange={(e) => setNotes({ ...notes, [x.id]: e.target.value })} />
                    : <span className="small">{notes[x.id]}</span>}
                  {x.inList && <div className="small muted">Na aba: {x.inList === 'FEITO' ? 'feita' : 'pendente'}</div>}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}><button className="link" onClick={() => onPiece(x.id)}>Ver peça</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editable && (
        <div style={{ marginTop: 12 }}>
          <label className="small"><b>Acrescentar outra peça do plano</b> (ex.: prateleira com rasgo de LED embaixo e suporte invisível)</label>
          <input value={q} placeholder="Código ou nome da peça" onChange={(e) => setQ(e.target.value)} style={{ width: '100%' }} />
          {found.length > 0 && (
            <div className="os-found">
              {found.map((o: any) => (
                <button key={o.id} onClick={() => add(o)}>+ <span className="mono">{o.externalId}</span> {o.name} <span className="muted small">{o.furnitureName}</span></button>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function SummaryModal({ plan, onPiece, onClose }: { plan: any; onPiece: (id: string) => void; onClose: () => void }) {
  const rows = summarize(plan.sheets);
  return (
    <Modal title={`Resumo do plano v${plan.version}`} onClose={onClose} actions={<button onClick={onClose}>Fechar</button>}>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Material</th><th className="num">Chapas</th><th className="num">Peças</th><th>Chapa</th><th className="num">Margem</th><th className="num">Kerf</th><th className="num">Aproveit.</th></tr></thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id}>
                <td>{m.name}</td><td className="num">{m.sheets}</td><td className="num">{m.pieces}</td>
                <td>{fmtMm(m.length)} × {fmtMm(m.width)}</td><td className="num">{fmtMm(m.margin)}</td><td className="num">{fmtMm(m.kerf)}</td>
                <td className="num">{pct(m.used / m.area)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">O aproveitamento conta a chapa inteira, incluindo margem e fresa.</p>
      {plan.unplaced.length > 0 && (
        <>
          <h3>Fora do plano ({plan.unplaced.length})</h3>
          <p className="muted small">Peças de retalho ficam aqui de propósito (o material de retalho não tem tamanho de chapa). Se for outro motivo, corrija o cadastro e gere uma nova versão.</p>
          <div className="table-wrap" style={{ maxHeight: 260 }}>
            <table>
              <thead><tr><th>Peça</th><th>Nome</th><th>Material</th><th className="num">C × L</th><th>Motivo</th></tr></thead>
              <tbody>
                {plan.unplaced.map((u: any, i: number) => (
                  <tr key={i}>
                    <td><button className="link" onClick={() => onPiece(u.pieceId)}>{u.piece?.externalId}</button></td>
                    <td>{u.piece?.name}</td><td>{u.piece?.materialRaw}</td>
                    <td className="num">{fmtMm(u.piece?.lengthMm)} × {fmtMm(u.piece?.widthMm)}</td><td>{u.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

function summarize(sheets: any[]) {
  const map = new Map<string, any>();
  for (const s of sheets) {
    const m = map.get(s.material.id) ?? {
      id: s.material.id, name: s.material.name, sheets: 0, pieces: 0, used: 0, area: 0,
      length: s.lengthMm, width: s.widthMm, margin: s.marginMm, kerf: s.kerfMm,
    };
    m.sheets++;
    m.pieces += s.placements.length;
    m.used += Number(s.usedAreaMm2);
    m.area += Number(s.lengthMm) * Number(s.widthMm);
    map.set(s.material.id, m);
  }
  return [...map.values()];
}

/** Planilha do plano (uma linha por peça posicionada), separador ";" para abrir no Excel. */
function exportCsv(lot: any, plan: any) {
  const head = ['Lote', 'Versao', 'Chapa', 'Numero', 'Material', 'Codigo', 'IdPeca', 'Peca', 'Modulo', 'Comprimento', 'Largura', 'X', 'Y', 'Girada', 'Virada'];
  const lines = [head.join(';')];
  const num = (v: unknown) => String(Number(v)).replace('.', ',');
  const txt = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  for (const s of plan.sheets) {
    s.placements.forEach((pl: any, i: number) => {
      lines.push([
        lot.code, plan.version, s.index, `${s.index}.${i + 1}`, txt(s.material.name), pl.piece.externalId, txt(pl.piece.pieceCode),
        txt(pl.piece.name), txt(pl.piece.moduleCode), num(pl.piece.lengthMm), num(pl.piece.widthMm), num(pl.xMm), num(pl.yMm), pl.rotated ? 'sim' : 'nao', faceUp(pl.piece.machining) === 'B' ? 'sim' : 'nao',
      ].join(';'));
    });
  }
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `plano-corte-lote-${lot.code}-v${plan.version}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}
