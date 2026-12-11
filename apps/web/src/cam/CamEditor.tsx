import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { ErrorBox } from '../ui';

/**
 * Desenho de usinagem na peça, no jeito do Aspire (pedido do Michael 11/12).
 * Porta em pé vista de cima (face A): X = largura, Y = comprimento, origem no canto de baixo à esquerda, em mm.
 * Vetores (retângulo, círculo, linha) + percursos com a ferramenta escolhida (Perfil, Bolso, Furação, Chanfro V).
 * Os caminhos da prévia vêm do servidor (/cam/preview), os mesmos que vão para o G-code.
 */
export type Pt = [number, number];
export type CamVector =
  | { id: string; kind: 'rect'; x: number; y: number; w: number; h: number; r?: number }
  | { id: string; kind: 'circle'; cx: number; cy: number; d: number }
  | { id: string; kind: 'line'; pts: Pt[]; closed?: boolean };
export type CamType = 'perfil' | 'bolso' | 'furo' | 'chanfro';
export type CamToolpath = {
  id: string; name: string; type: CamType; vectors: string[]; tool: string; depth: number;
  passes?: number; side?: 'fora' | 'dentro' | 'sobre'; stepover?: number; feed?: number; plunge?: number;
};
export type CamDesign = { vectors: CamVector[]; toolpaths: CamToolpath[] };
type Tool = { id: string; name: string; position: number; diameterMm: string; shape?: string | null; feed?: number | null; plunge?: number | null };
type Preview = { id: string; tool: { number: number; name: string; diameterMm: number } | null; z: number[]; paths: Pt[][]; warnings: string[] };

export const CAM_TYPE_LABEL: Record<CamType, string> = { perfil: 'Perfil', bolso: 'Bolso', furo: 'Furação', chanfro: 'Chanfro V' };
const COLORS = ['#d9480f', '#1c7ed6', '#2b8a3e', '#ae3ec9', '#e67700', '#0c8599'];
const newId = () => Math.random().toString(36).slice(2, 10);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const fmt = (n: number) => String(r3(n)).replace('.', ',');
const parse = (s: string) => Number(String(s).replace(',', '.'));
export const emptyDesign = (): CamDesign => ({ vectors: [], toolpaths: [] });

function bboxOf(v: CamVector) {
  if (v.kind === 'rect') return { x0: v.x, y0: v.y, x1: v.x + v.w, y1: v.y + v.h };
  if (v.kind === 'circle') return { x0: v.cx - v.d / 2, y0: v.cy - v.d / 2, x1: v.cx + v.d / 2, y1: v.cy + v.d / 2 };
  return { x0: Math.min(...v.pts.map((p) => p[0])), y0: Math.min(...v.pts.map((p) => p[1])), x1: Math.max(...v.pts.map((p) => p[0])), y1: Math.max(...v.pts.map((p) => p[1])) };
}
function moveV(v: CamVector, dx: number, dy: number): CamVector {
  if (v.kind === 'rect') return { ...v, x: r3(v.x + dx), y: r3(v.y + dy) };
  if (v.kind === 'circle') return { ...v, cx: r3(v.cx + dx), cy: r3(v.cy + dy) };
  return { ...v, pts: v.pts.map(([x, y]) => [r3(x + dx), r3(y + dy)] as Pt) };
}
function mirrorV(v: CamVector, W: number, L: number, axis: 'x' | 'y'): CamVector {
  const fx = (x: number) => (axis === 'x' ? W - x : x);
  const fy = (y: number) => (axis === 'y' ? L - y : y);
  if (v.kind === 'rect') return axis === 'x' ? { ...v, x: r3(W - v.x - v.w) } : { ...v, y: r3(L - v.y - v.h) };
  if (v.kind === 'circle') return { ...v, cx: r3(fx(v.cx)), cy: r3(fy(v.cy)) };
  return { ...v, pts: v.pts.map(([x, y]) => [r3(fx(x)), r3(fy(y))] as Pt) };
}
/** Contorno do vetor para desenhar (SVG path no sistema da peça; o SVG inverte o Y). */
function vectorD(v: CamVector, L: number) {
  const Y = (y: number) => L - y;
  if (v.kind === 'circle') {
    const r = v.d / 2;
    return `M ${v.cx - r} ${Y(v.cy)} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`;
  }
  if (v.kind === 'rect') {
    const r = Math.max(0, Math.min(v.r ?? 0, v.w / 2, v.h / 2));
    const x0 = v.x, x1 = v.x + v.w, y0 = Y(v.y + v.h), y1 = Y(v.y);
    if (!r) return `M ${x0} ${y0} H ${x1} V ${y1} H ${x0} Z`;
    return `M ${x0 + r} ${y0} H ${x1 - r} A ${r} ${r} 0 0 1 ${x1} ${y0 + r} V ${y1 - r} A ${r} ${r} 0 0 1 ${x1 - r} ${y1} H ${x0 + r} A ${r} ${r} 0 0 1 ${x0} ${y1 - r} V ${y0 + r} A ${r} ${r} 0 0 1 ${x0 + r} ${y0} Z`;
  }
  return v.pts.map(([x, y], i) => `${i ? 'L' : 'M'} ${x} ${Y(y)}`).join(' ') + (v.closed ? ' Z' : '');
}
/** Distância de um ponto ao contorno do vetor (para clicar e selecionar). */
function hitDist(v: CamVector, p: Pt) {
  const seg = (a: Pt, b: Pt) => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  if (v.kind === 'circle') return Math.abs(Math.hypot(p[0] - v.cx, p[1] - v.cy) - v.d / 2);
  const pts: Pt[] = v.kind === 'rect' ? [[v.x, v.y], [v.x, v.y + v.h], [v.x + v.w, v.y + v.h], [v.x + v.w, v.y], [v.x, v.y]] : v.closed ? [...v.pts, v.pts[0]] : v.pts;
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, seg(pts[i - 1], pts[i]));
  return d;
}

