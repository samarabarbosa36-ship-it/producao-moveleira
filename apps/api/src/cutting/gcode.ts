/**
 * Gerador de G-code para a CNC ALCA (controlador Weihong NcStudio "Panel Furniture Cut System").
 *
 * NÃO é um formato inventado: copia linha a linha o padrão dos arquivos .nc que o Lacut gerou para a fábrica
 * em 03/12 (pasta gcode-exemplos do projeto, "0001_POENTE 15MM - ok" e "0004_POENTE 15MM"). O que foi
 * conferido nesses arquivos:
 * - eixos da máquina: X = largura da chapa (1840), Y = comprimento (2750); fim em "G0 X0.0 Y2750.0";
 * - peça sem giro: X = início da peça + x da usinagem (largura), Y = início + y (comprimento), igual ao Speedy;
 * - Z0 = mesa: furo/rasgo vão a Z = espessura − profundidade; corte passante a Z−0.2; aproximação a espessura+1;
 *   altura segura 50;
 * - ordem: furação (uma ferramenta por vez, furo mais próximo primeiro), "Desbaste" (rasgos), "Corte Small P1"
 *   (peças pequenas deixando 1 mm de pele), "Corte Small" (acabamento delas com cantos arredondados), "Corte";
 * - fresa entra em rampa de 50 mm (rasgo: 40 mm) seguindo o próprio contorno; depois de fechar a volta, repassa
 *   o trecho da rampa com metade do avanço;
 * - contorno da peça no sentido horário, começando no canto de cima à direita, com um ponto no meio da última
 *   aresta (o Lacut faz assim); rasgo com 2 passadas da fresa de 6 mm para 7 mm de largura, passando 1 mm das pontas;
 * - números com 3 casas, só os eixos que mudam, F só quando muda (e de novo depois de cada troca de ferramenta).
 *
 * Corte único (08/12): peças a uma fresa de distância têm a linha comum cortada uma vez só, como o Lacut (ver
 * common-cut.ts). Configurável em machining.gcode.commonCut.
 * Conferido em 04/12 contra a exportação completa do Lacut da fábrica (80 exportações, 1229 .nc, 54 CSVs):
 * - contornos C1/C2 ("Usinagem linha"): centro da fresa sobre os pontos do Speedy. Fechado: rampa no fim da volta
 *   e repasse (porta 0007). Aberto (linhas de rebaixo, recortes, curvas): começa a 50 mm, desce voltando pelo
 *   caminho até a ponta e faz o caminho inteiro, sem repasse (porta pivotante, lote 42). O rebaixo "área cheia" já
 *   vem do Speedy como caminho, então segue a mesma regra;
 * - furo do tamanho da fresa (6 mm) sem broca: mergulho da fresa no "Desbaste", junto com os rasgos;
 * - rasgo largo (16 mm): voltas de dentro para fora a cada 3 mm, sem repasse (lote 59);
 * - peça com usinagem nas faces A e B: o Lacut faz a face A (igual aqui).
 * Formato real (peça em L, canto cortado; ver shape.ts): o contorno passante do Speedy que dá o formato vira parte
 * do corte da peça. A volta segue o formato: lados da borda com a fresa a r por fora (igual ao retângulo) e o trecho
 * do Speedy com o centro da fresa sobre os pontos (igual à "Usinagem linha" do Lacut). Assim outra peça pode ficar
 * no canto que sobra. Esse contorno não é repetido na "Usinagem linha".
 * Diferença conhecida: em curvas o Lacut mede a rampa de outro jeito (às vezes mais curta ou mais longa que 50 mm);
 * aqui a rampa é sempre de 50 mm. O caminho cortado é o mesmo.
 *
 * Proteção da fresa (22/12, quebrou a fresa de 6 mm na fábrica): nos 1229 .nc do Lacut a fresa nunca desce num corte
 * passante com menos de 35 mm de rampa. O corte único deixava pedaços de linha menores que a rampa e a fresa descia
 * quase reta neles. Agora a rampa vai e volta no pedaço até somar os 50 mm; fresa fina no desenho de usinagem também
 * desce em rampa; material mais grosso que o corte da fresa não gera arquivo; e a conferência final recusa o arquivo
 * se sobrar descida íngreme ou movimento rápido abaixo do topo da chapa.
 */

import { edgeOutline, pieceShape, polyDistance, samePath, turnPoint } from './shape';
import { placedParts } from './optimizer';
import { commonGroups, coverPaths } from './common-cut';
import { splitLeftovers } from './optimizer';
import { sameCuts, simulateGcode } from './gcode-sim';
import { CAVA_DEFAULTS, CavaSettings, cavaPaths, cavasOf, rampPoints } from './cava';
import { CAM_TYPE_LABEL, camOf, camResults, CamResult } from './cam';
import { NcMove, parseAspireNc } from './aspire-nc';

export type Pt = [number, number];

export interface GcodeSettings extends CavaSettings {
  safeZ: number; // altura segura (Lacut: "Z Seguro" 50)
  approachAboveMm: number; // aproximação acima da chapa (Lacut: "Z Rápido" 1, Z = espessura + 1)
  cutZ: number; // Z do corte passante (Lacut: -0.2)
  skinZ: number; // Z da 1ª passada das peças pequenas (Lacut: 1.0, deixa 1 mm de pele)
  minZ: number; // Z mais baixo permitido para furos (Lacut: "Max Z Menos" -1, furo passante)
  drillFeed: number; // Lacut: 3000
  rampFeed: number; // Lacut: 4000
  cutFeed: number; // Lacut: 10000
  smallSkinFeed: number; // Lacut: 12000
  smallCutFeed: number; // Lacut: 8000
  grooveFeed: number; // Lacut: 12000
  rampLengthMm: number; // Lacut: 50
  grooveRampLengthMm: number; // Lacut: 40
  grooveOvershootMm: number; // Lacut: 1
  // Peça pequena (corte em duas passadas, para a peça não se mexer). Configuração do Lacut na fábrica
  // (print do Michael em 03/12): "Usar Largura" 150 mm e "Usar Área" 90 mm²×1000 (= 0,09 m²).
  // Pequena se o lado menor for menor que a largura OU a área for menor que a área. 0 desliga o critério.
  smallMaxSideMm: number;
  smallMaxAreaM2: number;
  parkX: number; // Lacut: 0
  parkY: number; // Lacut: 2750
  // Usinar do outro lado: canto da peça virada em relação ao zero da máquina. Padrão 20 mm: os batentes de
  // 20 mm ficam encostados no zero e a peça encosta neles (sem a fresa passar do zero para fora da mesa).
  secondSideX0: number;
  secondSideY0: number;
  commonCut: number; // 1 = corte único na linha entre peças vizinhas (Lacut); 0 = cada peça com o próprio contorno
  // 1 = depois do "mais próximo primeiro", melhora a ordem dentro de cada bloco (2-opt) para andar menos no ar.
  // Só muda a ORDEM dos trabalhos do mesmo bloco: troca de ferramenta, rotação, Z, rampas e caminhos ficam iguais.
  optimizeOrder: number;
  // 1 = além dos retalhos do plano, o resto da sobra também sai em retângulos (sem L), cada um no tamanho de uma
  // peça que não é pequena (regra acima), para não soltar pedacinho. 0 = só os retalhos do plano.
  leftoverCut: number;
  // Comprimento de corte da fresa fina (até 7 mm) quando o nome dela não diz ("Fresa 6x20mm" = 20). Material mais
  // grosso que isso não é cortado: o corpo da fresa encostaria no material e ela quebraria.
  toolCutLengthMm: number;
  // 1 = a chapa toda em duas passadas: primeiro tudo até a pele (skinZ), só depois o fundo. Nada se solta enquanto a
  // fresa ainda corta a espessura inteira (22/12: um pedaço de MDF solto ao lado da linha quebrou a fresa de 6 mm).
  // 0 = como o Lacut (só as peças pequenas em duas passadas). Na fábrica o padrão é 1 (settingsFrom).
  skinAll: number;
}

/** Diferenças da fábrica em relação ao Lacut, quando nada foi salvo na configuração. */
const FACTORY_DEFAULTS = { skinAll: 1 };

export const LACUT_DEFAULTS: GcodeSettings = {
  safeZ: 50,
  approachAboveMm: 1,
  cutZ: -0.2,
  skinZ: 1,
  minZ: -1,
  drillFeed: 3000,
  rampFeed: 4000,
  cutFeed: 10000,
  smallSkinFeed: 12000,
  smallCutFeed: 8000,
  grooveFeed: 12000,
  rampLengthMm: 50,
  grooveRampLengthMm: 40,
  grooveOvershootMm: 1,
  smallMaxSideMm: 150,
  smallMaxAreaM2: 0.09,
  parkX: 0,
  parkY: 2750,
  secondSideX0: 20,
  secondSideY0: 20,
  commonCut: 1,
  optimizeOrder: 0,
  leftoverCut: 1,
  toolCutLengthMm: 20,
  skinAll: 0,
  ...CAVA_DEFAULTS,
};

/** Junta o que estiver salvo em machine.machining.gcode com os padrões do Lacut. */
export function settingsFrom(saved: unknown, machineAxisY?: number | null): GcodeSettings {
  const s: GcodeSettings = { ...LACUT_DEFAULTS, ...FACTORY_DEFAULTS, ...(machineAxisY ? { parkY: machineAxisY } : {}) };
  if (saved && typeof saved === 'object') {
    for (const [k, v] of Object.entries(saved as Record<string, unknown>)) {
      if (k in s && typeof v === 'number' && Number.isFinite(v)) (s as unknown as Record<string, number>)[k] = v;
    }
  }
  return s;
}

export interface GcodeTool {
  id?: string; // id do cadastro (usinagem com ferramenta escolhida à mão guarda este id em "tool")
  number: number; // posição no magazine: T e H
  name: string;
  diameterMm: number;
  rpm: number;
  shape?: string | null; // formato da ponta (V_BIT, CHANFRO...): esses nunca cortam contorno/peça por padrão
  feed?: number | null; // avanço do cadastro (desenho de usinagem)
  plunge?: number | null; // mergulho do cadastro (desenho de usinagem)
  type?: string | null; // tipo do cadastro (BROCA só desce e sobe: não anda de lado cortando)
}

export interface GcodePlacement {
  label: string; // ex.: "3.7 · 222375"
  pieceLengthMm: number;
  pieceWidthMm: number;
  thicknessMm: number;
  machining: unknown;
  xMm: number; // posição no plano: ao longo do comprimento da chapa
  yMm: number; // ao longo da largura
  rotated: boolean;
  turned?: boolean; // girada 180° (formato real)
  face?: 'A' | 'B'; // força a face de cima (usinar do outro lado); sem isso, A se tiver usinagem em A
  outline?: boolean; // false = não corta o contorno da peça (peça já cortada, só usinagem)
  nc?: string | null; // programa do Aspire da peça (canto de baixo à esquerda em X0 Y0, X = largura, Z0 = mesa)
}

export interface GcodeSheet {
  marginMm: number;
  kerfMm: number;
  placements: GcodePlacement[];
  /** Retalhos do plano (sistema do plano: x = comprimento da chapa, y = largura). Saem cortados no tamanho, por último. */
  offcuts?: { x: number; y: number; length: number; width: number }[];
  /** Tamanho da chapa (comprimento × largura): para cortar o resto da sobra em retângulos (leftoverCut). */
  lengthMm?: number;
  widthMm?: number;
  /** Espessura do material cadastrado: se for maior que a das peças, a altura de aproximação respeita a chapa. */
  thicknessMm?: number;
}

