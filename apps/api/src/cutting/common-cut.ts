/**
 * Corte único (linha comum), como o Lacut: quando duas peças ficam a exatamente uma fresa de distância, o
 * caminho do centro da fresa de uma coincide com o da outra. Em vez de passar duas vezes, a linha é cortada uma vez.
 *
 * Conferido no .nc do Lacut (DRA DALVA, 0005_BRANCO TX 15MM): o Lacut faz um caminho longo pela borda do grupo
 * de peças, passando por dentro quando pode, e depois as linhas que sobraram, cada uma com a rampa de 50 mm
 * voltando pelo próprio caminho (como o caminho aberto). Cada trecho é cortado uma vez só.
 *
 * Aqui: as arestas dos retângulos da fresa (peça + raio) viram um grafo; trechos repetidos contam uma vez.
 * O grafo é coberto com o menor número de caminhos (pares de pontos ímpares ligados por arestas falsas, circuito
 * de Euler, quebra nas falsas). Grupo com uma peça só continua com a volta normal (rampa no fim e repasse).
 */
import type { Pt } from './gcode';

export interface CutRect { x0: number; y0: number; x1: number; y1: number }

const Q = 100; // chave com 0,01 mm
const k = (v: number) => Math.round(v * Q);
const key = (p: Pt) => `${k(p[0])},${k(p[1])}`;

interface Seg { a: Pt; b: Pt; rects: Set<number> }

/** Trechos elementares (sem repetição) das arestas dos retângulos, quebrados em todos os cruzamentos. */
export function elementarySegments(rs: CutRect[]): Seg[] {
  type Iv = { c: number; a: number; b: number; r: number };
  const hor: Iv[] = [];
  const ver: Iv[] = [];
  rs.forEach((r, i) => {
    hor.push({ c: r.y0, a: r.x0, b: r.x1, r: i }, { c: r.y1, a: r.x0, b: r.x1, r: i });
    ver.push({ c: r.x0, a: r.y0, b: r.y1, r: i }, { c: r.x1, a: r.y0, b: r.y1, r: i });
  });
  const out: Seg[] = [];
  const build = (mine: Iv[], other: Iv[], mk: (c: number, t: number) => Pt) => {
    const lines = new Map<number, Iv[]>();
    for (const iv of mine) lines.set(k(iv.c), [...(lines.get(k(iv.c)) ?? []), iv]);
    for (const [ck, ivs] of lines) {
      const c = ivs[0].c;
      const cuts = new Set<number>();
      for (const iv of ivs) cuts.add(k(iv.a)).add(k(iv.b));
      // cruzamentos com as arestas do outro sentido (para o grafo ter o nó no T)
      for (const o of other) if (k(o.a) <= ck && ck <= k(o.b)) cuts.add(k(o.c));
      const ts = [...cuts].sort((x, y) => x - y);
      for (let i = 1; i < ts.length; i++) {
        const t0 = ts[i - 1], t1 = ts[i];
        const by = ivs.filter((iv) => k(iv.a) <= t0 && t1 <= k(iv.b));
        if (!by.length) continue;
        out.push({ a: mk(c, t0 / Q), b: mk(c, t1 / Q), rects: new Set(by.map((iv) => iv.r)) });
      }
    }
  };
  build(hor, ver, (c, t) => [t, c]);
  build(ver, hor, (c, t) => [c, t]);
  return out;
}

/** Grupos de retângulos ligados por algum trecho comum. */
export function commonGroups(rs: CutRect[]): { groups: number[][]; segs: Seg[] } {
  const segs = elementarySegments(rs);
  const parent = rs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const s of segs) {
    const [first, ...rest] = [...s.rects];
    for (const o of rest) parent[find(o)] = find(first);
  }
  const g = new Map<number, number[]>();
  rs.forEach((_, i) => g.set(find(i), [...(g.get(find(i)) ?? []), i]));
  return { groups: [...g.values()], segs };
}

