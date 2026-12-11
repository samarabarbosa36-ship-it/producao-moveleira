/**
 * Desenho de usinagem na peça, no jeito do Aspire (pedido do Michael 11/12): vetores desenhados na face de cima
 * (retângulo, círculo, linha/polilinha) e percursos com a ferramenta escolhida: Perfil, Bolso, Furação e Chanfro V.
 *
 * Sistema da peça como no Aspire e na cava: porta em pé vista de cima, X = largura (lx), Y = comprimento (ly),
 * origem no canto de baixo à esquerda. Medidas em mm. Z0 = mesa (topo da peça = espessura).
 * Guardado em machining.cam da peça. Modelos (CamTemplate) guardam o mesmo formato com a âncora.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ClipperLib = require('clipper-lib');

export type Pt = [number, number];

export type CamVector =
  | { id: string; kind: 'rect'; x: number; y: number; w: number; h: number; r?: number }
  | { id: string; kind: 'circle'; cx: number; cy: number; d: number }
  | { id: string; kind: 'line'; pts: Pt[]; closed?: boolean };

export type CamToolpathType = 'perfil' | 'bolso' | 'furo' | 'chanfro';
export const CAM_TYPES: CamToolpathType[] = ['perfil', 'bolso', 'furo', 'chanfro'];
export const CAM_TYPE_LABEL: Record<CamToolpathType, string> = { perfil: 'Perfil', bolso: 'Bolso', furo: 'Furação', chanfro: 'Chanfro V' };

export interface CamToolpath {
  id: string;
  name: string;
  type: CamToolpathType;
  vectors: string[]; // ids dos vetores
  tool: string; // id da ferramenta no cadastro (Máquina e ferramentas)
  depth: number; // profundidade a partir do topo (mm); >= espessura = passante
  passes?: number; // passadas até a profundidade (padrão 1)
  side?: 'fora' | 'dentro' | 'sobre'; // perfil (padrão fora)
  stepover?: number; // bolso: passo em % do diâmetro (padrão 40)
  feed?: number; // avanço (mm/min); vazio = o do cadastro da ferramenta
  plunge?: number; // mergulho (mm/min); vazio = o do cadastro da ferramenta
}

export interface CamDesign {
  vectors: CamVector[];
  toolpaths: CamToolpath[];
}

export interface CamTool {
  id?: string;
  number: number;
  name: string;
  diameterMm: number;
  shape?: string | null;
}

export interface CamPass {
  z: number;
  paths: { pts: Pt[]; closed: boolean }[];
}

export interface CamResult {
  toolpath: CamToolpath;
  tool: CamTool | null;
  passes: CamPass[]; // da mais rasa para a mais funda
  warnings: string[];
}

const SCALE = 1000;
const ARC_TOL = 0.02; // erro máximo de corda (mm) ao transformar arco em segmentos

const segs = (r: number, sweep: number) => Math.max(4, Math.ceil(sweep / (2 * Math.acos(Math.max(-1, 1 - ARC_TOL / Math.max(r, ARC_TOL))))));

/** Contorno do vetor como polilinha (fechado: último ponto = primeiro). */
export function vectorPath(v: CamVector): { pts: Pt[]; closed: boolean } {
  if (v.kind === 'circle') {
    const r = v.d / 2;
    const n = segs(r, 2 * Math.PI);
    const pts: Pt[] = [];
    // Começa em cima (12 h) e anda no sentido horário, como o Aspire faz no perfil por fora.
    for (let i = 0; i <= n; i++) {
      const a = Math.PI / 2 - (2 * Math.PI * i) / n;
      pts.push([v.cx + r * Math.cos(a), v.cy + r * Math.sin(a)]);
    }
    pts[n] = pts[0];
    return { pts, closed: true };
  }
  if (v.kind === 'rect') {
    const x0 = Math.min(v.x, v.x + v.w), x1 = Math.max(v.x, v.x + v.w);
    const y0 = Math.min(v.y, v.y + v.h), y1 = Math.max(v.y, v.y + v.h);
    const r = Math.max(0, Math.min(v.r ?? 0, (x1 - x0) / 2, (y1 - y0) / 2));
    if (r <= 0) return { pts: [[x0, y0], [x0, y1], [x1, y1], [x1, y0], [x0, y0]], closed: true };
    // Quatro cantos no sentido horário: esquerda-cima → direita-cima → direita-baixo → esquerda-baixo.
    const out: Pt[] = [];
    const corner = (cx: number, cy: number, from: number) => {
      const n = segs(r, Math.PI / 2);
      for (let i = 0; i <= n; i++) {
        const a = from - (Math.PI / 2) * (i / n);
        out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
    };
    corner(x0 + r, y1 - r, Math.PI); // esquerda-cima: de 180° a 90°
    corner(x1 - r, y1 - r, Math.PI / 2); // direita-cima: de 90° a 0°
    corner(x1 - r, y0 + r, 0); // direita-baixo: de 0° a -90°
    corner(x0 + r, y0 + r, -Math.PI / 2); // esquerda-baixo: de -90° a -180°
    out.push(out[0]);
    return { pts: out, closed: true };
  }
  const pts = v.pts.map((p) => [p[0], p[1]] as Pt);
  const closed = !!v.closed && pts.length >= 3;
  if (closed && (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1])) pts.push(pts[0]);
  return { pts, closed };
}