export interface GcodeMachine {
  axisXMm: number;
  axisYMm: number;
  drills: GcodeTool[]; // brocas, escolhidas pelo diâmetro do furo
  router: GcodeTool | null; // fresa de corte (também faz os rasgos, como no Lacut)
  contourTool?: GcodeTool | null; // fresa dos contornos C1/C2 (Lacut: T9 "Fresa 7x26mm"); sem ela, usa a de corte
  tools?: GcodeTool[]; // todas as ferramentas com posição: para a usinagem com ferramenta escolhida no editor
}

export interface GcodeResult {
  lines: string[];
  errors: string[]; // impedem o arquivo
  warnings: string[]; // o arquivo sai, mas falta algo
  stats: { holes: number; grooves: number; contours: number; smallPieces: number; pieces: number; skipped: number; otherSide: number; offcuts: number; leftovers: number; commonLines: number; commonPieces: number; cavas: number; cam: number; aspire: number };
}

const CM = 10;
const EPS = 1e-6;
const r1 = (v: number) => Math.round(v * 10 + 1e-9) / 10; // o Lacut arredonda as medidas do Speedy a 0,1 mm
const fmt = (v: number) => (Math.abs(v) < 0.0005 ? 0 : v).toFixed(3);
const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const same = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS;
const diamLabel = (d: number) => String(Number(d.toFixed(2)));

/** Escreve as linhas como o Lacut: só eixos que mudaram, F só quando muda. */
class Writer {
  lines: string[] = [];
  x?: string;
  y?: string;
  z?: string;
  f?: string;
  raw(s: string) {
    this.lines.push(s);
  }
  pos(): Pt {
    return [this.x === undefined ? 0 : Number(this.x), this.y === undefined ? 0 : Number(this.y)];
  }
  move(g: 0 | 1, p: { x?: number; y?: number; z?: number }, feed?: number) {
    const parts = [`G${g}`];
    for (const k of ['x', 'y', 'z'] as const) {
      const v = p[k];
      if (v === undefined) continue;
      const s = fmt(v);
      if (this[k] !== s) {
        parts.push(`${k.toUpperCase()}${s}`);
        this[k] = s;
      }
    }
    if (parts.length === 1) return;
    if (g === 1 && feed !== undefined && this.f !== fmt(feed)) {
      parts.push(`F${fmt(feed)}`);
      this.f = fmt(feed);
    }
    this.lines.push(parts.join(' '));
  }
}

/** Ponto a uma distância d ao longo da polilinha (d a partir do começo). */
function splitAt(path: Pt[], d: number): { index: number; point: Pt } {
  let acc = 0;
  for (let i = 1; i < path.length; i++) {
    const len = dist(path[i - 1], path[i]);
    if (acc + len >= d - EPS) {
      const t = len < EPS ? 0 : (d - acc) / len;
      return { index: i, point: [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t] };
    }
    acc += len;
  }
  return { index: path.length - 1, point: path[path.length - 1] };
}

function pathLength(path: Pt[]) {
  let s = 0;
  for (let i = 1; i < path.length; i++) s += dist(path[i - 1], path[i]);
  return s;
}

interface Loop {
  path: Pt[]; // fechado: começa e termina em P0
  start: Pt; // ponto de início da rampa
  ramp: Pt[]; // de start até P0
  body: Pt[]; // de P0 até start (sem P0)
  redo: Pt[]; // depois de start até P0
}

const MIN_RAMP_RATIO = 2.5; // mm andando por mm descendo, no mínimo (Lacut: 50 para 16,2)
const THIN_TOOL_MM = 7; // fresas até este diâmetro quebram fácil: rampa sempre e limite de espessura
const isAngled = (t?: GcodeTool | null) => !!t && (t.shape === 'V_BIT' || t.shape === 'CHANFRO');
const isThin = (t: GcodeTool) => t.diameterMm <= THIN_TOOL_MM + EPS && !isAngled(t) && t.type !== 'BROCA' && t.shape !== 'BROCA';

/** Quanto a ferramenta corta de fundo: o do nome ("Fresa 6x20mm" = 20); fresa fina sem isso no nome, o da configuração. */
export function toolCutLength(t: GcodeTool, s: GcodeSettings): number {
  const m = /(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)/i.exec(t.name);
  if (m && Math.abs(Number(m[1].replace(',', '.')) - t.diameterMm) < 0.2) return Number(m[2].replace(',', '.'));
  return isThin(t) ? s.toolCutLengthMm : Infinity;
}

/** Prepara a volta como o Lacut: rampa no fim do contorno, volta completa, repasse do trecho da rampa. */
function makeLoop(path: Pt[], rampLen: number): Loop {
  const clean: Pt[] = [path[0]];
  for (const p of path.slice(1)) if (!same(p, clean[clean.length - 1])) clean.push(p);
  const total = pathLength(clean);
  if (total <= rampLen + EPS) {
    // Volta menor que a rampa: desce dando quantas voltas forem precisas (uma só ficaria íngreme).
    const laps = total < EPS ? 1 : Math.max(1, Math.ceil((rampLen - EPS) / total));
    const ramp = Array.from({ length: laps }, () => clean.slice(1)).flat();
    return { path: clean, start: clean[0], ramp, body: clean.slice(1), redo: [] };
  }
  const { index, point } = splitAt(clean, total - rampLen);
  const before = clean.slice(1, index);
  const after = clean.slice(index);
  const startIsVertex = same(point, clean[index]);
  return {
    path: clean,
    start: point,
    ramp: startIsVertex ? after.slice(1) : after,
    body: startIsVertex ? [...before, point] : [...before, point],
    redo: startIsVertex ? after.slice(1) : after,
  };
}

function cutLoop(w: Writer, loop: Loop, zApproach: number, zCut: number, feed: number, s: GcodeSettings) {
  w.move(0, { x: loop.start[0], y: loop.start[1], z: s.safeZ });
  w.move(0, { z: zApproach });
  const rampTotal = pathLength([loop.start, ...loop.ramp]);
  let acc = 0;
  let prev = loop.start;
  loop.ramp.forEach((p, i) => {
    acc += dist(prev, p);
    prev = p;
    const z = i === loop.ramp.length - 1 || rampTotal < EPS ? zCut : zApproach - ((zApproach - zCut) * acc) / rampTotal;
    w.move(1, { x: p[0], y: p[1], z }, s.rampFeed);
  });
  loop.body.forEach((p) => w.move(1, { x: p[0], y: p[1] }, feed));
  loop.redo.forEach((p) => w.move(1, { x: p[0], y: p[1] }, feed / 2));
  w.move(0, { z: s.safeZ });
}

/**
 * Caminho aberto como o Lacut (porta pivotante, rebaixos em linhas, recortes): vai ao ponto a 50 mm do começo,
 * desce em rampa voltando pelo próprio caminho até o começo e depois faz o caminho inteiro. Sem repasse.
 */
function openRamp(path: Pt[], rampLen: number): { start: Pt; ramp: Pt[] } {
  const total = pathLength(path);
  if (total > EPS && total < rampLen - EPS) {
    // Caminho menor que a rampa: vai e volta nele, descendo aos poucos, até somar a rampa; termina no começo.
    const back = [...path].reverse();
    const n = Math.ceil((rampLen - EPS) / total);
    const ramp: Pt[] = [];
    for (let k = n; k >= 1; k--) ramp.push(...(k % 2 ? back : path).slice(1));
    return { start: n % 2 ? back[0] : path[0], ramp };
  }
  const { index, point } = splitAt(path, Math.min(rampLen, total));
  const back = path.slice(0, index).reverse(); // do vértice anterior ao ponto da rampa até o começo
  return { start: point, ramp: same(back[0], point) ? back.slice(1) : back };
}

function rampDown(w: Writer, from: Pt, pts: Pt[], zApproach: number, zCut: number, s: GcodeSettings) {
  const total = pathLength([from, ...pts]);
  let acc = 0;
  let prev = from;
  pts.forEach((p, i) => {
    acc += dist(prev, p);
    prev = p;
    const z = i === pts.length - 1 || total < EPS ? zCut : zApproach - ((zApproach - zCut) * acc) / total;
    w.move(1, { x: p[0], y: p[1], z }, s.rampFeed);
  });
}

function cutOpen(w: Writer, path: Pt[], zApproach: number, zCut: number, feed: number, s: GcodeSettings) {
  const { start, ramp } = openRamp(path, s.rampLengthMm);
  w.move(0, { x: start[0], y: start[1], z: s.safeZ });
  w.move(0, { z: zApproach });
  if (ramp.length) rampDown(w, start, ramp, zApproach, zCut, s);
  else w.move(1, { z: zCut }, s.rampFeed);
  path.slice(1).forEach((p) => w.move(1, { x: p[0], y: p[1] }, feed));
  w.move(0, { z: s.safeZ });
}

/** Contorno de corte do Lacut: centro da fresa a r da peça, horário, começando em cima à direita, ponto no meio da aresta de cima. */
function sharpContour(x0: number, y0: number, x1: number, y1: number, r: number): Pt[] {
  const a = x0 - r, b = x1 + r, c = y0 - r, d = y1 + r;
  return [[b, d], [b, c], [a, c], [a, d], [(a + b) / 2, d], [b, d]];
}

/**
 * Caminho da fresa para o formato real (sistema da peça, x = comprimento, y = largura, polígono anti-horário):
 * lados que estão na borda do retângulo ficam a r por fora (como o corte normal); o trecho que veio do contorno
 * do Speedy fica com o centro da fresa sobre ele (como a "Usinagem linha" do Lacut). Cantos em ponta.
 */
export function outlinePath(poly: Pt[], L: number, W: number, r: number, flush?: boolean[]): Pt[] {
  const n = poly.length;
  const onEdge = (a: Pt, b: Pt) =>
    (Math.abs(a[0]) < 0.01 && Math.abs(b[0]) < 0.01) || (Math.abs(a[0] - L) < 0.01 && Math.abs(b[0] - L) < 0.01) ||
    (Math.abs(a[1]) < 0.01 && Math.abs(b[1]) < 0.01) || (Math.abs(a[1] - W) < 0.01 && Math.abs(b[1] - W) < 0.01);
  // Cada aresta deslocada para fora (normal à direita no anti-horário).
  const lines = poly.map((a, i) => {
    const b = poly[(i + 1) % n];
    const len = dist(a, b) || 1;
    const nx = (b[1] - a[1]) / len, ny = -(b[0] - a[0]) / len;
    const d = flush ? (flush[i] ? 0 : r) : onEdge(a, b) ? r : 0;
    return { a: [a[0] + nx * d, a[1] + ny * d] as Pt, b: [b[0] + nx * d, b[1] + ny * d] as Pt };
  });
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p = lines[(i + n - 1) % n], q = lines[i];
    const d1: Pt = [p.b[0] - p.a[0], p.b[1] - p.a[1]], d2: Pt = [q.b[0] - q.a[0], q.b[1] - q.a[1]];
    const den = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(den) < 1e-9) {
      out.push(q.a);
      continue;
    }
    const t = ((q.a[0] - p.a[0]) * d2[1] - (q.a[1] - p.a[1]) * d2[0]) / den;
    out.push([p.a[0] + d1[0] * t, p.a[1] + d1[1] * t]);
  }
  return out;
}

