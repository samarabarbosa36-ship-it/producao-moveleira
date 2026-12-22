/**
 * Formato real da peça (peça em L, canto cortado, recorte de borda a borda).
 *
 * O Speedy manda toda peça como retângulo (Comprimento × Largura) e o formato vem como um contorno passante
 * ("C1"/"C2", fundo >= espessura) que entra por uma borda e sai por outra. O Lacut corta o retângulo e depois
 * esse contorno, e o canto vira sobra (lote Stanley, "Base canto - M8": 959 × 992 com canto de 434 × 411 cortado).
 * Aqui o contorno divide o retângulo em duas partes; a peça é a parte maior e a menor fica livre para outras peças.
 *
 * Sistema da peça, igual ao plano de corte sem giro: x ao longo do COMPRIMENTO (0..L), y ao longo da LARGURA
 * (0..W), já com a face de cima (peça virada espelha a largura, como no G-code). Usinagens do Speedy em cm (× 10).
 */
import { faceUp } from './face-up';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ClipperLib = require('clipper-lib');

export type P = [number, number];

export interface Box {
  x: number;
  y: number;
  length: number;
  width: number;
}

export interface PieceShape {
  /** Contorno da peça (anti-horário), no sistema da peça. Os trechos do contorno do Speedy são o centro da fresa. */
  polygon: P[];
  /** Índices das usinagens da face de cima que formam o contorno (o G-code não as repete como "Usinagem linha"). */
  ops: number[];
  face: 'A' | 'B';
  /** Área que sai do retângulo (mm²). */
  removedArea: number;
  /** Retângulos que cobrem a peça (para o encaixe), no sistema da peça. */
  parts: Box[];
}

const CM = 10;
const EPS = 1e-6;
/** Ponta do contorno a até 5 mm da borda conta como "na borda" (o Speedy às vezes passa 3 mm para fora). */
const EDGE_TOL = 5;
/** Recorte menor que isso não muda o encaixe (chanfros de 100 × 100, muxarabi): a peça segue retangular. */
export const MIN_REMOVED_AREA = 20_000;
/** Faixas dos retângulos de cobertura nos trechos inclinados/curvos. */
const BAND = 40;
const MAX_PARTS = 16;

const area2 = (poly: P[]) => {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
};
export const polygonArea = (poly: P[]) => Math.abs(area2(poly));

/** Remove pontos repetidos, pontos no meio de uma reta e "idas e voltas" (trechos do contorno sobre a borda). */
function clean(poly: P[]): P[] {
  let pts = poly.slice();
  for (let changed = true; changed && pts.length > 2; ) {
    changed = false;
    const out: P[] = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = out.length ? out[out.length - 1] : pts[pts.length - 1];
      const cur = pts[i];
      const next = pts[(i + 1) % pts.length];
      if (Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) < 0.05) {
        changed = true;
        continue;
      }
      const cross = (cur[0] - prev[0]) * (next[1] - cur[1]) - (cur[1] - prev[1]) * (next[0] - cur[0]);
      const l1 = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
      const l2 = Math.hypot(next[0] - cur[0], next[1] - cur[1]);
      if (l2 > 0.05 && Math.abs(cross) / (l1 * l2) < 1e-4) {
        // Colinear: segue reto (some) ou volta pelo mesmo caminho (ponta de uma "ida e volta": some também).
        changed = true;
        continue;
      }
      out.push(cur);
    }
    pts = out;
  }
  return pts;
}

/** Posição de um ponto no contorno: aresta i e fração t, se estiver a até tol dela. */
function locate(poly: P[], p: P, tol: number): { i: number; t: number; d: number } | null {
  let best: { i: number; t: number; d: number } | null = null;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 < EPS ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
    const d = Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
    if (d <= tol && (!best || d < best.d)) best = { i, t, d };
  }
  return best;
}

/** Ponto do contorno na posição (i, t). */
const at = (poly: P[], i: number, t: number): P => {
  const a = poly[i];
  const b = poly[(i + 1) % poly.length];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
};

/** Vértices do contorno andando para frente de (i1, t1) até (i2, t2), sem as pontas. */
function walk(poly: P[], i1: number, t1: number, i2: number, t2: number): P[] {
  const out: P[] = [];
  if (i1 === i2 && t2 >= t1) return out;
  let i = (i1 + 1) % poly.length;
  for (let n = 0; n < poly.length; n++) {
    out.push(poly[i]);
    if (i === i2) break;
    i = (i + 1) % poly.length;
  }
  return out;
}

