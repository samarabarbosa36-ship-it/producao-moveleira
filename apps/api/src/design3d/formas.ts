import type { Ponto, Sala } from './engine';

/**
 * Formas livres do Projeto 3D (bancada de pedra, frontão, soleira, degrau...): um contorno visto de cima e uma altura.
 * Nascem finas, como a face do SketchUp, e ganham espessura com o Empurrar. Só aparecem no desenho e na imagem: não viram peça de corte.
 * Tudo em mm.
 */
export type Bloco3D = {
  id: string; nome: string;
  /** Contorno visto de cima, com área positiva (areaDe). */
  pts: Ponto[];
  /** Do chão até embaixo da forma, e a altura (espessura) dela. */
  y: number; alt: number;
  /** Recortes que atravessam de cima a baixo (cuba, cooktop). */
  furos?: Ponto[][];
  /** Acabamento (pedra, piso ou tinta). */
  cor?: string;
};
export type Desenho3D = 'liso' | 'granito' | 'marmore' | 'cimento' | 'placa' | 'madeira';
export type TipoAcab = 'pedra' | 'piso' | 'tinta';
/** Pedra, piso ou tinta da biblioteca. w e h = quanto a foto (ou a placa do piso) mede de verdade. */
export type Acab3D = { id: string; nome: string; tipo: TipoAcab; cor: string; desenho: Desenho3D; w: number; h: number; brilho: 'polido' | 'acetinado' | 'fosco'; /** Versão da foto (muda quando troca). */ foto?: string; /** Tirado da biblioteca: some da lista, mas os projetos que usam continuam iguais. */ fora?: boolean };
export type Face = { t: 'topo' } | { t: 'base' } | { t: 'lado'; i: number };

export const FINO = 1;
const r1 = (v: number) => Math.round(v * 10) / 10;
export const area = (pts: Ponto[]) => pts.reduce((s, a, i) => { const b = pts[(i + 1) % pts.length]; return s + (a.x * b.y - b.x * a.y) / 2; }, 0);
export const arruma = (pts: Ponto[]) => { const p = pts.map((q) => ({ x: r1(q.x), y: r1(q.y) })); return area(p) < 0 ? p.reverse() : p; };
const lado = (pts: Ponto[], i: number) => { const n = pts.length, a = pts[((i % n) + n) % n], b = pts[(((i + 1) % n) + n) % n], c = Math.hypot(b.x - a.x, b.y - a.y) || 1, d = { x: (b.x - a.x) / c, y: (b.y - a.y) / c }; return { a, b, c, d, fora: { x: d.y, y: -d.x } }; };