/** Volta fechada começando no ponto mais alto (e mais à direita), como o corte do Lacut começa em cima à direita. */
function startTopRight(path: Pt[]): Pt[] {
  let k = 0;
  path.forEach((p, i) => {
    if (p[1] > path[k][1] + EPS || (Math.abs(p[1] - path[k][1]) <= EPS && p[0] > path[k][0])) k = i;
  });
  const loop = [...path.slice(k), ...path.slice(0, k)];
  return [...loop, loop[0]];
}

/** Acabamento das peças pequenas: cantos arredondados (10 segmentos por canto), começando no meio da aresta de cima. */
function roundContour(x0: number, y0: number, x1: number, y1: number, r: number): Pt[] {
  const mid: Pt = [(x0 + x1) / 2, y1 + r];
  const arc = (cx: number, cy: number, fromDeg: number): Pt[] => {
    const pts: Pt[] = [];
    for (let k = 1; k <= 10; k++) {
      const t = ((fromDeg - 9 * k) * Math.PI) / 180;
      pts.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
    }
    return pts;
  };
  return [
    mid,
    [x1, y1 + r], ...arc(x1, y1, 90),
    [x1 + r, y0], ...arc(x1, y0, 0),
    [x0, y0 - r], ...arc(x0, y0, -90),
    [x0 - r, y1], ...arc(x0, y1, 180),
    mid,
  ];
}

/** Rasgo: retângulo dos centros da fresa, anti-horário a partir do canto de baixo à direita (como no Lacut). */
function grooveContour(x0: number, y0: number, x1: number, y1: number): Pt[] {
  return [[x1, y0], [x1, y1], [x0, y1], [x0, y0], [x1, y0]];
}

interface Hole { x: number; y: number; z: number; d: number; tool?: GcodeTool }
interface Groove { x0: number; y0: number; x1: number; y1: number; z: number; tool?: GcodeTool }
interface Contour { path: Pt[]; z: number; closed: boolean; tool?: GcodeTool }
interface Rect { x0: number; y0: number; x1: number; y1: number; small: boolean; label: string; path?: Pt[] }

/** Um trabalho com uma ou mais formas de fazer (ex.: caminho aberto nos dois sentidos). */
type Job = { start: Pt; end: Pt; run: () => void }[];
type Pick = { job: number; opt: number };

/** Deslocamento no ar (X/Y) de uma ordem: do ponto atual ao início do 1º, do fim de cada um ao início do seguinte. */
export function airTravel(jobs: Job[], seq: Pick[], from: Pt) {
  let cur = from;
  let t = 0;
  for (const e of seq) {
    const o = jobs[e.job][e.opt];
    t += dist(cur, o.start);
    cur = o.end;
  }
  return t;
}

/**
 * Ordem dos trabalhos de um bloco. Sempre começa pelo "mais próximo primeiro" (o que já saía antes).
 * Com improve, melhora essa ordem com 2-opt: inverte trechos da sequência quando isso encurta o deslocamento no ar.
 * Ao inverter, um caminho aberto troca de sentido (ele já podia ser feito nos dois sentidos); volta fechada continua igual.
 */
function orderJobs(jobs: Job[], from: Pt, improve: boolean): Pick[] {
  const left = jobs.map((_, i) => i);
  const seq: Pick[] = [];
  let cur = from;
  while (left.length) {
    let best = 0;
    let opt = 0;
    let bd = Infinity;
    left.forEach((j, i) =>
      jobs[j].forEach((o, k) => {
        const d = dist(cur, o.start);
        if (d < bd - EPS) {
          bd = d;
          best = i;
          opt = k;
        }
      }),
    );
    const j = left.splice(best, 1)[0];
    seq.push({ job: j, opt });
    cur = jobs[j][opt].end;
  }
  const n = seq.length;
  if (!improve || n < 3 || n > 1500) return seq;
  const flip = (e: Pick): Pick => (jobs[e.job].length === 2 ? { job: e.job, opt: 1 - e.opt } : e);
  const S = (e: Pick) => jobs[e.job][e.opt].start;
  const E = (e: Pick) => jobs[e.job][e.opt].end;
  for (let pass = 0; pass < 40; pass++) {
    // F[k] = soma do ar entre k e k+1 na ordem atual; R[k] = o mesmo com o trecho invertido.
    const F = [0];
    const R = [0];
    for (let k = 0; k < n - 1; k++) {
      F.push(F[k] + dist(E(seq[k]), S(seq[k + 1])));
      R.push(R[k] + dist(E(flip(seq[k + 1])), S(flip(seq[k]))));
    }
    let bestGain = 1e-6;
    let bi = -1;
    let bj = -1;
    for (let i = 0; i < n - 1; i++) {
      const prev = i === 0 ? from : E(seq[i - 1]);
      for (let j = i + 1; j < n; j++) {
        const next = j + 1 < n ? S(seq[j + 1]) : null;
        const before = dist(prev, S(seq[i])) + (F[j] - F[i]) + (next ? dist(E(seq[j]), next) : 0);
        const after = dist(prev, S(flip(seq[j]))) + (R[j] - R[i]) + (next ? dist(E(flip(seq[i])), next) : 0);
        if (before - after > bestGain) {
          bestGain = before - after;
          bi = i;
          bj = j;
        }
      }
    }
    if (bi < 0) break;
    const mid = seq.slice(bi, bj + 1).reverse().map(flip);
    seq.splice(bi, bj - bi + 1, ...mid);
  }
  return seq;
}

function runJobs(jobs: Job[], w: Writer, improve: boolean) {
  for (const e of orderJobs(jobs, w.pos(), improve)) jobs[e.job][e.opt].run();
}

/** Mesma ordem para listas simples (furos, voltas): começo e fim de cada item. */
function orderItems<T>(items: T[], startOf: (t: T) => Pt, endOf: (t: T) => Pt, from: Pt, improve: boolean): T[] {
  const jobs: Job[] = items.map((it) => [{ start: startOf(it), end: endOf(it), run: () => undefined }]);
  return orderJobs(jobs, from, improve).map((e) => items[e.job]);
}

/**
 * Rasgo. Até 1 fresa + 3 mm de largura (o de 7 mm): uma volta com rampa no fim e repasse (Lacut).
 * Mais largo (o de 16 mm): voltas de dentro para fora, 3 mm (meia fresa) uma da outra, rampa de 40 mm voltando
 * pelo primeiro lado da volta de dentro, sem repasse (Lacut, rasgo de 16 mm da "Base", lote 59).
 */
function grooveJob(w: Writer, g: Groove, r: number, zApproach: number, s: GcodeSettings, done: () => void): Job {
  const across = Math.min(g.x1 - g.x0, g.y1 - g.y0);
  if (across <= r + EPS) {
    const loop = makeLoop(grooveContour(g.x0, g.y0, g.x1, g.y1), s.grooveRampLengthMm);
    return [{ start: loop.start, end: loop.path[0], run: () => (cutLoop(w, loop, zApproach, g.z, s.grooveFeed, s), done()) }];
  }
  const rings: Pt[][] = [];
  for (let k = 0; across - 2 * k * r >= -EPS; k++) rings.unshift(grooveContour(g.x0 + k * r, g.y0 + k * r, g.x1 - k * r, g.y1 - k * r));
  const { start, ramp } = openRamp(rings[0], s.grooveRampLengthMm);
  const run = () => {
    w.move(0, { x: start[0], y: start[1], z: s.safeZ });
    w.move(0, { z: zApproach });
    rampDown(w, start, ramp, zApproach, g.z, s);
    rings.forEach((ring, i) => (i === 0 ? ring.slice(1) : ring).forEach((p) => w.move(1, { x: p[0], y: p[1] }, s.grooveFeed)));
    w.move(0, { z: s.safeZ });
    done();
  };
  return [{ start, end: rings[rings.length - 1][0], run }];
}

/**
 * G-code de uma chapa. Com a ordem otimizada ligada, gera as duas ordens e fica com a que anda menos no ar no arquivo
 * inteiro (a melhora de um bloco pode piorar a ida para o bloco seguinte); se empatar, fica a de sempre.
 */
export function generateSheetGcode(sheet: GcodeSheet, machine: GcodeMachine, s: GcodeSettings = LACUT_DEFAULTS): GcodeResult {
  const base = generateOnce(sheet, machine, { ...s, optimizeOrder: 0 });
  if (!s.optimizeOrder || base.errors.length) return base;
  const opt = generateOnce(sheet, machine, s);
  // Trava: só usa a ordem nova se ela fizer exatamente os mesmos cortes (senão fica a de sempre).
  if (opt.errors.length || !sameCuts(base.lines, opt.lines).ok) return base;
  return simulateGcode(opt.lines).summary.airMm < simulateGcode(base.lines).summary.airMm - 0.05 ? opt : base;
}

