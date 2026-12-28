import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { getToken } from '../api';
import { criarVista, type FerramentaVista } from './camera';
import { contornoDe, LADO_EIXO, ladosDe, type Mat3D, matDa, matsDe, type Modulo3D, modulo, type Parede, paredes, type Peca3D, type Ponto, type Projeto3D, quadroDe, quadroRodape, ROD0, type RodCfg, rodapes, type Sala } from '../../../api/src/design3d/engine';
import { type Bloco3D } from '../../../api/src/design3d/formas';
import { type Vao3D, vaosDe } from '../../../api/src/design3d/vaos';
import { acab, chaveAcab, tintaDe, uvReal } from './texturas';
import { bolinhas, grudar, type Grude, type Ima, retas } from './cantos';

/** O desenho em 3D do projeto (metros). Planta x = X, planta y = Z, altura = Y. Cada peça é a mesma que vai para o corte. */

const COR = { caixa: '#ece7de', frente: '#b9895a', fundo: '#e3ddd2' };
const FOTO_M = 0.6; // a foto da chapa vale 60 cm

// ---------- Materiais (uma textura por chapa, dividida entre todas as peças) ----------

const fotos = new Map<string, Promise<THREE.Texture | null>>();
function foto(id: string) {
  if (!fotos.has(id)) {
    fotos.set(id, (async () => {
      const r = await fetch(`/api/materials/${encodeURIComponent(id)}/image`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } });
      if (!r.ok) return null;
      const t = await new THREE.TextureLoader().loadAsync(URL.createObjectURL(await r.blob()));
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      return t;
    })().catch(() => null));
  }
  return fotos.get(id)!;
}

/** Pedras, pisos e tintas usados no projeto. */
const acabsDe = (d: Projeto3D) => new Set([d.piso, ...Object.values(d.tintas ?? {}), ...(d.blocos ?? []).map((b) => b.cor)].filter(Boolean) as string[]);
export type Pintura = Map<string, THREE.MeshStandardMaterial>;
/** Prepara as chapas usadas no projeto (com a foto do cadastro, quando tem). */
export async function pintar(d: Projeto3D, mats: Mat3D[]): Promise<Pintura> {
  const ids = new Set([d.mats.caixa, d.mats.frente, d.mats.fundo, d.mats.fitaCaixa, d.mats.fitaDentro, ...d.mods.flatMap((m) => [m.matCaixa, m.matFrente])].filter(Boolean) as string[]);
  // O fundo e a moldura saem da chapa de 6 mm de mesmo nome; peça editada pode ter chapa própria.
  for (const m of d.mods) {
    const { fundo, moldura } = matsDe(m, d, mats);
    for (const id of [fundo?.id, moldura?.id, ...Object.values(m.aj ?? {}).flatMap((a) => [a.mat, a.fitaMat]), ...(m.extras ?? []).flatMap((x) => [x.mat, x.fitaMat])]) if (id) ids.add(id);
  }
  const out: Pintura = new Map();
  await Promise.all([...acabsDe(d)].map(async (id) => { const t = await tintaDe(id); if (t) out.set(`a:${id}`, t); }));
  await Promise.all([...ids].map(async (id) => {
    const m = mats.find((x) => x.id === id);
    if (!m) return;
    const t = m.foto ? await foto(id) : null;
    out.set(id, new THREE.MeshStandardMaterial({ name: m.nome, color: t ? '#ffffff' : corDoNome(m.nome), map: t, roughness: 0.65 }));
  }));
  return out;
}
/** Sem foto: uma cor parecida pelo nome da chapa. */
export function corDoNome(n: string) {
  const s = n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const c: [RegExp, string][] = [[/branc|snow|neve/, '#f4f2ee'], [/pret|black|noir/, '#2c2b2a'], [/grafit|chumbo/, '#4b4d50'], [/cinza|gris|cristal/, '#a9aaab'], [/verde|salvia|oliva/, '#8a9a80'], [/azul/, '#5d7488'], [/rosa|terracota/, '#c08f7c'],
    [/freijo|carvalho|oak|acacia|louro/, '#c09a6b'], [/nogu|imbuia|walnut|jacar/, '#7b5638'], [/bege|areia|off|cru|fendi/, '#d8ccb8']];
  return c.find(([re]) => re.test(s))?.[1] ?? '#c9b9a3';
}
const lisa = (cor: string, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color: cor, roughness: 0.7, ...o });
const metal = lisa('#2d2a26', { metalness: 0.6, roughness: 0.35, name: 'Puxador' });
const madeira = lisa('#8a5a35', { name: 'Rodapé' });
const linha = new THREE.LineBasicMaterial({ color: '#3b342c', transparent: true, opacity: 0.45 });
const reserva = { caixa: lisa(COR.caixa), frente: lisa(COR.frente), fundo: lisa(COR.fundo), moldura: lisa(COR.frente) };

/** Caixa com a foto no tamanho real e o veio no sentido do comprimento da peça. */
const geoPeca = (w: number, h: number, d: number, veio: 0 | 1 | 2) => uvPeca(new THREE.BoxGeometry(w, h, d), veio);
/** Peça em L (deitada), com o meio dela na origem. rx, rz = tamanho dos braços a partir do canto de trás. */
function geoL(w: number, h: number, d: number, rx: number, rz: number, veio: 0 | 1 | 2) {
  const sh = new THREE.Shape([[0, 0], [w, 0], [w, rz], [rx, rz], [rx, d], [0, d]].map(([x, z]) => new THREE.Vector2(x - w / 2, z - d / 2)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false });
  g.rotateX(Math.PI / 2);
  g.translate(0, h / 2, 0);
  return uvPeca(g, veio);
}
/** Separa as faces com fita, para elas saírem na cor da fita (material 1) e não na da chapa (material 0). */
function comFita(g: THREE.BufferGeometry, p: Peca3D) {
  const lados = ladosDe(p).filter((l) => p.fita[l.k]).map((l) => LADO_EIXO[l.m]);
  if (!lados.length && !p.fitaMao) return false;
  g.computeBoundingBox();
  const pos = g.getAttribute('position'), nor = g.getAttribute('normal'), n = g.index?.count ?? pos.count, at = (i: number) => g.index?.getX(i) ?? i, max = g.boundingBox!.max.toArray(), min = g.boundingBox!.min.toArray();
  const chapa: number[] = [], fita: number[] = [];
  for (let i = 0; i < n; i += 3) {
    const t = [at(i), at(i + 1), at(i + 2)], v = [nor.getX(t[0]), nor.getY(t[0]), nor.getZ(t[0])], e = v.findIndex((x) => Math.abs(x) > 0.5), s = Math.sign(v[e]);
    const q = [pos.getX(t[0]), pos.getY(t[0]), pos.getZ(t[0])][e], fora = Math.abs(q - (s > 0 ? max : min)[e]) < 1e-5;
    // Face que não está na borda = recorte do L, com a fita posta à mão.
    (fora ? lados.some(([le, ls]) => le === e && ls === s) : !!p.fitaMao) ? fita.push(...t) : chapa.push(...t);
  }
  g.setIndex([...chapa, ...fita]);
  g.clearGroups(); g.addGroup(0, chapa.length, 0); g.addGroup(chapa.length, fita.length, 1);
  return true;
}
function uvPeca<G extends THREE.BufferGeometry>(g: G, veio: 0 | 1 | 2): G {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const v = [p.getX(i), p.getY(i), p.getZ(i)];
    const eixo = Math.abs(n.getX(i)) > 0.5 ? 0 : Math.abs(n.getY(i)) > 0.5 ? 1 : 2;
    const [a, b] = [0, 1, 2].filter((k) => k !== eixo);
    const vert = b === veio || a !== veio ? b : a;
    uv.setXY(i, v[vert === b ? a : b] / FOTO_M, v[vert] / FOTO_M);
  }
  return g;
}