/**
 * Caminhos que cobrem cada trecho uma vez. Começa num ponto ímpar (onde a linha termina) mais perto de "from".
 * Devolve listas de pontos; o caminho fechado começa e termina no mesmo ponto.
 */
export function coverPaths(segs: Seg[], from: Pt): Pt[][] {
  const pts = new Map<string, Pt>();
  const adj = new Map<string, { to: string; id: number }[]>();
  let n = 0;
  const add = (a: Pt, b: Pt) => {
    const ka = key(a), kb = key(b);
    pts.set(ka, a);
    pts.set(kb, b);
    const id = n++;
    adj.set(ka, [...(adj.get(ka) ?? []), { to: kb, id }]);
    adj.set(kb, [...(adj.get(kb) ?? []), { to: ka, id }]);
    return id;
  };
  for (const s of segs) add(s.a, s.b);
  const real = n;
  // Liga os pontos ímpares dois a dois (o mais perto) com arestas falsas: vira circuito de Euler.
  const odd = [...adj.keys()].filter((p) => adj.get(p)!.length % 2 === 1);
  const d = (a: string, b: string) => Math.hypot(pts.get(a)![0] - pts.get(b)![0], pts.get(a)![1] - pts.get(b)![1]);
  // começa pelo ímpar mais perto de "from"
  odd.sort((a, b) => Math.hypot(pts.get(a)![0] - from[0], pts.get(a)![1] - from[1]) - Math.hypot(pts.get(b)![0] - from[0], pts.get(b)![1] - from[1]));
  const startKey = odd[0] ?? [...adj.keys()].sort((a, b) => Math.hypot(pts.get(a)![0] - from[0], pts.get(a)![1] - from[1]) - Math.hypot(pts.get(b)![0] - from[0], pts.get(b)![1] - from[1]))[0];
  const left = odd.slice(1);
  // o primeiro ímpar fica como começo/fim do circuito: os outros se ligam em pares
  const pairs: [string, string][] = [];
  let lastFree: string | null = null;
  while (left.length) {
    const a = left.shift()!;
    if (!left.length) { lastFree = a; break; }
    let bi = 0;
    left.forEach((b, i) => { if (d(a, b) < d(a, left[bi])) bi = i; });
    pairs.push([a, left.splice(bi, 1)[0]]);
  }
  for (const [a, b] of pairs) add(pts.get(a)!, pts.get(b)!);
  // Hierholzer a partir do começo (se havia ímpares, o circuito vira um caminho de startKey até lastFree)
  const used = new Array<boolean>(n).fill(false);
  const ptr = new Map<string, number>();
  const stack: { v: string; via: number }[] = [{ v: startKey, via: -1 }];
  const circuit: { v: string; via: number }[] = [];
  while (stack.length) {
    const top = stack[stack.length - 1];
    const list = adj.get(top.v) ?? [];
    let i = ptr.get(top.v) ?? 0;
    while (i < list.length && used[list[i].id]) i++;
    ptr.set(top.v, i);
    if (i === list.length) circuit.push(stack.pop()!);
    else {
      used[list[i].id] = true;
      stack.push({ v: list[i].to, via: list[i].id });
    }
  }
  circuit.reverse(); // do começo ao fim
  // Quebra nas arestas falsas
  const paths: Pt[][] = [];
  let cur: Pt[] = [pts.get(circuit[0].v)!];
  for (let i = 1; i < circuit.length; i++) {
    const { v, via } = circuit[i];
    if (via >= real) {
      if (cur.length > 1) paths.push(cur);
      cur = [pts.get(v)!];
    } else cur.push(pts.get(v)!);
  }
  if (cur.length > 1) paths.push(cur);
  void lastFree;
  // Tira pontos no meio de retas (mesma direção) para o G-code ficar limpo.
  return paths.map((p) => p.filter((q, i) => {
    if (i === 0 || i === p.length - 1) return true;
    const a = p[i - 1], b = p[i + 1];
    return !((k(a[0]) === k(q[0]) && k(q[0]) === k(b[0])) || (k(a[1]) === k(q[1]) && k(q[1]) === k(b[1])));
  }));
}