function generateOnce(sheet: GcodeSheet, machine: GcodeMachine, s: GcodeSettings): GcodeResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const stats = { holes: 0, grooves: 0, contours: 0, smallPieces: 0, pieces: 0, skipped: 0, otherSide: 0, offcuts: 0, leftovers: 0, commonLines: 0, commonPieces: 0, cavas: 0, cam: 0, aspire: 0 };
  const router = machine.router;
  if (!router) errors.push('Nenhuma fresa de corte cadastrada como padrão em Máquina e ferramentas.');
  const r = router ? router.diameterMm / 2 : 3;
  if (router && sheet.kerfMm + EPS < router.diameterMm) {
    errors.push(`O espaço entre peças do plano (${sheet.kerfMm} mm) é menor que a fresa (${router.diameterMm} mm): o corte de uma peça entraria na vizinha.`);
  }
  if (router && s.commonCut && sheet.kerfMm > router.diameterMm + 0.01) {
    warnings.push(`Corte único desligado nesta chapa: o espaço entre peças do plano é ${sheet.kerfMm} mm e a fresa de corte tem ${router.diameterMm} mm. Para cortar a linha entre vizinhas uma vez só, o espaço tem que ser igual à fresa: em Materiais use o botão "Usar espaço da máquina em todos" (ou acerte o Kerf do material) e refaça o plano; o plano guarda o espaço de quando foi feito.`);
  }
  if (router && sheet.marginMm + EPS < r) errors.push(`O refilo do plano (${sheet.marginMm} mm) é menor que o raio da fresa.`);
  if (router && !router.rpm) errors.push(`A fresa "${router.name}" está sem rotação (RPM) cadastrada.`);
  if (isAngled(router)) errors.push(`A fresa padrão de Corte é "${router!.name}" (V-Bit/Chanfro, T${router!.number}): ela cortaria as peças em ângulo. Em Máquina e ferramentas, marque uma fresa reta como padrão de Corte.`);
  if (isAngled(machine.contourTool)) errors.push(`A fresa padrão de Contorno é "${machine.contourTool!.name}" (V-Bit/Chanfro, T${machine.contourTool!.number}): ela cortaria os recortes em ângulo. Em Máquina e ferramentas, marque uma fresa reta como padrão de Contorno.`);

  const holes: Hole[] = [];
  const grooves: Groove[] = [];
  const rects: Rect[] = [];
  const lines: Contour[] = [];
  const plunges: Hole[] = [];
  const cavaJobs: { label: string; rough: Pt[]; finish: Pt[]; zBottom: number; zTop: number }[] = [];
  // Desenho de usinagem (estilo Aspire): um trabalho por percurso de cada peça, já no sistema da máquina.
  const camJobs: { label: string; res: CamResult; passes: { z: number; paths: Pt[][] }[] }[] = [];
  // Programa do Aspire de cada peça: trechos por ferramenta, já no sistema da máquina.
  const ncJobs: { label: string; tool: GcodeTool; rpm: number; moves: NcMove[]; top: number }[] = [];
  const contourTool = machine.contourTool ?? router;
  const skip = (label: string, why: string) => {
    stats.skipped++;
    warnings.push(`${label}: ${why}`);
  };

  // Formato real de cada peça (null = retângulo). Peça só para usinar (outline false) não é cortada.
  const shapes = sheet.placements.map((pl) =>
    pl.outline === false ? null : pieceShape(pl.pieceLengthMm, pl.pieceWidthMm, pl.thicknessMm, pl.machining, pl.face),
  );
  // Caixas das peças na chapa (sistema da máquina), para conferir que nada passa para a peça vizinha.
  // Peça com formato real: os retângulos do formato (o canto que sobra pode ter outra peça).
  // Contorno exato das peças com formato real, no sistema da máquina.
  const outlines = sheet.placements.map((pl, i) => {
    const sh = shapes[i];
    if (!sh) return null;
    return sh.polygon.map((p) => {
      const [a, b] = turnPoint(p, pl.pieceLengthMm, pl.pieceWidthMm, pl.rotated, !!pl.turned);
      return [pl.yMm + b, pl.xMm + a] as Pt;
    });
  });
  const boxes = sheet.placements.map((pl, i) => {
    const L = pl.pieceLengthMm, W = pl.pieceWidthMm;
    const sh = shapes[i];
    const rects = sh
      ? placedParts(sh.parts, L, W, pl.xMm, pl.yMm, pl.rotated, !!pl.turned)
      : [{ x: pl.xMm, y: pl.yMm, length: pl.rotated ? W : L, width: pl.rotated ? L : W }];
    return rects.map((b) => ({ x0: b.y, y0: b.x, x1: b.y + b.width, y1: b.x + b.length }));
  });
  /** Ferramenta de raio rad passando pelo caminho não encosta em nenhuma outra peça (o Speedy às vezes manda
   * contorno, furo ou rasgo na borda, com a fresa por fora da peça; o Lacut faz, e aqui também, se couber). */
  const clearOfOthers = (path: Pt[], rad: number, self: number) => {
    const pts: Pt[] = [path[0]];
    for (let i = 1; i < path.length; i++) {
      const n = Math.max(1, Math.ceil(dist(path[i - 1], path[i]) / 2));
      for (let k = 1; k <= n; k++) pts.push([path[i - 1][0] + ((path[i][0] - path[i - 1][0]) * k) / n, path[i - 1][1] + ((path[i][1] - path[i - 1][1]) * k) / n]);
    }
    if (pts.some(([x, y]) => x - rad < -EPS || y - rad < -EPS || x + rad > machine.axisXMm + EPS || y + rad > machine.axisYMm + EPS)) return false;
    return boxes.every((bs, i) => {
      if (i === self) return true;
      // Vizinha com formato real: pelo contorno exato (num par encaixado os retângulos de cobertura se cruzam).
      const poly = outlines[i];
      if (poly) return pts.every((q) => polyDistance(poly, [q, [q[0] + 1e-3, q[1]], [q[0], q[1] + 1e-3]]) >= rad - 0.01);
      return bs.every((b) => pts.every(([x, y]) => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1)) >= rad - 0.01));
    });
  };
  const outside = (path: Pt[], W: number, L: number) =>
    Math.max(...path.map(([x, y]) => Math.max(-x, x - W, -y, y - L, 0)));

  let sideHoles = 0;
  for (const [self, pl] of sheet.placements.entries()) {
    const L = pl.pieceLengthMm;
    const W = pl.pieceWidthMm;
    const T = pl.thicknessMm;
    if (!(T > 0)) {
      errors.push(`${pl.label}: peça sem espessura.`);
      continue;
    }
    const m = pl.machining && typeof pl.machining === 'object' ? (pl.machining as Record<string, unknown>) : {};
    const opsOf = (f: string) => (Array.isArray(m[f]) ? (m[f] as Record<string, any>[]) : []);
    const face = pl.face ?? (opsOf('A').length === 0 && opsOf('B').length > 0 ? 'B' : 'A');
    const flipped = face === 'B';
    // Sistema da máquina: X0/Y0 = canto da peça. Sem giro: X = largura, Y = comprimento.
    const X0 = pl.yMm;
    const Y0 = pl.xMm;
    const turned = !!pl.turned;
    // Peça virada (face B para cima): o Speedy manda a face B no sistema dela mesma (olhando para a face B), e não
    // "através" da face A. Ao virar pelo comprimento, a usinagem espelha a largura E o comprimento (igual ao Lacut:
    // lote 76 da Valéria, chapa 0013, laterais 222548 A e 222549 B). Antes só a largura espelhava e a peça saía
    // com os furos não passantes do lado errado (lateral direita do lote 21/12).
    const map = (lx: number, ly0: number): Pt => {
      const fx = flipped ? W - lx : lx;
      const ly = flipped ? L - ly0 : ly0;
      if (pl.rotated) return turned ? [X0 + ly, Y0 + W - fx] : [X0 + L - ly, Y0 + fx];
      return turned ? [X0 + W - fx, Y0 + L - ly] : [X0 + fx, Y0 + ly];
    };
    const shape = shapes[self];
    const px1 = X0 + (pl.rotated ? L : W);
    const py1 = Y0 + (pl.rotated ? W : L);
    const small = (s.smallMaxSideMm > 0 && Math.min(L, W) < s.smallMaxSideMm) || (s.smallMaxAreaM2 > 0 && (L * W) / 1e6 < s.smallMaxAreaM2);
    stats.pieces++;
    // Contorno que acompanha a borda da peça vira o corte da peça (só quando os dois são com a mesma fresa).
    const edge = pl.outline === false || shape || !router || contourTool?.number !== router.number || contourTool.diameterMm !== router.diameterMm
      ? null
      : edgeOutline(L, W, T, pl.machining, face, (op) => !op.tool || op.tool === router.id);
    if (pl.outline !== false) {
      const poly = shape?.polygon ?? edge?.polygon;
      const path = poly
        ? outlinePath(poly, L, W, r, edge?.flush).map((p) => {
            const [x, y] = turnPoint(p, L, W, pl.rotated, turned);
            return [X0 + y, Y0 + x] as Pt; // plano (x = comprimento da chapa) → máquina (X = largura da chapa)
          })
        : undefined;
      rects.push({ x0: X0, y0: Y0, x1: px1, y1: py1, small, label: pl.label, path: path && startTopRight(path) });
      if (small) stats.smallPieces++;
    }

    if (!pl.face && opsOf('A').length && opsOf('B').length) {
      stats.otherSide++;
      warnings.push(`${pl.label}: tem usinagem nas faces A e B; aqui sai a face A. As ${opsOf('B').length} usinagens da face B vão para "Usinar do outro lado" quando o plano for aprovado.`);
    }
    sideHoles += ['C', 'D', 'E', 'F'].reduce((n, f) => n + opsOf(f).length, 0);
    const contours = new Map<string, number>();

    for (const [idx, op] of opsOf(face).entries()) {
      const t = String(op.t ?? '');
      if (shape?.ops.includes(idx) || edge?.ops.includes(idx)) continue; // já faz parte do corte da peça (formato real)
      // Ferramenta escolhida à mão no editor de usinagens (id do cadastro); sem ela, a automática.
      const chosenId = typeof op.tool === 'string' && op.tool ? op.tool : null;
      const chosen = chosenId ? (machine.tools ?? []).find((tl) => tl.id === chosenId) ?? null : null;
      if (chosenId && !chosen) {
        skip(pl.label, `usinagem ${t} com uma ferramenta que não está mais cadastrada (ou sem posição); não foi feita. Escolha outra no editor de usinagens.`);
        continue;
      }
      if (chosen && !chosen.rpm) {
        skip(pl.label, `usinagem ${t}: a ferramenta "${chosen.name}" está sem rotação (RPM) cadastrada; não foi feita.`);
        continue;
      }
      if (t.startsWith('F') && typeof op.x === 'number' && typeof op.y === 'number') {
        const lx = r1(op.x * CM);
        const ly = r1(op.y * CM);
        const d = r1((op.d ?? 0) * CM);
        const depth = r1((op.z ?? 0) * CM);
        const where = `furo ${diamLabel(d)} mm em x ${lx} y ${ly}`;
        if (outside([[lx, ly]], W, L) > 0.5 || !clearOfOthers([map(lx, ly)], d / 2, self)) {
          skip(pl.label, `${where} cai fora da peça; não foi feito. Confira no Speedy.`);
          continue;
        }
        if (!(depth > 0)) {
          skip(pl.label, `${where} sem profundidade; não foi feito.`);
          continue;
        }
        if (chosen && Math.abs(chosen.diameterMm - d) >= 0.01) {
          skip(pl.label, `${where}: a ferramenta escolhida "${chosen.name}" tem ${chosen.diameterMm} mm; o furo é feito só com mergulho, escolha uma do mesmo diâmetro. Não foi feito.`);
          continue;
        }
        // Sem broca do diâmetro: furo do tamanho da fresa de corte sai como mergulho da fresa no "Desbaste" (Lacut).
        const byRouter = !!router && Math.abs(router.diameterMm - d) < 0.01;
        if (!chosen && !byRouter && !machine.drills.some((tl) => Math.abs(tl.diameterMm - d) < 0.01)) {
          skip(pl.label, `${where}: nenhuma broca de ${diamLabel(d)} mm cadastrada; não foi feito.`);
          continue;
        }
        let z = T - depth;
        if (z < s.minZ - EPS) {
          warnings.push(`${pl.label}: ${where} pede ${depth} mm de fundo numa peça de ${T} mm; limitado a Z${fmt(s.minZ)} (passante).`);
          z = s.minZ;
        }
        const [X, Y] = map(lx, ly);
        if (chosen) holes.push({ x: X, y: Y, z, d, tool: chosen });
        else if (byRouter && !machine.drills.some((tl) => Math.abs(tl.diameterMm - d) < 0.01)) plunges.push({ x: X, y: Y, z, d });
        else holes.push({ x: X, y: Y, z, d });
      } else if (t.startsWith('R') && typeof op.x1 === 'number' && typeof op.x2 === 'number' && typeof op.y === 'number') {
        const a = r1(Math.min(op.x1, op.x2) * CM);
        const b = r1(Math.max(op.x1, op.x2) * CM);
        const edge = r1(op.y * CM);
        const d = r1((op.d ?? 0) * CM);
        const depth = r1((op.z ?? 0) * CM);
        const where = `rasgo ${diamLabel(d)} mm em y ${edge}`;
        const gTool = chosen ?? router;
        if (!gTool) continue;
        const gr = gTool.diameterMm / 2;
        if (!(a <= 0.5 && b >= L - 0.5)) {
          skip(pl.label, `${where} não vai de ponta a ponta (${a} a ${b} mm); ainda não é gerado, faça à parte.`);
          continue;
        }
        if (edge < -gr || edge + d > W + gr || !clearOfOthers([map(edge + d / 2, a - s.grooveOvershootMm), map(edge + d / 2, b + s.grooveOvershootMm)], d / 2, self)) {
          skip(pl.label, `${where} cai fora da peça ou chegaria na peça vizinha; não foi feito.`);
          continue;
        }
        if (d + EPS < gTool.diameterMm) {
          skip(pl.label, `${where}: largura não serve para a fresa de ${gTool.diameterMm} mm; não foi feito.`);
          continue;
        }
        if (!(depth > 0) || T - depth < 0) {
          skip(pl.label, `${where} com profundidade ${depth} mm inválida; não foi feito.`);
          continue;
        }
        // Centros da fresa na largura (lado de baixo do rasgo = y do Speedy) e ponta a ponta com 1 mm de sobra.
        const lc1 = edge + gr;
        const lc2 = edge + d - gr;
        const e1 = a - s.grooveOvershootMm;
        const e2 = b + s.grooveOvershootMm;
        const p = [map(lc1, e1), map(lc2, e2)];
        grooves.push({
          x0: Math.min(p[0][0], p[1][0]), x1: Math.max(p[0][0], p[1][0]),
          y0: Math.min(p[0][1], p[1][1]), y1: Math.max(p[0][1], p[1][1]),
          z: T - depth,
          ...(chosen && chosen !== router ? { tool: chosen } : {}),
        });
      } else if (t.startsWith('C')) {
        // Contorno: os pontos do Speedy são o caminho do centro da fresa (Lacut 0007: x 4,3 cm → X = início + 43).
        const steps = Array.isArray(op.steps) ? (op.steps as Record<string, unknown>[]) : [];
        const local: Pt[] = steps
          .filter((p) => typeof p.x === 'number' && typeof p.y === 'number')
          .map((p) => [(p.x as number) * CM, (p.y as number) * CM]);
        const depth = r1((Number(op.z) || 0) * CM);
        const closed = local.length >= 4 && dist(local[0], local[local.length - 1]) < 0.05;
        const where = `contorno ${t}`;
        if (local.length < 2 || pathLength(local) < 0.5) {
          contours.set(`${t} sem pontos`, (contours.get(`${t} sem pontos`) ?? 0) + 1);
          continue;
        }
        const cTool = chosen ?? contourTool;
        if (!cTool) continue;
        // Trava (09/12, lote 87): a fresa padrão de contorno estava como o Bit V 50,8 mm e o recorte da caixa de tomada
        // saiu passante com o V. O Speedy manda o diâmetro da fresa do contorno (d, em cm; 0,6 = 6 mm). Se a ferramenta
        // padrão for bem maior, não gera o arquivo. Escolhida à mão no editor de usinagens, vale a escolha.
        const projD = r1((Number(op.d) || 0) * CM);
        if (!chosen && projD > 0 && cTool.diameterMm > projD + 2) {
          errors.push(`A fresa padrão de Contorno é "${cTool.name}" (${cTool.diameterMm} mm, T${cTool.number}), mas os contornos do projeto pedem fresa de ${projD} mm. Em Máquina e ferramentas, marque a fresa certa como padrão para Contorno.`);
          continue;
        }
        const toolR = cTool.diameterMm / 2;
        // Recorte que atravessa a borda (muxarabi: quadrado de 34 mm metade para fora) o Lacut faz; aqui também,
        // desde que a fresa não chegue na peça vizinha nem saia da mesa.
        if (!clearOfOthers(local.map(([lx, ly]) => map(lx, ly)), toolR, self)) {
          skip(pl.label, `${where} passa por fora da peça e a fresa de ${cTool.diameterMm} mm chegaria na peça vizinha ou sairia da chapa; não foi feito. Mova a peça no plano para longe das outras e da borda.`);
          continue;
        }
        if (!(depth > 0)) {
          skip(pl.label, `${where} sem profundidade; não foi feito.`);
          continue;
        }
        // Passante (fundo ≥ espessura) vai a Z−0.2 como o corte; senão, Z = espessura − fundo.
        const z = Math.max(T - depth, s.cutZ);
        const path = local.map(([lx, ly]) => map(lx, ly));
        if (closed) path[path.length - 1] = path[0];
        const line: Contour = { path, z, closed, ...(chosen && chosen !== contourTool ? { tool: chosen } : {}) };
        // O projeto às vezes traz o mesmo contorno duas vezes: corta uma vez só.
        if (lines.some((o) => o.tool === line.tool && Math.abs(o.z - z) < 0.01 && samePath(o.path, path))) continue;
        lines.push(line);
      }
    }
    for (const [t, n] of contours) skip(pl.label, `${n} contorno(s) ${t}; não foi feito, confira no Speedy.`);

    // Puxador cava (escolhido na peça): caminho do Aspire esticado para a porta.
    for (const c of cavasOf(pl.machining)) {
      const where = `cava (${c.side})`;
      if (flipped) {
        skip(pl.label, `${where} está na face de cima, mas esta peça sai com a face B para cima; não foi feita.`);
        continue;
      }
      const depth = s.cavaDepthMm;
      if (!(depth > 0 && depth < T)) {
        skip(pl.label, `${where}: fundo de ${depth} mm não cabe na peça de ${T} mm; não foi feita.`);
        continue;
      }
      const g = cavaPaths(c, W, L, s);
      if (!g.ok) {
        skip(pl.label, `${where}: as medidas (${c.start}${c.length ? ` + ${c.length}` : ` e ${c.end}`} mm) deixam a cava curta demais (menos de ${Math.round(2 * s.cavaFinishOffsetMm * 10) / 10} mm); não foi feita.`);
        continue;
      }
      const finishTool = (machine.tools ?? []).find((t) => t.number === s.cavaFinishTool);
      const reach = Math.max(s.cavaFinishOffsetMm + (finishTool ? finishTool.diameterMm / 2 : 0), 30);
      const rough = g.rough.map(([lx, ly]) => map(lx, ly));
      const finish = g.finish.map(([lx, ly]) => map(lx, ly));
      // A ferramenta da cava não pode chegar na peça vizinha nem sair da mesa (cava rente sai pela ponta).
      if (!clearOfOthers(finish, reach - s.cavaFinishOffsetMm, self) || !clearOfOthers(rough, 4, self)) {
        skip(pl.label, `${where}: a ferramenta passaria da peça e chegaria na vizinha ou sairia da chapa; não foi feita. Cava rente começa ${s.cavaRenteOutMm} mm fora da peça: deixe esse espaço livre do lado da cava no plano.`);
        continue;
      }
      cavaJobs.push({ label: pl.label, rough, finish, zBottom: T - depth, zTop: T + 0.2 });
    }

    // Programa do Aspire (.nc da peça).
    if (pl.nc) {
      const parsed = parseAspireNc(pl.nc, T);
      if (flipped) skip(pl.label, 'o programa do Aspire é da face de cima, mas esta peça sai com a face B para cima; não foi feito.');
      else if (parsed.errors.length) errors.push(`${pl.label}: programa do Aspire com problema: ${parsed.errors.join(' ')}`);
      else if (parsed.minZ < s.minZ - EPS) errors.push(`${pl.label}: o programa do Aspire desce a Z${fmt(parsed.minZ)}, abaixo do limite da mesa (Z${fmt(s.minZ)}).`);
      else {
        const vec = (i: number, j: number): Pt => {
          const a = map(i, j), o = map(0, 0);
          return [a[0] - o[0], a[1] - o[1]];
        };
        const jobs: typeof ncJobs = [];
        let ok = true;
        for (const seg of parsed.segments) {
          const tl = (machine.tools ?? []).find((t) => t.number === seg.tool);
          if (!tl) {
            errors.push(`${pl.label}: o programa do Aspire usa a T${seg.tool}, que não está cadastrada com essa posição em Máquina e ferramentas.`);
            ok = false;
            continue;
          }
          const moves = seg.moves.map((m): NcMove => {
            const [x, y] = map(m.x, m.y);
            const out: NcMove = { ...m, x, y };
            if (m.i !== undefined) [out.i, out.j] = vec(m.i, m.j ?? 0);
            return out;
          });
          // Broca só fura: andar de lado dentro da peça com ela quebra a broca (ex.: T4 = caneco na ALCA).
          if (tl.type === 'BROCA' || tl.shape === 'BROCA') {
            let px: number | null = null, py: number | null = null, side = false;
            for (const m of moves) {
              if (m.g !== 0 && m.z < T - EPS && px !== null && (Math.abs(m.x - px) > 0.01 || Math.abs(m.y - (py ?? 0)) > 0.01)) side = true;
              px = m.x; py = m.y;
            }
            if (side) {
              errors.push(`${pl.label}: o programa do Aspire anda de lado cortando com a T${seg.tool}, mas a T${seg.tool} da máquina é "${tl.name}" (broca). Confira o número da ferramenta no Aspire.`);
              ok = false;
              continue;
            }
          }
          // A ferramenta, onde corta (abaixo do topo), não pode chegar na peça vizinha nem sair da mesa.
          const cutting: Pt[] = [];
          let prev: Pt | null = null;
          for (const m of moves) {
            if (m.g !== 0 && m.z < T - EPS && prev) cutting.push(prev, [m.x, m.y]);
            prev = [m.x, m.y];
          }
          if (cutting.length && !clearOfOthers(cutting, tl.diameterMm / 2, self)) {
            const r = tl.diameterMm / 2;
            const offMachine = cutting.some(([x, y]) => x - r < -EPS || y - r < -EPS || x + r > machine.axisXMm + EPS || y + r > machine.axisYMm + EPS);
            skip(pl.label, `programa do Aspire (T${seg.tool}): a ferramenta passa da borda da peça e ${offMachine ? 'sairia da área da máquina (a peça está na beira da chapa)' : 'chegaria na peça vizinha'}; o programa inteiro não foi feito. Deixe esse lado da peça livre no plano (mova a peça).`);
            ok = false;
            break;
          }
          jobs.push({ label: pl.label, tool: tl, rpm: seg.rpm ?? tl.rpm, moves, top: T });
        }
        if (ok) ncJobs.push(...jobs);
        for (const wmsg of parsed.warnings) warnings.push(`${pl.label}: programa do Aspire: ${wmsg}`);
        const b = parsed.cutBox;
        if (ok && b && (b.x0 < -30 || b.y0 < -30 || b.x1 > W + 30 || b.y1 > L + 30)) {
          warnings.push(`${pl.label}: o programa do Aspire corta fora da peça (X ${fmt(b.x0)} a ${fmt(b.x1)}, Y ${fmt(b.y0)} a ${fmt(b.y1)}; peça ${fmt(W)} × ${fmt(L)}). Confira se a peça foi desenhada com o canto de baixo à esquerda em X0 Y0.`);
        }
      }
    }

    // Desenho de usinagem (machining.cam): percursos na ordem da lista.
    const design = camOf(pl.machining);
    if (design && design.toolpaths.length) {
      if (flipped) skip(pl.label, `desenho de usinagem está na face de cima, mas esta peça sai com a face B para cima; não foi feito.`);
      else {
        for (const res of camResults(design, machine.tools ?? [], T, s.cutZ)) {
          const name = `${CAM_TYPE_LABEL[res.toolpath.type]} "${res.toolpath.name}"`;
          if (!res.tool || !res.passes.length || !res.passes[0].paths.length) {
            skip(pl.label, `${name}: ${res.warnings.join(' ') || 'nada a cortar'}; não foi feito.`);
            continue;
          }
          for (const wmsg of res.warnings) warnings.push(`${pl.label}: ${wmsg}`);
          const rad = res.tool.diameterMm / 2;
          const mapped = res.passes.map((p) => ({ z: p.z, paths: p.paths.map((q) => q.pts.map(([lx, ly]) => map(lx, ly))) }));
          // A ferramenta não pode chegar na peça vizinha nem sair da mesa (perfil por fora passa da peça).
          if (!mapped[0].paths.every((q) => clearOfOthers(q.length === 1 ? [q[0], q[0]] : q, rad, self))) {
            skip(pl.label, `${name}: a ferramenta passaria da peça e chegaria na vizinha ou sairia da chapa; não foi feito.`);
            continue;
          }
          camJobs.push({ label: pl.label, res, passes: mapped });
        }
      }
    }
  }

  if (sideHoles) warnings.push(`${sideHoles} furo(s) de lateral (faces C a F) não são feitos na CNC, como no Lacut.`);

  // Fresa não corta mais fundo que o comprimento de corte dela.
  const sheetT = Math.max(...sheet.placements.map((p) => p.thicknessMm), 0);
  const checkDepth = (tl: GcodeTool | null | undefined, depth: number, what: string) => {
    if (!tl) return;
    const max = toolCutLength(tl, s);
    if (depth > max + EPS) errors.push(`${what}: ${diamLabel(depth)} mm de fundo com "${tl.name}" (T${tl.number}), que corta até ${diamLabel(max)} mm; ela quebraria. Corte de outro jeito ou, se a fresa for mais comprida, acerte o comprimento de corte em Máquina e ferramentas.`);
  };
  if (rects.length) checkDepth(router, sheetT, 'Corte das peças');
  for (const c of lines) checkDepth(c.tool ?? contourTool, Math.min(sheetT, sheetT - c.z), 'Contorno');
  for (const g of grooves) checkDepth(g.tool ?? router, sheetT - g.z, 'Rasgo');
  for (const j of camJobs) {
    const tl = (machine.tools ?? []).find((t) => t.id === j.res.tool!.id);
    const zs = j.passes.map((p) => p.z);
    if (!tl) continue;
    checkDepth(tl, Math.min(sheetT, sheetT - Math.min(...zs)), `${j.label}, ${j.res.toolpath.name}`);
    const step = Math.max(...zs.map((z, i) => (i ? zs[i - 1] : sheetT) - z));
    if (isThin(tl) && j.res.toolpath.type !== 'furo' && step > 3 * tl.diameterMm) {
      warnings.push(`${j.label}: ${j.res.toolpath.name} tira ${diamLabel(step)} mm por passada com a fresa de ${tl.diameterMm} mm; é muito para ela e pode quebrar. Aumente as passadas.`);
    }
  }
  if (sheet.thicknessMm && sheet.thicknessMm > sheetT + 0.5) {
    warnings.push(`O material está cadastrado com ${sheet.thicknessMm} mm e as peças com ${sheetT} mm. Confira a espessura da chapa antes de cortar.`);
  }
  // Rampa nunca mais íngreme que o mínimo, mesmo com valor pequeno na configuração.
  const topZ = Math.max(sheetT, sheet.thicknessMm ?? 0) + s.approachAboveMm;
  s = {
    ...s,
    rampLengthMm: Math.max(s.rampLengthMm, MIN_RAMP_RATIO * (topZ - s.cutZ)),
    grooveRampLengthMm: Math.max(s.grooveRampLengthMm, ...grooves.map((g) => MIN_RAMP_RATIO * (topZ - g.z))),
  };

  const w = new Writer();
  w.raw('%');
  let tool: number | null = null;
  // Cabeçalho como o Lacut: fresas têm M5 antes da troca; só a fresa de corte tem espaço no fim de "G0 Z50.0 ".
  const useTool = (tl: GcodeTool, isRouter: boolean, trailingSpace = isRouter) => {
    if (tool === tl.number) return;
    w.raw('(#### TROCA DE FERRAMENTAS ####)');
    w.raw(`(#### FERRAMENTA: ${tl.name} - ${tl.diameterMm.toFixed(2)}mm ####)`);
    if (isRouter) w.raw('M5');
    w.raw(`T${tl.number} M6`);
    w.raw(`S${tl.rpm} M3`);
    w.raw(`G43 H${tl.number} M8`);
    w.raw(trailingSpace ? `G0 Z${s.safeZ.toFixed(1)} ` : `G0 Z${s.safeZ.toFixed(1)}`);
    w.f = undefined;
    tool = tl.number;
  };

  // Aproximação: espessura + 1 (Lacut: Z16 na chapa de 15).
  const zApproachAll = topZ;

  // 1) Furação: brocas maiores primeiro; furo mais próximo primeiro.
  // Furo com ferramenta escolhida no editor sai num bloco próprio daquela ferramenta.
  const holeTool = (h: Hole) => h.tool ?? machine.drills.find((t) => Math.abs(t.diameterMm - h.d) < 0.01)!;
  const holeKey = (h: Hole) => `${h.d}|${holeTool(h).number}|${holeTool(h).name}`;
  const holeGroups = [...new Map(holes.map((h) => [holeKey(h), h])).values()].sort((a, b) => b.d - a.d);
  for (const first of holeGroups) {
    const d = first.d;
    const tl = holeTool(first);
    w.raw(`(#### Furação B${diamLabel(d)}mm ####)`);
    useTool(tl, false);
    for (const h of orderItems(holes.filter((x) => holeKey(x) === holeKey(first)), (x) => [x.x, x.y], (x) => [x.x, x.y], w.pos(), !!s.optimizeOrder)) {
      w.move(0, { x: h.x, y: h.y, z: s.safeZ });
      w.move(0, { z: zApproachAll });
      w.move(1, { z: h.z }, s.drillFeed);
      w.move(0, { z: s.safeZ });
      stats.holes++;
    }
  }

  if (router) {
    // 2) "Desbaste": rasgos e furos do tamanho da fresa (mergulho), o mais próximo primeiro, como no Lacut.
    const own = grooves.filter((g) => !g.tool);
    if (own.length || plunges.length) {
      w.raw('(#### Desbaste ####)');
      useTool(router, true);
      const jobs: Job[] = [
        ...own.map((g) => grooveJob(w, g, r, zApproachAll, s, () => stats.grooves++)),
        ...plunges.map((h): Job => {
          const run = () => {
            w.move(0, { x: h.x, y: h.y, z: s.safeZ });
            w.move(0, { z: zApproachAll });
            w.move(1, { z: h.z }, s.rampFeed);
            w.move(0, { z: s.safeZ });
            stats.holes++;
          };
          return [{ start: [h.x, h.y], end: [h.x, h.y], run }];
        }),
      ];
      runJobs(jobs, w, !!s.optimizeOrder);
    }
  }
  // 2b) Rasgos com ferramenta escolhida no editor: um bloco por ferramenta.
  for (const tl of [...new Set(grooves.filter((g) => g.tool).map((g) => g.tool!))]) {
    w.raw(`(#### Desbaste ${tl.name} ####)`);
    useTool(tl, true);
    runJobs(grooves.filter((g) => g.tool === tl).map((g) => grooveJob(w, g, tl.diameterMm / 2, zApproachAll, s, () => stats.grooves++)), w, !!s.optimizeOrder);
  }
  // 3) Contornos ("Usinagem linha"), antes de soltar as peças: começo mais próximo primeiro. Caminho aberto pode
  // ser feito nos dois sentidos (o Lacut também inverte).
  // Duas passadas na chapa toda: a pele tem de sobrar no fundo (material fino demais corta como antes).
  const skinAll = !!s.skinAll && !!router && s.skinZ > s.cutZ && s.skinZ < sheetT / 2;
  // Contorno passante com a fresa de corte: aqui só até a pele; o fundo sai junto com o acabamento das peças.
  const throughLater = (c: Contour, tl: GcodeTool) => skinAll && tl.number === router!.number && c.z < s.skinZ - EPS && rects.length > 0;
  const lineFinish: Contour[] = [];
  const contourJobs = (group: Contour[], zOf: (c: Contour) => number, done: (c: Contour) => void) =>
    group.map((c): Job => {
      if (c.closed) {
        const loop = makeLoop(c.path, s.rampLengthMm);
        return [{ start: loop.start, end: loop.path[0], run: () => (cutLoop(w, loop, zApproachAll, zOf(c), s.cutFeed, s), done(c)) }];
      }
      return [c.path, [...c.path].reverse()].map((path) => ({
        start: openRamp(path, s.rampLengthMm).start,
        end: path[path.length - 1],
        run: () => (cutOpen(w, path, zApproachAll, zOf(c), s.cutFeed, s), done(c)),
      }));
    });
  const lineGroups: [GcodeTool, Contour[]][] = [];
  if (contourTool && lines.some((c) => !c.tool)) lineGroups.push([contourTool, lines.filter((c) => !c.tool)]);
  for (const tl of [...new Set(lines.filter((c) => c.tool).map((c) => c.tool!))]) lineGroups.push([tl, lines.filter((c) => c.tool === tl)]);
  for (const [tl, group] of lineGroups) {
    if (!tl.rpm) errors.push(`A fresa "${tl.name}" está sem rotação (RPM) cadastrada.`);
    w.raw(tl === contourTool ? '(#### Usinagem linha ####)' : `(#### Usinagem linha ${tl.name} ####)`);
    useTool(tl, true, tl.number === router?.number);
    lineFinish.push(...group.filter((c) => throughLater(c, tl)));
    const jobs = contourJobs(group, (c) => (throughLater(c, tl) ? s.skinZ : c.z), () => stats.contours++);
    runJobs(jobs, w, !!s.optimizeOrder);
  }
  // 3b) Puxador cava: desbaste (T16) de todas as cavas, depois acabamento (T5), antes de soltar as peças.
  if (cavaJobs.length) {
    const rt = (machine.tools ?? []).find((t) => t.number === s.cavaRoughTool);
    const ft = (machine.tools ?? []).find((t) => t.number === s.cavaFinishTool);
    if (!rt) errors.push(`Cava: a ferramenta T${s.cavaRoughTool} (desbaste) não está cadastrada com essa posição em Máquina e ferramentas.`);
    if (!ft) errors.push(`Cava: a ferramenta T${s.cavaFinishTool} (acabamento) não está cadastrada com essa posição em Máquina e ferramentas.`);
    if (rt && Math.abs(rt.diameterMm - 8) > 0.01) errors.push(`Cava: o desbaste foi copiado do Aspire para fresa de 8 mm, mas a T${rt.number} cadastrada tem ${rt.diameterMm} mm.`);
    for (const t of [rt, ft]) if (t && !t.rpm) errors.push(`A ferramenta "${t.name}" (T${t.number}) está sem rotação (RPM) cadastrada.`);
    if (rt && ft) {
      w.raw('(#### Cava desbaste ####)');
      useTool(rt, true, false);
      for (const j of orderItems(cavaJobs, (x) => x.rough[0], (x) => x.rough[x.rough.length - 1], w.pos(), !!s.optimizeOrder)) {
        w.move(0, { x: j.rough[0][0], y: j.rough[0][1], z: s.safeZ });
        w.move(0, { z: zApproachAll });
        w.move(1, { z: j.zBottom }, s.cavaPlungeFeed);
        for (const p of j.rough.slice(1)) w.move(1, { x: p[0], y: p[1] }, s.cavaRoughFeed);
        w.move(0, { z: s.safeZ });
      }
      w.raw('(#### Cava acabamento ####)');
      useTool(ft, true, false);
      for (const j of orderItems(cavaJobs, (x) => x.finish[0], (x) => x.finish[0], w.pos(), !!s.optimizeOrder)) {
        const f = j.finish;
        const ramp = rampPoints(f, j.zTop, j.zBottom);
        w.move(0, { x: f[0][0], y: f[0][1], z: s.safeZ });
        w.move(0, { z: zApproachAll });
        w.move(1, { z: j.zTop }, s.cavaPlungeFeed);
        for (const r of ramp) w.move(1, { x: r.p[0], y: r.p[1], z: r.z }, s.cavaPlungeFeed);
        // Volta inteira a partir do fim da rampa e repasse do trecho da rampa (como o Aspire).
        const end = ramp[ramp.length - 1].p;
        let seg = 1;
        for (let d = 0, acc = 0; seg < f.length; seg++) {
          d = Math.hypot(f[seg][0] - f[seg - 1][0], f[seg][1] - f[seg - 1][1]);
          if (acc + d >= 50 - 1e-6) break;
          acc += d;
        }
        const rest = [...f.slice(seg), ...f.slice(1, seg), end];
        for (const p of rest) w.move(1, { x: p[0], y: p[1] }, s.cavaFinishFeed);
        w.move(0, { z: s.safeZ });
        stats.cavas++;
      }
    }
  }

  // 3c) Desenho de usinagem: um bloco por ferramenta, na ordem em que aparecem; dentro do bloco, o mais perto.
  if (camJobs.length) {
    const toolsInOrder = [...new Map(camJobs.map((j) => [j.res.tool!.id ?? String(j.res.tool!.number), j.res.tool!])).values()];
    for (const tl of toolsInOrder) {
      const key = tl.id ?? String(tl.number);
      const group = camJobs.filter((j) => (j.res.tool!.id ?? String(j.res.tool!.number)) === key);
      const full = (machine.tools ?? []).find((t) => (t.id ?? String(t.number)) === key) ?? (tl as GcodeTool);
      if (!full.rpm) {
        errors.push(`A ferramenta "${full.name}" (T${full.number}) está sem rotação (RPM) cadastrada.`);
        continue;
      }
      w.raw(`(#### Desenho ${full.name.replace(/[()]/g, ' ')} ####)`);
      useTool(full, true, false);
      const first = (j: (typeof group)[number]) => j.passes[0].paths[0][0];
      for (const j of orderItems(group, first, first, w.pos(), !!s.optimizeOrder)) {
        const feed = j.res.toolpath.feed ?? full.feed ?? 5000;
        const plunge = j.res.toolpath.plunge ?? full.plunge ?? s.cavaPlungeFeed;
        // Comentário sem parênteses dentro (o NcStudio fecha o comentário no primeiro ")").
        w.raw(`(${`${j.label} - ${CAM_TYPE_LABEL[j.res.toolpath.type]} ${j.res.toolpath.name}`.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim()})`);
        let up = true; // na altura segura
        for (const pass of j.passes) {
          for (const path of pass.paths) {
            // Fresa fina desce em rampa pelo próprio caminho; as outras mergulham, como no Aspire.
            const thin = isThin(full) && pathLength(path) > EPS;
            const closed = path.length > 2 && same(path[0], path[path.length - 1]);
            const entry = !thin ? null : closed ? makeLoop(path, s.rampLengthMm) : openRamp(path, s.rampLengthMm);
            const at = entry ? entry.start : path[0];
            if (up) {
              w.move(0, { x: at[0], y: at[1], z: s.safeZ });
              w.move(0, { z: zApproachAll });
            } else {
              // Dentro do mesmo percurso: sobe só até a aproximação para ir ao começo da próxima volta.
              w.move(0, { z: zApproachAll });
              w.move(0, { x: at[0], y: at[1] });
            }
            if (entry) rampDown(w, entry.start, entry.ramp, zApproachAll, pass.z, { ...s, rampFeed: plunge });
            else w.move(1, { z: pass.z }, plunge);
            for (const p of path.slice(1)) w.move(1, { x: p[0], y: p[1] }, feed);
            up = false;
          }
        }
        w.move(0, { z: s.safeZ });
        stats.cam++;
      }
    }
  }

  // 3d) Programas do Aspire: por ferramenta, na ordem em que aparecem; cada trecho igual ao do Aspire, só levado
  // para a posição da peça. A rotação (S) é a do Aspire; o cabeçalho da troca é o do Lacut.
  if (ncJobs.length) {
    const order = [...new Set(ncJobs.map((j) => `${j.tool.number}|${j.rpm}`))];
    for (const key of order) {
      const group = ncJobs.filter((j) => `${j.tool.number}|${j.rpm}` === key);
      const tl = { ...group[0].tool, rpm: group[0].rpm };
      if (!tl.rpm) {
        errors.push(`T${tl.number}: sem rotação.`);
        continue;
      }
      w.raw(`(#### Aspire ${tl.name.replace(/[()]/g, ' ')} ####)`);
      useTool(tl, true, false);
      for (const j of group) {
        w.raw(`(${j.label.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim()} - Aspire)`);
        w.move(0, { z: s.safeZ });
        let zNow = s.safeZ;
        for (const m of j.moves) {
          if (!Number.isFinite(m.z)) {
            // Depois da troca o arquivo ainda não disse o Z: anda na altura segura em que já está.
            w.move(0, { x: m.x, y: m.y });
            continue;
          }
          // Trava: rápido (G0) andando em X/Y com a ferramenta abaixo do topo da peça bateria na chapa.
          if (m.g === 0 && Math.min(zNow, m.z) < j.top + EPS && (fmt(m.x) !== w.x || fmt(m.y) !== w.y)) {
            errors.push(`${j.label}: programa do Aspire anda no rápido (G0) com a ferramenta abaixo do topo da peça (Z${fmt(Math.min(zNow, m.z))}); confira o arquivo no Aspire.`);
            break;
          }
          zNow = m.z;
          if (m.g === 0 || m.g === 1) {
            w.move(m.g, { x: m.x, y: m.y, z: m.z }, m.f);
            continue;
          }
          const parts = [`G${m.g}`, `X${fmt(m.x)}`, `Y${fmt(m.y)}`];
          if (w.z !== fmt(m.z)) parts.push(`Z${fmt(m.z)}`);
          parts.push(`I${fmt(m.i ?? 0)}`, `J${fmt(m.j ?? 0)}`);
          if (m.f !== undefined && w.f !== fmt(m.f)) {
            parts.push(`F${fmt(m.f)}`);
            w.f = fmt(m.f);
          }
          w.raw(parts.join(' '));
          w.x = fmt(m.x);
          w.y = fmt(m.y);
          w.z = fmt(m.z);
        }
        w.move(0, { z: s.safeZ });
        stats.aspire++;
      }
    }
  }

  if (router) {
    // 4) Peças pequenas: 1ª passada deixando pele, depois acabamento.
    const smalls = rects.filter((x) => x.small);
    if (smalls.length) {
      w.raw('(#### Corte Small P1 ####)');
      useTool(router, true);
      const loops = smalls.map((x) => makeLoop(x.path ?? sharpContour(x.x0, x.y0, x.x1, x.y1, r), s.rampLengthMm));
      for (const loop of orderItems(loops, (l) => l.start, (l) => l.path[0], w.pos(), !!s.optimizeOrder)) cutLoop(w, loop, zApproachAll, s.skinZ, s.smallSkinFeed, s);
    }
    const finishSmalls = () => {
      if (lineFinish.length) {
        w.raw('(#### Usinagem linha final ####)');
        useTool(router, true);
        runJobs(contourJobs(lineFinish, (c) => c.z, () => undefined), w, !!s.optimizeOrder);
      }
      if (!smalls.length) return;
      w.raw('(#### Corte Small ####)');
      useTool(router, true);
      const fin = smalls.map((x) => makeLoop(x.path ?? roundContour(x.x0, x.y0, x.x1, x.y1, r), s.rampLengthMm));
      for (const loop of orderItems(fin, (l) => l.start, (l) => l.path[0], w.pos(), !!s.optimizeOrder)) cutLoop(w, loop, zApproachAll, s.cutZ, s.smallCutFeed, s);
    };
    if (!skinAll) finishSmalls();
    // 5) Retalhos e sobras: no tamanho do plano (fresa por fora, como as peças), para sair da mesa prontos para
    //    guardar. Com leftoverCut, o resto da sobra também vira retângulos (sem L). Os que encostariam numa peça
    //    não são cortados.
    const offRects: Rect[] = [];
    const isSmall = (a: number, b: number) => (s.smallMaxSideMm > 0 && Math.min(a, b) < s.smallMaxSideMm) || (s.smallMaxAreaM2 > 0 && (a * b) / 1e6 < s.smallMaxAreaM2);
    const planOffs = sheet.offcuts ?? [];
    const extra = s.leftoverCut && sheet.lengthMm && sheet.widthMm
      ? splitLeftovers(
          [
            ...sheet.placements.map((pl) => ({ x: pl.xMm, y: pl.yMm, length: pl.rotated ? pl.pieceWidthMm : pl.pieceLengthMm, width: pl.rotated ? pl.pieceLengthMm : pl.pieceWidthMm })),
            ...planOffs,
          ],
          { length: sheet.lengthMm, width: sheet.widthMm, margin: sheet.marginMm, kerf: sheet.kerfMm },
          s.smallMaxSideMm, s.smallMaxSideMm,
        ).filter((o) => !isSmall(o.length, o.width))
      : [];
    for (const [i, o] of [...planOffs, ...extra].entries()) {
      const x0 = o.y, y0 = o.x, x1 = o.y + o.width, y1 = o.x + o.length;
      const plan = i < planOffs.length;
      if (!clearOfOthers(roundContour(x0, y0, x1, y1, r), r, -1)) {
        warnings.push(`${plan ? 'Retalho' : 'Sobra'} ${plan ? i + 1 : i + 1 - planOffs.length} (${Math.round(o.length)} x ${Math.round(o.width)} mm): não foi cortado, a fresa encostaria numa peça.`);
        continue;
      }
      offRects.push({ x0, y0, x1, y1, small: false, label: plan ? `retalho ${i + 1}` : 'sobra' });
      if (plan) stats.offcuts++; else stats.leftovers++;
    }

    // 6) Peças grandes (e retalhos/sobras).
    const bigs = rects.filter((x) => !x.small);
    const cutBigs = (title: string, z: number, last: boolean) => {
      if (!bigs.length && !offRects.length) return;
      w.raw(`(#### ${title} ####)`);
      useTool(router, true);
      // Peças a uma fresa de distância uma da outra: a linha entre elas é cortada uma vez só (corte único).
      // Os retalhos e sobras entram no mesmo desenho: a linha que separa a sobra da peça também é cortada uma vez.
      const plain = s.commonCut ? [...bigs.filter((x) => !x.path), ...offRects] : [];
      const { groups, segs } = commonGroups(plain.map((x) => ({ x0: x.x0 - r, y0: x.y0 - r, x1: x.x1 + r, y1: x.y1 + r })));
      const shared = groups.filter((g) => g.length > 1);
      const inShared = new Set(shared.flat().map((i) => plain[i]));
      const own = [...bigs, ...offRects].filter((x) => !inShared.has(x));
      const loops = own.map((x) => makeLoop(x.path ?? (offRects.includes(x) ? roundContour(x.x0, x.y0, x.x1, x.y1, r) : sharpContour(x.x0, x.y0, x.x1, x.y1, r)), s.rampLengthMm));
      const jobs: Job[] = loops.map((loop) => [{ start: loop.start, end: loop.path[0], run: () => cutLoop(w, loop, zApproachAll, z, s.cutFeed, s) }]);
      for (const g of shared) {
        const mine = new Set(g);
        const gsegs = segs.filter((sg) => [...sg.rects].some((i) => mine.has(i)));
        if (last) stats.commonLines++; // grupos de peças com corte único
        if (last) stats.commonPieces += g.filter((i) => !offRects.includes(plain[i])).length;
        for (const path of coverPaths(gsegs, w.pos())) {
          // Pedacinho menor que 1 mm: as linhas que chegam nas duas pontas já tiram esse material.
          if (pathLength(path) < 1) continue;
          const closed = path.length > 2 && same(path[0], path[path.length - 1]);
          if (closed) {
            const loop = makeLoop(path, s.rampLengthMm);
            jobs.push([{ start: loop.start, end: loop.path[0], run: () => cutLoop(w, loop, zApproachAll, z, s.cutFeed, s) }]);
          } else {
            jobs.push([path, [...path].reverse()].map((pp) => ({
              start: openRamp(pp, s.rampLengthMm).start, end: pp[pp.length - 1],
              run: () => cutOpen(w, pp, zApproachAll, z, s.cutFeed, s),
            })));
          }
        }
      }
      runJobs(jobs, w, !!s.optimizeOrder);
    };
    // Pequenas e grandes até a pele, depois o fundo: os pedaços de sobra só se soltam com a fresa já sem carga.
    if (skinAll) {
      cutBigs('Corte P1', s.skinZ, false);
      finishSmalls();
    }
    cutBigs('Corte', s.cutZ, true);
  }

  w.raw(`G0 X${s.parkX.toFixed(1)} Y${s.parkY.toFixed(1)}`);
  w.raw('M5');
  w.raw('M30');
  w.raw('%');

  // Conferência final: nada fora da mesa e nenhum Z abaixo do permitido.
  const lowest = Math.min(s.cutZ, s.minZ);
  for (const line of w.lines) {
    const get = (a: string) => {
      const mm = new RegExp(`${a}(-?[0-9.]+)`).exec(line);
      return mm ? Number(mm[1]) : undefined;
    };
    if (!/^G[01] /.test(line)) continue;
    const X = get('X'), Y = get('Y'), Z = get('Z');
    if (X !== undefined && (X < -EPS || X > machine.axisXMm + EPS)) errors.push(`Linha "${line}" sai da mesa em X (0 a ${machine.axisXMm}).`);
    if (Y !== undefined && (Y < -EPS || Y > machine.axisYMm + EPS)) errors.push(`Linha "${line}" sai da mesa em Y (0 a ${machine.axisYMm}).`);
    if (Z !== undefined && Z < lowest - EPS) errors.push(`Linha "${line}" desce abaixo de Z${fmt(lowest)}.`);
  }
  errors.push(...steepEntries(w.lines, sheetT));
  return { lines: w.lines, errors: [...new Set(errors)].slice(0, 50), warnings, stats };
}

