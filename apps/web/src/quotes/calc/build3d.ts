import * as THREE from 'three';
import { getToken } from '../../api';
import { geoEstr } from './estr';
import { baseY, CalcAmb, CalcCfg, ferrDe, MatPrice, Mod, ModTipo, ProdPrice, rodapeAlt, SALA0, tampBaixoOk, tampEsp } from './calcModel';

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

/** pux: cor e comprimento do modelo de puxador escolhido no módulo (cadastro do Estoque). */
export type Look = { cor?: string | null; comp?: number | null };
/** aberto: módulos desenhados com portas e gavetas abertas (para ver por dentro). */
export type Mats = { int: THREE.Material; ext: THREE.Material; extTex: THREE.Texture | null; intTex: THREE.Texture | null; pux?: (m: Mod) => Look | undefined; aberto?: (m: Mod) => boolean;
  /** Materiais próprios de peças (editor peça por peça), pelo id do material. */
  por?: Map<string, { m: THREE.Material; t: THREE.Texture | null }> };
/** Aparência do puxador de cada módulo, pelo modelo escolhido (módulo, ambiente ou padrão). */
export const lookPux = (a: CalcAmb, cfg?: CalcCfg, prods?: ProdPrice[]) => (m: Mod): Look | undefined => {
  if (!cfg || !prods?.length) return undefined;
  const p = ferrDe('puxador', m, a, cfg, prods);
  return p ? { cor: p.cor, comp: p.comp } : undefined;
};
const rodM = new THREE.MeshStandardMaterial({ color: '#8a5a35', roughness: 0.55 });
/** Materiais (com a foto das chapas) da caixa e das frentes. */
/** Chave dos materiais próprios de peças (para recarregar as texturas quando mudam). */
export const porKey = (a: CalcAmb) => [...new Set(a.mods.flatMap((m) => Object.values(m.estr?.aj ?? {}).map((x) => x?.mat).filter(Boolean)))].sort().join(',');
export async function loadMats(a: CalcAmb, mats: MatPrice[], cfg?: CalcCfg, prods?: ProdPrice[]): Promise<{ m: Mats; esp: number }> {
  const mi = mats.find((m) => m.id === a.matInt);
  const me = mats.find((m) => m.id === a.matExt) ?? mi;
  const [ti, te] = await Promise.all([mi ? photo(mi.id) : null, me ? photo(me.id) : null]);
  const intTex = tex(ti), extTex = tex(te);
  // Materiais escolhidos em peças do editor peça por peça
  const ids = new Set<string>();
  for (const m of a.mods) for (const x of Object.values(m.estr?.aj ?? {})) if (x?.mat) ids.add(x.mat);
  const por = new Map<string, { m: THREE.Material; t: THREE.Texture | null }>();
  await Promise.all([...ids].map(async (id) => {
    if (!mats.some((x) => x.id === id)) return;
    const t = tex(await photo(id));
    por.set(id, { t, m: new THREE.MeshStandardMaterial({ color: t ? '#ffffff' : '#c9b9a3', map: t ?? undefined, roughness: 0.7 }) });
  }));
  return {
    esp: mi?.thicknessMm || 15,
    m: {
      intTex, extTex, pux: lookPux(a, cfg, prods), por,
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
    if (m.estr) { estrutura(m, x, y, W, D); return; }
    const vao = W - 2 * T;
    const pe = rodapeAlt(m) / 1000; // rodapé de madeira maciça dos módulos de chão
    const yb = y + pe, Hb = H - pe;
    int(T, Hb, D, x, yb, 0, true);
    int(T, Hb, D, x + W - T, yb, 0, true);
    int(vao, T, D, x + T, yb, 0);
    // Balcão e gaveteiro de cozinha: duas travessas de 100 mm em cima (frente e fundo), não tampo inteiro
    if (m.tipo === 'balcao' || m.tipo === 'gaveteiro') {
      const tv = Math.min(0.1, D / 2);
      int(vao, T, tv, x + T, yb + Hb - T, D - tv, true);
      int(vao, T, tv, x + T, yb + Hb - T, 0, true);
    } else int(vao, T, D, x + T, yb + Hb - T, 0);
    if (m.fundo) int(W, Hb, (m.fundoEsp || 6) / 1000, x, yb, 0);
    if (pe) {
      const rz = D - 0.04, re = 0.02;
      box(W, pe, re, x, y, rz, rodM);
      if (m.rodape?.e) box(re, pe, rz, x, y, 0, rodM);
      if (m.rodape?.d) box(re, pe, rz, x + W - re, y, 0, rodM);
    }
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
    const pt = m.pux?.tipo ?? 'normal', ppos = m.pux?.pos ?? 'auto', pori = m.pux?.ori ?? 'auto';
    const alto = m.tipo === 'aereo' || !FLOOR.includes(m.tipo);
    const cavaM = new THREE.MeshStandardMaterial({ color: '#1f1c19', roughness: 0.8 });
    const lk = mt.pux?.(m);
    const puxM = lk?.cor ? new THREE.MeshStandardMaterial({ color: lk.cor, roughness: 0.35, metalness: 0.5 }) : dark;
    if (lk?.cor) (puxM as any).userData = { own: true };
    /** Puxador de uma frente (x0,y0 = canto de baixo à esquerda; lado = de onde abre). */
    const puxador = (x0: number, y0: number, w: number, h: number, z: number, lado: 'dir' | 'esq' | 'meio', vDefault: boolean, posDefault: 'cima' | 'meio' | 'baixo') => {
      if (pt === 'sem') return;
      const pos = ppos === 'auto' ? posDefault : ppos;
      if (pt === 'cava') {
        // cava: rasgo escuro na borda da frente (em cima ou embaixo)
        const cy = pos === 'baixo' ? y0 + 0.004 : y0 + h - 0.026;
        box(w - 0.01, 0.022, 0.004, x0 + 0.005, cy, z + ft - 0.001, cavaM);
        return;
      }
      const vert = pori === 'auto' ? vDefault : pori === 'v';
      const L = lk?.comp ? Math.min(lk.comp / 1000, (vert ? h : w) * 0.9) : Math.min(0.16, (vert ? h : w) * 0.4);
      const pw = vert ? 0.012 : L, ph = vert ? L : 0.012;
      const px = lado === 'meio' ? x0 + w / 2 - pw / 2 : lado === 'dir' ? x0 + w - 0.028 - pw : x0 + 0.028;
      const py = pos === 'cima' ? y0 + h - ph - 0.04 : pos === 'baixo' ? y0 + 0.04 : y0 + h / 2 - ph / 2;
      box(pw, ph, 0.02, px, py, z + ft, puxM);
    };
    const open = !!mt.aberto?.(m);
    /** Abre uma frente: o que foi desenhado em fn passa para um eixo (dobradiça) em px,py,pz e gira/anda com ele. */
    const abre = (fn: () => void, px: number, py: number, pz: number, mexe: (pv: THREE.Group) => void) => {
      const n0 = g.children.length;
      fn();
      if (!open) return;
      const pv = new THREE.Group();
      pv.position.set(px, py, pz);
      for (const o of g.children.slice(n0)) { g.remove(o); o.position.sub(pv.position); pv.add(o); }
      mexe(pv);
      g.add(pv);
    };
    for (let i = 0; i < g0; i++) {
      const fy = yb + i * hf;
      abre(() => {
        ext(W - f, hf - f, ft, x + f / 2, fy + f / 2, zf);
        puxador(x + f / 2, fy + f / 2, W - f, hf - f, zf, 'meio', false, 'cima');
        if (open) {
          // Caixa da gaveta (laterais, traseira e fundo) só aparece aberta
          const hc = Math.max(0.08, Math.min(0.2, hf - 0.05)), pc = Math.max(0.25, D - 0.05), gx = x + T + 0.013, gw = vao - 0.026, gy = fy + 0.02, gz = zf - pc;
          int(T, hc, pc, gx, gy, gz, true);
          int(T, hc, pc, gx + gw - T, gy, gz, true);
          int(gw - 2 * T, hc, T, gx + T, gy, gz, true);
          int(gw - 2 * T, hc, T, gx + T, gy, zf - T, true);
          int(gw - 2 * T, 0.006, pc - 2 * T, gx + T, gy, gz + T);
        }
      }, 0, 0, 0, (pv) => { pv.position.z += Math.max(0.2, D - 0.08) * 0.75; });
    }
    if (temPorta) {
      const n = Math.max(1, m.portas);
      const py = yb + g0 * hf;
      if (m.porta === 'correr') {
        const pw = W / n + 0.03;
        for (let i = 0; i < n; i++) {
          const px = Math.min(W - pw, i * (W / n) - (i ? 0.015 : 0));
          // Aberta: as portas de trás correm para cima da da frente
          abre(() => {
            ext(pw, ha - 0.01, ft, x + Math.max(0, px), py + 0.005, zf + (i % 2) * (ft + 0.004));
            puxador(x + Math.max(0, px), py + 0.005, pw, ha - 0.01, zf + (i % 2) * (ft + 0.004), i % 2 ? 'esq' : 'dir', true, 'meio');
          }, 0, 0, 0, (pv) => { if (i % 2 === 0) pv.position.x += Math.min(W / n, W - pw - Math.max(0, px)); });
        }
      } else {
        const pw = W / n;
        for (let i = 0; i < n; i++) {
          const x0 = x + i * pw + f / 2, w0 = pw - f;
          if (m.porta === 'basculante') {
            // Basculante abre para cima, pela dobradiça de cima
            abre(() => {
              ext(w0, ha - f, ft, x0, py + f / 2, zf);
              puxador(x0, py + f / 2, w0, ha - f, zf, 'meio', false, 'baixo');
            }, x0, py + ha - f / 2, zf, (pv) => { pv.rotation.x = -1.6; });
          } else {
            // Puxador do lado de abrir: portas em par abrem do meio; a dobradiça fica do outro lado
            const right = n === 1 ? true : i % 2 === 0;
            abre(() => {
              ext(w0, ha - f, ft, x0, py + f / 2, zf);
              puxador(x0, py + f / 2, w0, ha - f, zf, right ? 'dir' : 'esq', true, alto ? 'baixo' : 'cima');
            }, right ? x0 : x0 + w0, 0, zf, (pv) => { pv.rotation.y = right ? -1.75 : 1.75; });
          }
        }
      }
    }
  }


  /** Módulo montado peça por peça: desenha as peças da estrutura (editor por vãos). */
  function estrutura(m: Mod, x: number, y: number, W: number, D: number) {
    const k = 1 / 1000;
    const ge = geoEstr(m, esp);
    const pe = rodapeAlt(m) / 1000;
    if (pe) {
      const rz = D - 0.04, re = 0.02;
      box(W, pe, re, x, y, rz, rodM);
      if (m.rodape?.e) box(re, pe, rz, x, y, 0, rodM);
      if (m.rodape?.d) box(re, pe, rz, x + W - re, y, 0, rodM);
    }
    const open = !!mt.aberto?.(m);
    const lk = mt.pux?.(m);
    const puxM = lk?.cor ? new THREE.MeshStandardMaterial({ color: lk.cor, roughness: 0.35, metalness: 0.5 }) : dark;
    if (lk?.cor) (puxM as any).userData = { own: true };
    const cavaM = new THREE.MeshStandardMaterial({ color: '#1f1c19', roughness: 0.8 });
    const metal = new THREE.MeshStandardMaterial({ color: '#c8c8c8', metalness: 0.8, roughness: 0.3 });
    const pt = m.pux?.tipo ?? 'normal', ppos = m.pux?.pos ?? 'auto', pori = m.pux?.ori ?? 'auto';
    const alto = m.tipo === 'aereo' || !FLOOR.includes(m.tipo);
    const ft = FRONT / 1000;
    const puxa = (x0: number, y0: number, w: number, h: number, z: number, lado: 'dir' | 'esq' | 'meio', vDef: boolean, posDef: 'cima' | 'meio' | 'baixo') => {
      if (pt === 'sem') return;
      const pos = ppos === 'auto' ? posDef : ppos;
      if (pt === 'cava') { box(w - 0.01, 0.022, 0.004, x0 + 0.005, pos === 'baixo' ? y0 + 0.004 : y0 + h - 0.026, z + ft - 0.001, cavaM); return; }
      const vert = pori === 'auto' ? vDef : pori === 'v';
      const L = lk?.comp ? Math.min(lk.comp / 1000, (vert ? h : w) * 0.9) : Math.min(0.16, (vert ? h : w) * 0.4);
      const pw = vert ? 0.012 : L, ph = vert ? L : 0.012;
      const px = lado === 'meio' ? x0 + w / 2 - pw / 2 : lado === 'dir' ? x0 + w - 0.028 - pw : x0 + 0.028;
      const py = pos === 'cima' ? y0 + h - ph - 0.04 : pos === 'baixo' ? y0 + 0.04 : y0 + h / 2 - ph / 2;
      box(pw, ph, 0.02, px, py, z + ft, puxM);
    };
    // O que abre junto (porta com puxador, gaveta com a caixa) vai para um grupo que gira/anda.
    const grupos = new Map<string, { objs: THREE.Object3D[]; abre?: string; X: number; Y: number; Z: number; w: number; h: number; dz: number }>();
    for (const p of ge.partes) {
      const n0 = g.children.length;
      const X = x + p.x * k, Y = y + p.y * k, Z = p.z * k, w = p.w * k, h = p.h * k, d = p.d * k;
      const own = p.matId ? mt.por?.get(p.matId) : undefined;
      if (p.tubo) box(w, h, d, X, Y, Z, metal);
      else if (own) {
        box(w, h, d, X, Y, Z, own.m, own.t, true);
        if (p.mat === 'ext' && p.puxLado) puxa(X, Y, w, h, Z, p.puxLado, p.abre === 'e' || p.abre === 'd' || p.nome === 'Porta de correr', p.abre === 'b' ? 'baixo' : p.abre === 'g' ? 'cima' : alto ? 'baixo' : 'cima');
      } else if (p.mat === 'ext') {
        ext(w, h, d, X, Y, Z);
        const porta = p.abre === 'e' || p.abre === 'd' || p.nome === 'Porta de correr';
        if (p.puxLado) puxa(X, Y, w, h, Z, p.puxLado, porta, p.abre === 'b' ? 'baixo' : p.abre === 'g' ? 'cima' : alto ? 'baixo' : 'cima');
      } else int(w, h, d, X, Y, Z, p.mat !== 'fundo' || !!p.grupo);
      for (const o of g.children.slice(n0)) o.userData.parte = p.k;
      if (!open || !p.grupo) continue;
      const gr = grupos.get(p.grupo) ?? { objs: [], X, Y, Z, w, h, dz: 0 };
      if (p.mat === 'ext' && p.abre) Object.assign(gr, { abre: p.abre, X, Y, Z, w, h });
      if (p.nome === 'Lateral de gaveta') gr.dz = d;
      gr.objs.push(...g.children.slice(n0));
      grupos.set(p.grupo, gr);
    }
    for (const gr of grupos.values()) {
      if (!gr.abre) continue;
      const pv = new THREE.Group();
      if (gr.abre === 'e') { pv.position.set(gr.X, 0, gr.Z); pv.rotation.y = -1.75; }
      else if (gr.abre === 'd') { pv.position.set(gr.X + gr.w, 0, gr.Z); pv.rotation.y = 1.75; }
      else if (gr.abre === 'b') { pv.position.set(0, gr.Y + gr.h, gr.Z); pv.rotation.x = -1.6; }
      const pos = pv.position.clone();
      for (const o of gr.objs) { g.remove(o); o.position.sub(pos); pv.add(o); }
      if (gr.abre === 'g') pv.position.z += (gr.dz || D * 0.8) * 0.75;
      if (gr.abre === 'c') pv.position.x += gr.w - 0.03;
      g.add(pv);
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