// ---------- Módulo ----------

export type Vista = { aberto?: boolean; explodir?: number; puxador?: boolean };
export function desenharModulo(m: Modulo3D, d: Projeto3D, mats: Mat3D[], tintas: Pintura, v: Vista = {}): THREE.Group {
  const g = new THREE.Group();
  g.name = `M${m.n} ${m.nome}`;
  const r = modulo(m, d, mats);
  const k = 1 / 1000, rod = m.rodape * k;
  if (m.tipo === 'rodape') { g.add(...quadro(m.l, m.p, m.a, tintaFrente(m, d, mats, tintas), { mod: m.id }, m.n, d.regras?.rod)); return g; }
  // Medida impossível: mostra um bloco vermelho no lugar, para a pessoa ver onde está o problema.
  if (!r.pecas.length) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.05, m.l * k), Math.max(0.05, m.a * k), Math.max(0.05, m.p * k)), lisa('#dc2626', { transparent: true, opacity: 0.35 }));
    b.position.set((m.l * k) / 2, rod + (m.a * k) / 2, (m.p * k) / 2);
    b.userData = { mod: m.id };
    g.add(b);
    return g;
  }
  const eixos = new Map<string, THREE.Group>();
  const cen = [m.l / 2, m.a / 2, m.p / 2], ex = v.explodir ?? 0;
  for (const p of r.pecas) {
    const [x, y, z, w, h, dp] = p.box;
    const t = matDa(p, r.mats, mats), mat = (t && tintas.get(t.id)) ?? reserva[p.grupo];
    const mesh: THREE.Mesh = new THREE.Mesh(p.rec ? geoL(w * k, h * k, dp * k, (p.rec.x - x) * k, (p.rec.z - z) * k, p.eixos.c as 0 | 1 | 2) : geoPeca(w * k, h * k, dp * k, p.eixos.c as 0 | 1 | 2), mat);
    const cor = p.fitaId ? tintas.get(p.fitaId) : undefined;
    if (cor && cor !== mat && comFita(mesh.geometry, p)) mesh.material = [mat, cor];
    mesh.name = `M${m.n} ${p.nome}`;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData = { mod: m.id, ref: p.k };
    const c = [x + w / 2, y + h / 2, z + dp / 2];
    mesh.position.set((c[0] + (c[0] - cen[0]) * ex) * k, rod + (c[1] + (c[1] - cen[1]) * ex) * k, (c[2] + (c[2] - cen[2]) * ex * 1.6) * k);
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), linha);
    mesh.add(l);
    if (v.puxador && p.grupo === 'frente' && p.abre && !p.semMao) puxa(mesh, p, w * k, h * k, dp * k);
    if (!v.aberto || !p.abre || ex) { g.add(mesh); continue; }
    if (p.abre === 'g') { mesh.position.z += 0.32; g.add(mesh); continue; }
    const ek = p.giro ? 'giro' : p.k, pv = eixos.get(ek) ?? new THREE.Group();
    eixos.set(ek, pv);
    pv.position.set((p.giro ? p.giro.x : p.abre === 'e' ? x : x + w) * k, 0, (p.giro ? p.giro.z : z) * k);
    mesh.position.sub(pv.position);
    pv.rotation.y = p.abre === 'e' ? -1.75 : 1.75;
    pv.add(mesh);
    g.add(pv);
  }
  return g;
}
const tintaFrente = (m: Modulo3D, d: Projeto3D, mats: Mat3D[], t: Pintura) => t.get(matsDe(m, d, mats).frente?.id ?? '') ?? reserva.frente;
/** Quadro do rodapé de madeira: a frente e as pontas na cor das portas (fita), o resto na madeira. */
function quadro(c: number, p: number, a: number, cor: THREE.Material, dados: object, n: number, cfg: RodCfg = ROD0) {
  const { divs } = quadroRodape(c, p, cfg), M = cfg.esp, k = 1 / 1000, t = p - 2 * M;
  const partes: [number, number, number, number, THREE.Material][] = [[0, p - M, c, M, cor], [0, 0, c, M, madeira], [0, M, M, t, cor], [c - M, M, M, t, cor]];
  for (let i = 1; i <= divs; i++) partes.push([(c * i) / (divs + 1) - M / 2, M, M, t, madeira]);
  return partes.filter((q) => q[2] > 0 && q[3] > 0).map(([x, z, w, dz, mat]) => {
    const b = new THREE.Mesh(geoPeca(w * k, a * k, dz * k, w > dz ? 0 : 2), mat);
    b.position.set((x + w / 2) * k, (a / 2) * k, (z + dz / 2) * k);
    b.castShadow = b.receiveShadow = true;
    b.name = `Rodapé M${n}`;
    b.userData = dados;
    return b;
  });
}
/** Os quadros de rodapé embaixo dos balcões (um só para os que estão encostados). */
export function desenharRodapes(d: Projeto3D, mats: Mat3D[], tintas: Pintura): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Rodapés';
  for (const q of rodapes(d)) {
    const m = d.mods.find((x) => x.id === q.mods[0])!;
    if (m.tipo === 'rodape') continue;
    const s = new THREE.Group();
    s.add(...quadro(q.c, q.p, q.a, tintaFrente(m, d, mats, tintas), { mod: m.id }, m.n, d.regras?.rod));
    pousar(s, q);
    g.add(s);
  }
  return g;
}
function pousar(g: THREE.Object3D, q: { o: Ponto; dir: Ponto }) {
  g.position.set(q.o.x / 1000, 0, q.o.y / 1000);
  g.rotation.y = -Math.atan2(q.dir.y, q.dir.x);
}
function puxa(alvo: THREE.Mesh, p: Peca3D, w: number, h: number, e: number) {
  const deitado = p.abre === 'g';
  const L = Math.min(0.16, (deitado ? w : h) * 0.4);
  const b = new THREE.Mesh(new THREE.BoxGeometry(deitado ? L : 0.012, deitado ? 0.012 : L, 0.022), metal);
  // Folha do canto que olha para o lado: o puxador fica na ponta solta dela.
  if (p.eixos.e === 0) { b.rotation.y = Math.PI / 2; b.position.set(w / 2 + 0.011, h / 2 - L / 2 - 0.05, e / 2 - 0.04); } else
  b.position.set(deitado ? 0 : (p.abre === 'e' ? 1 : -1) * (w / 2 - 0.04), deitado ? h / 2 - 0.04 : h / 2 - L / 2 - 0.05, e / 2 + 0.011);
  b.castShadow = true;
  b.userData = alvo.userData;
  alvo.add(b);
}
type Onde = Pick<Modulo3D, 'parede' | 's' | 'x' | 'y' | 'r'>;
export function lugar(g: THREE.Object3D, m: Onde, s: Sala) {
  const q = quadroDe(m, s);
  g.visible = !!q;
  if (q) pousar(g, q);
}