/** Ponto está dentro do polígono (ou a até tol da borda). */
function inside(poly: P[], p: P, tol: number): boolean {
  if (locate(poly, p, tol)) return true;
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

const SCALE = 1000;

/**
 * Contorno fechado que encosta na borda da peça. Dois jeitos de desenhar, os dois aparecem:
 * - o canto que sai (Speedy/Dinabox: recorte encostado na borda) → a peça é o retângulo menos o contorno;
 * - o desenho da peça inteira (contorno em volta do L, passando pelas bordas) → a peça é o que fica dentro dele.
 * Fica a parte maior das duas, como no contorno aberto. Pontas a até EDGE_TOL da borda contam como na borda.
 * Devolve null se o contorno fica por dentro (furo), se o resultado não é uma peça só ou se quase nada muda.
 */
function notch(poly: P[], path: P[], L: number, W: number): P[] | null {
  const snap = (v: number, max: number) => (v < EDGE_TOL ? 0 : v > max - EDGE_TOL ? max : v);
  const ring = path.slice(0, -1).map(([x, y]) => [snap(x, L), snap(y, W)] as P);
  if (ring.length < 3) return null;
  const onEdge = ring.filter(([x, y]) => x === 0 || x === L || y === 0 || y === W).length;
  if (onEdge < 2) return null;
  const toC = (pts: P[]) => pts.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
  const run = (type: number) => {
    const c = new ClipperLib.Clipper();
    c.AddPath(toC(poly), ClipperLib.PolyType.ptSubject, true);
    c.AddPath(toC(ring), ClipperLib.PolyType.ptClip, true);
    const out: { X: number; Y: number }[][] = new ClipperLib.Paths();
    c.Execute(type, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    return out.map((q) => q.map((pt) => [pt.X / SCALE, pt.Y / SCALE] as P)).filter((q) => polygonArea(q) > 1);
  };
  const total = (ps: P[][]) => ps.reduce((t, q) => t + polygonArea(q), 0);
  const outside = run(ClipperLib.ClipType.ctDifference);
  const inside = run(ClipperLib.ClipType.ctIntersection);
  const keep = total(inside) > total(outside) ? inside : outside;
  // Furo por dentro (resto com buraco) ou peça partida em duas: fica como estava.
  if (keep.length !== 1) return null;
  const res = clean(area2(keep[0]) < 0 ? keep[0].reverse() : keep[0]);
  // Entalhe pequeno (muxarabi, rebaixo de 17 × 34 na borda) ou contorno igual à peça: não muda o encaixe.
  return polygonArea(poly) - polygonArea(res) >= MIN_REMOVED_AREA ? res : null;
}

/** Divide o polígono pelo caminho (de borda a borda); devolve a parte maior, ou null se não divide. */
function split(poly: P[], path: P[]): P[] | null {
  const s = locate(poly, path[0], EDGE_TOL);
  const e = locate(poly, path[path.length - 1], EDGE_TOL);
  if (!s || !e) return null;
  // O caminho tem de passar por dentro da peça (não pode estar no pedaço que já saiu).
  if (!path.every((p) => inside(poly, p, EDGE_TOL))) return null;
  const S = at(poly, s.i, s.t);
  const E = at(poly, e.i, e.t);
  const mid = path.slice(1, -1);
  // Parte 1: caminho de S a E e volta pela borda de E até S (para frente). Parte 2: borda de S até E e caminho de volta.
  const a = clean([S, ...mid, E, ...walk(poly, e.i, e.t, s.i, s.t)]);
  const b = clean([S, ...walk(poly, s.i, s.t, e.i, e.t), E, ...[...mid].reverse()]);
  if (a.length < 3 || b.length < 3) return null;
  const A = polygonArea(a), B = polygonArea(b);
  if (Math.min(A, B) < 1) return null;
  const keep = A >= B ? a : b;
  return area2(keep) < 0 ? keep.reverse() : keep;
}

/**
 * Extensão (no outro eixo) da parte do polígono dentro da faixa lo..hi. Exata: cada aresta conta pelo trecho dela
 * que entra na faixa; aresta que só encosta no limite (canto do L) não conta.
 */
function bandExtent(poly: P[], axis: 0 | 1, lo: number, hi: number): [number, number] | null {
  const other = axis === 0 ? 1 : 0;
  let a = Infinity, b = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const u0 = p[axis], u1 = q[axis];
    if (Math.abs(u1 - u0) < EPS) {
      if (u0 > lo + EPS && u0 < hi - EPS) [a, b] = [Math.min(a, p[other], q[other]), Math.max(b, p[other], q[other])];
      continue;
    }
    const t0 = Math.max(0, Math.min((lo - u0) / (u1 - u0), (hi - u0) / (u1 - u0)));
    const t1 = Math.min(1, Math.max((lo - u0) / (u1 - u0), (hi - u0) / (u1 - u0)));
    if (t1 - t0 < 1e-9) continue;
    for (const t of [t0, t1]) {
      const v = p[other] + (q[other] - p[other]) * t;
      a = Math.min(a, v);
      b = Math.max(b, v);
    }
  }
  return a < b ? [a, b] : null;
}

/** Retângulos que cobrem o polígono, em faixas ao longo de um eixo. Nunca deixam parte da peça de fora. */
function bands(poly: P[], axis: 0 | 1, step: number): Box[] {
  const other = axis === 0 ? 1 : 0;
  const cuts = new Set<number>();
  for (const p of poly) cuts.add(Math.round(p[axis] * 1000) / 1000);
  const xs = [...cuts].sort((a, b) => a - b);
  // Trechos inclinados: corta em faixas menores para a cobertura seguir a diagonal/curva.
  const fine: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    fine.push(xs[i]);
    if (i + 1 < xs.length) {
      const n = Math.ceil((xs[i + 1] - xs[i]) / step);
      const slanted = poly.some((a, k) => {
        const b = poly[(k + 1) % poly.length];
        return Math.abs(a[other] - b[other]) > EPS && Math.abs(a[axis] - b[axis]) > EPS &&
          Math.min(a[axis], b[axis]) < xs[i + 1] - EPS && Math.max(a[axis], b[axis]) > xs[i] + EPS;
      });
      if (slanted) for (let k = 1; k < n; k++) fine.push(xs[i] + ((xs[i + 1] - xs[i]) * k) / n);
    }
  }
  const out: { lo: number; hi: number; a: number; b: number }[] = [];
  for (let i = 0; i + 1 < fine.length; i++) {
    const lo = fine[i], hi = fine[i + 1];
    if (hi - lo < 0.01) continue;
    const ext = bandExtent(poly, axis, lo, hi);
    if (!ext) continue;
    const [a, b] = ext;
    const last = out[out.length - 1];
    // Faixas vizinhas com a mesma altura viram um retângulo só.
    if (last && Math.abs(last.hi - lo) < 0.01 && Math.abs(last.a - a) < 0.01 && Math.abs(last.b - b) < 0.01) last.hi = hi;
    else out.push({ lo, hi, a, b });
  }
  return out.map((r) =>
    axis === 0 ? { x: r.lo, y: r.a, length: r.hi - r.lo, width: r.b - r.a } : { x: r.a, y: r.lo, length: r.b - r.a, width: r.hi - r.lo },
  );
}

