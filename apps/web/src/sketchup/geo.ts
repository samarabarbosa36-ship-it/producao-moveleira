import * as THREE from 'three';
import { LADO_EIXO, ladoL, ladosDe, type Mat3D, matDa, matsDe, type Modulo3D, modulo, type Peca3D, type Projeto3D, quadroRodape, ROD0, rodapes } from '../../../api/src/design3d/engine';
import { CORES_PUX } from '../../../api/src/design3d/puxadores';
import { getToken } from '../api';
import { MAO, porPuxador } from '../design3d/mao';
import { corDoNome } from '../design3d/scene';
import type { Vista } from './ponte';

/**
 * O que o SketchUp desenha: faces e malhas em mm, com a cor de cada uma. No módulo, x = direita, y = para trás (a frente olha
 * para -Y) e z = para cima, a partir do canto de trás, à esquerda, embaixo.
 */
type V3 = [number, number, number];
export type Face = { p: V3[]; n: V3; m: string; uv?: [V3, number, number][] };
export type Malha = { v: V3[]; t: V3[]; m: string };
export type PecaSkp = { nome: string; k?: string; f?: Face[]; malhas?: Malha[] };
export type Cor = { k: string; nome: string; cor: string; foto?: string; w?: number; h?: number };
const FOTO = 600; // a foto da chapa vale 60 cm
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
type Mapa = { p: (v: V3) => V3; n: (v: V3) => V3 };
/** Do módulo (y para cima, z para a frente) para o SketchUp. */
const NORMAL: Mapa = { p: ([x, y, z]) => [r2(x), r2(-z), r2(y)], n: ([x, y, z]) => [x, -z || 0, y] };
const chaveMat = (id?: string) => (id ? `m:${id}` : 'sem');