// ---------- Ambiente ----------

/** Linha de fora das paredes (canto em meia-esquadria). */
export function porFora(s: Sala): Ponto[] {
  const ws = paredes(s), n = s.pts.length;
  return s.pts.map((p, i) => {
    const ant = ws.find((w) => w.i === (i + n - 1) % n), prox = ws.find((w) => w.i === i);
    const a = ant ?? prox, b = prox ?? ant;
    if (!a || !b) return p;
    const nx = -(a.dentro.x + b.dentro.x), ny = -(a.dentro.y + b.dentro.y), q = nx * nx + ny * ny;
    if (q < 0.15) return { x: p.x - b.dentro.x * s.esp, y: p.y - b.dentro.y * s.esp }; // quase voltando em cima dela mesma
    return { x: p.x + (nx * 2 * s.esp) / q, y: p.y + (ny * 2 * s.esp) / q };
  });
}
/** Área de chão mostrada: o próprio ambiente (fechado) ou uma faixa na frente das paredes (aberto). */
export function chaoDe(s: Sala): Ponto[] {
  if (s.fechado) return s.pts;
  const xs: number[] = [], ys: number[] = [];
  for (const w of paredes(s)) for (const p of [w.a, w.b]) for (const f of [0, 2200]) { xs.push(p.x + w.dentro.x * f); ys.push(p.y + w.dentro.y * f); }
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
}
function prisma(pts: Ponto[], y: number, alt: number, mat: THREE.Material, nome: string, furos: Ponto[][] = []) {
  const forma = (l: Ponto[]) => l.map((p) => new THREE.Vector2(p.x / 1000, p.y / 1000)), sh = new THREE.Shape(forma(pts));
  sh.holes = furos.map((h) => new THREE.Path(forma(h)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: alt, bevelEnabled: false });
  g.rotateX(Math.PI / 2);
  g.translate(0, y + alt, 0);
  // Foto do piso esticada de 0 a 1 (quem desenha escolhe quantas vezes repete)
  g.computeBoundingBox();
  const b = g.boundingBox!, p = g.getAttribute('position'), uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) - b.min.x) / (b.max.x - b.min.x || 1), (p.getZ(i) - b.min.z) / (b.max.z - b.min.z || 1));
  const m = new THREE.Mesh(g, mat);
  m.name = nome;
  m.receiveShadow = true;
  return m;
}
const linhaClara = new THREE.LineBasicMaterial({ color: 0x8a8a90 });
const semCor = lisa('#dcdcda', { roughness: 0.55, name: 'Sem acabamento' });
/** Pedra ou outra forma desenhada (ver formas.ts). */
export function desenharBloco(b: Bloco3D, tintas: Pintura): THREE.Mesh {
  const m = prisma(b.pts, b.y / 1000, b.alt / 1000, tintas.get(`a:${b.cor}`) ?? semCor, b.nome, b.furos);
  let lado = b.pts[0], L = 0;
  b.pts.forEach((p, i) => { const q = b.pts[(i + 1) % b.pts.length], c = Math.hypot(q.x - p.x, q.y - p.y); if (c > L + 1) { L = c; lado = { x: (q.x - p.x) / c, y: (q.y - p.y) / c }; } });
  uvReal(m.geometry, b.cor, lado);
  m.castShadow = true;
  m.userData = { bloco: b.id, pintado: true };
  // Em pedra escura o traço é claro, para a face desenhada em cima dela aparecer.
  const x = acab(b.cor), escura = !!x && new THREE.Color(x.cor).getHSL({ h: 0, s: 0, l: 0 }).l < 0.3;
  m.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), escura ? linhaClara : linha));
  return m;
}
/** Parede com os buracos das portas e janelas: a frente dela, vista de dentro, com a espessura para fora (os cantos em meia-esquadria). */
function parede(s: Sala, w: Parede, fora: [Ponto, Ponto], vaos: Vao3D[], mat: THREE.Material) {
  const pt = (x: number, y: number) => new THREE.Vector2(x, y), noChao = vaos.filter((v) => v.y < 1).sort((a, b) => a.s - b.s);
  const sh = new THREE.Shape([pt(0, 0), ...noChao.flatMap((v) => [pt(v.s, 0), pt(v.s, v.a), pt(v.s + v.l, v.a), pt(v.s + v.l, 0)]), pt(w.comp, 0), pt(w.comp, s.alt), pt(0, s.alt)]);
  sh.holes = vaos.filter((v) => v.y >= 1).map((v) => new THREE.Path([pt(v.s, v.y), pt(v.s + v.l, v.y), pt(v.s + v.l, v.y + v.a), pt(v.s, v.y + v.a)]));
  const g = new THREE.ExtrudeGeometry(sh, { depth: s.esp, bevelEnabled: false }), p = g.getAttribute('position');
  const [f0, f1] = fora.map((q) => (q.x - w.a.x) * w.dir.x + (q.y - w.a.y) * w.dir.y);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), z = p.getZ(i) - s.esp;
    let x = p.getX(i);
    if (z < -1) x = x < 0.01 ? f0 : x > w.comp - 0.01 ? f1 : x;
    p.setXYZ(i, (w.a.x + w.dir.x * x + w.dentro.x * z) / 1000, y / 1000, (w.a.y + w.dir.y * x + w.dentro.y * z) / 1000);
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.name = 'parede';
  m.receiveShadow = true;
  return m;
}
const branco = lisa('#f2f1ee', { roughness: 0.45, name: 'Esquadria' }), folhaP = lisa('#e6e1d8', { roughness: 0.55, name: 'Folha da porta' });
const vidro = lisa('#cfe3ea', { roughness: 0.05, transparent: true, opacity: 0.28, name: 'Vidro' });
/** A porta ou janela que tapa o buraco: marco, folhas e vidro. */
export function desenharVao(v: Vao3D, w: Parede, s: Sala): THREE.Group {
  const g = new THREE.Group(), k = 1 / 1000, M = 40;
  g.name = v.tipo === 'porta' ? 'Porta' : 'Janela';
  const cx = (x: number, y: number, z: number, l: number, a: number, e: number, mat: THREE.Material) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(l * k, a * k, e * k), mat);
    b.position.set((x + l / 2) * k, (y + a / 2) * k, (z + e / 2) * k);
    b.name = g.name; b.userData = { vao: v.id, pintado: true };
    b.receiveShadow = true; b.castShadow = mat !== vidro;
    g.add(b);
  };
  const porta = v.tipo === 'porta', E = s.esp + 10, y0 = porta ? 0 : M, h = v.a - M - y0, i = v.l - 2 * M; // vão de dentro do marco
  cx(0, v.y, -E + 5, M, v.a, E, branco); cx(v.l - M, v.y, -E + 5, M, v.a, E, branco); cx(M, v.y + v.a - M, -E + 5, i, M, E, branco);
  if (!porta) cx(M, v.y, -E + 5, i, M, E, branco);
  const caixilho = (x: number, l: number, z: number) => { // folha de vidro com moldura
    const y = v.y + y0, q = 45;
    cx(x, y, z, q, h, 28, branco); cx(x + l - q, y, z, q, h, 28, branco); cx(x + q, y, z, l - 2 * q, q, 28, branco); cx(x + q, y + h - q, z, l - 2 * q, q, 28, branco);
    cx(x + q, y + q, z + 11, l - 2 * q, h - 2 * q, 6, vidro);
  };
  if (v.modelo === 'correr') { const n = v.l > 2400 ? 4 : 2, f = i / n + 25; for (let q = 0; q < n; q++) caixilho(M + (q * (i - f)) / (n - 1), f, -s.esp / 2 + (q % 2 ? 2 : -30)); }
  else if (v.modelo === 'giro' && porta) {
    cx(M + 3, v.y + 5, -40, i - 6, h - 8, 35, folhaP);
    cx(v.lado === 'e' ? v.l - M - 80 : M + 60, v.y + Math.min(1050, h * 0.6), -5, 20, 20, 45, metal);
    cx(v.lado === 'e' ? v.l - M - 170 : M + 60, v.y + Math.min(1050, h * 0.6), 28, 110, 20, 12, metal);
  } else if (v.modelo === 'giro') { const n = v.l > 700 ? 2 : 1; for (let q = 0; q < n; q++) caixilho(M + (i * q) / n, i / n, -40); }
  pousar(g, { o: { x: w.a.x + w.dir.x * v.s, y: w.a.y + w.dir.y * v.s }, dir: w.dir });
  g.userData = { vao: v.id };
  return g;
}
export function desenharSala({ sala: s, piso, tintas = {}, vaos }: Pick<Projeto3D, 'sala' | 'piso' | 'tintas' | 'vaos'>, cores: Pintura = new Map()): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Ambiente';
  g.userData.bg = true;
  const pintado = (m: THREE.Mesh, id: string | undefined) => { const t = id && cores.get(`a:${id}`); if (!t) return m; m.material = t; m.userData.pintado = true; uvReal(m.geometry, id); return m; };
  g.add(pintado(prisma(chaoDe(s), -0.06, 0.06, lisa('#dcd7cf', { roughness: 0.95, name: 'Piso' }), 'chao'), piso));
  const f = porFora(s), n = s.pts.length;
  for (const w of paredes(s)) {
    const j = (w.i + 1) % n, q = [s.pts[w.i], s.pts[j], f[j], f[w.i]];
    const furos = vaosDe(vaos, w, s.alt);
    const p = pintado(parede(s, w, [f[w.i], f[j]], furos, lisa('#f3f1ee', { roughness: 1, name: 'Parede' })), tintas[w.i]);
    const topo = prisma(q, s.alt / 1000, 0.012, lisa('#c9c3b9', { roughness: 1 }), 'borda');
    const sub = new THREE.Group();
    sub.name = `Parede ${w.i + 1}`;
    sub.userData = { parede: w.i, a: w.a, dentro: w.dentro };
    sub.add(p, topo, ...furos.map((v) => desenharVao(v, w, s)));
    g.add(sub);
  }
  return g;
}
/** Some com as paredes que ficam entre a câmera e o ambiente (como uma maquete aberta). Diz se mudou alguma. */
export function abrirParedes(g: THREE.Object3D, cam: THREE.Vector3) {
  let mudou = false;
  for (const c of g.children) {
    const u = c.userData;
    if (u.parede == null) continue;
    const v = (cam.x * 1000 - u.a.x) * u.dentro.x + (cam.z * 1000 - u.a.y) * u.dentro.y > 0;
    if (c.visible !== v) { c.visible = v; mudou = true; }
  }
  return mudou;
}

