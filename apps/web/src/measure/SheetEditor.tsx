import { type ReactElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Ann, drawAnns, drawGrid, fmtMm, GRID, measuresOf, Pt, Sheet, SymKind, SYMBOLS, uid, unit } from './sheet';
import { onReading, parseMeasure } from './laser';
import LaserBar from './LaserBar';

type Tool = 'sel' | 'parede' | 'cota' | 'ret' | 'simbolo' | 'texto' | 'caneta' | 'borracha' | 'mao';
type Sel = { id: string; seg: number } | null;
type View = { z: number; ox: number; oy: number };

const P = (d: string) => <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />;
const ICONS: Record<Tool, ReactElement> = {
  sel: P('M5 3l14 8-6 1.5L10 19z'),
  parede: <>{P('M4 20V5h10v6h6v9z')}</>,
  cota: <>{P('M3 12h18M3 8v8M21 8v8M6 9l-3 3 3 3M18 9l3 3-3 3')}</>,
  ret: P('M4 6h16v12H4z'),
  simbolo: <>{P('M12 3a9 9 0 100 18 9 9 0 000-18z')}{P('M9 9v6M15 9v6')}</>,
  texto: P('M5 5h14M12 5v14M9 19h6'),
  caneta: P('M4 20l4-1 11-11-3-3L5 16zM14 6l3 3'),
  borracha: P('M8 20h12M4 15l9-9 6 6-6 6H8z'),
  mao: P('M8 13V6a1.5 1.5 0 013 0v5V4.5a1.5 1.5 0 013 0V11V6a1.5 1.5 0 013 0v8a6 6 0 01-6 6h-1a6 6 0 01-5-3l-2.5-4a1.5 1.5 0 012.5-1.6z'),
};
const TOOLS: [Tool, string, string][] = [
  ['sel', 'Selecionar', 'V'],
  ['parede', 'Parede', 'P'],
  ['cota', 'Cota', 'C'],
  ['ret', 'Móvel / vão', 'R'],
  ['simbolo', 'Ponto', 'S'],
  ['texto', 'Texto', 'T'],
  ['caneta', 'Caneta', 'L'],
  ['borracha', 'Borracha', 'E'],
  ['mao', 'Mover tela', 'H'],
];
const HINT: Record<Tool, string> = {
  sel: 'Toque num item para mudar. Arraste as bolinhas para ajustar as pontas.',
  parede: 'Toque em cada canto da parede (ou arraste de canto a canto). Toque no 1º canto para fechar o ambiente.',
  cota: 'Arraste de uma ponta à outra do que vai medir. A trena preenche a medida.',
  ret: 'Arraste para marcar um móvel, pilar, janela ou vão.',
  simbolo: 'Escolha o ponto e toque onde ele fica.',
  texto: 'Toque onde quer escrever.',
  caneta: 'Desenhe à mão livre.',
  borracha: 'Toque no que quer apagar.',
  mao: 'Arraste para mover. Use dois dedos ou a roda do mouse para o zoom.',
};

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function distSeg(p: Pt, a: Pt, b: Pt) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
const sideName = (i: number) => String.fromCharCode(65 + i);

/** Pontos que podem ser arrastados de cada item. */
function handles(a: Ann): Pt[] {
  if (a.t === 'cota' || a.t === 'ret') return [a.a, a.b];
  if (a.t === 'parede') return a.closed ? a.pts.slice(0, -1) : a.pts;
  if (a.t === 'simbolo' || a.t === 'texto') return [a.p];
  return [];
}
function moveAnn(a: Ann, dx: number, dy: number): Ann {
  const m = (p: Pt): Pt => [p[0] + dx, p[1] + dy];
  if (a.t === 'cota' || a.t === 'ret') return { ...a, a: m(a.a), b: m(a.b) };
  if (a.t === 'parede' || a.t === 'caneta') return { ...a, pts: a.pts.map(m) } as Ann;
  return { ...a, p: m(a.p) };
}
function moveHandle(a: Ann, i: number, p: Pt): Ann {
  if (a.t === 'cota' || a.t === 'ret') return i === 0 ? { ...a, a: p } : { ...a, b: p };
  if (a.t === 'parede') {
    const pts = a.pts.slice();
    pts[i] = p;
    if (a.closed && i === 0) pts[pts.length - 1] = p;
    return { ...a, pts };
  }
  if (a.t === 'simbolo' || a.t === 'texto') return { ...a, p };
  return a;
}