/** Cobertura com menos área sobrando (faixas ao longo do comprimento ou da largura), no máximo MAX_PARTS retângulos. */
export function coverParts(poly: P[]): Box[] {
  let best: Box[] | null = null;
  for (let step = BAND; !best; step *= 2) {
    for (const axis of [0, 1] as const) {
      const parts = bands(poly, axis, step);
      if (parts.length > MAX_PARTS) continue;
      const area = parts.reduce((s, p) => s + p.length * p.width, 0);
      const bestArea = best ? best.reduce((s, p) => s + p.length * p.width, 0) : Infinity;
      if (area < bestArea - 1 || (Math.abs(area - bestArea) <= 1 && best && parts.length < best.length)) best = parts;
    }
    if (step > 5000) break;
  }
  return best ?? [];
}

/**
 * Formato real da peça, ou null se ela é (para o encaixe) um retângulo.
 * L = comprimento, W = largura, T = espessura (mm), machining = JSON de usinagem do Speedy.
 */
export function pieceShape(L: number, W: number, T: number, machining: unknown, face?: 'A' | 'B'): PieceShape | null {
  if (!(L > 0) || !(W > 0) || !(T > 0)) return null;
  const m = machining && typeof machining === 'object' ? (machining as Record<string, unknown>) : {};
  const up = face ?? faceUp(machining);
  const ops = Array.isArray(m[up]) ? (m[up] as Record<string, unknown>[]) : [];
  const flip = up === 'B';
  let poly: P[] = [[0, 0], [L, 0], [L, W], [0, W]];
  const used: number[] = [];
  ops.forEach((op, idx) => {
    if (!String(op?.t ?? '').startsWith('C')) return;
    const depth = (Number(op.z) || 0) * CM;
    if (depth < T - 0.05) return; // só contorno passante muda o formato
    const steps = Array.isArray(op.steps) ? (op.steps as Record<string, unknown>[]) : [];
    // Sistema da peça: x = comprimento (y do Speedy), y = largura (x do Speedy). Peça virada: a face B vem no
    // sistema dela mesma, então espelham a largura e o comprimento (igual ao G-code e ao Lacut).
    const path: P[] = steps
      .filter((p) => typeof p.x === 'number' && typeof p.y === 'number')
      .map((p) => {
        const lx = (p.x as number) * CM;
        const ly = (p.y as number) * CM;
        return [Math.min(L, Math.max(0, flip ? L - ly : ly)), Math.min(W, Math.max(0, flip ? W - lx : lx))] as P;
      });
    if (path.length < 2) return;
    const closed = Math.hypot(path[0][0] - path[path.length - 1][0], path[0][1] - path[path.length - 1][1]) < 0.5;
    // Contorno fechado: furo/muxarabi por dentro não muda o encaixe; fechado encostando na borda (o Dinabox manda
    // assim o canto que sai de uma peça em L) recorta esse canto.
    const next = closed ? notch(poly, path, L, W) : split(poly, path);
    if (!next) return;
    poly = next;
    used.push(idx);
  });
  if (!used.length) return null;
  const removedArea = L * W - polygonArea(poly);
  if (removedArea < MIN_REMOVED_AREA) return null;
  // A peça tem de continuar ocupando o retângulo todo (medidas do CSV); senão algo está estranho: fica retângulo.
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  if (Math.min(...xs) > 0.5 || Math.max(...xs) < L - 0.5 || Math.min(...ys) > 0.5 || Math.max(...ys) < W - 0.5) return null;
  const parts = coverParts(poly);
  const covered = parts.reduce((s, p) => s + p.length * p.width, 0);
  if (!parts.length || L * W - covered < MIN_REMOVED_AREA) return null;
  return { polygon: poly, ops: used, face: up, removedArea, parts };
}