/** Qual lado do contorno tem esta face (direção para fora e um ponto dela). */
export function ladoDe(pts: Ponto[], n: Ponto, p: Ponto): number {
  return pts.findIndex((_, i) => { const l = lado(pts, i); return l.fora.x * n.x + l.fora.y * n.y > 0.99 && Math.abs((p.x - l.a.x) * l.fora.x + (p.y - l.a.y) * l.fora.y) < 2; });
}
/** Leva um lado do contorno para fora (k > 0) ou para dentro; os vizinhos acompanham na direção deles. */
function leva(pts: Ponto[], i: number, k: number): Ponto[] | null {
  const n = pts.length, l = lado(pts, i), ant = lado(pts, i - 1), prox = lado(pts, i + 1);
  const corre = (p: Ponto, d: Ponto) => { const q = d.x * l.fora.x + d.y * l.fora.y; return Math.abs(q) < 0.05 ? { x: p.x + l.fora.x * k, y: p.y + l.fora.y * k } : { x: p.x + (d.x * k) / q, y: p.y + (d.y * k) / q }; };
  const novo = pts.map((p, j) => (j === i ? corre(l.a, ant.d) : j === (i + 1) % n ? corre(l.b, prox.d) : p));
  // Lado que virou ao contrário ou sumiu: empurrou demais.
  const ok = novo.every((_, j) => { const a = lado(pts, j), b = lado(novo, j); return Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) > 0.5 && a.d.x * b.d.x + a.d.y * b.d.y > 0; });
  return ok ? novo.map((p) => ({ x: r1(p.x), y: r1(p.y) })) : null;
}
/** Medida da forma na direção desta face. */
export function grossura(b: Bloco3D, f: Face): number {
  if (f.t !== 'lado') return b.alt;
  const l = lado(b.pts, f.i);
  return Math.max(...b.pts.map((p) => (l.a.x - p.x) * l.fora.x + (l.a.y - p.y) * l.fora.y));
}
/** Empurrar e puxar uma face (P): d > 0 = para fora. null = não dá para empurrar tanto. */
export function empurrar(b: Bloco3D, f: Face, d: number): Bloco3D | null {
  const g = grossura(b, f), fina = g <= FINO + 0.05;
  if (f.t !== 'lado') {
    if (fina && d < 0) return f.t === 'topo' ? { ...b, y: r1(b.y + d), alt: r1(-d) } : { ...b, alt: r1(-d) };
    const h = r1((fina ? 0 : g) + d);
    if (h < FINO) return null;
    return f.t === 'topo' ? { ...b, alt: h } : { ...b, y: r1(b.y - d), alt: h };
  }
  if (fina && Math.abs(d) >= FINO) {
    if (d > 0) { const pts = leva(b.pts, f.i, d - g); return pts && { ...b, pts }; }
    const l = lado(b.pts, f.i), j = b.pts.findIndex((_, i) => { const o = lado(b.pts, i); return o.fora.x * l.fora.x + o.fora.y * l.fora.y < -0.99; });
    const pts = j < 0 ? null : leva(b.pts, j, -d - g);
    return pts && { ...b, pts };
  }
  if (g + d < FINO - 0.05) return null;
  const pts = leva(b.pts, f.i, d);
  if (!pts) return null;
  return b.furos?.some((h) => h.some((p) => !dentro(p, pts))) ? null : { ...b, pts };
}
export function dentro(p: Ponto, pts: Ponto[], folga = 1) {
  let ok = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j], q = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1, t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / q));
    if (Math.hypot(p.x - a.x - t * (b.x - a.x), p.y - a.y - t * (b.y - a.y)) < folga) return true;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) ok = !ok;
  }
  return ok;
}
/** A forma que está logo embaixo de uma face fina desenhada em cima dela (para fazer um recorte). */
export const embaixoDe = (f: Bloco3D, todos: Bloco3D[]) => (f.alt > FINO + 0.05 ? undefined : todos.find((b) => b.id !== f.id && b.alt > FINO + 0.05 && Math.abs(b.y + b.alt - f.y) < 2 && f.pts.every((p) => dentro(p, b.pts))
  // O recorte não pode encostar na beira: vira outro contorno, não um furo.
  && f.pts.every((p) => b.pts.every((_, i) => { const l = lado(b.pts, i); const t = (p.x - l.a.x) * l.d.x + (p.y - l.a.y) * l.d.y; return t < -1 || t > l.c + 1 || Math.abs((p.x - l.a.x) * l.fora.x + (p.y - l.a.y) * l.fora.y) > 1; }))));
export const furar = (b: Bloco3D, f: Bloco3D): Bloco3D => ({ ...b, furos: [...(b.furos ?? []), f.pts] });
export const andar = (b: Bloco3D, v: { x: number; y: number; z: number }): Bloco3D => {
  const p = (q: Ponto) => ({ x: r1(q.x + v.x), y: r1(q.y + v.z) });
  return { ...b, y: r1(b.y + v.y), pts: b.pts.map(p), ...(b.furos ? { furos: b.furos.map((h) => h.map(p)) } : {}) };
};
/** Retângulo? Então dá para digitar comprimento e largura no painel. */
export function retangulo(b: Bloco3D): { l: number; p: number } | null {
  if (b.pts.length !== 4 || b.pts.some((_, i) => { const a = lado(b.pts, i).d, c = lado(b.pts, i + 1).d; return Math.abs(a.x * c.x + a.y * c.y) > 0.01; })) return null;
  return { l: r1(lado(b.pts, 0).c), p: r1(lado(b.pts, 1).c) };
}
/** Muda o comprimento (lado 0) ou a largura (lado 1) de um retângulo; o primeiro canto fica parado. */
export const medir = (b: Bloco3D, k: 'l' | 'p', v: number) => { const r = retangulo(b); return r && v >= FINO ? empurrar(b, { t: 'lado', i: k === 'l' ? 1 : 2 }, r1(v - r[k])) : null; };
export function girar90(b: Bloco3D): Bloco3D {
  const x = b.pts.reduce((s, p) => s + p.x, 0) / b.pts.length, y = b.pts.reduce((s, p) => s + p.y, 0) / b.pts.length;
  const g = (p: Ponto) => ({ x: r1(x - (p.y - y)), y: r1(y + (p.x - x)) });
  return { ...b, pts: b.pts.map(g), ...(b.furos ? { furos: b.furos.map((h) => h.map(g)) } : {}) };
}
/** Área da pedra em m²: a face maior (deitada = vista de cima; em pé = comprimento × altura). */
export function metros2(b: Bloco3D): number {
  const plana = area(b.pts) - (b.furos ?? []).reduce((s, h) => s + Math.abs(area(h)), 0), emPe = Math.max(...b.pts.map((_, i) => lado(b.pts, i).c)) * b.alt;
  return Math.max(plana, emPe) / 1e6;
}