function face(pts: V3[], e: number, s: number, veio: number, m: string, mapa: Mapa): Face {
  const n: V3 = [0, 0, 0]; n[e] = s;
  const [a, b] = [0, 1, 2].filter((k) => k !== e), vert = b === veio || a !== veio ? b : a, hor = vert === b ? a : b, o = pts[0];
  const no = (h: number, v: number): [V3, number, number] => { const q = [...o] as V3; q[hor] += h; q[vert] += v; return [mapa.p(q), q[hor] / FOTO, q[vert] / FOTO]; };
  return { p: pts.map(mapa.p), n: mapa.n(n), m, uv: [no(0, 0), no(FOTO, 0), no(0, FOTO)] };
}
/** Caixa ou peça em L, com a cor de cada lado. */
export function faces([x, y, z, w, h, d]: Peca3D['box'], veio: number, cor: (e: number, s: number, recorte?: boolean) => string, mapa: Mapa = NORMAL, rec?: { x: number; z: number }): Face[] {
  const X = x + w, Y = y + h, Z = z + d, out: Face[] = [];
  const plano: [number, number][] = rec ? [[x, z], [X, z], [X, rec.z], [rec.x, rec.z], [rec.x, Z], [x, Z]] : [[x, z], [X, z], [X, Z], [x, Z]];
  for (const [yy, s] of [[y, -1], [Y, 1]] as const) out.push(face(plano.map(([a, b]) => [a, yy, b]), 1, s, veio, cor(1, s), mapa));
  plano.forEach(([a, b], i) => {
    const [c, f] = plano[(i + 1) % plano.length], e = Math.abs(a - c) < 1e-6 ? 0 : 2, s = e === 0 ? (f > b ? 1 : -1) : c > a ? -1 : 1;
    out.push(face([[a, y, b], [c, y, f], [c, Y, f], [a, Y, b]], e, s, veio, cor(e, s, !!rec && (i === 2 || i === 3)), mapa));
  });
  return out;
}
/** O puxador é o mesmo desenho da tela do navegador, em triângulos. */
function puxador(p: Peca3D, m: Modulo3D, d: Projeto3D): PecaSkp | null {
  const x0 = p.pux;
  if (p.grupo !== 'frente' || !p.abre || p.semMao || x0 === 'sem' || !(x0 || d.ferr.puxador)) return null;
  const [x, y, z, w, h, dp] = p.box, alvo = new THREE.Mesh(), malhas: Malha[] = [], q = new THREE.Vector3();
  alvo.position.set((x + w / 2) / 1000, (y + h / 2) / 1000, (z + dp / 2) / 1000);
  porPuxador(alvo, p, m, x0, d.puxPos);
  alvo.updateMatrixWorld(true);
  alvo.traverse((o) => {
    const g = (o as THREE.Mesh).geometry;
    if (o === alvo || !g || o.parent?.name !== MAO) return;
    const pos = g.getAttribute('position'), v: V3[] = [], achou = new Map<string, number>(), t: V3[] = [], n = g.index?.count ?? pos.count;
    const nos = Array.from({ length: pos.count }, (_, i) => {
      q.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      const c = NORMAL.p([q.x * 1000, q.y * 1000, q.z * 1000]), k = c.join();
      if (!achou.has(k)) { achou.set(k, v.length); v.push(c); }
      return achou.get(k)!;
    });
    for (let i = 0; i < n; i += 3) { const a = [0, 1, 2].map((j) => nos[g.index?.getX(i + j) ?? i + j]) as V3; if (new Set(a).size === 3) t.push(a); }
    malhas.push({ v, t, m: `p:${x0?.cor ?? 'preto'}` });
    g.dispose();
  });
  return { nome: `Puxador ${p.nome}`, malhas };
}
/** Porta aberta: gira em volta da dobradiça (x, y no módulo do SketchUp). Gaveta aberta: anda para a frente. */
function abrir(q: PecaSkp, p: Peca3D): PecaSkp {
  const [x, , z, w] = p.box, g = p.abre === 'g', a = g ? 0 : ((p.abre === 'e' ? -1 : 1) * 100 * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), ox = p.giro ? p.giro.x : p.abre === 'e' ? x : x + w, oy = -(p.giro ? p.giro.z : z);
  const P = ([u, v, h]: V3): V3 => (g ? [u, r2(v - 320), h] : [r2(ox + (u - ox) * c - (v - oy) * s), r2(oy + (u - ox) * s + (v - oy) * c), h]), N = ([u, v, h]: V3): V3 => [u * c - v * s, u * s + v * c, h];
  return { ...q, ...(q.f ? { f: q.f.map((f) => ({ ...f, p: f.p.map(P), n: N(f.n), uv: f.uv?.map(([b, i, j]) => [P(b), i, j] as [V3, number, number]) })) } : {}), ...(q.malhas ? { malhas: q.malhas.map((o) => ({ ...o, v: o.v.map(P) })) } : {}) };
}
/** As peças do módulo. Medida impossível vira um bloco vermelho no lugar dele. */
export function pecasDoModulo(m: Modulo3D, d: Projeto3D & { vista?: Vista }, mats: Mat3D[]): PecaSkp[] {
  const v = d.vista ?? {};
  if (m.tipo === 'rodape') return quadro(m.l, m.p, m.a, chaveMat(matsDe(m, d, mats).frente?.id), d, NORMAL, m.n);
  const r = modulo(m, d, mats);
  if (!r.pecas.length) return [{ nome: 'Medida para corrigir', f: faces([0, 0, 0, Math.max(50, m.l), Math.max(50, m.a), Math.max(50, m.p)], 1, () => 'erro') }];
  return r.pecas.filter((p) => !v.semFrente || p.grupo !== 'frente').flatMap((p) => {
    const chapa = chaveMat(matDa(p, r.mats, mats)?.id), fita = p.fitaId ? chaveMat(p.fitaId) : chapa, lados = ladosDe(p).filter((l) => p.fita[l.k]).map((l) => LADO_EIXO[l.m]);
    const cor = (e: number, s: number, recorte?: boolean) => ((recorte ? p.fitaMao : lados.some(([a, b]) => a === e && b === s)) ? fita : chapa), mao = puxador(p, m, d);
    return [{ nome: p.nome, k: p.k, f: faces(p.box, p.eixos.c, cor, NORMAL, p.rec) }, ...(mao ? [mao] : [])].map((q) => (v.aberto && p.abre ? abrir(q, p) : q));
  });
}
/** Quadro de madeira maciça: a frente e as pontas na cor das frentes. */
function quadro(c: number, p: number, a: number, cor: string, d: Projeto3D, mapa: Mapa, n: number): PecaSkp[] {
  const cfg = d.regras?.rod ?? ROD0, { divs } = quadroRodape(c, p, cfg), M = cfg.esp, t = p - 2 * M;
  const l: [number, number, number, number, string][] = [[0, p - M, c, M, cor], [0, 0, c, M, 'rod'], [0, M, M, t, cor], [c - M, M, M, t, cor]];
  for (let i = 1; i <= divs; i++) l.push([(c * i) / (divs + 1) - M / 2, M, M, t, 'rod']);
  return l.filter((q) => q[2] > 0 && q[3] > 0).map(([x, z, w, dz, m]) => ({ nome: `Rodapé M${n}`, f: faces([x, 0, z, w, a, dz], w > dz ? 0 : 2, () => m, mapa) }));
}
/** Quadros embaixo dos balcões, já no lugar deles no ambiente (planta: y para a frente = -Y do SketchUp). */
export function pecasDosRodapes(d: Projeto3D, mats: Mat3D[]): PecaSkp[] {
  return rodapes(d).flatMap((q) => {
    const m = d.mods.find((x) => x.id === q.mods[0])!;
    if (m.tipo === 'rodape') return [];
    const mapa: Mapa = {
      p: ([x, y, z]) => [r2(q.o.x + q.dir.x * x + q.dentro.x * z), r2(-(q.o.y + q.dir.y * x + q.dentro.y * z)), r2(y)],
      n: ([x, y, z]) => [q.dir.x * x + q.dentro.x * z, -(q.dir.y * x + q.dentro.y * z), y],
    };
    return quadro(q.c, q.p, q.a, chaveMat(matsDe(m, d, mats).frente?.id), d, mapa, m.n);
  });
}