export interface EdgeOutline {
  /** Contorno da peça (anti-horário), no sistema da peça. */
  polygon: P[];
  /** Por aresta: true = o contorno do projeto já corta ali, com o centro da fresa sobre a borda. */
  flush: boolean[];
  /** Usinagens da face de cima que viraram contorno da peça. */
  ops: number[];
}

/**
 * Contorno passante que acompanha a borda da peça e corta o canto (lote 96, peça 3.9, 603 × 73: a peça vem 3 mm maior
 * e a fresa de 6 mm anda em cima da borda para deixar 600 × 70 com o canto a 45°). Feito à parte, a fresa abria a borda
 * inteira na profundidade total, às vezes duas vezes, e depois o corte da peça passava de novo a 3 mm dali, com o canto
 * já solto. Aqui o contorno vira o próprio corte da peça. Devolve null quando o contorno não é assim.
 */
export function edgeOutline(L: number, W: number, T: number, machining: unknown, face?: 'A' | 'B', usable: (op: Record<string, unknown>) => boolean = () => true): EdgeOutline | null {
  const m = machining && typeof machining === 'object' ? (machining as Record<string, unknown>) : {};
  const up = face ?? faceUp(machining);
  const ops = Array.isArray(m[up]) ? (m[up] as Record<string, unknown>[]) : [];
  const flip = up === 'B';
  const TOL = 0.6;
  // Bordas: comprimento em y = 0 e y = W; largura em x = 0 e x = L.
  const sideOf = (a: P, b: P): string | null => {
    for (const [ax, v] of [[0, 0], [0, L], [1, 0], [1, W]] as const) if (Math.abs(a[ax] - v) < TOL && Math.abs(b[ax] - v) < TOL) return `${ax}:${v}`;
    return null;
  };
  let poly: P[] = [[0, 0], [L, 0], [L, W], [0, W]];
  const used: number[] = [];
  const taken: P[][] = [];
  const onSide = new Map<string, [number, number][]>();
  for (const [idx, op] of ops.entries()) {
    if (!String(op?.t ?? '').startsWith('C') || (Number(op.z) || 0) * CM < T - 0.05 || !usable(op)) continue;
    const path = (Array.isArray(op.steps) ? (op.steps as Record<string, unknown>[]) : [])
      .filter((p) => typeof p.x === 'number' && typeof p.y === 'number')
      .map((p) => {
        const lx = (p.x as number) * CM, ly = (p.y as number) * CM;
        return [flip ? L - ly : ly, flip ? W - lx : lx] as P;
      });
    if (path.length < 2 || Math.hypot(path[0][0] - path[path.length - 1][0], path[0][1] - path[path.length - 1][1]) < 0.5) continue;
    // O mesmo contorno repetido no projeto conta uma vez.
    if (taken.some((q) => samePath(q, path))) {
      used.push(idx);
      continue;
    }
    if (path.some(([x, y]) => x < -TOL || y < -TOL || x > L + TOL || y > W + TOL)) continue;
    const edges = path.slice(1).flatMap((b, i) => {
      const side = sideOf(path[i], b);
      const ax = side?.startsWith('0') ? 1 : 0;
      return side ? [{ side, iv: [Math.min(path[i][ax], b[ax]), Math.max(path[i][ax], b[ax])] as [number, number] }] : [];
    });
    if (!edges.length) continue; // não acompanha a borda: segue como "Usinagem linha"
    const next = split(poly, path);
    if (!next) continue;
    poly = next;
    used.push(idx);
    taken.push(path);
    for (const e of edges) onSide.set(e.side, [...(onSide.get(e.side) ?? []), e.iv]);
  }
  if (!taken.length) return null;
  const flush: boolean[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const side = sideOf(a, b);
    if (!side) {
      flush.push(true); // trecho do próprio contorno: centro da fresa sobre ele
      continue;
    }
    const ax = side.startsWith('0') ? 1 : 0;
    const lo = Math.min(a[ax], b[ax]), hi = Math.max(a[ax], b[ax]);
    const cut = (onSide.get(side) ?? []).reduce((s, [p, q]) => s + Math.max(0, Math.min(hi, q) - Math.max(lo, p)), 0);
    if (cut > 1 && cut < hi - lo - 1) return null; // só um pedaço da borda: fica como estava
    flush.push(cut > 1);
  }
  return { polygon: poly, flush, ops: used };
}

