/** Portas e janelas das paredes: só contas, usadas pelo servidor e pela tela. Tudo em mm. */
import type { Modulo3D, Parede, Sala } from './engine';

/** giro = abre como porta; correr = folhas que correm; vao = só o buraco. */
export type ModeloVao = 'giro' | 'correr' | 'vao';
export type Vao3D = {
  id: string; tipo: 'porta' | 'janela'; modelo: ModeloVao;
  /** Parede, distância do começo dela, largura, altura e altura do chão até embaixo. */
  parede: number; s: number; l: number; a: number; y: number;
  /** De que lado fica a dobradiça, quando abre. */
  lado: 'e' | 'd';
};
export const MODELO_VAO: Record<ModeloVao, string> = { giro: 'De abrir', correr: 'De correr', vao: 'Só o vão' };
export const VAOS_PRONTOS: { k: string; nome: string; v: Pick<Vao3D, 'tipo' | 'modelo' | 'l' | 'a' | 'y'> }[] = [
  { k: 'v.porta', nome: 'Porta de abrir', v: { tipo: 'porta', modelo: 'giro', l: 800, a: 2100, y: 0 } },
  { k: 'v.pcorrer', nome: 'Porta de correr', v: { tipo: 'porta', modelo: 'correr', l: 1600, a: 2100, y: 0 } },
  { k: 'v.vao', nome: 'Vão livre', v: { tipo: 'porta', modelo: 'vao', l: 900, a: 2100, y: 0 } },
  { k: 'v.jcorrer', nome: 'Janela de correr', v: { tipo: 'janela', modelo: 'correr', l: 1200, a: 1000, y: 1100 } },
  { k: 'v.jabrir', nome: 'Janela de abrir', v: { tipo: 'janela', modelo: 'giro', l: 600, a: 1000, y: 1100 } },
];

/** O módulo fica na altura da porta ou da janela? */
export const naFrente = (v: Pick<Vao3D, 'y' | 'a'>, m: Pick<Modulo3D, 'rodape' | 'a'>) => m.rodape < v.y + v.a - 1 && v.y < m.rodape + m.a - 1;
/** Uma porta ou janela em cima da outra? */
export const cruzaVao = (a: Vao3D, b: Vao3D) => a.id !== b.id && a.parede === b.parede && a.s < b.s + b.l - 0.5 && b.s < a.s + a.l - 0.5 && a.y < b.y + b.a - 0.5 && b.y < a.y + a.a - 0.5;
/** Os buracos que dá para abrir nesta parede: dentro dela (com 20 mm de sobra em cima) e sem um passar por cima do outro. */
export function vaosDe(vaos: Vao3D[] | undefined, w: Pick<Parede, 'i' | 'comp'>, alt: number): Vao3D[] {
  const out: Vao3D[] = [];
  for (const v of vaos ?? []) if (v.parede === w.i && v.s > -0.5 && v.s + v.l < w.comp + 0.5 && v.y + v.a <= alt - 20 && !out.some((o) => cruzaVao(o, v))) out.push(v);
  return out;
}
/** Lugar para a porta ou janela nesta parede, o mais perto de s: gruda no meio da parede e nas pontas, e não entra em outra. null = não cabe. */
export function lugarVao(v: Vao3D, w: Pick<Parede, 'i' | 'comp'>, s: number, vaos: Vao3D[] | undefined, alt: number): Vao3D | null {
  const max = w.comp - v.l, outros = (vaos ?? []).filter((o) => o.parede === w.i && o.id !== v.id), r1 = (x: number) => Math.round(x * 10) / 10;
  if (max < 0 || v.y + v.a > alt - 20) return null;
  const lim = (x: number) => r1(Math.max(0, Math.min(max, x))), ok = (x: number) => outros.every((o) => !cruzaVao({ ...v, parede: w.i, s: x }, o));
  const perto = [max / 2, 0, max].map(lim).filter((x) => Math.abs(x - s) < 40 && ok(x)).sort((a, b) => Math.abs(a - s) - Math.abs(b - s))[0], livre = lim(Math.round(s / 10) * 10);
  const x = perto ?? (ok(livre) ? livre : [0, max, ...outros.flatMap((o) => [o.s + o.l, o.s - v.l])].filter((q) => q >= 0 && q <= max && ok(q)).sort((a, b) => Math.abs(a - s) - Math.abs(b - s))[0]);
  return x == null ? null : { ...v, parede: w.i, s: r1(x) };
}
/** As paredes mudaram: cada porta e janela vai para a parede que ficou no lugar da dela, à mesma distância da ponta. */
export function vaosNasParedes(antes: Sala, depois: Sala, vaos: Vao3D[]): Vao3D[] {
  const lados = (s: Sala) => s.pts.slice(0, s.fechado ? undefined : -1).map((a, i) => { const b = s.pts[(i + 1) % s.pts.length], comp = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { i, comp, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dx: (b.x - a.x) / comp, dy: (b.y - a.y) / comp }; });
  const A = lados(antes), B = lados(depois), out: Vao3D[] = [];
  for (const v of vaos) {
    const o = A[v.parede], n = o && B.filter((q) => Math.abs(o.dx * q.dx + o.dy * q.dy) > 0.9).sort((a, b) => Math.hypot(a.x - o.x, a.y - o.y) - Math.hypot(b.x - o.x, b.y - o.y))[0];
    if (!n) continue;
    const s = o.dx * n.dx + o.dy * n.dy > 0 ? v.s : o.comp - v.s - v.l, q = lugarVao({ ...v, parede: n.i }, n, s, out, depois.alt);
    out.push(q ?? { ...v, parede: n.i, s: Math.max(0, Math.round(s * 10) / 10) });
  }
  return out;
}

export function limparVaos(v: any): Vao3D[] {
  const num = (x: unknown, min: number, max: number, d: number) => { const n = Number(x); return x !== null && x !== '' && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n * 10) / 10)) : d; };
  const ids = new Set<string>();
  return (Array.isArray(v) ? v : []).slice(0, 100).flatMap((x: any): Vao3D[] => {
    const id = String(x?.id ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
    if (!id || ids.has(id)) return [];
    ids.add(id);
    const tipo = x.tipo === 'janela' ? 'janela' : 'porta';
    return [{ id, tipo, modelo: ['giro', 'correr', 'vao'].includes(x.modelo) ? x.modelo : 'giro', parede: Math.round(num(x.parede, 0, 99, 0)), s: num(x.s, 0, 1e5, 0), l: num(x.l, 200, 10000, 800), a: num(x.a, 200, 6000, 2100), y: num(x.y, 0, 5000, tipo === 'porta' ? 0 : 1100), lado: x.lado === 'd' ? 'd' : 'e' }];
  });
}