/**
 * Trava final, lendo o arquivo pronto: nos blocos de corte de peça e de contorno a fresa só pode descer em rampa, e
 * nenhum movimento rápido anda em X/Y abaixo do topo da peça.
 */
export function steepEntries(lines: string[], topMm: number): string[] {
  const { moves, summary } = simulateGcode(lines);
  const out: string[] = [];
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const walks = Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]) > 1e-3;
    if (m.f === null) {
      if (i > 0 && walks && Math.min(m.a[2], m.b[2]) < topMm - EPS) out.push(`Linha ${m.line}: movimento rápido (G0) com a ferramenta abaixo do topo da chapa.`);
      continue;
    }
    if (m.k !== 'entry' || !/^(Corte|Usinagem linha)/.test(summary.blocks[m.blk]?.name ?? '')) continue;
    let xy = 0;
    let j = i;
    for (; j < moves.length && moves[j].k === 'entry'; j++) xy += Math.hypot(moves[j].b[0] - moves[j].a[0], moves[j].b[1] - moves[j].a[1]);
    const down = m.a[2] - moves[j - 1].b[2];
    if (xy < 2 * down) out.push(`Linha ${m.line}: a fresa desceria ${diamLabel(down)} mm quase reta (rampa de ${diamLabel(xy)} mm); ela quebraria.`);
    i = j - 1;
  }
  return out;
}