export function soltar(o: THREE.Object3D) { o.traverse((x) => (x as THREE.Mesh).geometry?.dispose()); }

/** Tudo junto num grupo novo (para a imagem bonita e para o arquivo do Blender). */
export async function cenaCompleta(d: Projeto3D, mats: Mat3D[], v: Vista = {}) {
  const tintas = await pintar(d, mats), g = new THREE.Group();
  g.name = 'Projeto';
  g.add(desenharSala(d, tintas));
  for (const m of d.mods) {
    const x = desenharModulo(m, d, mats, tintas, v);
    lugar(x, m, d.sala);
    if (x.visible) g.add(x);
  }
  if (!v.explodir) g.add(desenharRodapes(d, mats, tintas), ...(d.blocos ?? []).map((b) => desenharBloco(b, tintas)));
  return g;
}

/** Arquivo 3D (.glb) com medidas reais, peças separadas por nome e as fotos das chapas: abre no Blender. */
export async function arquivoGlb(d: Projeto3D, mats: Mat3D[], v: Vista = {}): Promise<Blob> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const g = await cenaCompleta(d, mats, v);
  const linhas: THREE.Object3D[] = [];
  g.traverse((o) => { if ((o as THREE.LineSegments).isLineSegments) linhas.push(o); });
  linhas.forEach((l) => l.removeFromParent());
  const r = (await new GLTFExporter().parseAsync(g, { binary: true })) as ArrayBuffer;
  soltar(g);
  return new Blob([r], { type: 'model/gltf-binary' });
}