/**
 * Editor de medição estilo CAD: paredes com medida em cada lado, cotas técnicas, móveis/vãos,
 * pontos (tomada, água, gás...), zoom, encaixe nas pontas/quadriculado, esquadro 90° e desfazer/refazer.
 * A trena preenche a medida escolhida e já pula para a próxima que falta.
 */
export default function SheetEditor({ sheet, onChange, onClose, initialPending = null, onPendingUsed, last = null }: { sheet: Sheet; onChange: (s: Sheet) => void; onClose: () => void; initialPending?: number | null; onPendingUsed?: () => void; last?: number | null }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ z: 0, ox: 0, oy: 0 });
  const [bg, setBg] = useState<ImageBitmap | null>(null);
  const [tool, setToolState] = useState<Tool>(sheet.anns.length ? 'sel' : sheet.kind === 'foto' ? 'cota' : 'parede');
  const [sym, setSym] = useState<SymKind>('tomada');
  const [ortho, setOrtho] = useState(true);
  const [gridSnap, setGridSnap] = useState(sheet.kind === 'croqui');
  const [sel, setSel] = useState<Sel>(null);
  const [draft, setDraft] = useState<Ann | null>(null);
  const [wall, setWall] = useState<Pt[]>([]);
  const [hover, setHover] = useState<Pt | null>(null);
  const [snapMark, setSnapMark] = useState<Pt | null>(null);
  const [pending, setPending] = useState<number | null>(initialPending);
  const [past, setPast] = useState<Ann[][]>([]);
  const [future, setFuture] = useState<Ann[][]>([]);
  const [mmText, setMmText] = useState('');
  const mmRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const s = useRef(sheet);
  s.current = sheet;
  const u = unit(sheet);

  useEffect(() => {
    if (sheet.kind === 'foto' && sheet.blob) createImageBitmap(sheet.blob).then(setBg).catch(() => undefined);
  }, [sheet.blob, sheet.kind]);

  // Tamanho da área de desenho e "caber na tela".
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const fit = useCallback(() => {
    if (!size.w || !size.h) return;
    const z = Math.min(size.w / sheet.w, size.h / sheet.h) * 0.94;
    setView({ z, ox: (size.w - sheet.w * z) / 2, oy: (size.h - sheet.h * z) / 2 });
  }, [size.w, size.h, sheet.w, sheet.h]);
  const fitted = useRef(false);
  useEffect(() => {
    if (!fitted.current && size.w) { fitted.current = true; fit(); }
  }, [size.w, fit]);
  const zoomAt = (k: number, cx = size.w / 2, cy = size.h / 2) => setView((v) => {
    const fitZ = Math.min(size.w / sheet.w, size.h / sheet.h);
    const z = Math.max(fitZ * 0.3, Math.min(fitZ * 12, v.z * k));
    return { z, ox: cx - ((cx - v.ox) * z) / v.z, oy: cy - ((cy - v.oy) * z) / v.z };
  });

  // Histórico (desfazer/refazer).
  const commit = (anns: Ann[], record = true) => {
    if (record) { setPast((h) => [...h.slice(-50), s.current.anns]); setFuture([]); }
    onChange({ ...s.current, anns });
  };
  const undo = () => {
    const prev = past[past.length - 1];
    if (!prev) return;
    setPast(past.slice(0, -1));
    setFuture((f) => [s.current.anns, ...f]);
    onChange({ ...s.current, anns: prev });
    setSel(null);
  };
  const redo = () => {
    const nxt = future[0];
    if (!nxt) return;
    setFuture(future.slice(1));
    setPast((h) => [...h, s.current.anns]);
    onChange({ ...s.current, anns: nxt });
    setSel(null);
  };
  const patch = (id: string, p: Partial<Ann>, record = true) => commit(s.current.anns.map((a) => (a.id === id ? ({ ...a, ...p } as Ann) : a)), record);

  const selected = sel ? sheet.anns.find((a) => a.id === sel.id) ?? null : null;
  const measures = useMemo(() => measuresOf(sheet), [sheet]);
  const done = measures.filter((m) => m.mm != null).length;
  const mmOfSel = (st: Sel, anns = sheet.anns) => {
    const a = st && anns.find((x) => x.id === st.id);
    if (a?.t === 'cota') return a.mm;
    if (a?.t === 'parede') return a.mms[st!.seg] ?? null;
    return null;
  };
  useEffect(() => {
    const mm = mmOfSel(sel);
    setMmText(mm != null ? String(mm) : '');
  }, [sel?.id, sel?.seg]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Grava a medida no lado/cota escolhido e já escolhe a próxima que falta. */
  const setMeasure = (st: Sel, mm: number | null, advance: boolean) => {
    if (!st) return;
    const anns = s.current.anns.map((a) => {
      if (a.id !== st.id) return a;
      if (a.t === 'cota') return { ...a, mm };
      if (a.t === 'parede') { const mms = a.mms.slice(); mms[st.seg] = mm; return { ...a, mms }; }
      return a;
    });
    commit(anns);
    if (advance && mm != null) {
      const list = measuresOf({ ...s.current, anns });
      const i = list.findIndex((m) => m.annId === st.id && m.seg === (st.seg < 0 ? -1 : st.seg));
      const next = [...list.slice(i + 1), ...list.slice(0, i)].find((m) => m.mm == null);
      if (next) setSel({ id: next.annId, seg: next.seg });
    }
  };

  // Medida da trena.
  const selRef = useRef(sel);
  selRef.current = sel;
  useEffect(() => onReading((mm) => {
    const st = selRef.current;
    const a = st && s.current.anns.find((x) => x.id === st.id);
    if (a && (a.t === 'cota' || a.t === 'parede')) setMeasure(st, mm, true);
    else setPending(mm);
  }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const usePending = () => {
    const p = pending;
    if (p != null) { setPending(null); onPendingUsed?.(); }
    return p;
  };

  const setTool = (t: Tool) => {
    finishWall();
    setToolState(t);
    setDraft(null);
    if (t !== 'sel') setSel(null);
  };

  // Paredes: termina (aberta) ou fecha o ambiente.
  const wallRef = useRef(wall);
  wallRef.current = wall;
  const finishWall = (close = false) => {
    const pts = wallRef.current;
    setWall([]);
    setHover(null);
    if (pts.length < 2) return;
    const all = close && pts.length >= 3 ? [...pts, pts[0]] : pts;
    const mms: (number | null)[] = all.slice(1).map(() => null);
    mms[0] = usePending();
    const n = s.current.anns.filter((a) => a.t === 'parede').length;
    const a: Ann = { id: uid(), t: 'parede', pts: all, mms, label: n ? `Parede ${n + 1}` : 'Parede', closed: close && pts.length >= 3 };
    commit([...s.current.anns, a]);
    setToolState('sel');
    const first = mms.findIndex((m) => m == null);
    setSel({ id: a.id, seg: first < 0 ? 0 : first });
    setTimeout(() => mmRef.current?.focus(), 60);
  };

  // Teclado.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); redo(); return; }
      if (typing) return;
      if (e.key === 'Enter' && wallRef.current.length) finishWall();
      else if (e.key === 'Escape') { if (wallRef.current.length) finishWall(); else setSel(null); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selRef.current) { commit(s.current.anns.filter((a) => a.id !== selRef.current!.id)); setSel(null); }
      else {
        const t = TOOLS.find((x) => x[2].toLowerCase() === e.key.toLowerCase());
        if (t && !e.ctrlKey && !e.metaKey && !e.altKey) setTool(t[0]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Desenho.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !size.w || !view.z) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#cbd2db';
    g.fillRect(0, 0, size.w, size.h);
    g.setTransform(dpr * view.z, 0, 0, dpr * view.z, dpr * view.ox, dpr * view.oy);
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.25)';
    g.shadowBlur = 20 / view.z;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, sheet.w, sheet.h);
    g.restore();
    if (sheet.kind === 'foto') { if (bg) g.drawImage(bg, 0, 0, sheet.w, sheet.h); } else drawGrid(g, sheet.w, sheet.h);
    const extra: Ann[] = [];
    if (draft) extra.push(draft);
    if (wall.length) {
      const pts = hover ? [...wall, hover] : wall;
      extra.push({ id: '_w', t: 'parede', pts, mms: pts.slice(1).map(() => null), label: '' });
    }
    drawAnns(g, sheet, [...sheet.anns, ...extra]);
    const px = 1 / view.z;
    const GREEN = '#16a34a';
    if (wall.length) {
      // 1º canto maior: tocar nele fecha o ambiente.
      g.strokeStyle = GREEN;
      g.lineWidth = 2.5 * px;
      g.beginPath(); g.arc(wall[0][0], wall[0][1], 11 * px, 0, Math.PI * 2); g.stroke();
    }
    if (selected) {
      g.strokeStyle = GREEN;
      if (selected.t === 'parede' && sel!.seg >= 0 && selected.pts[sel!.seg + 1]) {
        g.globalAlpha = 0.45;
        g.lineWidth = u * 2.2;
        g.beginPath(); g.moveTo(...selected.pts[sel!.seg]); g.lineTo(...selected.pts[sel!.seg + 1]); g.stroke();
        g.globalAlpha = 1;
      } else if (selected.t === 'caneta') {
        g.lineWidth = 2 * px;
        g.setLineDash([6 * px, 4 * px]);
        const xs = selected.pts.map((p) => p[0]);
        const ys = selected.pts.map((p) => p[1]);
        g.strokeRect(Math.min(...xs) - 8 * px, Math.min(...ys) - 8 * px, Math.max(...xs) - Math.min(...xs) + 16 * px, Math.max(...ys) - Math.min(...ys) + 16 * px);
        g.setLineDash([]);
      }
      for (const h of handles(selected)) {
        g.fillStyle = '#fff';
        g.lineWidth = 2.5 * px;
        g.beginPath(); g.arc(h[0], h[1], 8 * px, 0, Math.PI * 2); g.fill(); g.stroke();
      }
    }
    if (snapMark) {
      g.strokeStyle = '#db2777';
      g.lineWidth = 2 * px;
      g.strokeRect(snapMark[0] - 7 * px, snapMark[1] - 7 * px, 14 * px, 14 * px);
    }
  }, [sheet, bg, draft, wall, hover, selected, sel, snapMark, view, size, u]);

  // Coordenadas e encaixes.
  const toSheet = (e: { clientX: number; clientY: number }): Pt => {
    const r = canvas.current!.getBoundingClientRect();
    // Fica dentro da folha: o que sai dela não aparece na imagem enviada.
    const x = (e.clientX - r.left - view.ox) / view.z;
    const y = (e.clientY - r.top - view.oy) / view.z;
    return [Math.max(0, Math.min(sheet.w, x)), Math.max(0, Math.min(sheet.h, y))];
  };
  const tol = (fine: boolean) => (fine ? 9 : 16) / view.z;
  const snap = (p: Pt, from: Pt | null, fine: boolean, skip?: string): Pt => {
    // 1) pontas que já existem
    let best: Pt | null = null;
    let bd = tol(fine) * 1.2;
    const cands: Pt[] = [...wall];
    for (const a of s.current.anns) if (a.id !== skip) cands.push(...handles(a));
    for (const c of cands) {
      const d = dist(p, c);
      if (d < bd && (!from || dist(c, from) > 1)) { bd = d; best = c; }
    }
    if (best) { setSnapMark(best); return [best[0], best[1]]; }
    setSnapMark(null);
    let q = p;
    // 2) esquadro 90°
    if (ortho && from) {
      const dx = Math.abs(q[0] - from[0]);
      const dy = Math.abs(q[1] - from[1]);
      if (dy < dx * 0.14) q = [q[0], from[1]];
      else if (dx < dy * 0.14) q = [from[0], q[1]];
    }
    // 3) quadriculado
    if (gridSnap) {
      const st = GRID / 2;
      const r = (v: number) => Math.round(v / st) * st;
      q = from && q[1] === from[1] ? [r(q[0]), q[1]] : from && q[0] === from[0] ? [q[0], r(q[1])] : [r(q[0]), r(q[1])];
    }
    return q;
  };
  const hit = (p: Pt, fine: boolean): Sel => {
    const t = tol(fine);
    for (const a of [...sheet.anns].reverse()) {
      if ((a.t === 'simbolo' && dist(p, a.p) < Math.max(t, u * 2.6)) || (a.t === 'texto' && dist(p, a.p) < Math.max(t, u * 4))) return { id: a.id, seg: -1 };
      if (a.t === 'cota' && (distSeg(p, a.a, a.b) < t || dist(p, [(a.a[0] + a.b[0]) / 2, (a.a[1] + a.b[1]) / 2]) < u * 4)) return { id: a.id, seg: -1 };
      if (a.t === 'caneta' && a.pts.some((q, i) => i > 0 && distSeg(p, a.pts[i - 1], q) < t)) return { id: a.id, seg: -1 };
      if (a.t === 'parede') {
        for (let i = 0; i + 1 < a.pts.length; i++) if (distSeg(p, a.pts[i], a.pts[i + 1]) < Math.max(t, u * 1.2)) return { id: a.id, seg: i };
      }
      if (a.t === 'ret') {
        const [x0, x1] = [Math.min(a.a[0], a.b[0]), Math.max(a.a[0], a.b[0])];
        const [y0, y1] = [Math.min(a.a[1], a.b[1]), Math.max(a.a[1], a.b[1])];
        if (p[0] > x0 - t && p[0] < x1 + t && p[1] > y0 - t && p[1] < y1 + t) return { id: a.id, seg: -1 };
      }
    }
    return null;
  };

  // Ponteiro: 1 dedo desenha, 2 dedos zoom/mover.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ kind: 'pan' | 'pinch' | 'handle' | 'move' | 'draw' | 'wall'; start: Pt; sx: number; sy: number; v: View; d0?: number; m0?: [number, number]; i?: number; orig?: Ann; moved?: boolean } | null>(null);

  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const fine = e.pointerType === 'mouse';
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      setDraft(null);
      gesture.current = { kind: 'pinch', start: [0, 0], sx: 0, sy: 0, v: view, d0: Math.hypot(a.x - b.x, a.y - b.y), m0: [(a.x + b.x) / 2, (a.y + b.y) / 2] };
      return;
    }
    const raw = toSheet(e);
    const base = { start: raw, sx: e.clientX, sy: e.clientY, v: view };
    if (tool === 'mao' || e.button === 1) { gesture.current = { kind: 'pan', ...base }; return; }
    if (tool === 'sel') {
      if (selected) {
        const i = handles(selected).findIndex((h) => dist(h, raw) < tol(fine) * 1.3);
        if (i >= 0) { gesture.current = { kind: 'handle', ...base, i, orig: selected }; setPast((h) => [...h.slice(-50), sheet.anns]); setFuture([]); return; }
      }
      const h = hit(raw, fine);
      setSel(h);
      if (h) { gesture.current = { kind: 'move', ...base, orig: sheet.anns.find((a) => a.id === h.id) }; return; }
      gesture.current = { kind: 'pan', ...base };
      return;
    }
    if (tool === 'borracha') {
      const h = hit(raw, fine);
      if (h) commit(sheet.anns.filter((a) => a.id !== h.id));
      return;
    }
    if (tool === 'simbolo') {
      const a: Ann = { id: uid(), t: 'simbolo', p: snap(raw, null, fine), kind: sym };
      commit([...sheet.anns, a]);
      setSnapMark(null);
      return;
    }
    if (tool === 'texto') {
      const a: Ann = { id: uid(), t: 'texto', p: raw, text: 'Texto' };
      commit([...sheet.anns, a]);
      setToolState('sel');
      setSel({ id: a.id, seg: -1 });
      setTimeout(() => { textRef.current?.focus(); textRef.current?.select(); }, 60);
      return;
    }
    if (tool === 'parede') {
      const prev = wall[wall.length - 1] ?? null;
      const p = snap(raw, prev, fine);
      if (wall.length >= 3 && dist(p, wall[0]) < tol(fine) * 1.3) { finishWall(true); return; }
      if (!prev || dist(p, prev) > 2) setWall([...wall, p]);
      setHover(p);
      gesture.current = { kind: 'wall', ...base, start: p };
      return;
    }
    const p = snap(raw, null, fine);
    setSel(null);
    if (tool === 'cota') setDraft({ id: uid(), t: 'cota', a: p, b: p, mm: null, label: '' });
    else if (tool === 'ret') setDraft({ id: uid(), t: 'ret', a: p, b: p, label: '' });
    else setDraft({ id: uid(), t: 'caneta', pts: [raw] });
    gesture.current = { kind: 'draw', ...base };
  };

  const move = (e: React.PointerEvent) => {
    const fine = e.pointerType === 'mouse';
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const gs = gesture.current;
    if (gs?.kind === 'pinch' && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const m: [number, number] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      const r = canvas.current!.getBoundingClientRect();
      const fitZ = Math.min(size.w / sheet.w, size.h / sheet.h);
      const z = Math.max(fitZ * 0.3, Math.min(fitZ * 12, gs.v.z * (d / gs.d0!)));
      const cx = gs.m0![0] - r.left;
      const cy = gs.m0![1] - r.top;
      setView({ z, ox: cx - ((cx - gs.v.ox) * z) / gs.v.z + (m[0] - gs.m0![0]), oy: cy - ((cy - gs.v.oy) * z) / gs.v.z + (m[1] - gs.m0![1]) });
      return;
    }
    const raw = toSheet(e);
    if (!gs) {
      // Mouse parado: mostra a parede que vai sair.
      if (tool === 'parede' && wall.length) setHover(snap(raw, wall[wall.length - 1], fine));
      return;
    }
    if (gs.kind === 'pan') { setView({ ...gs.v, ox: gs.v.ox + e.clientX - gs.sx, oy: gs.v.oy + e.clientY - gs.sy }); return; }
    if (gs.kind === 'handle' && gs.orig) {
      const hs = handles(gs.orig);
      const other = gs.orig.t === 'cota' || gs.orig.t === 'ret' ? hs[1 - gs.i!] : gs.orig.t === 'parede' ? (gs.orig.pts[gs.i! - 1] ?? gs.orig.pts[gs.i! + 1]) : null;
      const p = snap(raw, other ?? null, fine, gs.orig.id);
      commit(s.current.anns.map((a) => (a.id === gs.orig!.id ? moveHandle(gs.orig!, gs.i!, p) : a)), false);
      return;
    }
    if (gs.kind === 'move' && gs.orig) {
      const dx = raw[0] - gs.start[0];
      const dy = raw[1] - gs.start[1];
      if (!gs.moved && Math.hypot(e.clientX - gs.sx, e.clientY - gs.sy) < 6) return;
      if (!gs.moved) { gs.moved = true; setPast((h) => [...h.slice(-50), s.current.anns]); setFuture([]); }
      commit(s.current.anns.map((a) => (a.id === gs.orig!.id ? moveAnn(gs.orig!, dx, dy) : a)), false);
      return;
    }
    if (gs.kind === 'wall') {
      if (Math.hypot(e.clientX - gs.sx, e.clientY - gs.sy) > 8) { gs.moved = true; setHover(snap(raw, gs.start, fine)); }
      return;
    }
    if (gs.kind === 'draw' && draft) {
      if (draft.t === 'caneta') setDraft({ ...draft, pts: [...draft.pts, raw] });
      else if (draft.t === 'cota') setDraft({ ...draft, b: snap(raw, draft.a, fine) });
      else if (draft.t === 'ret') setDraft({ ...draft, b: snap(raw, null, fine) });
    }
  };

  const up = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const gs = gesture.current;
    if (gs?.kind === 'pinch') { if (pointers.current.size === 0) gesture.current = null; return; }
    gesture.current = null;
    setSnapMark(null);
    if (!gs) return;
    if (gs.kind === 'wall' && gs.moved && hover) {
      // Arrastou de canto a canto: o ponto onde soltou vira o próximo canto.
      if (wall.length >= 3 && dist(hover, wall[0]) < tol(e.pointerType === 'mouse') * 1.3) finishWall(true);
      else if (dist(hover, wall[wall.length - 1]) > 2) setWall([...wall, hover]);
      return;
    }
    if (gs.kind !== 'draw' || !draft) return;
    setDraft(null);
    if (draft.t === 'caneta') { if (draft.pts.length > 2) commit([...sheet.anns, draft]); return; }
    if ((draft.t !== 'cota' && draft.t !== 'ret') || dist(draft.a, draft.b) < 12 / view.z) return;
    if (draft.t === 'cota') {
      const n = sheet.anns.filter((a) => a.t === 'cota').length + 1;
      const c: Ann = { ...draft, mm: usePending(), label: `M${n}` };
      commit([...sheet.anns, c]);
      setSel({ id: c.id, seg: -1 });
      if (c.mm == null) setTimeout(() => mmRef.current?.focus(), 60);
    } else {
      const r: Ann = { ...draft, label: '' };
      commit([...sheet.anns, r]);
      setToolState('sel');
      setSel({ id: r.id, seg: -1 });
      setTimeout(() => textRef.current?.focus(), 60);
    }
  };

  const wheel = (e: React.WheelEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
  };

  const applyMm = (text: string, advance: boolean) => {
    setMmText(text);
    if (!sel) return;
    const mm = text.trim() ? parseMeasure(text) : null;
    if (mm !== null || !text.trim()) setMeasure(sel, mm, advance);
  };
  const del = () => { if (sel) { commit(sheet.anns.filter((a) => a.id !== sel.id)); setSel(null); } };

  const pct = Math.round((view.z / (Math.min(size.w / sheet.w, size.h / sheet.h) || 1)) * 100);

  return (
    <div className="cad">
      <div className="cad-top">
        <input className="cad-name" value={sheet.name} onChange={(e) => onChange({ ...sheet, name: e.target.value.slice(0, 60) })} aria-label="Nome da folha" />
        <span className="cad-env muted small">{sheet.env}</span>
        <div className="cad-group">
          <button onClick={undo} disabled={!past.length} title="Desfazer (Ctrl+Z)">↶</button>
          <button onClick={redo} disabled={!future.length} title="Refazer (Ctrl+Y)">↷</button>
        </div>
        <div className="cad-group">
          <button onClick={() => zoomAt(1 / 1.25)} title="Afastar">−</button>
          <button className="cad-pct" onClick={fit} title="Caber na tela">{pct}%</button>
          <button onClick={() => zoomAt(1.25)} title="Aproximar">+</button>
        </div>
        <div className="cad-group">
          <button className={ortho ? 'on' : ''} onClick={() => setOrtho(!ortho)} title="Esquadro: linhas retas na horizontal/vertical">90°</button>
          <button className={gridSnap ? 'on' : ''} onClick={() => setGridSnap(!gridSnap)} title="Prender no quadriculado">#</button>
        </div>
        <button className="primary cad-done" onClick={() => { finishWall(); onClose(); }}>Pronto</button>
      </div>
      <LaserBar last={last} compact />
      <div className="cad-body">
        <div className="cad-tools" role="toolbar">
          {TOOLS.map(([t, label, key]) => (
            <button key={t} className={tool === t ? 'on' : ''} onClick={() => setTool(t)} title={`${label} (${key})`}>
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>{ICONS[t]}</svg>
              <span>{label}</span>
            </button>
          ))}
        </div>
        <div className="cad-stage">
          <div className="cad-canvas-wrap" ref={wrap}>
            <canvas ref={canvas} className="cad-canvas" style={{ cursor: tool === 'mao' ? 'grab' : tool === 'sel' ? 'default' : 'crosshair' }}
              onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}
              onPointerLeave={() => { if (!gesture.current) setHover(null); }} />
            {tool === 'simbolo' && (
              <div className="cad-subbar">
                {(Object.keys(SYMBOLS) as SymKind[]).map((k) => (
                  <button key={k} className={sym === k ? 'on' : ''} onClick={() => setSym(k)}>
                    <i className="cad-sym" style={{ borderColor: SYMBOLS[k].color, color: SYMBOLS[k].color }}>{SYMBOLS[k].code}</i>{SYMBOLS[k].label}
                  </button>
                ))}
              </div>
            )}
            {tool === 'parede' && wall.length > 0 && (
              <div className="cad-subbar">
                <span>{wall.length} canto{wall.length > 1 ? 's' : ''}</span>
                <button onClick={() => setWall(wall.slice(0, -1))}>Voltar 1 canto</button>
                <button onClick={() => finishWall()} disabled={wall.length < 2}>Terminar parede</button>
                <button className="primary" onClick={() => finishWall(true)} disabled={wall.length < 3}>Fechar ambiente</button>
              </div>
            )}
            {pending != null && (
              <div className="cad-pending">📡 Medida esperando: <b>{fmtMm(pending)} mm</b> · faça uma cota ou parede <button className="link small" onClick={() => { setPending(null); onPendingUsed?.(); }}>tirar</button></div>
            )}
            {!selected && <div className="cad-hint">{HINT[tool]}</div>}
          </div>
          {selected ? (
            <div className="cad-props">
              {selected.t === 'parede' && (
                <>
                  <label>Nome<input ref={textRef} value={selected.label} onChange={(e) => patch(selected.id, { label: e.target.value.slice(0, 40) })} /></label>
                  <div className="cad-side-nav">
                    <button onClick={() => setSel({ id: selected.id, seg: Math.max(0, sel!.seg - 1) })} disabled={sel!.seg <= 0}>‹</button>
                    <b>Lado {sideName(Math.max(0, sel!.seg))}</b>
                    <button onClick={() => setSel({ id: selected.id, seg: Math.min(selected.mms.length - 1, sel!.seg + 1) })} disabled={sel!.seg >= selected.mms.length - 1}>›</button>
                  </div>
                </>
              )}
              {selected.t === 'cota' && <label>Nome<input ref={textRef} value={selected.label} onChange={(e) => patch(selected.id, { label: e.target.value.slice(0, 40) })} placeholder="parede da pia" /></label>}
              {(selected.t === 'cota' || (selected.t === 'parede' && sel!.seg >= 0)) && (
                <label>Medida (mm)
                  <input ref={mmRef} className="cad-mm" value={mmText} inputMode="decimal" placeholder="trena ou digite"
                    onChange={(e) => applyMm(e.target.value, false)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyMm((e.target as HTMLInputElement).value, true); } }} />
                </label>
              )}
              {selected.t === 'ret' && <label>O que é<input ref={textRef} value={selected.label} onChange={(e) => patch(selected.id, { label: e.target.value.slice(0, 40) })} placeholder="pilar, janela, geladeira…" /></label>}
              {selected.t === 'texto' && <label>Texto<input ref={textRef} value={selected.text} onChange={(e) => patch(selected.id, { text: e.target.value.slice(0, 60) })} /></label>}
              {selected.t === 'simbolo' && (
                <label>Ponto
                  <select value={selected.kind} onChange={(e) => patch(selected.id, { kind: e.target.value as SymKind })}>
                    {(Object.keys(SYMBOLS) as SymKind[]).map((k) => <option key={k} value={k}>{SYMBOLS[k].label}</option>)}
                  </select>
                </label>
              )}
              <span className="cad-props-end">
                <button className="danger" onClick={del}>Apagar</button>
                <button onClick={() => setSel(null)}>OK</button>
              </span>
            </div>
          ) : null}
        </div>
        <aside className="cad-side">
          <h4>Medidas <span className={done === measures.length ? 'badge ok' : 'badge'}>{done}/{measures.length}</span></h4>
          {!measures.length && <p className="muted small">Desenhe paredes ou cotas. Cada lado aparece aqui para medir.</p>}
          <ul>
            {measures.map((m) => (
              <li key={`${m.annId}-${m.seg}`} className={`${sel?.id === m.annId && (sel.seg === m.seg || m.seg < 0) ? 'on' : ''}${m.mm == null ? ' falta' : ''}`}
                onClick={() => { setToolState('sel'); setSel({ id: m.annId, seg: m.seg }); setTimeout(() => mmRef.current?.focus(), 30); }}>
                <span>{m.label}</span><b>{m.mm == null ? 'medir' : `${fmtMm(m.mm)}`}</b>
              </li>
            ))}
          </ul>
          <p className="muted small">Com a trena ligada, cada medida entra na linha escolhida e passa para a próxima.</p>
        </aside>
      </div>
    </div>
  );
}
