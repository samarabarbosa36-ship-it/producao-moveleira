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
 * - Formato real (peça em L, canto cortado): a peça vem com `parts`, retângulos que cobrem só o formato dela
 *   (shape.ts). Ela ocupa só esses retângulos; o resto do retângulo dela fica livre para outras peças. Pode girar
 *   180° (o veio continua na mesma direção) para duas peças em L se encaixarem uma na outra.
 */
import { P, polyDistance, turnBox, turnPoint } from './shape';

export type Rotation = 'free' | 'none' | 'forced';

export interface OptItem {
  key: string;
  length: number;
  width: number;
  /** free: pode girar 90°; none: não gira (veio no comprimento); forced: sempre girada (veio na largura). */
  rotation: Rotation;
  /** Formato real: retângulos que cobrem a peça, no sistema dela sem giro (x = comprimento, y = largura). */
  parts?: Rect[];
  /** Formato real: contorno exato, no mesmo sistema (para encaixar peças iguais aos pares e conferir distâncias). */
  poly?: P[];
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
  /** Peça com formato real: os retângulos que ela ocupa de fato na chapa (posição absoluta). */
  parts?: Rect[];
  /** Peça com formato real: contorno exato na chapa (posição absoluta). */
  poly?: P[];
}

export interface Placed extends Rect {
  key: string;
  rotated: boolean;
  /** Girada 180° (só peças com formato real; com rotated = 270°). */
  turned: boolean;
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

/**
 * Estratégias (opções que o Michael compara antes de escolher):
 * - min: menos chapas (padrão);
 * - offcuts: mesmo número de chapas possível, mas com as sobras maiores e mais inteiras (melhores retalhos);
 * - strips: peças em fileiras, encostadas da esquerda para a direita, peças parecidas juntas (mais fácil de tirar
 *   da mesa e separar), mesmo que às vezes use mais chapa.
 */
export type Strategy = 'min' | 'offcuts' | 'strips';

export interface OptOptions {
  strategy?: Strategy;
  /** 1 = melhor plano; 2, 3... = o 2º, 3º melhor plano diferente (outras opções para comparar). */
  alternative?: number;
  /** Sobra só é listada como retalho se o lado maior >= minOffcutLength e o menor >= minOffcutWidth. */
  minOffcutLength?: number;
  minOffcutWidth?: number;
}

const EPS = 1e-6;
/** Acima disso a estratégia que enche uma chapa por vez fica lenta; usa só a sequencial. */
const GLOBAL_LIMIT = 1500;
/** Tentativas extras com ordem embaralhada quando o resultado ainda está acima do mínimo teórico. */
const RANDOM_TRIES = 1000;
/** Com muitas peças de formato real cada tentativa é bem mais lenta (lote das mesas em L: 26 s com 1000); poucas bastam. */
const RANDOM_TRIES_SHAPES = 100;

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

/** Uma posição da peça: tamanho ocupado (com kerf) e, no formato real, os retângulos relativos ao canto dela. */
interface Orient {
  w: number;
  h: number;
  rotated: boolean;
  turned: boolean;
  parts: FreeRect[] | null;
  area: number;
}

/** Uma chapa em uso pelo MaxRects. Coordenadas internas já incluem o kerf de cada peça. */
class Bin {
  free: FreeRect[];
  placed: { key: string; x: number; y: number; w: number; h: number; rotated: boolean; turned: boolean; parts: FreeRect[] | null; area: number }[] = [];
  constructor(public readonly W: number, public readonly H: number) {
    this.free = [{ x: 0, y: 0, w: W, h: H }];
  }

  /** Retângulo inteiro dentro de algum espaço livre (no MaxRects, espaço livre = algum retângulo livre o contém). */
  isFree(r: FreeRect) {
    return this.free.some((f) => contains(f, r));
  }