// ---------- Palco (câmera, luz, clique) ----------

export type Palco = ReturnType<typeof criarPalco>;
/** sketchup = mouse igual ao do SketchUp (editor); sem ele, a vista gira arrastando com qualquer botão (visor do QR). No celular é sempre com os dedos. */
export function criarPalco(el: HTMLElement, sketchup = false) {
  const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  r.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFShadowMap;
  r.outputColorSpace = THREE.SRGBColorSpace;
  el.appendChild(r.domElement);
  const cena = new THREE.Scene();
  cena.background = new THREE.Color(getComputedStyle(el).getPropertyValue('--p3-cena').trim() || '#f1f1ef');
  cena.add(new THREE.HemisphereLight('#ffffff', '#b9b2a6', 1.35));
  const sol = new THREE.DirectionalLight('#ffffff', 1.7);
  sol.castShadow = true;
  sol.shadow.mapSize.set(1024, 1024);
  sol.shadow.normalBias = 0.02;
  cena.add(sol, sol.target);
  const cam = new THREE.PerspectiveCamera(40, 1, 0.05, 200);
  const alvo = new THREE.Vector3();
  // Registrada antes do OrbitControls: com mouse quem manda é a vista do SketchUp; com o dedo, o OrbitControls.
  const quem = (e: PointerEvent) => { ctl.enabled = e.pointerType === 'touch'; };
  if (sketchup) r.domElement.addEventListener('pointerdown', quem);
  const vista = sketchup ? criarVista(r.domElement, cam, alvo, { ponto: (x, y) => bater(x, y)?.point ?? null, meio: () => meio(), mexeu: () => { sujo = true; } }) : null;
  const ctl = new OrbitControls(cam, r.domElement);
  ctl.target = alvo; // um alvo só para os dois jeitos
  if (sketchup) ctl.enabled = false; else ctl.enableDamping = true;
  ctl.maxPolarAngle = Math.PI / 2 - 0.02;

  const mods = new Map<string, THREE.Group>(), chaves = new Map<string, string>();
  const blocos = new Map<string, THREE.Mesh>(), blocoK = new Map<string, string>();
  let rods: THREE.Group | null = null, rodK = '', blocoSel: string | null = null, marcaB: THREE.LineSegments | null = null, ensaio: THREE.Mesh | null = null;
  let sala: THREE.Group | null = null, salaK = '', tintas: Pintura = new Map(), tintaK = '', vez = 0;
  let marcas: THREE.LineSegments[] = [], marcados: { mod: string; ref?: string }[] = [], guia: THREE.Line | null = null;
  const copias = new Map<string, THREE.Object3D>();
  let sujo = true, raf = 0;
  const mexeu = () => { sujo = true; };
  ctl.addEventListener('change', mexeu);
  const laco = () => {
    if (ctl.enabled) ctl.update();
    if (sujo) { sujo = false; if (sala) abrirParedes(sala, cam.position); r.render(cena, cam); }
    raf = requestAnimationFrame(laco);
  };
  const tamanho = () => {
    const w = el.clientWidth || 800, h = el.clientHeight || 560;
    r.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    sujo = true;
  };
  const ro = new ResizeObserver(tamanho);
  ro.observe(el);
  tamanho();
  laco();

  const raio = (cx: number, cy: number) => {
    const b = r.domElement.getBoundingClientRect(), y = new THREE.Raycaster();
    y.setFromCamera(new THREE.Vector2(((cx - b.left) / b.width) * 2 - 1, -((cy - b.top) / b.height) * 2 + 1), cam);
    return y;
  };
  /** O que está embaixo do mouse: módulos e as paredes e o chão que aparecem. */
  const bater = (cx: number, cy: number, tudo = true) => raio(cx, cy)
    .intersectObjects([...[...mods.values(), ...blocos.values()].filter((g) => g.visible), ...(rods?.visible ? [rods] : []), ...(tudo && sala ? sala.children.filter((c) => c.visible) : [])], true)
    .find((x) => (x.object as THREE.Mesh).isMesh);
  /** Caixa do próprio objeto (no sistema dele), sem os contornos. */
  const caixaDe = (o: THREE.Object3D) => {
    o.updateMatrixWorld(true);
    const inv = o.matrixWorld.clone().invert(), b = new THREE.Box3();
    o.traverse((x) => { const q = x as THREE.Mesh; if (!q.isMesh) return; q.geometry.computeBoundingBox(); b.union(q.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, q.matrixWorld))); });
    return b;
  };
  const cantos = (o: THREE.Object3D) => { const b = caixaDe(o); return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(o.matrixWorld)); };
  const tudo = () => { if (sala) abrirParedes(sala, cam.position); return [...(sala?.children.filter((c) => c.visible) ?? []), ...[...mods.values(), ...blocos.values()].filter((g) => g.visible)].flatMap(cantos); };
  const meio = () => { const b = new THREE.Box3().setFromPoints(tudo()); return b.isEmpty() ? alvo.clone() : b.getCenter(new THREE.Vector3()); };
  const enquadrar = () => { for (let i = 0; i < 2; i++) vista?.enquadrar(tudo()); }; // 2ª vez: as paredes da frente podem ter aberto
  const naTela = (p: THREE.Vector3) => { const b = r.domElement.getBoundingClientRect(), n = p.clone().project(cam); return { x: b.left + ((n.x + 1) / 2) * b.width, y: b.top + ((1 - n.y) / 2) * b.height, atras: n.z > 1 }; };
  const marcar = () => {
    for (const m of marcas) { m.removeFromParent(); m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    marcas = [];
    for (const a of marcados) {
      const g = mods.get(a.mod);
      if (!g) continue;
      // Contorno no sistema do próprio módulo: acompanha o giro da parede.
      let o: THREE.Object3D = g;
      if (a.ref) g.traverse((x) => { if (x.userData.ref === a.ref && x.parent?.userData.ref !== a.ref) o = x; });
      const b = caixaDe(o), c = b.getCenter(new THREE.Vector3()), t = b.getSize(new THREE.Vector3()).addScalar(0.006), cx = new THREE.BoxGeometry(t.x, t.y, t.z);
      const m = new THREE.LineSegments(new THREE.EdgesGeometry(cx), new THREE.LineBasicMaterial({ color: a.ref ? 0xdc2626 : 0x2563eb, depthTest: false }));
      cx.dispose();
      m.position.copy(c);
      m.renderOrder = 9;
      m.name = 'marca';
      o.add(m);
      marcas.push(m);
    }
    sujo = true;
  };
  let vaoSel: string | null = null, marcaV: THREE.LineSegments | null = null, sombra: THREE.Mesh | null = null;
  const marcarVao = () => {
    if (marcaV) { marcaV.removeFromParent(); marcaV.geometry.dispose(); (marcaV.material as THREE.Material).dispose(); marcaV = null; }
    let g: THREE.Object3D | null = null;
    if (vaoSel) sala?.traverse((x) => { if (x.userData.vao === vaoSel && !(x as THREE.Mesh).isMesh) g = x; });
    if (g) {
      const b = caixaDe(g), t = b.getSize(new THREE.Vector3()).addScalar(0.01), cx = new THREE.BoxGeometry(t.x, t.y, t.z);
      marcaV = new THREE.LineSegments(new THREE.EdgesGeometry(cx), new THREE.LineBasicMaterial({ color: 0x2563eb, depthTest: false }));
      cx.dispose();
      marcaV.position.copy(b.getCenter(new THREE.Vector3())); marcaV.renderOrder = 9; marcaV.name = 'marca';
      (g as THREE.Object3D).add(marcaV);
    }
    sujo = true;
  };
  const marcarBloco = () => {
    if (marcaB) { marcaB.removeFromParent(); marcaB.geometry.dispose(); (marcaB.material as THREE.Material).dispose(); marcaB = null; }
    const m = ensaio ?? (blocoSel ? blocos.get(blocoSel) : null);
    if (m) { marcaB = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: 0x2563eb, depthTest: false })); marcaB.renderOrder = 9; marcaB.name = 'marca'; m.add(marcaB); }
    sujo = true;
  };
  // Linhas e cantos do desenho, guardados até alguma coisa mudar de lugar.
  let linhasG: ReturnType<typeof retas> | null = null, fortes = new Map<string, THREE.Vector3[]>();
  const medidas = new Map<string, Modulo3D>();
  const mudou = () => { linhasG = null; sujo = true; };
  const linhas = () => {
    if (!linhasG) {
      linhasG = [...retas([...mods.values(), ...blocos.values(), ...(rods ? [rods] : [])], false), ...retas(sala ? [...sala.children] : [], true)];
      fortes = new Map([...mods].map(([id, g]) => {
        const m = medidas.get(id)!;
        g.updateMatrixWorld(true);
        return [id, contornoDe(m).flatMap(({ x, y: z }) => [m.rodape, m.rodape + m.a].map((y) => new THREE.Vector3(x / 1000, y / 1000, z / 1000).applyMatrix4(g.matrixWorld)))];
      }));
    }
    return linhasG;
  };
  const aparece = (p: THREE.Vector3) => { const t = naTela(p), h = bater(t.x, t.y); return !t.atras && (!h || h.distance > cam.position.distanceTo(p) - 0.006); };
  const ima = (cx: number, cy: number): Grude | null => { const l = linhas(); return grudar(cx, cy, cam, r.domElement.getBoundingClientRect(), l, [...fortes].flatMap(([id, v]) => (mods.get(id)?.visible ? v : [])), aparece); };
  const bolas = bolinhas(cena, el, r.getPixelRatio());
  let cantosK = '';
  /** Cantos do que está embaixo do mouse. */
  const cantosDe = (o: THREE.Object3D | undefined): THREE.Vector3[] => {
    if (!o) return [];
    let dono: THREE.Object3D = o;
    while (dono.parent && dono.parent !== cena && dono.parent !== sala) dono = dono.parent;
    const mod = o.userData.mod as string | undefined, l = mod && fortes.get(mod) ? fortes.get(mod)! : [...new Map(linhas().filter((q) => q.dono === dono).flatMap((q) => [q.a, q.b]).map((v) => [[v.x, v.y, v.z].map((n) => Math.round(n * 1000)).join(), v])).values()];
    return l.slice(0, 80).filter(aparece);
  };
  const semCopias = () => { for (const g of copias.values()) cena.remove(g); copias.clear(); mudou(); }; // usam as mesmas formas dos originais

  return {
    cam, ctl, mexeu, enquadrar,
    /** Ferramenta de vista no botão esquerdo (null = o botão esquerdo é da ferramenta de desenho). */
    ferramenta(f: FerramentaVista | null) { vista?.usar(f); },
    get mexendo() { return !!vista?.mexendo; },
    /** Põe na tela o projeto (só refaz o que mudou). */
    async mostrar(d: Projeto3D, mats: Mat3D[], v: Vista & { abertos?: string[]; so?: string } = {}) {
      const eu = ++vez;
      const tk = JSON.stringify([d.mats, d.mods.map((m) => [m.matCaixa, m.matFrente, Object.values(m.aj ?? {}).map((a) => a.mat), m.extras?.map((x) => x.mat)]), mats.length, [...acabsDe(d)].map(chaveAcab)]);
      let novas: Pintura | null = null;
      if (tk !== tintaK) { novas = await pintar(d, mats); if (eu !== vez) return; }
      const refaz = !!novas;
      if (novas) { tintas = novas; tintaK = tk; }
      const sk = JSON.stringify([d.sala, d.vaos, d.piso && chaveAcab(d.piso), Object.entries(d.tintas ?? {}).map(([i, c]) => [i, chaveAcab(c)])]);
      if (sk !== salaK || (refaz && acabsDe(d).size)) {
        if (sala) { cena.remove(sala); soltar(sala); }
        sala = desenharSala(d, tintas);
        // Na tela a luz é mais fraca que na imagem pronta: a tinta clareia um pouco para parecer com a cor escolhida.
        sala.traverse((x) => { if (x.userData.pintado && !x.userData.vao) { const t = (x as THREE.Mesh).material as THREE.MeshStandardMaterial; t.emissive.copy(t.color); t.emissiveMap = t.map; t.emissiveIntensity = 0.24; t.needsUpdate = true; } });
        cena.add(sala);
        salaK = sk;
        const b = new THREE.Box3().setFromObject(sala), c = b.getCenter(new THREE.Vector3()), R = Math.max(b.max.x - b.min.x, b.max.z - b.min.z, 3);
        sol.position.set(c.x + R * 0.35, 3 + R * 0.9, c.z + R * 0.8);
        sol.target.position.set(c.x, 0, c.z);
        Object.assign(sol.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 0.1, far: R * 5 });
        sol.shadow.camera.updateProjectionMatrix();
      }
      const ids = new Set<string>();
      for (const m of d.mods) {
        ids.add(m.id);
        const { parede: _p, s: _s, x: _x, y: _y, r: _r, ...forma } = m;
        const vm: Vista = { aberto: v.aberto || v.abertos?.includes(m.id), explodir: v.explodir, puxador: v.puxador };
        const k = JSON.stringify([forma, vm]);
        let g = mods.get(m.id);
        if (!g || refaz || chaves.get(m.id) !== k) {
          if (g) { cena.remove(g); soltar(g); }
          g = desenharModulo(m, d, mats, tintas, vm);
          cena.add(g);
          mods.set(m.id, g);
          chaves.set(m.id, k);
        }
        lugar(g, m, d.sala);
        medidas.set(m.id, m);
        if (v.so && v.so !== m.id) g.visible = false; // separar as peças de um módulo: os outros saem da frente
      }
      for (const [id, g] of [...mods]) if (!ids.has(id)) { cena.remove(g); soltar(g); mods.delete(id); chaves.delete(id); }
      const rk = JSON.stringify([rodapes(d), d.mods.map((m) => m.matFrente), d.mats.frente]);
      if (!rods || refaz || rk !== rodK) {
        if (rods) { cena.remove(rods); soltar(rods); }
        rods = desenharRodapes(d, mats, tintas);
        cena.add(rods);
        rodK = rk;
      }
      rods.visible = !v.explodir && !v.so;
      const bs = new Set((d.blocos ?? []).map((b) => b.id));
      for (const b of d.blocos ?? []) {
        const k = JSON.stringify(b);
        let m = blocos.get(b.id);
        if (!m || refaz || blocoK.get(b.id) !== k) {
          if (m) { cena.remove(m); soltar(m); }
          m = desenharBloco(b, tintas);
          cena.add(m);
          blocos.set(b.id, m);
          blocoK.set(b.id, k);
        }
        m.visible = !v.explodir && !v.so;
      }
      for (const [id, m] of [...blocos]) if (!bs.has(id)) { cena.remove(m); soltar(m); blocos.delete(id); blocoK.delete(id); }
      if (ensaio) { cena.remove(ensaio); soltar(ensaio); ensaio = null; }
      mudou();
      marcarBloco();
      marcarVao();
      marcar();
    },
    /** Move na tela enquanto arrasta (sem gravar). */
    mover(id: string, p: Onde, s: Sala) { const g = copias.get(id) ?? mods.get(id); if (g) { lugar(g, p, s); if (rods && !copias.has(id)) rods.visible = false; mudou(); } },
    /** Desistiu de mover: o rodapé, que some enquanto o balcão anda, volta. */
    parou() { if (rods) rods.visible = true; mudou(); },
    /** Mostra cópias que andam com o mouse enquanto os originais ficam parados (lista vazia = tira). */
    copiar(ids: string[]) {
      semCopias();
      for (const id of ids) { const g = mods.get(id)?.clone(true); if (!g) continue; g.traverse((x) => { if (x.name === 'marca') x.visible = false; }); cena.add(g); copias.set(id, g); }
    },
    /** Linha da medida ou do movimento (pontos em metros). */
    linha(a: THREE.Vector3 | null, b?: THREE.Vector3, cor = 0x111827) {
      if (guia) { cena.remove(guia); guia.geometry.dispose(); (guia.material as THREE.Material).dispose(); guia = null; }
      if (a && b) { guia = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: cor, depthTest: false })); guia.renderOrder = 10; cena.add(guia); }
      sujo = true;
    },
    /** Ponto exato embaixo do mouse; perto de um canto de peça, gruda no canto. */
    ponto(cx: number, cy: number): { p: THREE.Vector3; canto: boolean } | null {
      const g = ima(cx, cy), h = g ? null : bater(cx, cy);
      return g ? { p: g.p, canto: g.ima !== 'beira' } : h ? { p: h.point.clone(), canto: false } : null;
    },
    /** Módulos na caixa de seleção: "dentro" = só os inteiros; senão, todos os que ela toca. */
    naCaixa(x0: number, y0: number, x1: number, y1: number, dentro: boolean): string[] {
      const ex = Math.min(x0, x1), dx = Math.max(x0, x1), ey = Math.min(y0, y1), dy = Math.max(y0, y1);
      const cruza = (a: { x: number; y: number }, b: { x: number; y: number }) => { // reta da peça passa pela caixa?
        let t0 = 0, t1 = 1;
        for (const [p, q] of [[a.x - b.x, a.x - ex], [b.x - a.x, dx - a.x], [a.y - b.y, a.y - ey], [b.y - a.y, dy - a.y]]) {
          if (!p) { if (q < 0) return false; continue; }
          const k = q / p;
          if (p < 0) t0 = Math.max(t0, k); else t1 = Math.min(t1, k);
        }
        return t0 <= t1;
      };
      const noMeio = dentro ? null : bater((ex + dx) / 2, (ey + dy) / 2, false)?.object.userData.mod;
      return [...mods].filter(([id, g]) => {
        if (!g.visible) return false;
        const c = cantos(g).map(naTela);
        if (dentro) return c.every((p) => !p.atras && p.x >= ex && p.x <= dx && p.y >= ey && p.y <= dy);
        return id === noMeio || c.some((a, i) => [1, 2, 4].some((k) => !(i & k) && !a.atras && !c[i | k].atras && cruza(a, c[i | k])));
      }).map(([id]) => id);
    },
    /** Tudo o que está embaixo do mouse: o ponto (grudado no canto, se tiver um perto), a face e de quem ela é. */
    mira(cx: number, cy: number) {
      const h = bater(cx, cy), g = ima(cx, cy);
      if (!h && !g) return null;
      const u = h?.object.userData ?? {}, n = h?.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : null;
      const dir = u.mod && h ? new THREE.Vector3(1, 0, 0).transformDirection((mods.get(u.mod) ?? h.object).matrixWorld) : null;
      return { p: g?.p ?? h!.point.clone(), ima: (g?.ima ?? 'face') as Ima, canto: !!g && g.ima !== 'beira', bate: h?.point.clone() ?? null, n, mod: u.mod as string | undefined, bloco: u.bloco as string | undefined, vao: u.vao as string | undefined, parede: (h?.object.parent?.userData.parede ?? h?.object.parent?.parent?.userData.parede) as number | undefined, chao: h?.object.name === 'chao', dir };
    },
    /** Bolinhas: nos cantos do que está embaixo do mouse e onde o clique vai cair ("em" = o ponto já calculado pela ferramenta). */
    bolinhas(cx: number, cy: number, em?: Grude | null) {
      const h = bater(cx, cy), g = em ?? ima(cx, cy) ?? (h ? { p: h.point.clone(), ima: 'face' as Ima } : null), b = r.domElement.getBoundingClientRect();
      const dono = h?.object.userData.mod ?? h?.object.uuid, k = [dono, ...cam.position.toArray().map((v) => v.toFixed(3)), ...cam.quaternion.toArray().map((v) => v.toFixed(3)), linhasG ? 1 : 0].join();
      if (k !== cantosK) { linhas(); bolas.cantos(cantosDe(h?.object)); cantosK = k; }
      bolas.alvo(g, cx - b.left, cy - b.top);
      sujo = true;
    },
    semBolinhas() { if (!cantosK) return; cantosK = ''; bolas.cantos([]); bolas.alvo(null); sujo = true; },
    raio: (cx: number, cy: number) => raio(cx, cy).ray, naTela,
    /** Mostra a forma como está ficando, no lugar da que tem o mesmo id (null = volta ao normal). */
    ensaiar(b: Bloco3D | null, copia = false) {
      if (ensaio) { cena.remove(ensaio); soltar(ensaio); const o = blocos.get(ensaio.userData.bloco); if (o) o.visible = true; ensaio = null; }
      if (b) {
        ensaio = desenharBloco(b, tintas);
        // Não atrapalha a mira: o mouse continua achando o que está atrás.
        const o = blocos.get(b.id);
        if (o && !copia) o.visible = false;
        cena.add(ensaio);
      }
      marcarBloco();
    },
    /** Contorno azul na porta ou janela escolhida. */
    destacarVao(id: string | null) { vaoSel = id; marcarVao(); },
    /** Como vai ficar uma peça ainda não colocada: caixa (mm) no sistema do módulo; null = tira. */
    fantasma(mod: string | null, box?: readonly number[], cor = 0x2563eb) {
      if (sombra) { sombra.removeFromParent(); sombra.geometry.dispose(); (sombra.material as THREE.Material).dispose(); sombra.children.forEach((c) => (c as THREE.LineSegments).geometry.dispose()); sombra = null; }
      const g = mod && mods.get(mod), m = mod && medidas.get(mod);
      if (g && m && box) {
        const [x, y, z, w, h, p] = box, geo = new THREE.BoxGeometry(w / 1000, h / 1000, p / 1000);
        sombra = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: cor, transparent: true, opacity: 0.35, depthTest: false }));
        sombra.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: cor, depthTest: false })));
        sombra.children[0].name = 'marca';
        sombra.position.set((x + w / 2) / 1000, (m.rodape + y + h / 2) / 1000, (z + p / 2) / 1000);
        sombra.renderOrder = 8; sombra.raycast = () => {};
        g.add(sombra);
      }
      sujo = true;
    },
    destacarBloco(id: string | null) { blocoSel = id; marcarBloco(); },
    /** Linha do que está sendo desenhado (metros), com um ponto em cada canto. */
    traco(pts: THREE.Vector3[], cor = 0x2563eb) {
      if (guia) { cena.remove(guia); guia.geometry.dispose(); (guia.material as THREE.Material).dispose(); guia = null; }
      if (pts.length) { guia = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: cor, depthTest: false })); guia.renderOrder = 10; cena.add(guia); }
      sujo = true;
    },
    destacar(a: { mod: string; ref?: string }[]) { marcados = a; marcar(); },
    /** Módulo e peça embaixo do dedo/mouse. */
    pegar(cx: number, cy: number): { mod: string; ref?: string } | null {
      const h = bater(cx, cy, false);
      return h?.object.userData.mod ? { mod: h.object.userData.mod, ref: h.object.userData.ref } : null;
    },
    /** Ponto em planta (mm) embaixo do dedo/mouse, na altura h (0 = chão). */
    chao(cx: number, cy: number, h = 0): Ponto | null {
      const p = new THREE.Vector3();
      return raio(cx, cy).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -h / 1000), p) ? { x: p.x * 1000, y: p.z * 1000 } : null;
    },
    ver(s: Sala, modo: 'tudo' | 'cima' | number = 'tudo') {
      const c = chaoDe(s), xs = c.map((p) => p.x / 1000), ys = c.map((p) => p.y / 1000);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...ys), z1 = Math.max(...ys);
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, R = Math.max((x1 - x0) / Math.min(1.6, cam.aspect), z1 - z0, 2.5);
      const w = typeof modo === 'number' ? paredes(s).find((p) => p.i === modo) : null;
      if (w) {
        const mx = (w.a.x + w.b.x) / 2000, mz = (w.a.y + w.b.y) / 2000, q = Math.max(w.comp / 1000 / cam.aspect, s.alt / 1000) * 1.55 + 0.6;
        ctl.target.set(mx, s.alt / 2200, mz);
        cam.position.set(mx + w.dentro.x * q, s.alt / 2000, mz + w.dentro.y * q);
      } else if (modo === 'cima') {
        ctl.target.set(cx, 0, cz);
        cam.position.set(cx, R * 1.75 + s.alt / 1000, cz + 0.001);
      } else {
        // De frente para o lado mais fechado: média dos lados de dentro das paredes.
        const v = paredes(s).reduce((t, p) => ({ x: t.x + p.dentro.x * p.comp, y: t.y + p.dentro.y * p.comp }), { x: 0, y: 0 });
        const L = Math.hypot(v.x, v.y), ux = L > 100 ? v.x / L : 0.45, uy = L > 100 ? v.y / L : 0.9;
        ctl.target.set(cx, 0.7, cz);
// Chega para trás até o chão e os balcões caberem na tela.
        const dir = new THREE.Vector3((ux - uy * 0.35) * 1.2, 0.8, (uy + ux * 0.35) * 1.2).normalize();
        const cantos = c.flatMap((p) => [0, 1].map((h) => new THREE.Vector3(p.x / 1000, h, p.y / 1000)));
        for (let q = 2.2; q < 80; q *= 1.05) {
          cam.position.copy(ctl.target).addScaledVector(dir, q);
          cam.lookAt(ctl.target);
          cam.updateMatrixWorld(true);
          if (cantos.every((v) => { const n = v.clone().project(cam); return Math.abs(n.x) < 0.95 && Math.abs(n.y) < 0.9 && n.z < 1; })) break;
        }
      }
      cam.lookAt(ctl.target);
      ctl.update();
      if (vista && !w) enquadrar();
      sujo = true;
    },
    perto(id: string) {
      const g = mods.get(id);
      if (!g?.visible) return;
      const b = new THREE.Box3().setFromObject(g), c = b.getCenter(new THREE.Vector3()), q = b.getSize(new THREE.Vector3()).length() * 1.7;
      const f = new THREE.Vector3(0.45, 0.45, 1).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), g.rotation.y);
      ctl.target.copy(c);
      cam.position.copy(c).addScaledVector(f, q);
      ctl.update();
      sujo = true;
    },
    fim() {
      bolas.fim();
      cancelAnimationFrame(raf); ro.disconnect(); ctl.dispose(); vista?.fim(); semCopias();
      r.domElement.removeEventListener('pointerdown', quem);
      mods.forEach(soltar); blocos.forEach(soltar);
      if (ensaio) soltar(ensaio);
      if (rods) soltar(rods);
      if (sala) soltar(sala);
      vez++;
      r.dispose(); r.forceContextLoss(); el.innerHTML = '';
    },
  };
}
