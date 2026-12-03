/**
 * Otimizador de plano de corte (nesting retangular) para CNC.
 *
 * Algoritmo MaxRects (Jukka Jylänki, "A Thousand Ways to Pack the Bin") com várias chapas abertas
 * ao mesmo tempo e várias ordenações de entrada; fica o resultado com menos chapas.
 *
 * Convenções:
 * - Tudo em mm. x corre ao longo do COMPRIMENTO da chapa, y ao longo da LARGURA. Origem (0,0) num canto.
 * - A peça sem rotação fica com o comprimento dela ao longo do comprimento da chapa.
 * - margem (refilo) é descontada nas quatro bordas; kerf (diâmetro da fresa) é o espaço mínimo entre peças.
 * - Funciona sem estado e sem banco, para poder ser testado isoladamente.
 */

export type Rotation = 'free' | 'none' | 'forced';

export interface OptItem {
  key: string;
  length: number;
  width: number;
  /** free: pode girar 90°; none: não gira (veio no comprimento); forced: sempre girada (veio na largura). */
  rotation: Rotation;
}

export interface OptSheet {
  length: number;
  width: number;
  margin: number;
  kerf: number;
}

export interface Rect {
  x: number;
  y: number;
  length: number;
  width: number;
}

export interface Placed extends Rect {
  key: string;
  rotated: boolean;
}

export interface OptSheetResult {
  placements: Placed[];
  usedArea: number;
  offcuts: Rect[];
}

export interface OptResult {
  sheets: OptSheetResult[];
  unplaced: { key: string; reason: string }[];
}

export interface OptOptions {
  /** Sobra só é listada como retalho se o lado maior >= minOffcutLength e o menor >= minOffcutWidth. */
  minOffcutLength?: number;
  minOffcutWidth?: number;
}

const EPS = 1e-6;
/** Acima disso a estratégia que enche uma chapa por vez fica lenta; usa só a sequencial. */
const GLOBAL_LIMIT = 1500;
/** Tentativas extras com ordem embaralhada quando o resultado ainda está acima do mínimo teórico. */
const RANDOM_TRIES = 1000;

/** Gerador pseudoaleatório com semente (mulberry32). */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface FreeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Uma chapa em uso pelo MaxRects. Coordenadas internas já incluem o kerf de cada peça. */
class Bin {
  free: FreeRect[];
  placed: { key: string; x: number; y: number; w: number; h: number; rotated: boolean }[] = [];
  constructor(public readonly W: number, public readonly H: number) {
    this.free = [{ x: 0, y: 0, w: W, h: H }];
  }

  /** Melhor posição para um retângulo w × h segundo a regra; pontuação menor é melhor. */
  findPosition(w: number, h: number, rule: Rule): { x: number; y: number; s1: number; s2: number } | null {
    let best: { x: number; y: number; s1: number; s2: number } | null = null;
    for (const f of this.free) {
      if (w <= f.w + EPS && h <= f.h + EPS) {
        const short = Math.min(f.w - w, f.h - h);
        const long = Math.max(f.w - w, f.h - h);
        let s1: number, s2: number;
        if (rule === 'bssf') [s1, s2] = [short, long];
        else if (rule === 'blsf') [s1, s2] = [long, short];
        else if (rule === 'baf') [s1, s2] = [f.w * f.h - w * h, short];
        else [s1, s2] = [f.x + w, f.y]; // 'left': encosta à esquerda, deixando a sobra junta do outro lado
        if (!best || s1 < best.s1 - EPS || (Math.abs(s1 - best.s1) <= EPS && s2 < best.s2 - EPS)) best = { x: f.x, y: f.y, s1, s2 };
      }
    }
    return best;
  }

  /** Maior retângulo livre (indica a qualidade da sobra). */
  largestFree() {
    return this.free.reduce((m, f) => Math.max(m, f.w * f.h), 0);
  }