  /**
   * Melhor posição para uma peça com formato real: um dos retângulos dela encosta num canto de um espaço livre
   * e todos os outros têm de cair em espaço livre. Pontuação como no retângulo, pelo retângulo encostado.
   */
  findShape(o: Orient, rule: Rule): { x: number; y: number; s1: number; s2: number } | null {
    const parts = o.parts!;
    let best: { x: number; y: number; s1: number; s2: number } | null = null;
    const tried = new Set<string>();
    for (const f of this.free) {
      // Peça inteira (caixa do formato) encostada nos cantos do espaço livre: acha lugar mesmo quando nenhum
      // retângulo do formato encosta em dois lados da caixa (peça em cruz, em T, recortes no meio do lado).
      const corners = o.w <= f.w + EPS && o.h <= f.h + EPS
        ? [[f.x, f.y], [f.x + f.w - o.w, f.y], [f.x, f.y + f.h - o.h], [f.x + f.w - o.w, f.y + f.h - o.h]]
        : [];
      for (const [x, y] of corners) {
        const id = `${Math.round(x * 100)},${Math.round(y * 100)}`;
        if (tried.has(id) || x < -EPS || y < -EPS || x + o.w > this.W + EPS || y + o.h > this.H + EPS) continue;
        tried.add(id);
        if (!parts.every((p) => this.isFree({ x: x + p.x, y: y + p.y, w: p.w, h: p.h }))) continue;
        const short = Math.min(f.w - o.w, f.h - o.h);
        const long = Math.max(f.w - o.w, f.h - o.h);
        let s1: number, s2: number;
        if (rule === 'bssf') [s1, s2] = [short, long];
        else if (rule === 'blsf') [s1, s2] = [long, short];
        else if (rule === 'baf') [s1, s2] = [f.w * f.h - o.w * o.h, short];
        else [s1, s2] = [x + o.w, y];
        if (!best || s1 < best.s1 - EPS || (Math.abs(s1 - best.s1) <= EPS && s2 < best.s2 - EPS)) best = { x, y, s1, s2 };
      }
      for (const c of parts) {
        if (c.w > f.w + EPS || c.h > f.h + EPS) continue;
        for (const x of [f.x - c.x, f.x + f.w - c.x - c.w]) {
          for (const y of [f.y - c.y, f.y + f.h - c.y - c.h]) {
            if (x < -EPS || y < -EPS || x + o.w > this.W + EPS || y + o.h > this.H + EPS) continue;
            const id = `${Math.round(x * 100)},${Math.round(y * 100)}`;
            if (tried.has(id)) continue;
            tried.add(id);
            if (!parts.every((p) => this.isFree({ x: x + p.x, y: y + p.y, w: p.w, h: p.h }))) continue;
            const short = Math.min(f.w - c.w, f.h - c.h);
            const long = Math.max(f.w - c.w, f.h - c.h);
            let s1: number, s2: number;
            if (rule === 'bssf') [s1, s2] = [short, long];
            else if (rule === 'blsf') [s1, s2] = [long, short];
            else if (rule === 'baf') [s1, s2] = [f.w * f.h - c.w * c.h, short];
            else [s1, s2] = [x + o.w, y];
            if (!best || s1 < best.s1 - EPS || (Math.abs(s1 - best.s1) <= EPS && s2 < best.s2 - EPS)) best = { x, y, s1, s2 };
          }
        }
      }
    }
    return best;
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

  place(key: string, x: number, y: number, o: Orient) {
    const abs = o.parts ? o.parts.map((p) => ({ x: x + p.x, y: y + p.y, w: p.w, h: p.h })) : null;
    for (const used of abs ?? [{ x, y, w: o.w, h: o.h }]) this.occupy(used);
    this.placed.push({ key, x, y, w: o.w, h: o.h, rotated: o.rotated, turned: o.turned, parts: abs, area: o.area });
  }

  occupy(used: FreeRect) {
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

/** Uma posição da peça (giro de 90° e/ou 180°), com kerf. */
function orient(item: OptItem, kerf: number, rotated: boolean, turned: boolean): Orient {
  const L = item.length, W = item.width;
  const w = (rotated ? W : L) + kerf;
  const h = (rotated ? L : W) + kerf;
  if (!item.parts?.length) return { w, h, rotated, turned: false, parts: null, area: w * h };
  const parts = item.parts.map((p) => {
    const b = turnBox(p, L, W, rotated, turned);
    return { x: b.x, y: b.y, w: b.length + kerf, h: b.width + kerf };
  });
  return { w, h, rotated, turned, parts, area: parts.reduce((s, p) => s + p.w * p.h, 0) };
}

function orientations(item: OptItem, kerf: number): Orient[] {
  // Formato real: 180° não muda a direção do veio, então vale também para "none" e "forced".
  const turns = item.parts?.length ? [false, true] : [false];
  const rots = item.rotation === 'none' ? [false] : item.rotation === 'forced' ? [true] : Math.abs(item.length - item.width) <= EPS && !item.parts?.length ? [false] : [false, true];
  return rots.flatMap((r) => turns.map((t) => orient(item, kerf, r, t)));
}

const ORDERINGS: ((a: OptItem, b: OptItem) => number)[] = [
  (a, b) => b.length * b.width - a.length * a.width,
  (a, b) => Math.max(b.length, b.width) - Math.max(a.length, a.width),
  (a, b) => b.length + b.width - (a.length + a.width),
  (a, b) => Math.min(b.length, b.width) - Math.min(a.length, a.width),
  (a, b) => b.length - a.length || b.width - a.width,
  // Formato real: pela área de verdade (peça em L "pesa" menos que o retângulo dela).
  (a, b) => realArea(b) - realArea(a),
];

/** Fileiras: peças do mesmo comprimento/largura seguidas. */
const STRIP_ORDERINGS: ((a: OptItem, b: OptItem) => number)[] = [
  (a, b) => b.width - a.width || b.length - a.length,
  (a, b) => b.length - a.length || b.width - a.width,
  (a, b) => Math.max(b.length, b.width) - Math.max(a.length, a.width) || Math.min(b.length, b.width) - Math.min(a.length, a.width),
];

const realArea = (i: OptItem) => (i.parts?.length ? i.parts.reduce((s, p) => s + p.length * p.width, 0) : i.length * i.width);

type Rule = 'bssf' | 'blsf' | 'baf' | 'left';
const RULES: Rule[] = ['bssf', 'blsf', 'baf', 'left'];

interface Choice { bin: Bin; item: OptItem; x: number; y: number; o: Orient; s1: number; s2: number }
const better = (a: { s1: number; s2: number }, b: { s1: number; s2: number } | null) =>
  !b || a.s1 < b.s1 - EPS || (Math.abs(a.s1 - b.s1) <= EPS && a.s2 < b.s2 - EPS);

function bestIn(bin: Bin, item: OptItem, kerf: number, rule: Rule, current: Choice | null, only?: Orient[]): Choice | null {
  let best = current;
  const list = only ?? orientations(item, kerf);
  for (const o of list) {
    const p = o.parts ? bin.findShape(o, rule) : bin.findPosition(o.w, o.h, rule);
    if (p && better(p, best)) best = { bin, item, x: p.x, y: p.y, o, s1: p.s1, s2: p.s2 };
  }
  // Garantia: numa chapa vazia a peça sempre entra, nem que seja ocupando a caixa inteira (retângulo) do formato.
  if (!best && !bin.placed.length) {
    for (const o of list) {
      const p = bin.findPosition(o.w, o.h, rule);
      if (p && better(p, best)) best = { bin, item, x: p.x, y: p.y, o: { ...o, parts: null }, s1: p.s1, s2: p.s2 };
    }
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
    if (!best) throw new Error(`A peça ${item.key} não coube numa chapa vazia.`);
    best.bin.place(item.key, best.x, best.y, best.o);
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
        if (c && (better(c, best) || (best && Math.abs(c.s1 - best.s1) <= EPS && Math.abs(c.s2 - best.s2) <= EPS && c.o.area > best.o.area))) best = c;
      }
      if (!best) {
        if (!bin.placed.length) { bins.pop(); return bins.concat(pack(left, W, H, kerf, rule)); }
        break;
      }
      bin.place(best.item.key, best.x, best.y, best.o);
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
  const lastArea = last ? last.placed.reduce((s, p) => s + p.area, 0) : 0;
  return [bins.length, lastArea, -bins.reduce((s, b) => s + b.largestFree(), 0)];
}

/** Sobras maiores: 1) menos chapas; 2) maior espaço livre somado; 3) última chapa mais vazia. */
function scoreOffcuts(bins: Bin[]): [number, number, number] {
  const [n, last, free] = score(bins);
  return [n, free, last];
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

  const strategy = opts.strategy ?? 'min';
  const scoreOf = strategy === 'offcuts' ? scoreOffcuts : score;
  // Testa várias combinações (ordem das peças × regra de encaixe × estratégia) e fica com a melhor.
  let bestBins: Bin[] | null = null;
  let bestScore: [number, number, number] | null = null;
  // Os melhores planos diferentes entre si (número de chapas ou ocupação da última chapa), para as alternativas.
  const keep = Math.max(1, Math.floor(opts.alternative ?? 1));
  const top: { bins: Bin[]; sc: [number, number, number] }[] = [];
  const consider = (bins: Bin[]) => {
    const sc = scoreOf(bins);
    if (!bestScore || isBetter(sc, bestScore)) [bestBins, bestScore] = [bins, sc];
    if (keep === 1) return;
    const sig = (x: [number, number, number]) => `${x[0]}|${Math.round(x[1] / 10_000)}`;
    if (top.some((t) => sig(t.sc) === sig(sc))) return;
    top.push({ bins, sc });
    top.sort((a, b) => (isBetter(a.sc, b.sc) ? -1 : isBetter(b.sc, a.sc) ? 1 : 0));
    top.length = Math.min(top.length, keep);
  };
  // Peças iguais com formato inclinado/em L também são testadas aos pares (uma girada 180° encaixada na outra).
  const paired = makePairs(fits, kerf);
  const variants = paired.pairs.size ? [fits, paired.items] : [fits];
  for (const list of variants) {
    if (strategy === 'strips') {
      // Fileiras: encosta da esquerda (regra "left"), peças do mesmo tamanho seguidas.
      for (const order of STRIP_ORDERINGS) consider(pack([...list].sort((a, b) => order(a, b) || (a.key < b.key ? -1 : 1)), W, H, kerf, 'left'));
      continue;
    }
    for (const rule of RULES) {
      for (const order of ORDERINGS) consider(pack([...list].sort((a, b) => order(a, b) || (a.key < b.key ? -1 : 1)), W, H, kerf, rule));
      if (list.length <= GLOBAL_LIMIT) consider(packGlobal(list, W, H, kerf, rule));
    }
  }

  // Se ainda há folga em relação ao mínimo teórico de chapas, tenta ordens com variação aleatória
  // (sementes fixas: o mesmo lote sempre gera o mesmo plano).
  if (strategy !== 'strips') {
    for (const list of variants) {
      const minSheets = Math.ceil(list.reduce((s, i) => s + orient(i, kerf, false, false).area, 0) / (W * H));
      const rnd = seeded(list.length * 7919 + Math.round(W + H));
      const tries = (list.filter((i) => i.parts?.length).length > 10 ? RANDOM_TRIES_SHAPES : RANDOM_TRIES) / variants.length;
      for (let i = 0; i < tries && bestScore && (bestScore as [number, number, number])[0] > minSheets; i++) {
        const noisy = list.map((it) => ({ it, k: it.length * it.width * (0.7 + 0.6 * rnd()) }));
        noisy.sort((a, b) => b.k - a.k);
        consider(pack(noisy.map((n) => n.it), W, H, kerf, RULES[i % RULES.length]));
      }
    }
  }
  const byKey = new Map(fits.map((i) => [i.key, i]));
  if (keep > 1 && top.length) bestBins = top[Math.min(keep, top.length) - 1].bins;

  const minL = opts.minOffcutLength ?? Infinity;
  const minW = opts.minOffcutWidth ?? Infinity;
  const sheets: OptSheetResult[] = ((bestBins as Bin[] | null) ?? []).map((bin: Bin) => {
    const placements: Placed[] = bin.placed.flatMap((p): Placed[] => {
      const x = round(p.x + margin), y = round(p.y + margin);
      const pair = paired.pairs.get(p.key);
      if (pair) {
        // Par: cada peça na posição dela dentro do par, com o giro do par somado ao dela.
        return pair.members.map((m) => {
          const it = byKey.get(m.key)!;
          const b = turnBox({ x: m.x, y: m.y, length: it.length, width: it.width }, pair.length, pair.width, p.rotated, p.turned);
          return placeItem(it, x + b.x, y + b.y, p.rotated, m.turned !== p.turned);
        });
      }
      const it = byKey.get(p.key)!;
      return [placeItem(it, x, y, p.rotated, p.turned)];
    });
    return {
      placements,
      usedArea: placements.reduce((s, p) => s + rectArea(p), 0),
      offcuts: Number.isFinite(minL) && Number.isFinite(minW) ? splitLeftovers(placements, sheet, minL, minW) : [],
    };
  });
  return { sheets, unplaced };
}

/** Posição final de uma peça (com os retângulos e o contorno do formato real, se tiver). */
function placeItem(it: OptItem, x: number, y: number, rotated: boolean, turned: boolean): Placed {
  const shaped = !!it.parts?.length;
  return {
    key: it.key,
    x: round(x),
    y: round(y),
    length: rotated ? it.width : it.length,
    width: rotated ? it.length : it.width,
    rotated,
    turned: shaped && turned,
    ...(shaped ? { parts: placedParts(it.parts!, it.length, it.width, x, y, rotated, turned) } : {}),
    ...(it.poly?.length ? { poly: it.poly.map((q) => { const [a, b] = turnPoint(q, it.length, it.width, rotated, turned); return [round(x + a), round(y + b)] as P; }) } : {}),
  };
}

interface Pair { length: number; width: number; members: { key: string; x: number; y: number; turned: boolean }[] }

/** Ganho mínimo de área (sobre as duas peças separadas) para valer a pena cortar como par. */
const PAIR_MIN_GAIN = 0.03;

/**
 * Peças iguais com formato real (trapézio, L): acha o encaixe de duas, a segunda girada 180°, empurrada ao longo
 * do comprimento ou da largura até ficar a uma fresa da primeira (pelo contorno exato). Se o par ocupar bem menos
 * que as duas separadas, as peças entram no otimizador como um par (o par todo pode girar e virar 180°).
 */
function makePairs(items: OptItem[], kerf: number): { items: OptItem[]; pairs: Map<string, Pair> } {
  const groups = new Map<string, OptItem[]>();
  for (const it of items) {
    if (!it.poly?.length || !it.parts?.length) continue;
    const sig = `${it.length}|${it.width}|${it.rotation}|${it.poly.map((q) => q.map((v) => Math.round(v * 10)).join(',')).join(';')}`;
    groups.set(sig, [...(groups.get(sig) ?? []), it]);
  }
  const pairs = new Map<string, Pair>();
  const used = new Set<string>();
  const out: OptItem[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const a = list[0];
    const L = a.length, W = a.width;
    const A = a.poly!;
    const B = A.map((q) => turnPoint(q, L, W, false, true));
    let best: { dx: number; dy: number; len: number; wid: number } | null = null;
    for (const axis of [0, 1] as const) {
      const span = axis === 0 ? L : W;
      const ok = (d: number) => polyDistance(A, B.map(([x, y]) => (axis === 0 ? [x + d, y] : [x, y + d]) as P)) >= kerf - 1e-6;
      let lo = 0, hi = span + kerf;
      if (!ok(hi)) continue;
      for (let k = 0; k < 40; k++) {
        const mid = (lo + hi) / 2;
        if (ok(mid)) hi = mid;
        else lo = mid;
      }
      const d = Math.ceil(hi * 10) / 10;
      if (!ok(d)) continue;
      const len = axis === 0 ? L + d : L, wid = axis === 0 ? W : W + d;
      if (!best || len * wid < best.len * best.wid) best = { dx: axis === 0 ? d : 0, dy: axis === 1 ? d : 0, len, wid };
    }
    if (!best) continue;
    const separate = 2 * (L + kerf) * (W + kerf);
    if ((best.len + kerf) * (best.wid + kerf) > separate * (1 - PAIR_MIN_GAIN)) continue;
    const partsB = a.parts!.map((p) => turnBox(p, L, W, false, true)).map((p) => ({ ...p, x: p.x + best!.dx, y: p.y + best!.dy }));
    for (let i = 0; i + 1 < list.length; i += 2) {
      const key = `par:${list[i].key}|${list[i + 1].key}`;
      pairs.set(key, { length: best.len, width: best.wid, members: [{ key: list[i].key, x: 0, y: 0, turned: false }, { key: list[i + 1].key, x: best.dx, y: best.dy, turned: true }] });
      out.push({ key, length: best.len, width: best.wid, rotation: a.rotation, parts: [...a.parts!, ...partsB] });
      used.add(list[i].key).add(list[i + 1].key);
    }
  }
  return { items: [...items.filter((i) => !used.has(i.key)), ...out], pairs };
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

/** Área ocupada pela peça (formato real, se tiver). */
export const rectArea = (r: Rect) => (r.parts?.length ? r.parts.reduce((s, p) => s + p.length * p.width, 0) : r.length * r.width);

/** Retângulos que a peça ocupa de fato. */
const pieces = (r: Rect): Rect[] => (r.parts?.length ? r.parts : [r]);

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
      const q0 = placements[j];
      // Duas peças com contorno exato (par encaixado): confere pelo contorno.
      if (p.poly?.length && q0.poly?.length) {
        if (polyDistance(p.poly, q0.poly) < kerf - 1e-3) problems.push(`Peças ${i + 1} e ${j + 1} sobrepostas ou mais próximas que a fresa.`);
        continue;
      }
      const ok = pieces(p).every((a) => pieces(placements[j]).every((q) =>
        a.x + a.length + kerf <= q.x + 1e-3 ||
        q.x + q.length + kerf <= a.x + 1e-3 ||
        a.y + a.width + kerf <= q.y + 1e-3 ||
        q.y + q.width + kerf <= a.y + 1e-3));
      if (!ok) problems.push(`Peças ${i + 1} e ${j + 1} sobrepostas ou mais próximas que a fresa.`);
    }
  });
  return problems;
}

/** Monta a chapa (MaxRects) com as peças já posicionadas, para achar espaços livres. */
function binFrom(placements: Rect[], sheet: OptSheet): Bin {
  const { length: L, width: Wd, margin, kerf } = sheet;
  const bin = new Bin(L - 2 * margin + kerf, Wd - 2 * margin + kerf);
  for (const p of placements) for (const q of pieces(p)) bin.occupy({ x: q.x - margin, y: q.y - margin, w: q.length + kerf, h: q.width + kerf });
  return bin;
}

/** Recalcula as sobras aproveitáveis de uma chapa depois de mudanças manuais. */
export function layoutOffcuts(placements: Rect[], sheet: OptSheet, opts: OptOptions = {}): Rect[] {
  const minL = opts.minOffcutLength ?? Infinity, minW = opts.minOffcutWidth ?? Infinity;
  return Number.isFinite(minL) && Number.isFinite(minW) ? splitLeftovers(placements, sheet, minL, minW) : [];
}

/**
 * Sobra da chapa em retângulos, um de cada vez: pega o maior retângulo livre, ocupa e procura de novo.
 * Assim uma sobra em L vira dois retângulos (os dois braços), em vez de ficar só o maior e o outro braço
 * sem cortar (pedido do Michael 10/12: retalho em L é difícil de mover e guardar).
 */
export function splitLeftovers(placements: Rect[], sheet: OptSheet, minL: number, minW: number, max = 40): Rect[] {
  const chosen: Rect[] = [];
  for (let i = 0; i < max; i++) {
    const c = offcuts(binFrom([...placements, ...chosen], sheet).free, sheet.margin, sheet.kerf, minL, minW);
    if (!c.length) break;
    chosen.push(c[0]); // offcuts() devolve do maior para o menor
  }
  return chosen;
}

/**
 * Acha um lugar livre para a peça numa chapa que já tem outras peças (melhor encaixe), no giro dado
 * (item.length/width e item.parts no sistema da peça; rotated/turned = giro dela na chapa).
 */
export function findSpot(placements: Rect[], sheet: OptSheet, item: OptItem, rotated = false, turned = false): { x: number; y: number } | null {
  const bin = binFrom(placements, sheet);
  const c = bestIn(bin, item, sheet.kerf, 'bssf', null, [orient(item, sheet.kerf, rotated, turned)]);
  return c ? { x: round(c.x + sheet.margin), y: round(c.y + sheet.margin) } : null;
}

/** Retângulos ocupados por uma peça com formato real, já na chapa (canto em x, y, com o giro dado). */
export function placedParts(parts: Rect[], L: number, W: number, x: number, y: number, rotated: boolean, turned: boolean): Rect[] {
  return parts.map((p) => {
    const b = turnBox(p, L, W, rotated, turned);
    return { x: round(x + b.x), y: round(y + b.y), length: round(b.length), width: round(b.width) };
  });
}
