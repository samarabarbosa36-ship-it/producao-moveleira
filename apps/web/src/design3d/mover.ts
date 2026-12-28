import { cruza, encaixa, type Modulo3D, paredes, pegada, type Projeto3D } from '../../../api/src/design3d/engine';

/** Contas da ferramenta Mover (sem desenho): onde os balcões podem parar quando andam na parede. */
export type Lugar = { parede: number; s: number };
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Os módulos cabem nestes lugares, sem passar da parede nem bater em ninguém? */
export function cabem(ms: Modulo3D[], d: Projeto3D, fixos = d.mods.filter((o) => !ms.some((m) => m.id === o.id))): boolean {
  const ws = paredes(d.sala), eu = ms.map((m) => {
    const w = ws.find((x) => x.i === m.parede);
    return w && m.s >= -0.5 && m.s + m.l <= w.comp + 0.5 ? pegada(m, d.sala) : null;
  });
  if (eu.some((p) => !p)) return false;
  const outros = fixos.map((o) => pegada(o, d.sala)).filter((p) => !!p);
  return eu.every((a, i) => outros.every((b) => !cruza(a!, b!)) && eu.every((b, j) => j <= i || !cruza(a!, b!)));
}
export const desloca = (ms: Modulo3D[], q: number) => ms.map((m) => ({ ...m, s: r1(m.s + q) }));

/** Vários balcões da mesma parede andando juntos: gruda no vizinho ou no canto quando chega perto. null = não cabe. */
export function encaixaJuntos(ms: Modulo3D[], q: number, d: Projeto3D, fixos?: Modulo3D[]): number | null {
  const w = paredes(d.sala).find((x) => x.i === ms[0]?.parede), parados = fixos ?? d.mods.filter((o) => !ms.some((m) => m.id === o.id));
  if (!w) return null;
  const pontas = [0, w.comp];
  for (const o of parados) {
    const u = pegada(o, d.sala)?.map((p) => (p.x - w.a.x) * w.dir.x + (p.y - w.a.y) * w.dir.y);
    if (u) pontas.push(Math.min(...u), Math.max(...u));
  }
  const cand = ms.flatMap((m) => pontas.flatMap((u) => [r1(u - m.s), r1(u - m.s - m.l)])).filter((v) => cabem(desloca(ms, v), d, parados)).sort((a, b) => Math.abs(a - q) - Math.abs(b - q));
  if (cand.length && Math.abs(cand[0] - q) < 60) return cand[0];
  const solto = Math.round(q);
  return cabem(desloca(ms, solto), d, parados) ? solto : cand[0] ?? null;
}

/** Um balcão levado para perto de um ponto do chão: a parede mais próxima, encostado no vizinho. */
export function lugarPerto(m: Modulo3D, q: { x: number; y: number }, pega: number | null, d: Projeto3D, soParede?: number): Lugar | null {
  const ws = paredes(d.sala).filter((w) => soParede == null || w.i === soParede).map((w) => {
    const u = (q.x - w.a.x) * w.dir.x + (q.y - w.a.y) * w.dir.y, v = (q.x - w.a.x) * w.dentro.x + (q.y - w.a.y) * w.dentro.y;
    const fora = Math.max(0, -u, u - w.comp);
    return { w, u, dist: Math.hypot(fora, v) + (v < -300 ? 1500 : 0) };
  }).sort((a, b) => a.dist - b.dist);
  for (const x of ws.slice(0, 3)) {
    const s = encaixa(m, x.w.i, x.u - (pega != null && x.w.i === m.parede ? pega : m.l / 2), d);
    if (s != null) return { parede: x.w.i, s };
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