  place(key: string, x: number, y: number, w: number, h: number, rotated: boolean) {
    const used = { x, y, w, h };
    const next: FreeRect[] = [];
    for (const f of this.free) {
      if (!intersects(f, used)) {
        next.push(f);
        continue;
      }
      // Divide o retângulo livre nos pedaços que sobram fora da peça.
      if (used.x > f.x + EPS) next.push({ x: f.x, y: f.y, w: used.x - f.x, h: f.h });
      if (used.x + used.w < f.x + f.w - EPS) next.push({ x: used.x + used.w, y: f.y, w: f.x + f.w - used.x - used.w, h: f.h });
      if (used.y > f.y + EPS) next.push({ x: f.x, y: f.y, w: f.w, h: used.y - f.y });
      if (used.y + used.h < f.y + f.h - EPS) next.push({ x: f.x, y: used.y + used.h, w: f.w, h: f.y + f.h - used.y - used.h });
    }
    this.free = prune(next);
    this.placed.push({ key, x, y, w, h, rotated });
  }
}

function intersects(a: FreeRect, b: FreeRect) {
  return a.x < b.x + b.w - EPS && a.x + a.w > b.x + EPS && a.y < b.y + b.h - EPS && a.y + a.h > b.y + EPS;
}

function contains(a: FreeRect, b: FreeRect) {
  return b.x >= a.x - EPS && b.y >= a.y - EPS && b.x + b.w <= a.x + a.w + EPS && b.y + b.h <= a.y + a.h + EPS;
}

/** Remove retângulos livres contidos em outros. */
function prune(list: FreeRect[]): FreeRect[] {
  const out: FreeRect[] = [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a.w <= EPS || a.h <= EPS) continue;
    let inside = false;
    for (let j = 0; j < list.length; j++) {
      if (i === j) continue;
      const b = list[j];
      // Para duplicatas exatas, mantém só a primeira.
      if (contains(b, a) && (!contains(a, b) || j < i)) {
        inside = true;
        break;
      }
    }
    if (!inside) out.push(a);
  }
  return out;
}

function orientations(item: OptItem, kerf: number): { w: number; h: number; rotated: boolean }[] {
  const normal = { w: item.length + kerf, h: item.width + kerf, rotated: false };
  const turned = { w: item.width + kerf, h: item.length + kerf, rotated: true };
  if (item.rotation === 'none') return [normal];
  if (item.rotation === 'forced') return [turned];
  return Math.abs(item.length - item.width) <= EPS ? [normal] : [normal, turned];
}

const ORDERINGS: ((a: OptItem, b: OptItem) => number)[] = [
  (a, b) => b.length * b.width - a.length * a.width,
  (a, b) => Math.max(b.length, b.width) - Math.max(a.length, a.width),
  (a, b) => b.length + b.width - (a.length + a.width),
  (a, b) => Math.min(b.length, b.width) - Math.min(a.length, a.width),
  (a, b) => b.length - a.length || b.width - a.width,
];

type Rule = 'bssf' | 'blsf' | 'baf' | 'left';
const RULES: Rule[] = ['bssf', 'blsf', 'baf', 'left'];

interface Choice { bin: Bin; item: OptItem; x: number; y: number; w: number; h: number; rotated: boolean; s1: number; s2: number }
const better = (a: { s1: number; s2: number }, b: { s1: number; s2: number } | null) =>
  !b || a.s1 < b.s1 - EPS || (Math.abs(a.s1 - b.s1) <= EPS && a.s2 < b.s2 - EPS);

function bestIn(bin: Bin, item: OptItem, kerf: number, rule: Rule, current: Choice | null): Choice | null {
  let best = current;
  for (const o of orientations(item, kerf)) {
    const p = bin.findPosition(o.w, o.h, rule);
    if (p && better(p, best)) best = { bin, item, x: p.x, y: p.y, w: o.w, h: o.h, rotated: o.rotated, s1: p.s1, s2: p.s2 };
  }
  return best;
}

/** Estratégia 1: peças na ordem dada, cada uma no melhor lugar entre as chapas já abertas. */
function pack(items: OptItem[], W: number, H: number, kerf: number, rule: Rule): Bin[] {
  const bins: Bin[] = [];
  for (const item of items) {
    let best: Choice | null = null;
    for (const bin of bins) best = bestIn(bin, item, kerf, rule, best);
    if (!best) {
      const bin = new Bin(W, H);
      bins.push(bin);
      best = bestIn(bin, item, kerf, rule, null);
    }
    best!.bin.place(item.key, best!.x, best!.y, best!.w, best!.h, best!.rotated);
  }
  return bins;
}

/**
 * Estratégia 2: enche uma chapa de cada vez. A cada passo escolhe, entre TODAS as peças restantes,
 * a que encaixa melhor (desempate pela maior). Costuma dar chapas mais cheias.
 */