/** Mesmo caminho, no mesmo sentido ou no contrário. */
export function samePath(a: P[], b: P[], tol = 0.05): boolean {
  if (a.length !== b.length) return false;
  const eq = (q: P[]) => a.every((p, i) => Math.hypot(p[0] - q[i][0], p[1] - q[i][1]) < tol);
  return eq(b) || eq([...b].reverse());
}

/** Giro da peça no plano: 0, 90 (rotated), 180 (turned) ou 270 (os dois). */
export function turnPoint(p: P, L: number, W: number, rotated: boolean, turned: boolean): P {
  const [x, y] = p;
  if (!rotated) return turned ? [L - x, W - y] : [x, y];
  return turned ? [W - y, x] : [y, L - x];
}

export function turnBox(b: Box, L: number, W: number, rotated: boolean, turned: boolean): Box {
  const a = turnPoint([b.x, b.y], L, W, rotated, turned);
  const c = turnPoint([b.x + b.length, b.y + b.width], L, W, rotated, turned);
  return { x: Math.min(a[0], c[0]), y: Math.min(a[1], c[1]), length: Math.abs(c[0] - a[0]), width: Math.abs(c[1] - a[1]) };
}

const segDist = (p: P, a: P, b: P) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 < EPS ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
};

const cross = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const segsCross = (a: P, b: P, c: P, d: P) => {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
};

function pointIn(poly: P[], p: P) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/** Menor distância entre dois contornos (0 se se cruzam ou um está dentro do outro). */
export function polyDistance(A: P[], B: P[]): number {
  for (let i = 0; i < A.length; i++)
    for (let j = 0; j < B.length; j++)
      if (segsCross(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length])) return 0;
  if (pointIn(A, B[0]) || pointIn(B, A[0])) return 0;
  let d = Infinity;
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) d = Math.min(d, segDist(A[i], B[j], B[(j + 1) % B.length]), segDist(B[j], A[i], A[(i + 1) % A.length]));
  return d;
}