/** Nome do arquivo no padrão do Lacut ("0001_POENTE 15MM.nc"), com o lote na frente para não misturar lotes. */
export function gcodeFileName(lotCode: string, sheetIndex: number, materialName: string) {
  const clean = (v: string) => v.replace(/[\\/:*?"<>|]+/g, '-').trim();
  return `L${clean(lotCode)}_${String(sheetIndex).padStart(4, '0')}_${clean(materialName).toUpperCase()}.nc`;
}

/** Faces A e B com usinagem: a face B fica para "Usinar do outro lado". */
export function needsOtherSide(machining: unknown): boolean {
  const m = machining && typeof machining === 'object' ? (machining as Record<string, unknown>) : {};
  const n = (f: string) => (Array.isArray(m[f]) ? (m[f] as unknown[]).length : 0);
  return n('A') > 0 && n('B') > 0;
}

export interface Stop { x0: number; y0: number; x1: number; y1: number; side: 'esquerda' | 'direita' | 'baixo' | 'cima' }

/**
 * Usinar do outro lado: a peça já cortada vai virada pelo comprimento (face B para cima) com o canto no zero da
 * máquina (ou no canto configurado). Só a usinagem da face, sem contorno. Junto, os batentes (gabaritos) que
 * seguram a peça: blocos de `stopLenMm` (50 ou 70 mm, o que os meninos do corte tiverem) × 20 mm por fora das
 * bordas, longe de onde a fresa ou a broca passa.
 */
export function generateOtherSideGcode(
  piece: { label: string; lengthMm: number; widthMm: number; thicknessMm: number; machining: unknown },
  face: 'A' | 'B',
  machine: GcodeMachine,
  s: GcodeSettings = LACUT_DEFAULTS,
  stopLenMm = 70,
) {
  const kerf = Math.max(machine.router?.diameterMm ?? 6, 6);
  const result = generateSheetGcode(
    {
      marginMm: kerf,
      kerfMm: kerf,
      placements: [{
        label: piece.label, pieceLengthMm: piece.lengthMm, pieceWidthMm: piece.widthMm, thicknessMm: piece.thicknessMm,
        machining: piece.machining, xMm: s.secondSideY0, yMm: s.secondSideX0, rotated: false, face, outline: false,
      }],
    },
    machine,
    s,
  );
  const box = { x0: s.secondSideX0, y0: s.secondSideY0, x1: s.secondSideX0 + piece.widthMm, y1: s.secondSideY0 + piece.lengthMm };
  // Pontos onde a ferramenta trabalha dentro da madeira, com o raio da maior ferramenta.
  const tools = [machine.router, machine.contourTool, ...machine.drills].filter((t): t is GcodeTool => !!t);
  const rad = Math.max(3, ...tools.map((t) => t.diameterMm / 2)) + 3;
  const work: Pt[] = [];
  let x = 0, y = 0, z = s.safeZ;
  for (const line of result.lines) {
    if (!/^G[01] /.test(line)) continue;
    const get = (a: string, old: number) => {
      const m = new RegExp(`${a}(-?[0-9.]+)`).exec(line);
      return m ? Number(m[1]) : old;
    };
    const nx = get('X', x), ny = get('Y', y), nz = get('Z', z);
    if (line.startsWith('G1') && Math.min(z, nz) < piece.thicknessMm) {
      const n = Math.max(1, Math.ceil(Math.hypot(nx - x, ny - y) / 5));
      for (let k = 0; k <= n; k++) work.push([x + ((nx - x) * k) / n, y + ((ny - y) * k) / n]);
    }
    x = nx; y = ny; z = nz;
  }
  const free = (r: { x0: number; y0: number; x1: number; y1: number }) =>
    work.every(([px, py]) => Math.hypot(Math.max(r.x0 - px, 0, px - r.x1), Math.max(r.y0 - py, 0, py - r.y1)) >= rad);
  const stops: Stop[] = [];
  const T = 20;
  const sides: { side: Stop['side']; along: 'x' | 'y'; a0: number; a1: number; make: (c: number, len: number) => Stop }[] = [
    { side: 'esquerda', along: 'y', a0: box.y0, a1: box.y1, make: (c, l) => ({ side: 'esquerda', x0: box.x0 - T, x1: box.x0, y0: c - l / 2, y1: c + l / 2 }) },
    { side: 'baixo', along: 'x', a0: box.x0, a1: box.x1, make: (c, l) => ({ side: 'baixo', y0: box.y0 - T, y1: box.y0, x0: c - l / 2, x1: c + l / 2 }) },
    { side: 'direita', along: 'y', a0: box.y0, a1: box.y1, make: (c, l) => ({ side: 'direita', x0: box.x1, x1: box.x1 + T, y0: c - l / 2, y1: c + l / 2 }) },
    { side: 'cima', along: 'x', a0: box.x0, a1: box.x1, make: (c, l) => ({ side: 'cima', y0: box.y1, y1: box.y1 + T, x0: c - l / 2, x1: c + l / 2 }) },
  ];
  for (const sd of sides) {
    const E = sd.a1 - sd.a0;
    const len = stopLenMm;
    // Dois batentes por lado quando cabem com folga; senão um no meio (num lado curto ele pode passar da ponta).
    const want = E < 3 * len ? [0.5] : [0.2, 0.8];
    for (const f of want) {
      const target = sd.a0 + E * f;
      let placed: Stop | null = null;
      for (let d = 0; d <= E && !placed; d += 5) {
        for (const c of d === 0 ? [target] : [target - d, target + d]) {
          if (E >= len ? c - len / 2 < sd.a0 || c + len / 2 > sd.a1 : c !== target) continue;
          const st = sd.make(c, len);
          if (free(st) && !stops.some((o) => o.side === st.side && Math.abs((o.x0 + o.x1) / 2 - (st.x0 + st.x1) / 2) + Math.abs((o.y0 + o.y1) / 2 - (st.y0 + st.y1) / 2) < len)) {
            placed = st;
            break;
          }
        }
      }
      if (placed) stops.push(placed);
    }
  }
  for (const side of ['esquerda', 'baixo'] as const) {
    if (!stops.some((st) => st.side === side)) result.warnings.push(`Não coube batente do lado ${side} sem ficar no caminho da fresa; prenda a peça de outro jeito e confira no Simulate.`);
  }
  return { ...result, stops, piece: box, stopLenMm };
}