function packGlobal(items: OptItem[], W: number, H: number, kerf: number, rule: Rule): Bin[] {
  const bins: Bin[] = [];
  let left = [...items];
  while (left.length) {
    const bin = new Bin(W, H);
    bins.push(bin);
    for (;;) {
      let best: Choice | null = null;
      for (const item of left) {
        const c = bestIn(bin, item, kerf, rule, null);
        if (c && (better(c, best) || (best && Math.abs(c.s1 - best.s1) <= EPS && Math.abs(c.s2 - best.s2) <= EPS && c.w * c.h > best.w * best.h))) best = c;
      }
      if (!best) break;
      bin.place(best.item.key, best.x, best.y, best.w, best.h, best.rotated);
      left = left.filter((i) => i !== best!.item);
    }
  }
  return bins;
}

/**
 * Qualidade do resultado: 1) menos chapas; 2) última chapa mais vazia (sobra concentrada);
 * 3) sobras maiores (soma do maior espaço livre de cada chapa).
 */
function score(bins: Bin[]): [number, number, number] {
  const last = bins[bins.length - 1];
  const lastArea = last ? last.placed.reduce((s, p) => s + p.w * p.h, 0) : 0;
  return [bins.length, lastArea, -bins.reduce((s, b) => s + b.largestFree(), 0)];
}

function isBetter(a: [number, number, number], b: [number, number, number]) {
  const tol = 1; // mm²
  if (a[0] !== b[0]) return a[0] < b[0];
  if (Math.abs(a[1] - b[1]) > tol) return a[1] < b[1];
  return a[2] < b[2] - tol;
}

export function optimize(items: OptItem[], sheet: OptSheet, opts: OptOptions = {}): OptResult {
  const { length: L, width: Wd, margin, kerf } = sheet;
  const usableL = L - 2 * margin;
  const usableW = Wd - 2 * margin;
  if (usableL <= 0 || usableW <= 0) {
    return { sheets: [], unplaced: items.map((i) => ({ key: i.key, reason: 'A margem é maior que a chapa.' })) };
  }
  // O kerf é somado a cada peça; o "bin" ganha um kerf extra para a última peça encostar na margem.
  const W = usableL + kerf;
  const H = usableW + kerf;

  const fits: OptItem[] = [];
  const unplaced: OptResult['unplaced'] = [];
  for (const item of items) {
    if (!(item.length > 0) || !(item.width > 0)) {
      unplaced.push({ key: item.key, reason: 'Medidas inválidas.' });
    } else if (!orientations(item, kerf).some((o) => o.w <= W + EPS && o.h <= H + EPS)) {
      const why =
        item.rotation === 'free'
          ? 'Peça maior que a área útil da chapa.'
          : 'Peça maior que a área útil da chapa no sentido do veio.';
      unplaced.push({ key: item.key, reason: why });
    } else {
      fits.push(item);
    }
  }

  // Testa várias combinações (ordem das peças × regra de encaixe × estratégia) e fica com a melhor.
  let bestBins: Bin[] | null = null;
  let bestScore: [number, number, number] | null = null;
  const consider = (bins: Bin[]) => {
    const sc = score(bins);
    if (!bestScore || isBetter(sc, bestScore)) [bestBins, bestScore] = [bins, sc];
  };
  for (const rule of RULES) {
    for (const order of ORDERINGS) consider(pack([...fits].sort((a, b) => order(a, b) || (a.key < b.key ? -1 : 1)), W, H, kerf, rule));
    if (fits.length <= GLOBAL_LIMIT) consider(packGlobal(fits, W, H, kerf, rule));
  }

  // Se ainda há folga em relação ao mínimo teórico de chapas, tenta ordens com variação aleatória
  // (sementes fixas: o mesmo lote sempre gera o mesmo plano).
  const minSheets = Math.ceil(fits.reduce((s, i) => s + (i.length + kerf) * (i.width + kerf), 0) / (W * H));
  const rnd = seeded(fits.length * 7919 + Math.round(W + H));
  for (let i = 0; i < RANDOM_TRIES && bestScore && (bestScore as [number, number, number])[0] > minSheets; i++) {
    const noisy = fits.map((it) => ({ it, k: it.length * it.width * (0.7 + 0.6 * rnd()) }));
    noisy.sort((a, b) => b.k - a.k);
    consider(pack(noisy.map((n) => n.it), W, H, kerf, RULES[i % RULES.length]));
  }

  const minL = opts.minOffcutLength ?? Infinity;
  const minW = opts.minOffcutWidth ?? Infinity;
  const sheets: OptSheetResult[] = ((bestBins as Bin[] | null) ?? []).map((bin: Bin) => {
    const placements: Placed[] = bin.placed.map((p) => ({
      key: p.key,
      x: round(p.x + margin),
      y: round(p.y + margin),
      length: round(p.w - kerf),
      width: round(p.h - kerf),
      rotated: p.rotated,
    }));
    return {
      placements,
      usedArea: placements.reduce((s, p) => s + p.length * p.width, 0),
      offcuts: offcuts(bin.free, margin, kerf, minL, minW),
    };
  });
  return { sheets, unplaced };
}