const toC = (pts: Pt[]) => pts.slice(0, pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1] ? -1 : undefined).map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
const fromC = (p: { X: number; Y: number }[]): Pt[] => {
  const pts = p.map((q) => [q.X / SCALE, q.Y / SCALE] as Pt);
  if (pts.length) pts.push(pts[0]);
  return pts;
};

/** Junta as áreas fechadas (par/ímpar: vetor dentro de vetor vira ilha, como no Aspire). */
function region(closed: Pt[][]) {
  const c = new ClipperLib.Clipper();
  c.AddPaths(closed.map(toC), ClipperLib.PolyType.ptSubject, true);
  const out = new ClipperLib.Paths();
  c.Execute(ClipperLib.ClipType.ctUnion, out, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftEvenOdd);
  return out as { X: number; Y: number }[][];
}

function offset(paths: { X: number; Y: number }[][], delta: number) {
  const co = new ClipperLib.ClipperOffset(2, ARC_TOL * SCALE);
  co.AddPaths(paths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const out = new ClipperLib.Paths();
  co.Execute(out, delta * SCALE);
  return out as { X: number; Y: number }[][];
}

/** Sentido da volta. Spindle M3 (horário): por fora horário e por dentro anti-horário = corte concordante,
 * igual ao corte das peças do Lacut (por fora, horário). */
function clockwise(pts: Pt[]): Pt[] {
  let a = 0;
  for (let i = 1; i < pts.length; i++) a += (pts[i][0] - pts[i - 1][0]) * (pts[i][1] + pts[i - 1][1]);
  return a > 0 ? pts : [...pts].reverse();
}

/** Profundidades de cada passada (Z absoluto, Z0 = mesa). Passante desce a cutZ (Lacut: -0,2). */
export function passZs(depth: number, passes: number, T: number, cutZ: number): number[] {
  const n = Math.max(1, Math.min(20, Math.round(passes || 1)));
  const bottom = depth >= T - 1e-9 ? cutZ : T - depth;
  const total = T - bottom;
  return Array.from({ length: n }, (_, i) => Math.round((T - (total * (i + 1)) / n) * 1000) / 1000);
}

/** Caminhos de um percurso, no sistema da peça. */
export function camToolpath(design: CamDesign, tp: CamToolpath, tools: CamTool[], T: number, cutZ = -0.2): CamResult {
  const warnings: string[] = [];
  const tool = tools.find((t) => t.id === tp.tool) ?? null;
  const res: CamResult = { toolpath: tp, tool, passes: [], warnings };
  if (!tool) {
    warnings.push(`${tp.name}: escolha a ferramenta.`);
    return res;
  }
  if (!(tp.depth > 0)) {
    warnings.push(`${tp.name}: sem profundidade.`);
    return res;
  }
  const vecs = tp.vectors.map((id) => design.vectors.find((v) => v.id === id)).filter((v): v is CamVector => !!v);
  if (!vecs.length) {
    warnings.push(`${tp.name}: nenhum vetor selecionado.`);
    return res;
  }
  const r = tool.diameterMm / 2;
  let paths: { pts: Pt[]; closed: boolean }[] = [];

  if (tp.type === 'furo') {
    const circles = vecs.filter((v): v is Extract<CamVector, { kind: 'circle' }> => v.kind === 'circle');
    if (circles.length < vecs.length) warnings.push(`${tp.name}: furação só usa círculos (o centro); ${vecs.length - circles.length} vetor(es) ignorado(s).`);
    for (const c of circles) {
      if (Math.abs(c.d - tool.diameterMm) > 0.05) warnings.push(`${tp.name}: círculo de Ø ${c.d} mm furado com a ferramenta de Ø ${tool.diameterMm} mm.`);
      paths.push({ pts: [[c.cx, c.cy]], closed: false });
    }
  } else if (tp.type === 'perfil' && (tp.side ?? 'fora') !== 'sobre') {
    const closed = vecs.map(vectorPath).filter((p) => p.closed).map((p) => p.pts);
    const open = vecs.map(vectorPath).filter((p) => !p.closed);
    if (open.length) {
      warnings.push(`${tp.name}: ${open.length} linha(s) aberta(s) cortada(s) sobre a linha (perfil por fora/dentro só em vetor fechado).`);
      paths.push(...open);
    }
    if (closed.length) {
      const reg = region(closed);
      const off = offset(reg, tp.side === 'dentro' ? -r : r);
      const hint = 'Para a ferramenta andar em cima do vetor (como a cava com a T5 no Aspire), use lado "sobre a linha".';
      if (!off.length) warnings.push(`${tp.name}: o vetor é estreito demais para a ferramenta de Ø ${tool.diameterMm} mm andar por dentro; nada foi cortado. ${hint}`);
      else if (tp.side === 'dentro' && !offset(reg, -(r + 1)).length) warnings.push(`${tp.name}: a ferramenta de Ø ${tool.diameterMm} mm quase não cabe por dentro do vetor; ela só vai e volta no meio. ${hint}`);
      paths.push(...off.map((p) => {
        const cw = clockwise(fromC(p));
        return { pts: tp.side === 'dentro' ? [...cw].reverse() : cw, closed: true };
      }));
    }
  } else if (tp.type === 'bolso') {
    const closed = vecs.map(vectorPath).filter((p) => p.closed).map((p) => p.pts);
    if (closed.length < vecs.length) warnings.push(`${tp.name}: bolso só em vetor fechado; ${vecs.length - closed.length} vetor(es) ignorado(s).`);
    if (closed.length) {
      const reg = region(closed);
      const step = Math.max(0.05, Math.min(0.9, (tp.stepover ?? 40) / 100)) * tool.diameterMm;
      const rings: Pt[][] = [];
      for (let k = 0; k < 2000; k++) {
        const off = offset(reg, -(r + k * step));
        if (!off.length) break;
        rings.push(...off.map((p) => [...clockwise(fromC(p))].reverse()));
      }
      if (!rings.length) warnings.push(`${tp.name}: o vetor é menor que a ferramenta; o bolso não cabe.`);
      // De dentro para fora: o miolo sai primeiro e a última volta faz o acabamento da parede.
      paths.push(...rings.reverse().map((pts) => ({ pts, closed: true })));
    }
  } else {
    // Perfil sobre a linha e Chanfro V: a ferramenta anda em cima do vetor.
    paths = vecs.map(vectorPath);
    if (tp.type === 'chanfro' && tool.shape !== 'V_BIT' && tool.shape !== 'CHANFRO') warnings.push(`${tp.name}: chanfro com "${tool.name}", que não está cadastrada como V-Bit/Chanfro.`);
  }
  const zs = tp.type === 'furo' ? [passZs(tp.depth, 1, T, cutZ)[0]] : passZs(tp.depth, tp.passes ?? 1, T, cutZ);
  res.passes = zs.map((z) => ({ z, paths }));
  return res;
}

/** Todos os percursos da peça, na ordem da lista (como no Aspire). */
export function camResults(design: CamDesign | null | undefined, tools: CamTool[], T: number, cutZ = -0.2): CamResult[] {
  if (!design || !Array.isArray(design.toolpaths)) return [];
  return design.toolpaths.map((tp) => camToolpath(design, tp, tools, T, cutZ));
}

export function camOf(machining: unknown): CamDesign | null {
  const m = machining && typeof machining === 'object' ? (machining as Record<string, unknown>) : {};
  const c = m.cam as CamDesign | undefined;
  return c && Array.isArray(c.vectors) && Array.isArray(c.toolpaths) && (c.vectors.length || c.toolpaths.length) ? c : null;
}

// ---------- Modelos ----------

export type AnchorX = 'esquerda' | 'direita' | 'centro' | 'esticar';
export type AnchorY = 'baixo' | 'cima' | 'centro' | 'esticar';

/**
 * Leva um desenho feito numa peça de refW × refL para outra de W × L. A âncora diz de onde as medidas valem:
 * esquerda/baixo = distância do canto de baixo/esquerda fica igual; direita/cima = do outro lado; centro = do meio;
 * esticar = cada ponto fica à mesma distância da borda mais perto (a cava de ponta a ponta acompanha a porta).
 * Espelhar troca esquerda e direita (porta do outro lado).
 */
export function fitDesign(d: CamDesign, refW: number, refL: number, W: number, L: number, ax: AnchorX, ay: AnchorY, mirror = false): CamDesign {
  // Âncora esquerda/direita é do lado do desenho original; espelhado, a medida passa a valer do outro lado.
  const fxA = (x: number) => {
    const m = mirror ? refW - x : x;
    if (ax === 'centro') return m + (W - refW) / 2;
    if (ax === 'esticar') return m <= refW / 2 ? m : W - (refW - m);
    const fromLeft = (ax === 'esquerda') !== mirror;
    return fromLeft ? m : W - (refW - m);
  };
  const fy = (y: number) => {
    if (ay === 'baixo') return y;
    if (ay === 'cima') return L - (refL - y);
    if (ay === 'centro') return y + (L - refL) / 2;
    return y <= refL / 2 ? y : L - (refL - y);
  };
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const vectors = d.vectors.map((v): CamVector => {
    if (v.kind === 'circle') return { ...v, cx: r3(fxA(v.cx)), cy: r3(fy(v.cy)) };
    if (v.kind === 'rect') {
      const xa = fxA(v.x), xb = fxA(v.x + v.w), ya = fy(v.y), yb = fy(v.y + v.h);
      return { ...v, x: r3(Math.min(xa, xb)), y: r3(Math.min(ya, yb)), w: r3(Math.abs(xb - xa)), h: r3(Math.abs(yb - ya)) };
    }
    return { ...v, pts: v.pts.map(([x, y]) => [r3(fxA(x)), r3(fy(y))] as Pt) };
  });
  return { vectors, toolpaths: d.toolpaths.map((t) => ({ ...t, vectors: [...t.vectors] })) };
}

// ---------- Validação (o que vem da tela) ----------

const num = (v: unknown, what: string, min = -1e6, max = 1e6) => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${what}: número inválido.`);
  return Math.round(n * 1000) / 1000;
};
const optNum = (v: unknown, what: string, min: number, max: number) => (v === undefined || v === null || v === '' ? undefined : num(v, what, min, max));
const idOf = (v: unknown, what: string) => {
  if (typeof v !== 'string' || !/^[\w-]{1,60}$/.test(v)) throw new Error(`${what}: id inválido.`);
  return v;
};

/** Confere e limpa o desenho. Lança Error com a mensagem para o usuário. */
export function validateCam(src: any): CamDesign {
  if (!src || typeof src !== 'object') throw new Error('Desenho inválido.');
  const vin = Array.isArray(src.vectors) ? src.vectors : [];
  const tin = Array.isArray(src.toolpaths) ? src.toolpaths : [];
  if (vin.length > 300) throw new Error('Vetores demais no desenho (máximo 300).');
  if (tin.length > 50) throw new Error('Percursos demais (máximo 50).');
  const vectors: CamVector[] = vin.map((v: any, i: number): CamVector => {
    const w = `Vetor ${i + 1}`;
    const id = idOf(v?.id, w);
    if (v.kind === 'rect') {
      const out: CamVector = { id, kind: 'rect', x: num(v.x, w), y: num(v.y, w), w: num(v.w, w, 0.01), h: num(v.h, w, 0.01) };
      const r = optNum(v.r, w, 0, 1e5);
      return r ? { ...out, r } : out;
    }
    if (v.kind === 'circle') return { id, kind: 'circle', cx: num(v.cx, w), cy: num(v.cy, w), d: num(v.d, w, 0.01) };
    if (v.kind === 'line') {
      const pts = Array.isArray(v.pts) ? v.pts : [];
      if (pts.length < 2 || pts.length > 500) throw new Error(`${w}: a linha precisa de 2 a 500 pontos.`);
      return { id, kind: 'line', pts: pts.map((p: any) => [num(p?.[0], w), num(p?.[1], w)] as Pt), ...(v.closed ? { closed: true } : {}) };
    }
    throw new Error(`${w}: tipo inválido.`);
  });
  const ids = new Set(vectors.map((v) => v.id));
  if (ids.size !== vectors.length) throw new Error('Dois vetores com o mesmo id.');
  const toolpaths: CamToolpath[] = tin.map((t: any, i: number): CamToolpath => {
    const w = `Percurso ${i + 1}`;
    if (!CAM_TYPES.includes(t?.type)) throw new Error(`${w}: tipo inválido.`);
    const name = String(t.name ?? '').trim().slice(0, 60) || `${CAM_TYPE_LABEL[t.type as CamToolpathType]} ${i + 1}`;
    const vecs = (Array.isArray(t.vectors) ? t.vectors : []).filter((id: unknown) => typeof id === 'string' && ids.has(id));
    const out: CamToolpath = {
      id: idOf(t.id, w),
      name,
      type: t.type,
      vectors: vecs,
      tool: typeof t.tool === 'string' ? t.tool.slice(0, 60) : '',
      depth: num(t.depth, `${w} (profundidade)`, 0, 200),
    };
    const passes = optNum(t.passes, `${w} (passadas)`, 1, 20);
    if (passes) out.passes = Math.round(passes);
    if (t.type === 'perfil') out.side = t.side === 'dentro' || t.side === 'sobre' ? t.side : 'fora';
    const stepover = optNum(t.stepover, `${w} (passo)`, 5, 90);
    if (t.type === 'bolso' && stepover) out.stepover = stepover;
    const feed = optNum(t.feed, `${w} (avanço)`, 100, 60000);
    if (feed) out.feed = feed;
    const plunge = optNum(t.plunge, `${w} (mergulho)`, 100, 30000);
    if (plunge) out.plunge = plunge;
    return out;
  });
  return { vectors, toolpaths };
}
