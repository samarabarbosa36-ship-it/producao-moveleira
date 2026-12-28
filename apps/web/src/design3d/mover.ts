import { antesDoCanto, cruza, encaixa, mesmaAltura, type Modulo3D, paredes, pegada, type Ponto, type Projeto3D, quadroDe, type Sala, sobras, SOLTO } from '../../../api/src/design3d/engine';

/** Contas da ferramenta Mover (sem desenho): onde os módulos podem parar, encostados na parede ou soltos no ambiente (ilha). */
export type Lugar = Pick<Modulo3D, 'parede' | 's' | 'x' | 'y' | 'r'>;
const r1 = (v: number) => Math.round(v * 10) / 10;
const LONGE = 400; // a mais de 40 cm da parede, solta dela

/** Os módulos cabem nestes lugares, sem passar da parede nem bater em ninguém? */
export function cabem(ms: Modulo3D[], d: Projeto3D, fixos = d.mods.filter((o) => !ms.some((m) => m.id === o.id))): boolean {
  const ws = paredes(d.sala), eu = ms.map((m) => {
    const w = ws.find((x) => x.i === m.parede);
    return m.parede === SOLTO || (w && m.s - (m.canto === 'L' ? 0 : sobras(m).e) >= -0.5 && m.s + m.l + sobras(m).d <= w.comp + 0.5) ? pegada(m, d.sala) : null;
  });
  if (eu.some((p) => !p)) return false;
  const outros = fixos.map((o) => ({ o, p: pegada(o, d.sala) }));
  return eu.every((a, i) => outros.every(({ o, p }) => !p || !mesmaAltura(o, ms[i]) || !cruza(a!, p)) && eu.every((b, j) => j <= i || !mesmaAltura(ms[i], ms[j]) || !cruza(a!, b!)));
}
/** Leva os módulos numa direção da planta (mm): quem está na parede anda nela, quem está solto anda livre. */
export const levar = (ms: Modulo3D[], v: Ponto, s: Sala) => ms.map((m) => {
  if (m.parede === SOLTO) return { ...m, x: r1((m.x ?? 0) + v.x), y: r1((m.y ?? 0) + v.y) };
  const q = quadroDe(m, s);
  return q ? { ...m, s: r1(m.s + v.x * q.dir.x + v.y * q.dir.y) } : m;
});

/** Vários da mesma parede (ou todos soltos) andando juntos: gruda no vizinho ou no canto quando chega perto. Dá quanto andar; null = não cabe. */
export function encaixaJuntos(ms: Modulo3D[], v: Ponto, d: Projeto3D, fixos?: Modulo3D[]): Ponto | null {
  const parados = fixos ?? d.mods.filter((o) => !ms.some((m) => m.id === o.id)), eixo = ms[0] && quadroDe(ms[0], d.sala);
  if (!eixo) return null;
  if (ms[0].parede === SOLTO) return grudaSolto(ms, v, d, parados);
  const w = paredes(d.sala).find((x) => x.i === ms[0].parede)!, q = v.x * w.dir.x + v.y * w.dir.y, na = (u: number) => ({ x: w.dir.x * u, y: w.dir.y * u });
  const pontas = [0, w.comp];
  for (const o of parados) {
    const u = ms.some((m) => mesmaAltura(o, m)) && pegada(o, d.sala)?.map((p) => (p.x - w.a.x) * w.dir.x + (p.y - w.a.y) * w.dir.y);
    if (u) pontas.push(Math.min(...u), Math.max(...u));
  }
  const ok = (u: number) => cabem(levar(ms, na(u), d.sala), d, parados);
  const cand = ms.flatMap((m) => pontas.flatMap((u) => [r1(u - m.s + sobras(m).e), r1(u - m.s - m.l - sobras(m).d)])).filter(ok).sort((a, b) => Math.abs(a - q) - Math.abs(b - q));
  if (cand.length && Math.abs(cand[0] - q) < 60) return na(cand[0]);
  const solto = Math.round(q);
  return ok(solto) ? na(solto) : cand[0] != null ? na(cand[0]) : null;
}
/** Solto no ambiente: gruda nos lados dos vizinhos (encostado ou alinhado), nas duas direções do próprio módulo. */
function grudaSolto(ms: Modulo3D[], v: Ponto, d: Projeto3D, parados: Modulo3D[]): Ponto | null {
  const q = quadroDe(ms[0], d.sala)!, livre = { x: Math.round(v.x), y: Math.round(v.y) };
  const lados = (l: Modulo3D[], e: Ponto) => { const u = l.flatMap((m) => pegada(m, d.sala) ?? []).map((p) => p.x * e.x + p.y * e.y); return u.length ? [Math.min(...u), Math.max(...u)] : []; };
  const andei = levar(ms, livre, d.sala);
  const ajuste = [q.dir, q.dentro].map((e) => {
    const eu = lados(andei, e), c = parados.filter((o) => ms.some((m) => mesmaAltura(o, m))).flatMap((o) => lados([o], e)).flatMap((u) => eu.map((x) => u - x)).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
    return c != null && Math.abs(c) < 50 ? { x: e.x * c, y: e.y * c } : { x: 0, y: 0 };
  });
  const soma = (l: Ponto[]) => l.reduce((a, b) => ({ x: r1(a.x + b.x), y: r1(a.y + b.y) }), livre);
  return [soma(ajuste), soma([ajuste[0]]), soma([ajuste[1]]), livre].find((x) => cabem(levar(ms, x, d.sala), d, parados)) ?? null;
}

/**
 * Um módulo levado para um ponto do chão: na parede mais próxima, encostado no vizinho; longe das paredes, solto (ilha).
 * pega = onde o mouse segurou o módulo (na largura e na profundidade dele); so = só nesta parede (ou só solto).
 */