/** Escolhe sobras aproveitáveis sem sobreposição, das maiores para as menores. */
function offcuts(free: FreeRect[], margin: number, kerf: number, minL: number, minW: number): Rect[] {
  if (!Number.isFinite(minL) || !Number.isFinite(minW)) return [];
  const candidates = free
    .map((f) => ({ x: f.x, y: f.y, w: f.w - kerf, h: f.h - kerf }))
    .filter((f) => Math.max(f.w, f.h) >= minL - EPS && Math.min(f.w, f.h) >= minW - EPS)
    .sort((a, b) => b.w * b.h - a.w * a.h);
  const chosen: FreeRect[] = [];
  for (const c of candidates) if (!chosen.some((o) => intersects(o, c))) chosen.push(c);
  return chosen.map((c) => ({ x: round(c.x + margin), y: round(c.y + margin), length: round(c.w), width: round(c.h) }));
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Confere um layout: peças dentro da área útil e com pelo menos `kerf` de distância entre si.
 * Usado nos testes e antes de salvar cada plano. Retorna a lista de problemas (vazia = ok).
 */
export function checkLayout(placements: Rect[], sheet: OptSheet): string[] {
  const problems: string[] = [];
  const { length: L, width: W, margin, kerf } = sheet;
  placements.forEach((p, i) => {
    if (p.x < margin - 1e-3 || p.y < margin - 1e-3 || p.x + p.length > L - margin + 1e-3 || p.y + p.width > W - margin + 1e-3) {
      problems.push(`Peça ${i + 1} fora da área útil.`);
    }
    for (let j = i + 1; j < placements.length; j++) {
      const q = placements[j];
      const apart =
        p.x + p.length + kerf <= q.x + 1e-3 ||
        q.x + q.length + kerf <= p.x + 1e-3 ||
        p.y + p.width + kerf <= q.y + 1e-3 ||
        q.y + q.width + kerf <= p.y + 1e-3;
      if (!apart) problems.push(`Peças ${i + 1} e ${j + 1} sobrepostas ou mais próximas que a fresa.`);
    }
  });
  return problems;
}

/** Monta a chapa (MaxRects) com as peças já posicionadas, para achar espaços livres. */
function binFrom(placements: Rect[], sheet: OptSheet): Bin {
  const { length: L, width: Wd, margin, kerf } = sheet;
  const bin = new Bin(L - 2 * margin + kerf, Wd - 2 * margin + kerf);
  placements.forEach((p, i) => bin.place(String(i), p.x - margin, p.y - margin, p.length + kerf, p.width + kerf, false));
  return bin;
}

/** Recalcula as sobras aproveitáveis de uma chapa depois de mudanças manuais. */
export function layoutOffcuts(placements: Rect[], sheet: OptSheet, opts: OptOptions = {}): Rect[] {
  return offcuts(binFrom(placements, sheet).free, sheet.margin, sheet.kerf, opts.minOffcutLength ?? Infinity, opts.minOffcutWidth ?? Infinity);
}

/** Acha um lugar livre para a peça numa chapa que já tem outras peças (melhor encaixe). */
export function findSpot(placements: Rect[], sheet: OptSheet, item: OptItem): { x: number; y: number; rotated: boolean } | null {
  const bin = binFrom(placements, sheet);
  const c = bestIn(bin, item, sheet.kerf, 'bssf', null);
  return c ? { x: round(c.x + sheet.margin), y: round(c.y + sheet.margin), rotated: c.rotated } : null;
}
