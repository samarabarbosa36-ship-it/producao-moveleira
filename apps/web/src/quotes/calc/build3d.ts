import * as THREE from 'three';
import { getToken } from '../../api';
import { baseY, CalcAmb, MatPrice, Mod, ModTipo, SALA0, tampBaixoOk, tampEsp } from './calcModel';

/** Peças do 3D (usado na vista da proposta e no "Montar em 3D"). Tudo em metros; módulo com origem no canto de trás à esquerda. */
export const FLOOR: ModTipo[] = ['balcao', 'gaveteiro', 'torre', 'roupeiro', 'painel'];
const GAV_ALT = 180;
const FRONT = 18; // espessura das frentes (mm)

const photoCache = new Map<string, Promise<string | null>>();
/** Foto da chapa como endereço local (blob), para usar de textura. */
export function photo(id: string) {
  if (!photoCache.has(id)) {
    photoCache.set(id, fetch(`/api/orcamentos/foto-material/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
      .then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : null)).catch(() => null));
  }
  return photoCache.get(id)!;
}
const texCache = new Map<string, THREE.Texture>();
function tex(url: string | null) {
  if (!url) return null;
  if (!texCache.has(url)) {
    const t = new THREE.TextureLoader().load(url, () => window.dispatchEvent(new Event('pm3d-tex')));
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    texCache.set(url, t);
  }
  return texCache.get(url)!;
}

export type Mats = { int: THREE.Material; ext: THREE.Material; extTex: THREE.Texture | null; intTex: THREE.Texture | null };
/** Materiais (com a foto das chapas) da caixa e das frentes. */
export async function loadMats(a: CalcAmb, mats: MatPrice[]): Promise<{ m: Mats; esp: number }> {
  const mi = mats.find((m) => m.id === a.matInt);
  const me = mats.find((m) => m.id === a.matExt) ?? mi;
  const [ti, te] = await Promise.all([mi ? photo(mi.id) : null, me ? photo(me.id) : null]);
  const intTex = tex(ti), extTex = tex(te);
  return {
    esp: mi?.thicknessMm || 15,
    m: {
      intTex, extTex,
      int: new THREE.MeshStandardMaterial({ color: intTex ? '#ffffff' : '#ece7de', map: intTex ?? undefined, roughness: 0.75 }),
      ext: new THREE.MeshStandardMaterial({ color: extTex ? '#ffffff' : '#b9895a', map: extTex ?? undefined, roughness: 0.6 }),
    },
  };
}

export function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => {
    const x = o as THREE.Mesh;
    x.geometry?.dispose();
    const mt = x.material as THREE.MeshStandardMaterial | undefined;
    if (mt && (mt as any).userData?.own) { mt.map?.dispose(); mt.dispose(); }
  });
}

/** Um módulo montado na origem (canto de trás à esquerda, no chão do módulo). */
export function buildModule(m: Mod, esp: number, mt: Mats): THREE.Group {
  const g = new THREE.Group();
  const T = esp / 1000;
  const lines = new THREE.LineBasicMaterial({ color: '#3b342c', transparent: true, opacity: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: '#2d2a26', metalness: 0.6, roughness: 0.35 });
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, tx?: THREE.Texture | null, edges = false) => {
    if (w <= 0 || h <= 0 || d <= 0) return;
    let mm = mat;
    if (tx) {
      // Textura proporcional ao tamanho da peça (cada foto vale ~60 cm de chapa).
      const t = tx.clone();
      t.needsUpdate = true;
      t.repeat.set(Math.max(w, d) / 0.6, Math.max(h, d) / 0.6);
      mm = (mat as THREE.MeshStandardMaterial).clone();
      (mm as THREE.MeshStandardMaterial).map = t;
      mm.userData.own = true;
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mm);
    mesh.position.set(x + w / 2, y + h / 2, z + d / 2);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
    if (edges) {
      const l = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), lines);
      l.position.copy(mesh.position);
      g.add(l);
    }
  };
  const ext = (w: number, h: number, d: number, x: number, y: number, z: number) => box(w, h, d, x, y, z, mt.ext, mt.extTex, true);
  const int = (w: number, h: number, d: number, x: number, y: number, z: number, edges = false) => box(w, h, d, x, y, z, mt.int, mt.intTex, edges);
  const W = m.l / 1000, H = m.a / 1000, D = m.p / 1000;
  if (m.tipo === 'tampo') ext(W, Math.max(0.012, (m.a || 18) / 1000), D + (FRONT + 10) / 1000, 0, 0, 0);
  else if (m.tipo === 'painel') ext(W, H, FRONT / 1000, 0, 0, 0);
  else if (m.tipo === 'prateleira') ext(W, FRONT / 1000, D, 0, 0, 0);
  else {
    // Tamponamento por fora: laterais, em cima e embaixo, cobrindo até a frente das portas
    const tp = m.tamp, te = tampEsp(m) / 1000, dd = D + FRONT / 1000;
    const xl = tp?.e ? te : 0, wt = W + xl + (tp?.d ? te : 0);
    caixa(m, xl, 0, W, H, D);
    if (tp?.e) ext(te, H, dd, 0, 0, 0);
    if (tp?.d) ext(te, H, dd, xl + W, 0, 0);
    if (tp?.c) ext(wt, te, dd, 0, H, 0);
    if (tp?.b && tampBaixoOk(m)) ext(wt, te, dd, 0, -te, 0);
  }
  return g;

  function caixa(m: Mod, x: number, y: number, W: number, H: number, D: number) {
    const vao = W - 2 * T;
    const temPe = FLOOR.includes(m.tipo);
    const pe = temPe ? 0.1 : 0; // rodapé dos módulos de chão
    const yb = y + pe, Hb = H - pe;
    int(T, Hb, D, x, yb, 0, true);
    int(T, Hb, D, x + W - T, yb, 0, true);
    int(vao, T, D, x + T, yb, 0);
    int(vao, T, D, x + T, yb + Hb - T, 0);
    if (m.fundo) int(W, Hb, 0.006, x, yb, 0);
    if (pe) box(W - 0.02, pe, 0.015, x + 0.01, y, D - 0.06, mt.int, mt.intTex);
    // Divisões e prateleiras
    const nd = Math.max(0, m.divisoes);
    for (let i = 1; i <= nd; i++) int(T, Hb - 2 * T, D - 0.02, x + (W / (nd + 1)) * i - T / 2, yb + T, 0);
    const g0 = Math.max(0, m.gavetas);
    const temPorta = m.porta !== 'nenhuma' && m.portas > 0;
    const hf = g0 ? (temPorta ? GAV_ALT / 1000 : Hb / g0) : 0;
    const ha = Hb - g0 * hf;
    const np = Math.max(0, m.prateleiras);
    for (let i = 1; i <= np; i++) int(vao, T, D - 0.02, x + T, yb + g0 * hf + (ha / (np + 1)) * i, 0);
    // Frentes (folga de 3 mm)
    const f = 0.003, zf = D, ft = FRONT / 1000;
    for (let i = 0; i < g0; i++) {
      const fy = yb + i * hf;
      ext(W - f, hf - f, ft, x + f / 2, fy + f / 2, zf);
      box(Math.min(0.16, W * 0.4), 0.012, 0.02, x + W / 2 - Math.min(0.16, W * 0.4) / 2, fy + hf - 0.04, zf + ft, dark);
    }
    if (temPorta) {
      const n = Math.max(1, m.portas);
      const py = yb + g0 * hf;
      if (m.porta === 'correr') {
        const pw = W / n + 0.03;
        for (let i = 0; i < n; i++) {
          const px = Math.min(W - pw, i * (W / n) - (i ? 0.015 : 0));
          ext(pw, ha - 0.01, ft, x + Math.max(0, px), py + 0.005, zf + (i % 2) * (ft + 0.004));
          box(0.015, Math.min(0.3, ha * 0.5), 0.02, x + Math.max(0, px) + (i % 2 ? 0.03 : pw - 0.045), py + ha / 2 - 0.15, zf + (i % 2) * (ft + 0.004) + ft, dark);
        }
      } else {
        const pw = W / n;
        for (let i = 0; i < n; i++) {
          ext(pw - f, ha - f, ft, x + i * pw + f / 2, py + f / 2, zf);
          if (m.porta === 'basculante') box(Math.min(0.16, pw * 0.4), 0.012, 0.02, x + i * pw + pw / 2 - Math.min(0.16, pw * 0.4) / 2, py + 0.03, zf + ft, dark);
          else {
            // Puxador do lado de abrir: portas em par abrem do meio
            const right = n === 1 ? true : i % 2 === 0;
            const ph = Math.min(0.16, ha * 0.4);
            const py2 = m.tipo === 'aereo' || !FLOOR.includes(m.tipo) ? py + 0.04 : py + ha - ph - 0.06;
            box(0.012, ph, 0.02, x + i * pw + (right ? pw - 0.04 : 0.028), py2, zf + ft, dark);
          }
        }
      }
    }
  }

}

/** Módulo colocado na sala (posição e giro em mm/graus). */
export function place(g: THREE.Object3D, m: Mod, mods: Mod[]) {
  const p = m.pos ?? { x: 0, z: 0, rot: 0 };
  g.position.set(p.x / 1000, baseY(m, mods) / 1000, p.z / 1000);
  g.rotation.y = (p.rot * Math.PI) / 180;
}

/** Chão e paredes da sala (fundo e esquerda), com espessura, como uma maquete aberta. */
export function buildRoom(sala = SALA0) {
  const g = new THREE.Group();
  g.userData.bg = true;
  const L = sala.l / 1000, P = sala.p / 1000, A = sala.a / 1000, E = 0.1;
  const wallM = new THREE.MeshStandardMaterial({ color: '#f3f1ee', roughness: 1 });
  const floorM = new THREE.MeshStandardMaterial({ color: '#dcd7cf', roughness: 0.95 });
  const edgeM = new THREE.MeshStandardMaterial({ color: '#c9c3b9', roughness: 1 });
  const add = (w: number, h: number, d: number, x: number, y: number, z: number, mt: THREE.Material, name: string) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mt);
    mesh.position.set(x + w / 2, y + h / 2, z + d / 2);
    mesh.receiveShadow = true;
    mesh.name = name;
    g.add(mesh);
    return mesh;
  };
  add(L + E, 0.06, P + E, -E, -0.06, -E, floorM, 'chao');
  add(L + E, A, E, -E, 0, -E, wallM, 'parede');
  add(E, A, P, -E, 0, 0, wallM, 'parede');
  // borda escura em cima das paredes (corte da maquete)
  add(L + E, 0.012, E, -E, A, -E, edgeM, 'borda');
  add(E, 0.012, P, -E, A, 0, edgeM, 'borda');
  return g;
}

/** Sem lugar na sala: módulos de chão lado a lado e aéreos numa fileira em cima, na ordem da lista. */
export function autoLayout(a: CalcAmb, esp: number, mt: Mats) {
  const g = new THREE.Group();
  let xf = 0, xu = 0, floorH = 0, xt = 0;
  const list: Mod[] = [];
  a.mods.forEach((m) => { for (let i = 0; i < Math.max(0, Math.min(20, Math.round(m.qtd))); i++) list.push(m); });
  for (const m of list) if (FLOOR.includes(m.tipo) && m.tipo !== 'painel' && m.tipo !== 'torre' && m.tipo !== 'roupeiro') floorH = Math.max(floorH, m.a / 1000);
  for (const m of list) {
    const sub = buildModule(m, esp, mt);
    const W = m.l / 1000;
    if (m.tipo === 'tampo') { sub.position.set(xt, floorH || 0.9, 0); xt += W; }
    else if (m.tipo === 'prateleira') { sub.position.set(xu, 1.3, 0); xu += W; }
    else if (FLOOR.includes(m.tipo)) { sub.position.set(xf, 0, 0); xf += W; }
    else { sub.position.set(xu, Math.max(1.3, 2.2 - m.a / 1000), 0); xu += W; }
    g.add(sub);
  }
  const span = Math.max(xf, xu, xt, 1.5) + 0.8;
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(span + 2, 2.7), new THREE.MeshStandardMaterial({ color: '#f7f5f1', roughness: 1 }));
  wall.position.set(span / 2 - 0.4, 1.35, -0.001);
  wall.receiveShadow = true;
  wall.userData.bg = true;
  g.add(wall);
  const floorM = new THREE.Mesh(new THREE.PlaneGeometry(span + 2, 3), new THREE.MeshStandardMaterial({ color: '#d9d2c6', roughness: 0.9 }));
  floorM.rotation.x = -Math.PI / 2;
  floorM.position.set(span / 2 - 0.4, 0, 1.5);
  floorM.receiveShadow = true;
  floorM.userData.bg = true;
  g.add(floorM);
  return g;
}

/** Sala montada: cada módulo no seu lugar. */
export function roomLayout(a: CalcAmb, esp: number, mt: Mats) {
  const g = new THREE.Group();
  g.add(buildRoom(a.sala ?? SALA0));
  for (const m of a.mods) {
    if (!m.pos || m.qtd <= 0) continue;
    const sub = buildModule(m, esp, mt);
    sub.userData.modId = m.id;
    place(sub, m, a.mods);
    g.add(sub);
  }
  return g;
}

export const placedAll = (a: CalcAmb) => a.mods.length > 0 && a.mods.every((m) => m.pos && m.qtd <= 1);