export function lugarPerto(m: Modulo3D, q: Ponto, pega: { u: number; v: number } | null, d: Projeto3D, so?: number): Lugar | null {
  // Canto em L: vai de canto em canto, sempre o mais perto do mouse.
  if (m.canto === 'L' && so !== SOLTO) {
    const l = paredes(d.sala).filter((w) => antesDoCanto(d.sala, w.i)).sort((a, b) => Math.hypot(a.a.x - q.x, a.a.y - q.y) - Math.hypot(b.a.x - q.x, b.a.y - q.y));
    for (const w of l) { const s = encaixa(m, w.i, 0, d); if (s != null) return { parede: w.i, s }; }
    return null;
  }
  const pv = pega?.v ?? m.p / 2;
  const ws = so === SOLTO ? [] : paredes(d.sala).filter((w) => so == null || w.i === so).map((w) => {
    const u = (q.x - w.a.x) * w.dir.x + (q.y - w.a.y) * w.dir.y, v = (q.x - w.a.x) * w.dentro.x + (q.y - w.a.y) * w.dentro.y;
    const fora = Math.max(0, -u, u - w.comp);
    return { w, u, vao: Math.max(v - pv, fora), dist: Math.hypot(fora, v) + (v < -300 ? 1500 : 0) };
  }).sort((a, b) => a.dist - b.dist);
  const perto = so != null ? ws : ws.filter((x) => x.vao < LONGE);
  for (const x of perto.slice(0, 3)) {
    const s = encaixa(m, x.w.i, x.u - (pega && x.w.i === m.parede ? pega.u : m.l / 2), d);
    if (s != null) return { parede: x.w.i, s };
  }
  if (perto.length || (so != null && so !== SOLTO)) return null;
  // Solto: continua virado para onde estava; vindo da biblioteca, fica como o da parede mais perto.
  const eixo = (pega && quadroDe(m, d.sala)) || (ws[0] ? { dir: ws[0].w.dir, dentro: ws[0].w.dentro } : { dir: { x: 1, y: 0 }, dentro: { x: 0, y: 1 } });
  const pu = pega?.u ?? m.l / 2, r = r1(((Math.atan2(eixo.dir.y, eixo.dir.x) * 180) / Math.PI + 360) % 360);
  const n: Modulo3D = { ...m, parede: SOLTO, s: 0, r, x: q.x - eixo.dir.x * pu - eixo.dentro.x * pv, y: q.y - eixo.dir.y * pu - eixo.dentro.y * pv };
  const v = grudaSolto([n], { x: Math.round(n.x!) - n.x!, y: Math.round(n.y!) - n.y! }, d, d.mods.filter((o) => o.id !== m.id));
  return v ? lugarDe(levar([{ ...n, x: Math.round(n.x!), y: Math.round(n.y!) }], v, d.sala)[0]) : null;
}
export const lugarDe = (m: Modulo3D): Lugar => (m.parede === SOLTO ? { parede: SOLTO, s: 0, x: m.x, y: m.y, r: m.r } : { parede: m.parede, s: m.s, x: undefined, y: undefined, r: undefined });
/** Vira o módulo solto no próprio lugar (o meio não sai do lugar). */
export function virar(m: Modulo3D, graus: number): Lugar {
  const meio = (q: { o: Ponto; dir: Ponto; dentro: Ponto }) => ({ x: (q.dir.x * m.l + q.dentro.x * m.p) / 2, y: (q.dir.y * m.l + q.dentro.y * m.p) / 2 });
  const s = { alt: 0, esp: 0, pts: [], fechado: false }, a = quadroDe(m, s)!, r = ((graus % 360) + 360) % 360, b = quadroDe({ ...m, r }, s)!, ma = meio(a), mb = meio(b);
  return { parede: SOLTO, s: 0, r, x: r1(a.o.x + ma.x - mb.x), y: r1(a.o.y + ma.y - mb.y) };
}
/** Primeiro lugar livre ao lado do módulo (para duplicar). */
export function aoLado(m: Modulo3D, d: Projeto3D): Lugar | null {
  const q = quadroDe(m, d.sala);
  if (!q) return null;
  for (const lado of [1, -1]) for (let i = 1; i < 12; i++) {
    const n = levar([{ ...m, id: '' }], { x: q.dir.x * m.l * i * lado, y: q.dir.y * m.l * i * lado }, d.sala)[0];
    if (cabem([n], d, d.mods)) return lugarDe(n);
  }
  return null;
}

/** O que foi digitado enquanto move: medida em mm (ou cm, m), ou quantidade de cópias (3x = 3 cópias, /3 = divide o espaço). */
export function lerDigitado(t: string): { mm: number } | { vezes: number } | { divide: number } | null {
  const x = t.trim().toLowerCase();
  let m = /^(?:(\d{1,2})[x*]|[x*](\d{1,2}))$/.exec(x);
  if (m) { const n = Number(m[1] ?? m[2]); return n > 0 ? { vezes: n } : null; }
  m = /^(?:\/(\d{1,2})|(\d{1,2})\/)$/.exec(x);
  if (m) { const n = Number(m[1] ?? m[2]); return n > 0 ? { divide: n } : null; }
  m = /^(-?)(\d[\d.,]*)(mm|cm|m)?$/.exec(x);
  if (!m) return null;
  const milhar = /^\d{1,3}(\.\d{3})+(,\d*)?$/.test(m[2]) && (m[3] ?? 'mm') === 'mm';
  const v = Number((milhar ? m[2].replace(/\./g, '') : m[2]).replace(',', '.'));
  return Number.isFinite(v) ? { mm: r1((m[1] ? -1 : 1) * v * (m[3] === 'm' ? 1000 : m[3] === 'cm' ? 10 : 1)) } : null;
}
