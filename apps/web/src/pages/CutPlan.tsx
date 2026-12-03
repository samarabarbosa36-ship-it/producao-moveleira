import { PointerEvent as RPointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal, StatusBadge } from '../ui';
import { PieceModal } from './LotDetail';
import { MachiningShapes } from '../MachiningView';
import { faceUp } from '../faceUp';
import GcodeModal from '../GcodeModal';

const CAN_GENERATE = ['IMPORTADO', 'EM_CONFERENCIA', 'AGUARDANDO_PLANO', 'PLANO_GERADO', 'COM_PENDENCIAS'];
const PLAN_STATUS: Record<string, [string, string]> = {
  RASCUNHO: ['Aguardando aprovação', 'warn'],
  APROVADO: ['Aprovado', 'ok'],
  SUBSTITUIDO: ['Substituído', ''],
};
const GRAIN: Record<string, string> = { NONE: 'Material sem veio', LENGTH: 'Veio no comprimento', WIDTH: 'Veio na largura' };
const pct = (n: number) => `${(n * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

export default function CutPlan() {
  const { id } = useParams();
  const { can } = useAuth();
  const lot = useLoad(() => api.get(`/lots/${id}`), [id]);
  const versions = useLoad(() => api.get<any[]>(`/lots/${id}/cut-plans`), [id]);
  const [selected, setSelected] = useState<string | null>(null);
  const planId = selected ?? versions.data?.[0]?.id ?? null;
  const plan = useLoad(() => (planId ? api.get(`/cut-plans/${planId}`) : Promise.resolve(null)), [planId]);
  const [material, setMaterial] = useState('');
  const [sheetIdx, setSheetIdx] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [tab, setTab] = useState<'chapas' | 'retalhos'>('chapas');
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
  const [machFace, setMachFace] = useState<'' | 'UP' | 'A' | 'B'>('UP');

  const p = plan.data as any;
  const sheets: any[] = useMemo(() => (p ? p.sheets.filter((s: any) => !material || s.material.id === material) : []), [p, material]);
  useEffect(() => setSheetIdx(0), [planId, material]);
  const sheet = sheets[Math.min(sheetIdx, sheets.length - 1)];
  useEffect(() => {
    if (!pendingSheet) return;
    const i = sheets.findIndex((s) => s.id === pendingSheet);
    if (i >= 0) setSheetIdx(i);
    setPendingSheet(null);
  }, [sheets, pendingSheet]);

  if ((lot.loading && !lot.data) || (versions.loading && !versions.data)) return <Loading show />;
  if (lot.error || versions.error) return <ErrorBox error={lot.error ?? versions.error} />;
  const l = lot.data as any;
  const canGenerate = can('cutplans.manage') && CAN_GENERATE.includes(l.status);
  const canApprove = p?.status === 'RASCUNHO' && can('cutplans.approve') && l.status === 'PLANO_GERADO';
  const materials: any[] = p ? [...new Map(p.sheets.map((s: any) => [s.material.id, s.material])).values()] : [];
  const offcuts: { sheet: any; o: any; n: number }[] = sheets.flatMap((s) => (s.offcuts ?? []).map((o: any, i: number) => ({ sheet: s, o, n: i + 1 })));

  const canEdit = p?.status === 'RASCUNHO' && can('cutplans.manage') && l.status === 'PLANO_GERADO';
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

  const afterChange = async (newPlan?: string) => {
    if (newPlan) setSelected(newPlan);
    await Promise.all([versions.reload(), lot.reload(), plan.reload()]);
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
        <div className="row">
          {versions.data && versions.data.length > 0 && (
            <select value={planId ?? ''} onChange={(e) => setSelected(e.target.value)} aria-label="Versão do plano">
              {versions.data.map((v) => (
                <option key={v.id} value={v.id}>v{v.version} · {PLAN_STATUS[v.status][0]} · {v.sheetCount} chapas · {pct(v.utilization)}</option>
              ))}
            </select>
          )}
          {canGenerate && <button className="primary" onClick={() => setShowGenerate(true)}>⚡ Otimizar automaticamente</button>}
          {canApprove && <button onClick={() => setShowApprove(true)}>Aprovar plano</button>}
          {p && <button onClick={() => setShowLabels(true)}>🏷 Etiquetas</button>}
          {p && sheet && <button onClick={() => setShowGcode(true)}>⚙ G-code</button>}
          {p && <button onClick={() => window.print()}>Imprimir</button>}
          {p && <button onClick={() => exportCsv(l, p)}>Exportar</button>}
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
            <span className={`badge ${PLAN_STATUS[p.status][1]}`}>v{p.version} · {PLAN_STATUS[p.status][0]}</span>
            <span><b>{p.sheets.length}</b> chapas</span>
            <span>aproveitamento <b>{pct(p.utilization)}</b></span>
            <span>{p.sheets.reduce((s: number, x: any) => s + x.placements.length, 0)} peças no plano</span>
            {p.unplaced.length > 0 && <button className="link warn-text" onClick={() => setShowSummary(true)}>{p.unplaced.length} fora do plano</button>}
            <span className="muted small">gerado por <b>{p.createdBy.name}</b> em {fmtDate(p.createdAt)}</span>
            {p.approvedBy
              ? <span className="approved">✔ Aprovado por <b>{p.approvedBy.name}</b> em {fmtDate(p.approvedAt)}</span>
              : p.status === 'RASCUNHO' && <span className="pending">⏳ Aguardando aprovação</span>}
            <button className="link" onClick={() => setShowSummary(true)}>Resumo por material</button>
          </div>

          <div className="cp-body no-print">
            <div className="cp-main">
              <div className="cp-tools">
                <select value={material} onChange={(e) => setMaterial(e.target.value)} aria-label="Material">
                  <option value="">Todos os materiais</option>
                  {materials.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
                <div className="zoom">
                  <button aria-label="Diminuir zoom" onClick={() => setZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)])}>−</button>
                  <span>{Math.round(zoom * 100)}%</span>
                  <button aria-label="Aumentar zoom" onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)])}>+</button>
                </div>
                <div className="seg mini" role="group" aria-label="Usinagens">
                  <button className={machFace === '' ? 'on' : ''} onClick={() => setMachFace('')}>Sem usinagens</button>
                  <button className={machFace === 'UP' ? 'on' : ''} onClick={() => setMachFace('UP')} title="Usinagens que ficam para cima na máquina (peças com usinagem só na face B vão viradas)">Como vai na máquina</button>
                  <button className={machFace === 'A' ? 'on' : ''} onClick={() => setMachFace('A')}>Face A</button>
                  <button className={machFace === 'B' ? 'on' : ''} onClick={() => setMachFace('B')}>Face B</button>
                </div>
                {canEdit && (
                  <button className={editMode ? 'primary' : ''} onClick={() => { setEditMode(!editMode); setSelPl(null); }}>
                    {editMode ? '✓ Concluir ajustes' : '✋ Mover peças'}
                  </button>
                )}
                {sheet && (
                  <div className="row" style={{ marginLeft: 'auto' }}>
                    <button disabled={sheetIdx <= 0} onClick={() => setSheetIdx(sheetIdx - 1)} aria-label="Chapa anterior">‹</button>
                    <span className="small">Chapa <b>{sheet.index}</b> de {p.sheets.length}</span>
                    <button disabled={sheetIdx >= sheets.length - 1} onClick={() => setSheetIdx(sheetIdx + 1)} aria-label="Próxima chapa">›</button>
                  </div>
                )}
              </div>
              {editMode && sheet && (
                <div className="cp-edit">
                  {sel ? (
                    <>
                      <b>Peça {sheet.index}.{selIdx + 1}</b>
                      <span className="small">{sel.piece.externalId}{sel.piece.pieceCode ? ` · ${sel.piece.pieceCode}` : ''} · {sel.piece.name} · {fmtMm(sel.piece.lengthMm)} × {fmtMm(sel.piece.widthMm)}</span>
                      <button disabled={saving} onClick={() => move(sel, { rotated: !sel.rotated })}>↻ Girar 90°</button>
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
                    <span className="small">Arraste uma peça para mover (ela encosta sozinha nas bordas e nas outras peças, respeitando a fresa). Clique numa peça para girar ou mandar para outra chapa.</span>
                  )}
                  {saving && <span className="muted small">Salvando…</span>}
                </div>
              )}
              {sheet ? (
                <>
                  <div className="cp-sheet-title">
                    <b>{sheet.material.name}</b>
                    <span className="muted small">
                      {fmtMm(sheet.lengthMm)} × {fmtMm(sheet.widthMm)} mm · {sheet.placements.length} peças · aproveitamento {pct(Number(sheet.usedAreaMm2) / (Number(sheet.lengthMm) * Number(sheet.widthMm)))}
                    </span>
                  </div>
                  <div className="cp-canvas">
                    <div style={{ width: `${zoom * 65}%`, margin: '0 auto' }}>
                      <SheetSvg sheet={sheet} onPiece={setPiece} detailed machFace={machFace || undefined}
                        edit={editMode ? { selectedId: selPl, onSelect: (pl) => setSelPl(pl.id), onDrop: (pl, x, y) => move(pl, { xMm: x, yMm: y }) } : undefined} />
                    </div>
                  </div>
                  <div className="legend">
                    <span><i style={{ background: '#e8eefc', borderColor: '#2b3fd1' }} />Peça (clique para detalhes e usinagens)</span>
                    <span><i style={{ background: '#c9cfa3', borderColor: '#6b7040' }} />Retalho aproveitável</span>
                    <span><i style={{ background: '#d84a4a', borderColor: '#d84a4a' }} />Lado com fita</span>
                    <span><i style={{ background: '#fef3c7', borderColor: '#b45309' }} />Peça virada (usinagem da face B)</span>
                    {machFace && <><span><i className="lg-hole" />Furo</span><span><i className="lg-groove" />Rasgo</span><span><i className="lg-contour" />Contorno</span><span><i style={{ background: '#d92d20', borderColor: '#d92d20' }} />Fora da peça</span></>}
                    <span>Em cada peça: número, código, nome e comprimento × largura (mm){machFace === 'UP' && '. Usinagens do lado que fica para cima na máquina: peça com usinagem só na face B vai VIRADA (fundo amarelo), com a largura espelhada e as fitas de cima e de baixo trocadas'}{(machFace === 'A' || machFace === 'B') && `. Usinagens da face ${machFace}, desenhadas como no projeto (sem virar a peça)`}</span>
                  </div>
                </>
              ) : (
                <p className="muted">Nenhuma chapa para este material.</p>
              )}
            </div>

            <aside className="cp-side">
              <div className="tabs">
                <button className={tab === 'chapas' ? 'on' : ''} onClick={() => setTab('chapas')}>Chapas ({sheets.length})</button>
                <button className={tab === 'retalhos' ? 'on' : ''} onClick={() => setTab('retalhos')}>Retalhos ({offcuts.length})</button>
              </div>
              <div className="cp-list">
                {tab === 'chapas' && sheets.map((s, i) => (
                  <button key={s.id} className={`cp-thumb ${s === sheet ? 'on' : ''}`} onClick={() => setSheetIdx(i)}>
                    <span className="n">Nº {s.index}</span>
                    <b>{s.material.name}</b>
                    <SheetSvg sheet={s} />
                    <span className="small">{fmtMm(s.lengthMm)} × {fmtMm(s.widthMm)} mm · {s.placements.length} peças</span>
                    <span className="small">Aproveitamento {pct(Number(s.usedAreaMm2) / (Number(s.lengthMm) * Number(s.widthMm)))}</span>
                    <span className="small muted">{GRAIN[s.material.grain] ?? ''}</span>
                  </button>
                ))}
                {tab === 'retalhos' && (offcuts.length ? offcuts.map(({ sheet: s, o, n }) => (
                  <button key={`${s.id}-${n}`} className={`cp-thumb ${s === sheet ? 'on' : ''}`} onClick={() => setSheetIdx(sheets.indexOf(s))}>
                    <span className="n">R {s.index}.{n}</span>
                    <b>{fmtMm(o.length)} × {fmtMm(o.width)} mm</b>
                    <span className="small">{s.material.name} · da chapa {s.index}</span>
                  </button>
                )) : <p className="muted small">Nenhuma sobra acima do tamanho mínimo informado na geração.</p>)}
              </div>
            </aside>
          </div>

          {/* Impressão: todas as chapas, uma por página. */}
          <div className="print-only">
            {p.sheets.map((s: any) => (
              <div key={s.id} className="print-sheet">
                <div className="print-head">
                  <img src="/logo.png" alt="" />
                  <div>
                    <b>Paracatu Madeiras Production · Plano de corte</b>
                    <div className="small">
                      Lote {l.code} · {l.project.name}{l.client ? ` · ${l.client}` : ''} · plano v{p.version}<br />
                      Gerado por {p.createdBy.name} em {fmtDate(p.createdAt)} · {p.approvedBy ? <>Aprovado por <b>{p.approvedBy.name}</b> em {fmtDate(p.approvedAt)}</> : <b>NÃO APROVADO</b>}
                    </div>
                  </div>
                </div>
                <div className="spread">
                  <b>Lote {l.code} · Chapa {s.index} de {p.sheets.length} · {s.material.name}</b>
                  <span>{fmtMm(s.lengthMm)} × {fmtMm(s.widthMm)} mm · {s.placements.length} peças · plano v{p.version}</span>
                </div>
                <SheetSvg sheet={s} detailed machFace={machFace || undefined} />
                <table className="print-table">
                  <thead><tr><th>Nº</th><th>Código</th><th>Peça</th><th>Módulo</th><th>C × L</th></tr></thead>
                  <tbody>
                    {s.placements.map((pl: any, i: number) => (
                      <tr key={pl.id}><td>{s.index}.{i + 1}</td><td>{pl.piece.externalId}</td><td>{pl.piece.pieceCode ? `${pl.piece.pieceCode} - ` : ''}{pl.piece.name}</td><td>{pl.piece.moduleCode}</td><td>{fmtMm(pl.piece.lengthMm)} × {fmtMm(pl.piece.widthMm)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </>
      )}

      {showGenerate && <GenerateModal lotId={id!} hasPlan={!!p} onClose={() => setShowGenerate(false)} onDone={(newId) => { setShowGenerate(false); setErr(null); afterChange(newId); }} />}
      {showApprove && p && <ApproveModal plan={p} onClose={() => setShowApprove(false)} onDone={() => { setShowApprove(false); afterChange(); }} />}
      {showSummary && p && <SummaryModal plan={p} onPiece={(pid) => { setShowSummary(false); setPiece(pid); }} onClose={() => setShowSummary(false)} />}
      {showLabels && p && <LabelsModal plan={p} sheetIndex={sheet?.index} sheetCount={sheet?.placements.length ?? 0} onClose={() => setShowLabels(false)} />}
      {showGcode && p && sheet && <GcodeModal plan={p} sheetIndex={sheet.index} onClose={() => setShowGcode(false)} />}
      {piece && <PieceModal lotId={id!} pieceId={piece} onClose={() => setPiece(null)} />}
    </div>
  );
}

/**
 * Desenho de uma chapa. x = comprimento da chapa (horizontal), y = largura (vertical).
 * No modo detalhado mostra o número da peça (chapa.ordem), as medidas nas bordas e os lados com fita.
 */
interface EditProps {
  selectedId: string | null;
  onSelect: (pl: any) => void;
  onDrop: (pl: any, x: number, y: number) => void;
}

const rectsOf = (sheet: any, exceptId?: string) =>
  sheet.placements.filter((o: any) => o.id !== exceptId).map((o: any) => ({ x: Number(o.xMm), y: Number(o.yMm), length: Number(o.lengthMm), width: Number(o.widthMm) }));

/** Mesma conferência do servidor: dentro da área útil e com a fresa de distância das outras peças. */
function fits(r: { x: number; y: number; length: number; width: number }, others: any[], sheet: any) {
  const L = Number(sheet.lengthMm), W = Number(sheet.widthMm), m = Number(sheet.marginMm), k = Number(sheet.kerfMm);
  const t = 1e-3;
  if (r.x < m - t || r.y < m - t || r.x + r.length > L - m + t || r.y + r.width > W - m + t) return false;
  return others.every((q) =>
    r.x + r.length + k <= q.x + t || q.x + q.length + k <= r.x + t || r.y + r.width + k <= q.y + t || q.y + q.width + k <= r.y + t);
}

/** Encosta na borda útil ou a uma fresa de distância das outras peças, quando estiver perto. */
function snap(v: number, size: number, edges: number[], tol: number) {
  let best = v, d = tol;
  for (const e of edges) for (const c of [e, e - size]) if (Math.abs(c - v) < d) [best, d] = [c, Math.abs(c - v)];
  return Math.round(best * 10) / 10;
}

function SheetSvg({ sheet, detailed, onPiece, edit, machFace }: { sheet: any; detailed?: boolean; onPiece?: (id: string) => void; edit?: EditProps; machFace?: 'UP' | 'A' | 'B' }) {
  const L = Number(sheet.lengthMm);
  const W = Number(sheet.widthMm);
  const m = Number(sheet.marginMm);
  const k = Number(sheet.kerfMm);
  const font = Math.max(L, W) / 60;
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ pl: any; ox: number; oy: number; x: number; y: number; moved: boolean } | null>(null);

  const toMm = (e: RPointerEvent) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM()!.inverse());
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
    const w = Number(drag.pl.lengthMm), h = Number(drag.pl.widthMm);
    const tol = Math.max(L, W) / 90;
    const xs = [m, L - m, ...others.flatMap((o: any) => [o.x - k, o.x + o.length + k])];
    const ys = [m, W - m, ...others.flatMap((o: any) => [o.y - k, o.y + o.width + k])];
    setDrag({ ...drag, x: snap(p.x - drag.ox, w, xs, tol), y: snap(p.y - drag.oy, h, ys, tol), moved: true });
  };
  const endDrag = () => {
    if (!drag || !edit) return;
    if (drag.moved && (Math.abs(drag.x - Number(drag.pl.xMm)) > 0.05 || Math.abs(drag.y - Number(drag.pl.yMm)) > 0.05)) {
      edit.onDrop(drag.pl, drag.x, drag.y);
    } else {
      edit.onSelect(drag.pl);
    }
    setDrag(null);
  };
  const ghost = drag && { x: drag.x, y: drag.y, length: Number(drag.pl.lengthMm), width: Number(drag.pl.widthMm) };
  const ghostOk = ghost ? fits(ghost, others, sheet) : false;

  return (
    <svg ref={svgRef} viewBox={`0 0 ${L} ${W}`} className={`${detailed ? 'sheet-svg' : 'sheet-svg mini'}${edit ? ' editing' : ''}`} role="img" aria-label={`Chapa ${sheet.index}`}
      onPointerMove={edit ? moveDrag : undefined} onPointerUp={edit ? endDrag : undefined} onPointerCancel={() => setDrag(null)}>
      <rect x={0} y={0} width={L} height={W} className="sheet" />
      {m > 0 && <rect x={m} y={m} width={L - 2 * m} height={W - 2 * m} className="trim" />}
      {(sheet.offcuts ?? []).map((o: any, i: number) => (
        <g key={`o${i}`}>
          <rect x={o.x} y={o.y} width={o.length} height={o.width} className="off" />
          {detailed && (
            <text x={o.x + o.length / 2} y={o.y + o.width / 2} fontSize={font} textAnchor="middle" dominantBaseline="middle" className="off-t">
              R {sheet.index}.{i + 1} · {fmtMm(o.length)} × {fmtMm(o.width)}
            </text>
          )}
        </g>
      ))}
      {sheet.placements.map((pl: any, i: number) => {
        const x = Number(pl.xMm), y = Number(pl.yMm), w = Number(pl.lengthMm), h = Number(pl.widthMm);
        const num = `${sheet.index}.${i + 1}`;
        const vertical = h > w;
        const long = vertical ? h : w;
        const short = vertical ? w : h;
        const cx = x + w / 2, cy = y + h / 2;
        const rot = vertical ? `rotate(90 ${cx} ${cy})` : undefined;
        // Texto de toda peça: número, código, nome e medidas, ao longo do lado maior.
        // Se não couber em 4 linhas legíveis, vai tudo numa linha só.
        const pc = pl.piece;
        const name = pc.name.length > 30 ? `${pc.name.slice(0, 29)}…` : pc.name;
        const flipped = faceUp(pc.machining) === 'B';
        const lines = [num, `${pc.externalId}${pc.pieceCode ? ` · ${pc.pieceCode}` : ''}`, name, `${fmtMm(pc.lengthMm)} × ${fmtMm(pc.widthMm)}`];
        if (flipped) lines.push('VIRADA');
        const widest = Math.max(...lines.map((t) => t.length));
        const fsBlock = Math.min(font, (short * 0.85) / (lines.length * 1.25), (long * 0.92) / (widest * 0.56));
        const joined = lines.join(' · ');
        const fsLine = Math.min(font, short * 0.62, (long * 0.94) / (joined.length * 0.56));
        const block = fsBlock >= fsLine * 0.8;
        return (
          <g key={pl.id} onClick={!edit && onPiece ? () => onPiece(pl.piece.id) : undefined}
            onPointerDown={edit ? (e) => startDrag(e, pl) : undefined}
            className={`${onPiece || edit ? 'clickable' : ''}${edit?.selectedId === pl.id ? ' selected' : ''}${drag?.pl.id === pl.id ? ' dragging' : ''}`}>
            <rect x={x} y={y} width={w} height={h} className={`pc${flipped ? ' flip' : ''}`}>
              {detailed && <title>{`${num} · ${pc.externalId} · ${pc.pieceCode ?? ''} ${pc.name}\n${fmtMm(pc.lengthMm)} × ${fmtMm(pc.widthMm)} mm${pl.rotated ? ' (girada 90°)' : ''}\n${pc.furnitureName ?? ''} ${pc.moduleCode ?? ''}`}</title>}
            </rect>
            {detailed && <Edges pl={pl} flipped={flipped} x={x} y={y} w={w} h={h} t={Math.min(Math.max(L, W) / 320, short / 5)} />}
            {detailed && machFace && (
              // Sistema da peça (X = comprimento, Y = largura). Girada: mesmo giro usado nas fitas (direita vai para cima).
              <g transform={pl.rotated ? `translate(${x} ${y + h}) rotate(-90)` : `translate(${x} ${y})`} className="mach">
                <g transform={machFace === 'UP' && flipped ? `matrix(1 0 0 -1 0 ${Number(pc.widthMm)})` : undefined}>
                  <MachiningShapes machining={pc.machining} face={machFace === 'UP' ? (flipped ? 'B' : 'A') : machFace} L={Number(pc.lengthMm)} W={Number(pc.widthMm)} strokeMm={Math.max(L, W) / 700} minR={Math.max(L, W) / 220} />
                </g>
              </g>
            )}
            {detailed && block && (
              <text x={cx} y={cy} fontSize={fsBlock} textAnchor="middle" transform={rot} opacity={machFace ? 0.45 : 1}>
                {lines.map((t, k) => (
                  <tspan key={k} x={cx} dy={k === 0 ? `${-((lines.length - 1) * 1.25) / 2 + 0.35}em` : '1.25em'} fontWeight={k === 0 ? 700 : k === 3 ? 600 : 400}>{t}</tspan>
                ))}
              </text>
            )}
            {detailed && !block && (
              <text x={cx} y={cy} fontSize={fsLine} textAnchor="middle" dominantBaseline="middle" transform={rot} opacity={machFace ? 0.45 : 1}>{joined}</text>
            )}
          </g>
        );
      })}
      {ghost && drag?.moved && (
        <rect x={ghost.x} y={ghost.y} width={ghost.length} height={ghost.width} className={`ghost ${ghostOk ? 'ok' : 'bad'}`} />
      )}
    </svg>
  );
}

const hasEdge = (v?: string | null) => !!v && v.trim() !== '';

/**
 * Lados com fita. Sem rotação: Top = lado de cima, Bottom = de baixo (ao longo do comprimento),
 * Left/Right = laterais. Com a peça girada 90°, os lados giram junto.
 */
function Edges({ pl, flipped, x, y, w, h, t }: { pl: any; flipped?: boolean; x: number; y: number; w: number; h: number; t: number }) {
  const p0 = pl.piece;
  // Peça virada (em torno do comprimento): as fitas de cima e de baixo trocam.
  const pc = flipped ? { ...p0, edgeTop: p0.edgeBottom, edgeBottom: p0.edgeTop } : p0;
  const side = pl.rotated
    ? { top: pc.edgeRight, right: pc.edgeBottom, bottom: pc.edgeLeft, left: pc.edgeTop }
    : { top: pc.edgeTop, right: pc.edgeRight, bottom: pc.edgeBottom, left: pc.edgeLeft };
  return (
    <>
      {hasEdge(side.top) && <rect x={x} y={y} width={w} height={t} className="edge" />}
      {hasEdge(side.bottom) && <rect x={x} y={y + h - t} width={w} height={t} className="edge" />}
      {hasEdge(side.left) && <rect x={x} y={y} width={t} height={h} className="edge" />}
      {hasEdge(side.right) && <rect x={x + w - t} y={y} width={t} height={h} className="edge" />}
    </>
  );
}

function GenerateModal({ lotId, hasPlan, onClose, onDone }: { lotId: string; hasPlan: boolean; onClose: () => void; onDone: (id: string) => void }) {
  const [minL, setMinL] = useState('500');
  const [minW, setMinW] = useState('500');
  // Sobra mínima padrão vem da máquina (Configurações).
  useEffect(() => {
    api.get<any>('/machines/default').then((m) => { setMinL(String(Number(m.minOffcutLengthMm))); setMinW(String(Number(m.minOffcutWidthMm))); }).catch(() => undefined);
  }, []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post(`/lots/${lotId}/cut-plans`, { minOffcutLengthMm: minL, minOffcutWidthMm: minW });
      onDone(r.id);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Otimização automática" onClose={onClose}
      actions={<><button onClick={onClose}>Cancelar</button><button className="primary" disabled={busy} onClick={run}>{busy ? 'Otimizando…' : 'Otimizar'}</button></>}>
      <ErrorBox error={err} />
      <p className="small">
        O sistema posiciona todas as peças sozinho: testa centenas de combinações e escolhe a que usa menos chapas e deixa as sobras mais inteiras.
        Usa, de cada material, o tamanho da chapa, a margem (refilo), o kerf (fresa) e o veio. Para mudar esses valores, edite o material em <Link to="/materiais">Materiais</Link>.
        {hasPlan && ' A versão atual fica guardada no histórico.'}
      </p>
      <div className="row">
        <label className="f">Retalho mínimo: comprimento (mm)<input value={minL} onChange={(e) => setMinL(e.target.value)} inputMode="decimal" style={{ width: 140 }} /></label>
        <label className="f">largura (mm)<input value={minW} onChange={(e) => setMinW(e.target.value)} inputMode="decimal" style={{ width: 140 }} /></label>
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

function ApproveModal({ plan, onClose, onDone }: { plan: any; onClose: () => void; onDone: () => void }) {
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
      actions={<><button onClick={onClose}>Cancelar</button><button className="primary" disabled={busy || (n > 0 && !accept)} onClick={run}>Aprovar</button></>}>
      <ErrorBox error={err} />
      <p>Depois de aprovado, o lote segue para <b>Aguardando liberação</b> e o plano não pode mais ser regerado sem voltar o lote.</p>
      <p className="small">As sobras aproveitáveis do plano entram no estoque de <b>Retalhos</b>, cada uma com seu código.</p>
      {n > 0 && (
        <label className="small"><input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} /> As {n} peças fora do plano serão cortadas por fora (ex.: de retalho)</label>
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