/** Tinta das paredes depois de mudar o ambiente: cada parede nova herda a da antiga mais perto, no mesmo sentido. */
export function tintasNasParedes(antes: Sala, depois: Sala, tintas: Record<string, string>): Record<string, string> {
  const lados = (s: Sala) => s.pts.slice(0, s.fechado ? undefined : -1).map((a, i) => { const b = s.pts[(i + 1) % s.pts.length], c = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { i, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dx: (b.x - a.x) / c, dy: (b.y - a.y) / c }; });
  const vs = lados(antes), out: Record<string, string> = {};
  for (const n of lados(depois)) {
    const v = vs.filter((o) => Math.abs(o.dx * n.dx + o.dy * n.dy) > 0.9).sort((a, b) => Math.hypot(a.x - n.x, a.y - n.y) - Math.hypot(b.x - n.x, b.y - n.y))[0];
    if (v && tintas[v.i]) out[n.i] = tintas[v.i];
  }
  return out;
}

const num = (v: unknown, min: number, max: number, d: number) => { const x = Number(v); return v !== null && v !== '' && Number.isFinite(x) ? Math.max(min, Math.min(max, r1(x))) : d; };
const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const contorno = (v: any) => (Array.isArray(v) ? v : []).slice(0, 60).map((p: any) => ({ x: num(p?.x, -1e5, 1e5, 0), y: num(p?.y, -1e5, 1e5, 0) }));
export function limparBlocos(v: any): Bloco3D[] {
  const ids = new Set<string>();
  return (Array.isArray(v) ? v : []).slice(0, 400).flatMap((b: any, i: number) => {
    const pts = contorno(b?.pts);
    if (pts.length < 3 || Math.abs(area(pts)) < 1) return [];
    let id = txt(b?.id, 20).replace(/[^A-Za-z0-9]/g, '') || `b${i}`;
    while (ids.has(id)) id += 'x';
    ids.add(id);
    const furos = (Array.isArray(b?.furos) ? b.furos : []).slice(0, 20).map(contorno).filter((h: Ponto[]) => h.length > 2 && Math.abs(area(h)) >= 1).map(arruma);
    return [{ id, nome: txt(b?.nome, 60).trim() || 'Forma', pts: arruma(pts), y: num(b?.y, -5000, 10000, 0), alt: num(b?.alt, FINO, 10000, 20), ...(furos.length ? { furos } : {}), ...(txt(b?.cor, 40) ? { cor: txt(b.cor, 40) } : {}) }];
  });
}
const DESENHOS: Desenho3D[] = ['liso', 'granito', 'marmore', 'cimento', 'placa', 'madeira'];
/** Acabamento que veio da tela, só com os campos conhecidos. */
export function limparAcab(v: any): Omit<Acab3D, 'id' | 'foto' | 'fora'> {
  const tipo: TipoAcab = v?.tipo === 'piso' || v?.tipo === 'tinta' ? v.tipo : 'pedra';
  return {
    nome: txt(v?.nome, 60).trim(), tipo, cor: /^#[0-9a-f]{6}$/i.test(v?.cor ?? '') ? v.cor.toLowerCase() : '#d9d6d0',
    desenho: tipo === 'tinta' ? 'liso' : DESENHOS.includes(v?.desenho) ? v.desenho : 'liso',
    w: num(v?.w, 50, 6000, 1000), h: num(v?.h, 50, 6000, 1000), brilho: v?.brilho === 'polido' || v?.brilho === 'fosco' ? v.brilho : 'acetinado',
  };
}