function Num({ value, onChange, w = 70, disabled, placeholder, title }: { value: number | undefined; onChange: (n: number | undefined) => void; w?: number; disabled?: boolean; placeholder?: string; title?: string }) {
  const [txt, setTxt] = useState(value === undefined ? '' : fmt(value));
  useEffect(() => { if (value === undefined ? txt !== '' : parse(txt) !== r3(value)) setTxt(value === undefined ? '' : fmt(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input value={txt} disabled={disabled} inputMode="decimal" placeholder={placeholder} title={title} style={{ width: w }}
      onChange={(e) => { setTxt(e.target.value); const n = parse(e.target.value); if (e.target.value.trim() === '') onChange(undefined); else if (Number.isFinite(n)) onChange(n); }} />
  );
}

type Mode = 'sel' | 'rect' | 'circle' | 'line';

export default function CamEditor({ W, L, T, initial, title, onClose, onSave, saveLabel = 'Salvar desenho', canEdit = true, refSize }: {
  W: number; L: number; T: number; initial: CamDesign | null; title: string; onClose: () => void;
  onSave?: (d: CamDesign) => Promise<void>; saveLabel?: string; canEdit?: boolean;
  /** Modelo sem peça: deixa trocar o tamanho da peça de referência. */
  refSize?: { onChange: (W: number, L: number, T: number) => void };
}) {
  const [design, setDesign] = useState<CamDesign>(() => initial ?? emptyDesign());
  const [sel, setSel] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>('sel');
  const [snap, setSnap] = useState(1);
  const [tools, setTools] = useState<Tool[]>([]);
  const [preview, setPreview] = useState<Preview[]>([]);
  const [showCut, setShowCut] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [temp, setTemp] = useState<CamVector | null>(null);
  const [linePts, setLinePts] = useState<Pt[]>([]);
  const [cursor, setCursor] = useState<Pt | null>(null);
  const drag = useRef<{ kind: 'new' | 'move'; start: Pt; last: Pt } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [templates, setTemplates] = useState<{ id: string; name: string; anchorX: string; anchorY: string }[]>([]);
  const [mirrorTpl, setMirrorTpl] = useState(false);
  const [saveTpl, setSaveTpl] = useState<{ name: string; anchorX: string; anchorY: string } | null>(null);

  useEffect(() => {
    api.get('/machines/default')
      .then((m: any) => api.get(`/machines/${m.id}`))
      .then((m: any) => setTools((m.tools ?? []).filter((t: any) => t.position && t.active !== false).sort((a: any, b: any) => a.position - b.position)))
      .catch(() => setTools([]));
    api.get<any[]>('/cam/templates').then(setTemplates).catch(() => setTemplates([]));
  }, []);

  const update = (d: CamDesign) => { setDesign(d); setDirty(true); };
  const setVector = (id: string, patch: Partial<CamVector>) => update({ ...design, vectors: design.vectors.map((v) => (v.id === id ? ({ ...v, ...patch } as CamVector) : v)) });
  const setTp = (id: string, patch: Partial<CamToolpath>) => update({ ...design, toolpaths: design.toolpaths.map((t) => (t.id === id ? { ...t, ...patch } : t)) });

  // Prévia dos percursos (mesmo cálculo do G-code), um pouco depois de cada mudança.
  useEffect(() => {
    if (!design.toolpaths.length) { setPreview([]); return; }
    const h = setTimeout(() => {
      api.post<Preview[]>('/cam/preview', { design, thicknessMm: T }).then(setPreview).catch((e) => setErr((e as Error).message));
    }, 350);
    return () => clearTimeout(h);
  }, [design, T]);

  const M = Math.max(40, Math.min(W, L) * 0.08);
  const toPiece = (e: { clientX: number; clientY: number }): Pt => {
    const s = svg.current!;
    const p = s.createSVGPoint();
    p.x = e.clientX;
    p.y = e.clientY;
    const q = p.matrixTransform(s.getScreenCTM()!.inverse());
    return [q.x, L - q.y];
  };
  const snapP = (p: Pt): Pt => [Math.round(p[0] / snap) * snap, Math.round(p[1] / snap) * snap];

  const finishLine = (closed: boolean) => {
    if (linePts.length >= 2) {
      const v: CamVector = { id: newId(), kind: 'line', pts: linePts.map(([x, y]) => [r3(x), r3(y)] as Pt), ...(closed && linePts.length >= 3 ? { closed: true } : {}) };
      update({ ...design, vectors: [...design.vectors, v] });
      setSel([v.id]);
    }
    setLinePts([]);
  };

  const onDown = (e: React.MouseEvent) => {
    if (!canEdit && mode !== 'sel') return;
    const raw = toPiece(e);
    const p = snapP(raw);
    if (mode === 'line') {
      if (linePts.length >= 3 && Math.hypot(p[0] - linePts[0][0], p[1] - linePts[0][1]) < Math.max(snap, 3)) finishLine(true);
      else setLinePts([...linePts, p]);
      return;
    }
    if (mode === 'rect' || mode === 'circle') {
      drag.current = { kind: 'new', start: p, last: p };
      return;
    }
    // Selecionar: o vetor mais perto do clique (tolerância de alguns pixels).
    const tol = (Math.max(W, L) + 2 * M) / 150;
    let best: { id: string; d: number } | null = null;
    for (const v of design.vectors) {
      const d = hitDist(v, raw);
      if (d < tol && (!best || d < best.d)) best = { id: v.id, d };
    }
    if (best) {
      const id = best.id;
      const next = e.shiftKey ? (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]) : sel.includes(id) ? sel : [id];
      setSel(next);
      if (canEdit) drag.current = { kind: 'move', start: p, last: p };
    } else if (!e.shiftKey) setSel([]);
  };
  const onMove = (e: React.MouseEvent) => {
    const p = snapP(toPiece(e));
    setCursor(p);
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'new') {
      if (mode === 'rect') setTemp({ id: 'tmp', kind: 'rect', x: Math.min(d.start[0], p[0]), y: Math.min(d.start[1], p[1]), w: Math.abs(p[0] - d.start[0]), h: Math.abs(p[1] - d.start[1]) });
      if (mode === 'circle') setTemp({ id: 'tmp', kind: 'circle', cx: d.start[0], cy: d.start[1], d: r3(2 * Math.hypot(p[0] - d.start[0], p[1] - d.start[1])) });
      return;
    }
    const dx = p[0] - d.last[0], dy = p[1] - d.last[1];
    if (dx || dy) {
      setDesign((cur) => ({ ...cur, vectors: cur.vectors.map((v) => (sel.includes(v.id) ? moveV(v, dx, dy) : v)) }));
      setDirty(true);
      d.last = p;
    }
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'new' && temp) {
      const ok = temp.kind === 'rect' ? temp.w >= 1 && temp.h >= 1 : temp.kind === 'circle' ? temp.d >= 1 : false;
      if (ok) {
        const v = { ...temp, id: newId() } as CamVector;
        update({ ...design, vectors: [...design.vectors, v] });
        setSel([v.id]);
      }
      setTemp(null);
    }
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT';
      if (e.key === 'Escape') { if (linePts.length) setLinePts([]); else if (mode !== 'sel') setMode('sel'); else setSel([]); }
      if (typing) return;
      if (e.key === 'Enter' && mode === 'line') finishLine(false);
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel.length && canEdit) removeSel();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const removeSel = () => {
    update({
      vectors: design.vectors.filter((v) => !sel.includes(v.id)),
      toolpaths: design.toolpaths.map((t) => ({ ...t, vectors: t.vectors.filter((id) => !sel.includes(id)) })),
    });
    setSel([]);
  };
  const duplicate = () => {
    const copies = design.vectors.filter((v) => sel.includes(v.id)).map((v) => ({ ...moveV(v, 10, 10), id: newId() }));
    update({ ...design, vectors: [...design.vectors, ...copies] });
    setSel(copies.map((c) => c.id));
  };
  const mirror = (axis: 'x' | 'y') => update({ ...design, vectors: design.vectors.map((v) => (sel.includes(v.id) ? mirrorV(v, W, L, axis) : v)) });
  const mirrorCopy = (axis: 'x' | 'y') => {
    const copies = design.vectors.filter((v) => sel.includes(v.id)).map((v) => ({ ...mirrorV(v, W, L, axis), id: newId() }));
    update({ ...design, vectors: [...design.vectors, ...copies] });
    setSel(copies.map((c) => c.id));
  };
  const addToolpath = (type: CamType) => {
    const vecs = sel.length ? sel : design.vectors.map((v) => v.id);
    const firstTool = type === 'chanfro' ? tools.find((t) => t.shape === 'V_BIT' || t.shape === 'CHANFRO') : type === 'furo' ? tools.find((t) => /broca/i.test(t.name)) : tools.find((t) => t.shape !== 'V_BIT' && t.shape !== 'CHANFRO');
    const tp: CamToolpath = {
      id: newId(), type, vectors: vecs, tool: firstTool?.id ?? '',
      name: `${CAM_TYPE_LABEL[type]} ${design.toolpaths.filter((t) => t.type === type).length + 1}`,
      depth: type === 'furo' ? Math.min(12, T) : type === 'chanfro' ? 3 : Math.min(5, T),
      ...(type === 'perfil' ? { side: 'fora' as const } : {}),
      ...(type === 'bolso' ? { stepover: 40 } : {}),
    };
    update({ ...design, toolpaths: [...design.toolpaths, tp] });
  };
  const moveTp = (i: number, d: -1 | 1) => {
    const list = [...design.toolpaths];
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    update({ ...design, toolpaths: list });
  };
  const insertTemplate = async (id: string) => {
    if (!id) return;
    setErr(null);
    try {
      const add = await api.post<CamDesign>(`/cam/templates/${id}/fit`, { widthMm: W, lengthMm: L, mirror: mirrorTpl });
      update({ vectors: [...design.vectors, ...add.vectors], toolpaths: [...design.toolpaths, ...add.toolpaths] });
      setSel(add.vectors.map((v) => v.id));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const doSaveTpl = async () => {
    if (!saveTpl) return;
    setErr(null);
    try {
      const old = templates.find((t) => t.name.trim().toLowerCase() === saveTpl.name.trim().toLowerCase());
      const body = { ...saveTpl, design, refWidthMm: W, refLengthMm: L };
      if (old) {
        if (!window.confirm(`Já existe o modelo "${old.name}". Substituir pelo desenho atual?`)) return;
        await api.patch(`/cam/templates/${old.id}`, body);
      } else await api.post('/cam/templates', body);
      setTemplates(await api.get('/cam/templates'));
      setSaveTpl(null);
      if (!onSave) setDirty(false); // tela de modelos: o modelo salvo é o próprio desenho
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const save = async () => {
    if (!onSave) return;
    setBusy(true);
    setErr(null);
    try {
      await onSave(design);
      setDirty(false);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const close = () => { if (!dirty || window.confirm('Sair sem salvar o desenho?')) onClose(); };

  const one = sel.length === 1 ? design.vectors.find((v) => v.id === sel[0]) ?? null : null;
  const colorOf = useMemo(() => new Map(design.toolpaths.map((t, i) => [t.id, COLORS[i % COLORS.length]])), [design.toolpaths]);
  const toolOf = (id: string) => tools.find((t) => t.id === id);
  const stroke = (Math.max(W, L) + 2 * M) / 600;

  return (
    <div className="cam-full" role="dialog" aria-label={title}>
      <div className="cam-head">
        <b>{title}</b>
        <span className="muted small">Peça {fmt(W)} × {fmt(L)} × {fmt(T)} mm · porta em pé, face de cima · X = largura, Y = comprimento, origem embaixo à esquerda</span>
        <span style={{ flex: 1 }} />
        {templates.length > 0 && canEdit && (
          <>
            <select value="" onChange={(e) => insertTemplate(e.target.value)} style={{ width: 'auto' }} title="Põe o modelo nesta peça, ajustado ao tamanho dela">
              <option value="">+ Inserir modelo…</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <label className="small row" style={{ gap: 4 }}><input type="checkbox" checked={mirrorTpl} onChange={(e) => setMirrorTpl(e.target.checked)} /> espelhado</label>
          </>
        )}
        {canEdit && design.vectors.length > 0 && <button onClick={() => setSaveTpl({ name: '', anchorX: 'esquerda', anchorY: 'baixo' })}>Salvar como modelo</button>}
        {onSave && canEdit && <button className="primary" disabled={busy} onClick={save}>{busy ? 'Salvando…' : saveLabel}</button>}
        <button onClick={close}>Fechar</button>
      </div>
      {err && <ErrorBox error={err} />}
      {saveTpl && (
        <div className="cam-tplform">
          <b>Salvar como modelo</b>
          <input placeholder="Nome (ex.: Cava porta direita)" value={saveTpl.name} onChange={(e) => setSaveTpl({ ...saveTpl, name: e.target.value })} style={{ width: 240 }} />
          <label className="small">Medidas na largura valem
            <select value={saveTpl.anchorX} onChange={(e) => setSaveTpl({ ...saveTpl, anchorX: e.target.value })} style={{ width: 'auto', marginLeft: 4 }}>
              <option value="esquerda">da borda esquerda</option><option value="direita">da borda direita</option><option value="centro">do centro</option><option value="esticar">das duas bordas (estica)</option>
            </select>
          </label>
          <label className="small">no comprimento
            <select value={saveTpl.anchorY} onChange={(e) => setSaveTpl({ ...saveTpl, anchorY: e.target.value })} style={{ width: 'auto', marginLeft: 4 }}>
              <option value="baixo">da ponta de baixo</option><option value="cima">da ponta de cima</option><option value="centro">do centro</option><option value="esticar">das duas pontas (estica)</option>
            </select>
          </label>
          <button className="primary" disabled={!saveTpl.name.trim()} onClick={doSaveTpl}>Salvar modelo</button>
          <button onClick={() => setSaveTpl(null)}>Cancelar</button>
          <span className="muted small">Ex.: cava de ponta a ponta na porta direita = "da borda direita" + "das duas pontas (estica)": em outra porta ela fica à mesma distância da borda e das pontas.</span>
        </div>
      )}
      <div className="cam-body">
        <div className="cam-tools">
          {([['sel', '↖', 'Selecionar e mover (Shift soma à seleção)'], ['rect', '▭', 'Retângulo: clique e arraste'], ['circle', '◯', 'Círculo: clique no centro e arraste'], ['line', '╱', 'Linha: clique em cada ponto; Enter termina, clique no 1º ponto fecha']] as [Mode, string, string][]).map(([m, icon, tip]) => (
            <button key={m} className={mode === m ? 'on' : ''} title={tip} disabled={!canEdit && m !== 'sel'} onClick={() => { setMode(m); setLinePts([]); }}>{icon}</button>
          ))}
          <hr />
          <button title="Duplicar (10 mm ao lado)" disabled={!sel.length || !canEdit} onClick={duplicate}>⧉</button>
          <button title="Espelhar esquerda ↔ direita (pelo meio da peça)" disabled={!sel.length || !canEdit} onClick={() => mirror('x')}>⇋</button>
          <button title="Espelhar baixo ↕ cima (pelo meio da peça)" disabled={!sel.length || !canEdit} onClick={() => mirror('y')}>⇵</button>
          <button title="Cópia espelhada esquerda ↔ direita" disabled={!sel.length || !canEdit} onClick={() => mirrorCopy('x')}>⇋+</button>
          <button title="Cópia espelhada baixo ↕ cima" disabled={!sel.length || !canEdit} onClick={() => mirrorCopy('y')}>⇵+</button>
          <button title="Apagar (Delete)" disabled={!sel.length || !canEdit} onClick={removeSel}>🗑</button>
          <hr />
          <label className="small" title="Grade: o mouse anda de tanto em tanto">grade
            <select value={snap} onChange={(e) => setSnap(Number(e.target.value))} style={{ width: 56 }}>
              {[0.5, 1, 5, 10].map((n) => <option key={n} value={n}>{fmt(n)}</option>)}
            </select>
          </label>
        </div>
        <div className="cam-canvas">
          <svg ref={svg} viewBox={`${-M} ${-M} ${W + 2 * M} ${L + 2 * M}`} preserveAspectRatio="xMidYMid meet"
            onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={() => { setCursor(null); onUp(); }}
            onDoubleClick={() => mode === 'line' && finishLine(false)} style={{ cursor: mode === 'sel' ? 'default' : 'crosshair' }}>
            <rect x={-M} y={-M} width={W + 2 * M} height={L + 2 * M} className="cam-bg" />
            <rect x={0} y={0} width={W} height={L} className="cam-piece" strokeWidth={stroke * 1.5} />
            <circle cx={0} cy={L} r={stroke * 5} className="cam-origin" />
            {showCut && preview.map((p) => p.tool && p.paths.map((path, i) => path.length === 1
              ? <circle key={`${p.id}c${i}`} cx={path[0][0]} cy={L - path[0][1]} r={p.tool!.diameterMm / 2} className="cam-cut" style={{ fill: colorOf.get(p.id) }} />
              : <polyline key={`${p.id}p${i}`} points={path.map(([x, y]) => `${x},${L - y}`).join(' ')} className="cam-cut" style={{ stroke: colorOf.get(p.id), strokeWidth: p.tool!.diameterMm }} />))}
            {preview.map((p) => p.paths.map((path, i) => path.length > 1 && <polyline key={`${p.id}l${i}`} points={path.map(([x, y]) => `${x},${L - y}`).join(' ')} className="cam-path" style={{ stroke: colorOf.get(p.id), strokeWidth: stroke }} />))}
            {design.vectors.map((v) => (
              <path key={v.id} d={vectorD(v, L)} className={sel.includes(v.id) ? 'cam-vec on' : 'cam-vec'} strokeWidth={stroke * (sel.includes(v.id) ? 2.2 : 1.4)} />
            ))}
            {temp && <path d={vectorD(temp, L)} className="cam-vec on" strokeWidth={stroke * 2} />}
            {linePts.length > 0 && <polyline points={[...linePts, ...(cursor ? [cursor] : [])].map(([x, y]) => `${x},${L - y}`).join(' ')} className="cam-vec on" strokeWidth={stroke * 2} fill="none" />}
          </svg>
          <div className="cam-status small muted">
            {cursor ? `X ${fmt(cursor[0])}  Y ${fmt(cursor[1])} mm` : ' '}
            {temp?.kind === 'rect' && ` · ${fmt(temp.w)} × ${fmt(temp.h)}`}
            {temp?.kind === 'circle' && ` · Ø ${fmt(temp.d)}`}
            <label style={{ marginLeft: 16 }}><input type="checkbox" checked={showCut} onChange={(e) => setShowCut(e.target.checked)} /> mostrar a largura da ferramenta</label>
          </div>
        </div>
        <div className="cam-side">
          {canEdit && mode !== 'sel' && (
            <section>
              <h4>Criar {mode === 'rect' ? 'retângulo' : mode === 'circle' ? 'círculo' : 'linha'} com medidas</h4>
              <CreateForm mode={mode} W={W} L={L} onCreate={(v) => { update({ ...design, vectors: [...design.vectors, v] }); setSel([v.id]); }} />
              <p className="muted small">Ou desenhe com o mouse na peça e acerte as medidas depois.</p>
            </section>
          )}
          <section>
            <h4>Vetor {one ? '' : sel.length > 1 ? `(${sel.length} selecionados)` : ''}</h4>
            {!one && <p className="muted small">{sel.length > 1 ? 'Arraste para mover todos juntos.' : 'Desenhe ou clique num vetor para ver e mudar as medidas.'}</p>}
            {one && <VectorProps v={one} W={W} L={L} disabled={!canEdit} set={(patch) => setVector(one.id, patch)} />}
          </section>
          <section>
            <h4>Percursos <span className="muted small">(na ordem da lista)</span></h4>
            {canEdit && (
              <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                {(Object.keys(CAM_TYPE_LABEL) as CamType[]).map((t) => (
                  <button key={t} disabled={!design.vectors.length} onClick={() => addToolpath(t)} title={sel.length ? 'Com os vetores selecionados' : 'Com todos os vetores'}>+ {CAM_TYPE_LABEL[t]}</button>
                ))}
              </div>
            )}
            {!design.toolpaths.length && <p className="muted small">Selecione os vetores e escolha o percurso. Furação usa o centro dos círculos.</p>}
            {design.toolpaths.map((tp, i) => {
              const pv = preview.find((p) => p.id === tp.id);
              const tl = toolOf(tp.tool);
              return (
                <div key={tp.id} className="cam-tp" style={{ borderLeftColor: colorOf.get(tp.id) }}>
                  <div className="row" style={{ gap: 6 }}>
                    <b className="small">{CAM_TYPE_LABEL[tp.type]}</b>
                    <input value={tp.name} disabled={!canEdit} onChange={(e) => setTp(tp.id, { name: e.target.value })} style={{ flex: 1, minWidth: 80 }} />
                    {canEdit && <>
                      <button className="link" title="Subir" onClick={() => moveTp(i, -1)}>↑</button>
                      <button className="link" title="Descer" onClick={() => moveTp(i, 1)}>↓</button>
                      <button className="link" onClick={() => update({ ...design, toolpaths: design.toolpaths.filter((t) => t.id !== tp.id) })}>tirar</button>
                    </>}
                  </div>
                  <label className="small">Ferramenta
                    <select value={tp.tool} disabled={!canEdit} onChange={(e) => setTp(tp.id, { tool: e.target.value })}>
                      <option value="">(escolha)</option>
                      {tools.map((t) => <option key={t.id} value={t.id}>T{t.position} · {t.name} (Ø {fmt(Number(t.diameterMm))})</option>)}
                    </select>
                  </label>
                  <div className="row small" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <label>profundidade <Num value={tp.depth} disabled={!canEdit} w={56} onChange={(n) => setTp(tp.id, { depth: n ?? 0 })} /> mm</label>
                    {tp.type !== 'furo' && <label>passadas <Num value={tp.passes ?? 1} disabled={!canEdit} w={40} onChange={(n) => setTp(tp.id, { passes: n })} /></label>}
                    {tp.type === 'perfil' && (
                      <label>lado <select value={tp.side ?? 'fora'} disabled={!canEdit} onChange={(e) => setTp(tp.id, { side: e.target.value as 'fora' })} style={{ width: 'auto' }}>
                        <option value="fora">por fora</option><option value="dentro">por dentro</option><option value="sobre">sobre a linha</option>
                      </select></label>
                    )}
                    {tp.type === 'bolso' && <label>passo <Num value={tp.stepover ?? 40} disabled={!canEdit} w={40} onChange={(n) => setTp(tp.id, { stepover: n })} /> %</label>}
                    <label>avanço <Num value={tp.feed} disabled={!canEdit} w={60} placeholder={tl?.feed ? String(tl.feed) : '5000'} onChange={(n) => setTp(tp.id, { feed: n })} title="Vazio = o do cadastro da ferramenta" /></label>
                    <label>mergulho <Num value={tp.plunge} disabled={!canEdit} w={60} placeholder={tl?.plunge ? String(tl.plunge) : '2500'} onChange={(n) => setTp(tp.id, { plunge: n })} title="Vazio = o do cadastro da ferramenta" /></label>
                  </div>
                  <div className="row small" style={{ gap: 6 }}>
                    <span className="muted">{tp.vectors.length} vetor(es)</span>
                    <button className="link" onClick={() => setSel(tp.vectors)}>mostrar</button>
                    {canEdit && sel.length > 0 && <button className="link" onClick={() => setTp(tp.id, { vectors: [...sel] })}>usar os selecionados</button>}
                    {pv && pv.z.length > 0 && <span className="muted">Z {pv.z.map(fmt).join(' → ')}</span>}
                  </div>
                  {pv?.warnings.map((w, k) => <div key={k} className="small" style={{ color: '#b45309' }}>⚠ {w}</div>)}
                </div>
              );
            })}
          </section>
          {refSize && <RefSize W={W} L={L} T={T} onChange={refSize.onChange} />}
          <p className="muted small">Z0 = mesa; topo da peça = {fmt(T)}. Profundidade igual ou maior que a espessura = passante. Confira a primeira peça no Simulate antes de cortar.</p>
        </div>
      </div>
    </div>
  );
}

/** Criar o vetor digitando as medidas (como no Aspire), em vez de desenhar com o mouse. */
function CreateForm({ mode, W, L, onCreate }: { mode: Mode; W: number; L: number; onCreate: (v: CamVector) => void }) {
  const [r, setR] = useState({ w: 40, h: 100, x: 0, y: 0, rad: 0, fromX: 'esquerda' as 'esquerda' | 'direita', fromY: 'baixo' as 'baixo' | 'cima' });
  const [c, setC] = useState({ d: 35, x: 100, y: 100 });
  const [ln, setLn] = useState<{ x: number; y: number; segs: { len: number; ang: number }[]; closed: boolean }>({ x: 0, y: 0, segs: [{ len: 100, ang: 0 }], closed: false });
  if (mode === 'rect') {
    const x = r.fromX === 'esquerda' ? r.x : W - r.x - r.w;
    const y = r.fromY === 'baixo' ? r.y : L - r.y - r.h;
    return (
      <div className="cam-props small">
        <label>largura (X) <Num value={r.w} onChange={(n) => n && setR({ ...r, w: n })} /></label>
        <label>altura (Y) <Num value={r.h} onChange={(n) => n && setR({ ...r, h: n })} /></label>
        <label>canto arredondado <Num value={r.rad} onChange={(n) => setR({ ...r, rad: n ?? 0 })} /></label>
        <label>distância <select value={r.fromX} onChange={(e) => setR({ ...r, fromX: e.target.value as 'esquerda' })} style={{ width: 'auto' }}><option value="esquerda">da esquerda</option><option value="direita">da direita</option></select>
          <Num value={r.x} onChange={(n) => setR({ ...r, x: n ?? 0 })} /></label>
        <label>distância <select value={r.fromY} onChange={(e) => setR({ ...r, fromY: e.target.value as 'baixo' })} style={{ width: 'auto' }}><option value="baixo">de baixo</option><option value="cima">de cima</option></select>
          <Num value={r.y} onChange={(n) => setR({ ...r, y: n ?? 0 })} /></label>
        <button className="primary" onClick={() => onCreate({ id: newId(), kind: 'rect', x: r3(x), y: r3(y), w: r.w, h: r.h, ...(r.rad ? { r: r.rad } : {}) })}>Criar retângulo</button>
      </div>
    );
  }
  if (mode === 'circle') {
    return (
      <div className="cam-props small">
        <label>diâmetro <Num value={c.d} onChange={(n) => n && setC({ ...c, d: n })} /></label>
        <label>centro: da esquerda <Num value={c.x} onChange={(n) => setC({ ...c, x: n ?? 0 })} /></label>
        <label>centro: de baixo <Num value={c.y} onChange={(n) => setC({ ...c, y: n ?? 0 })} /></label>
        <button className="primary" onClick={() => onCreate({ id: newId(), kind: 'circle', cx: c.x, cy: c.y, d: c.d })}>Criar círculo</button>
      </div>
    );
  }
  // Linha: ponto de começo + trechos com comprimento e ângulo (0° = para a direita, 90° = para cima).
  const pts: Pt[] = [[ln.x, ln.y]];
  for (const sg of ln.segs) {
    const [px, py] = pts[pts.length - 1];
    const a = (sg.ang * Math.PI) / 180;
    pts.push([r3(px + sg.len * Math.cos(a)), r3(py + sg.len * Math.sin(a))]);
  }
  return (
    <div className="cam-props small">
      <label>começo: da esquerda <Num value={ln.x} onChange={(n) => setLn({ ...ln, x: n ?? 0 })} /></label>
      <label>começo: de baixo <Num value={ln.y} onChange={(n) => setLn({ ...ln, y: n ?? 0 })} /></label>
      <div className="muted">Trechos: comprimento e ângulo (0° direita, 90° cima, 180° esquerda, 270° baixo)</div>
      {ln.segs.map((sg, i) => (
        <div key={i} className="row" style={{ gap: 4 }}>
          <span className="muted" style={{ width: 18 }}>{i + 1}</span>
          <Num value={sg.len} w={60} onChange={(n) => setLn({ ...ln, segs: ln.segs.map((q, k) => (k === i ? { ...q, len: n ?? 0 } : q)) })} /> mm
          <Num value={sg.ang} w={50} onChange={(n) => setLn({ ...ln, segs: ln.segs.map((q, k) => (k === i ? { ...q, ang: n ?? 0 } : q)) })} /> °
          {ln.segs.length > 1 && <button className="link" onClick={() => setLn({ ...ln, segs: ln.segs.filter((_, k) => k !== i) })}>×</button>}
        </div>
      ))}
      <div className="row" style={{ gap: 8 }}>
        <button onClick={() => setLn({ ...ln, segs: [...ln.segs, { len: 100, ang: (ln.segs[ln.segs.length - 1].ang + 90) % 360 }] })}>+ trecho</button>
        <label><input type="checkbox" checked={ln.closed} onChange={(e) => setLn({ ...ln, closed: e.target.checked })} /> fechar</label>
      </div>
      <div className="muted">Termina em X {fmt(pts[pts.length - 1][0])} · Y {fmt(pts[pts.length - 1][1])}</div>
      <button className="primary" disabled={ln.segs.some((s) => !(s.len > 0))} onClick={() => onCreate({ id: newId(), kind: 'line', pts, ...(ln.closed && pts.length >= 3 ? { closed: true } : {}) })}>Criar linha</button>
    </div>
  );
}

function RefSize({ W, L, T, onChange }: { W: number; L: number; T: number; onChange: (W: number, L: number, T: number) => void }) {
  return (
    <section>
      <h4>Peça de referência do modelo</h4>
      <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
        <label>largura <Num value={W} w={60} onChange={(n) => n && n > 0 && onChange(n, L, T)} /></label>
        <label>comprimento <Num value={L} w={60} onChange={(n) => n && n > 0 && onChange(W, n, T)} /></label>
        <label>espessura <Num value={T} w={44} onChange={(n) => n && n > 0 && onChange(W, L, n)} /></label>
      </div>
    </section>
  );
}

function VectorProps({ v, W, L, set, disabled }: { v: CamVector; W: number; L: number; set: (p: Partial<CamVector>) => void; disabled: boolean }) {
  if (v.kind === 'rect') {
    return (
      <div className="cam-props small">
        <div>Retângulo</div>
        <label>largura <Num value={v.w} disabled={disabled} onChange={(n) => n && n > 0 && set({ w: n })} /></label>
        <label>altura <Num value={v.h} disabled={disabled} onChange={(n) => n && n > 0 && set({ h: n })} /></label>
        <label>canto arredondado <Num value={v.r ?? 0} disabled={disabled} onChange={(n) => set({ r: n ?? 0 })} /></label>
        <div className="muted">Distâncias até a borda da peça:</div>
        <label>da esquerda <Num value={v.x} disabled={disabled} onChange={(n) => n !== undefined && set({ x: n })} /></label>
        <label>da direita <Num value={r3(W - v.x - v.w)} disabled={disabled} onChange={(n) => n !== undefined && set({ x: r3(W - n - v.w) })} /></label>
        <label>de baixo <Num value={v.y} disabled={disabled} onChange={(n) => n !== undefined && set({ y: n })} /></label>
        <label>de cima <Num value={r3(L - v.y - v.h)} disabled={disabled} onChange={(n) => n !== undefined && set({ y: r3(L - n - v.h) })} /></label>
      </div>
    );
  }
  if (v.kind === 'circle') {
    return (
      <div className="cam-props small">
        <div>Círculo</div>
        <label>diâmetro <Num value={v.d} disabled={disabled} onChange={(n) => n && n > 0 && set({ d: n })} /></label>
        <div className="muted">Centro:</div>
        <label>da esquerda <Num value={v.cx} disabled={disabled} onChange={(n) => n !== undefined && set({ cx: n })} /></label>
        <label>da direita <Num value={r3(W - v.cx)} disabled={disabled} onChange={(n) => n !== undefined && set({ cx: r3(W - n) })} /></label>
        <label>de baixo <Num value={v.cy} disabled={disabled} onChange={(n) => n !== undefined && set({ cy: n })} /></label>
        <label>de cima <Num value={r3(L - v.cy)} disabled={disabled} onChange={(n) => n !== undefined && set({ cy: r3(L - n) })} /></label>
      </div>
    );
  }
  return (
    <div className="cam-props small">
      <div>Linha ({v.pts.length} pontos)</div>
      <label><input type="checkbox" checked={!!v.closed} disabled={disabled || v.pts.length < 3} onChange={(e) => set({ closed: e.target.checked })} /> fechada</label>
      {v.pts.map((p, i) => (
        <div key={i} className="row" style={{ gap: 4 }}>
          <span className="muted" style={{ width: 18 }}>{i + 1}</span>
          X <Num value={p[0]} w={60} disabled={disabled} onChange={(n) => n !== undefined && set({ pts: v.pts.map((q, k) => (k === i ? [n, q[1]] : q)) as Pt[] })} />
          Y <Num value={p[1]} w={60} disabled={disabled} onChange={(n) => n !== undefined && set({ pts: v.pts.map((q, k) => (k === i ? [q[0], n] : q)) as Pt[] })} />
          {!disabled && v.pts.length > 2 && <button className="link" onClick={() => set({ pts: v.pts.filter((_, k) => k !== i) })}>×</button>}
        </div>
      ))}
    </div>
  );
}

export { bboxOf, vectorD };