/** Linha de medida no ambiente: de, até e para que lado ela sai (mm). */
export type Cota = [V3, V3, V3];
/** Largura de todos; altura e fundo só nas pontas de cada conjunto encostado. */
export function cotasDe(d: Projeto3D): Cota[] {
  const no = (m: Modulo3D, u: number, v: number, z: number): V3 => { const a = (-(m.r ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [r2((m.x ?? 0) + u * c - v * s), r2(-(m.y ?? 0) + u * s + v * c), r2(m.rodape + z)]; };
  const vetor = (m: Modulo3D, u: number): V3 => { const a = (-(m.r ?? 0) * Math.PI) / 180; return [r2(Math.cos(a) * u), r2(Math.sin(a) * u), 0]; };
  const perto = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 5, L = 150;
  return d.mods.flatMap((m): Cota[] => {
    const f = m.canto === 'L' ? ladoL(m).l2 : m.p, l: Cota[] = [[no(m, 0, -f, m.a), no(m, m.l, -f, m.a), [0, 0, L]]];
    if (!d.mods.some((o) => o !== m && perto(no(o, o.l, 0, 0), no(m, 0, 0, 0)))) l.push([no(m, 0, -f, 0), no(m, 0, -f, m.a), vetor(m, -L)]);
    if (!d.mods.some((o) => o !== m && perto(no(o, 0, 0, 0), no(m, m.l, 0, 0)))) l.push([no(m, m.l, -m.p, m.a), no(m, m.l, 0, m.a), vetor(m, L)]);
    return l;
  });
}

const FIXAS: Record<string, Cor> = {
  sem: { k: 'sem', nome: 'Sem material', cor: '#dcdcda' }, rod: { k: 'rod', nome: 'Madeira maciça', cor: '#8a5a35' }, erro: { k: 'erro', nome: 'Para corrigir', cor: '#dc2626' },
  ...Object.fromEntries(Object.entries(CORES_PUX).map(([k, x]) => [`p:${k}`, { k: `p:${k}`, nome: `Puxador ${x.nome.toLowerCase()}`, cor: x.cor }])),
};
const fotos = new Map<string, Promise<string | undefined>>();
/** Foto da chapa, menor, para não pesar o arquivo do SketchUp. */
function foto(id: string) {
  if (!fotos.has(id)) fotos.set(id, (async () => {
    const r = await fetch(`/api/materials/${encodeURIComponent(id)}/image`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } });
    if (!r.ok) return undefined;
    const b = await createImageBitmap(await r.blob()), k = Math.min(1, 768 / Math.max(b.width, b.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
    c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  })().catch(() => { fotos.delete(id); return undefined; }));
  return fotos.get(id)!;
}
/** Cores usadas nas peças que o arquivo do SketchUp ainda não tem. */
export function coresDe(pecas: PecaSkp[], mats: Mat3D[], tem: Set<string>): Promise<Cor[]> {
  const ks = new Set(pecas.flatMap((p) => [...(p.f ?? []).map((f) => f.m), ...(p.malhas ?? []).map((x) => x.m)]).filter((k) => !tem.has(k)));
  return Promise.all([...ks].map(async (k): Promise<Cor> => {
    if (FIXAS[k]) return FIXAS[k];
    const m = mats.find((x) => `m:${x.id}` === k), f = m?.foto ? await foto(m.id) : undefined;
    return { k, nome: m?.nome ?? 'Material', cor: corDoNome(m?.nome ?? ''), ...(f ? { foto: f, w: FOTO, h: FOTO } : {}) };
  }));
}
