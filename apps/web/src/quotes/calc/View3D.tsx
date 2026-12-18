import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { getToken } from '../../api';
import { CalcAmb, MatPrice, Mod, ModTipo } from './calcModel';

/**
 * Vista 3D dos módulos da calculadora: mesmas medidas, portas, gavetas e prateleiras, com a foto das chapas.
 * Não tem a posição real no ambiente (o vendedor não desenha a planta): os módulos de chão ficam lado a lado
 * e os aéreos/nichos numa fileira em cima, na ordem da lista.
 */
export type View3DHandle = { snapshot: () => string | null };

const FLOOR: ModTipo[] = ['balcao', 'gaveteiro', 'torre', 'roupeiro', 'painel'];
const TOP_LINE = 2200; // altura do topo dos aéreos (mm)
const GAV_ALT = 180;
const FRONT = 18; // espessura das frentes (mm)

const photoCache = new Map<string, Promise<string | null>>();
/** Foto da chapa como endereço local (blob), para usar de textura. */
function photo(id: string) {
  if (!photoCache.has(id)) {
    photoCache.set(id, fetch(`/api/orcamentos/foto-material/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } })
      .then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : null)).catch(() => null));
  }
  return photoCache.get(id)!;
}

type Mats = { int: THREE.Material; ext: THREE.Material; extTex: THREE.Texture | null; intTex: THREE.Texture | null };

export const View3D = forwardRef<View3DHandle, { a: CalcAmb; mats: MatPrice[]; height?: number }>(function View3D({ a, mats, height = 460 }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const st = useRef<{ r: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.PerspectiveCamera; ctl: OrbitControls; group: THREE.Group | null } | null>(null);
  const fitted = useRef(false);

  useImperativeHandle(ref, () => ({
    snapshot() {
      const s = st.current;
      if (!s) return null;
      s.r.render(s.scene, s.cam);
      return s.r.domElement.toDataURL('image/jpeg', 0.9);
    },
  }), []);

  // Cena, câmera e luz (uma vez)
  useEffect(() => {
    const el = host.current!;
    const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(r.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f4f1ec');
    scene.add(new THREE.HemisphereLight('#ffffff', '#b9b2a6', 1.4));
    const sun = new THREE.DirectionalLight('#ffffff', 1.6);
    sun.position.set(-2, 4, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 });
    scene.add(sun);
    const cam = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
    const ctl = new OrbitControls(cam, r.domElement);
    ctl.enableDamping = true;
    ctl.maxPolarAngle = Math.PI / 2 - 0.02;
    st.current = { r, scene, cam, ctl, group: null };
    let raf = 0;
    const loop = () => { ctl.update(); r.render(scene, cam); raf = requestAnimationFrame(loop); };
    const size = () => {
      const w = el.clientWidth || 600, h = el.clientHeight || height;
      r.setSize(w, h, false);
      r.domElement.style.width = '100%';
      r.domElement.style.height = '100%';
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(el);
    loop();
    return () => { cancelAnimationFrame(raf); ro.disconnect(); ctl.dispose(); r.dispose(); el.innerHTML = ''; st.current = null; };
  }, [height]);

  // Módulos (refaz quando muda alguma coisa)
  useEffect(() => {
    let alive = true;
    const s = st.current;
    if (!s) return;
    const mi = mats.find((m) => m.id === a.matInt);
    const me = mats.find((m) => m.id === a.matExt) ?? mi;
    const esp = mi?.thicknessMm || 15;
    (async () => {
      const [ti, te] = await Promise.all([mi ? photo(mi.id) : null, me ? photo(me.id) : null]);
      if (!alive) return;
      const load = (url: string | null) => {
        if (!url) return null;
        const t = new THREE.TextureLoader().load(url);
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        return t;
      };
      const intTex = load(ti), extTex = load(te);
      const m: Mats = {
        intTex, extTex,
        int: new THREE.MeshStandardMaterial({ color: intTex ? '#ffffff' : '#ece7de', map: intTex ?? undefined, roughness: 0.75 }),
        ext: new THREE.MeshStandardMaterial({ color: extTex ? '#ffffff' : '#b9895a', map: extTex ?? undefined, roughness: 0.6 }),
      };
      const g = build(a, esp, m);
      if (s.group) { s.scene.remove(s.group); disposeGroup(s.group); }
      s.group = g;
      s.scene.add(g);
      if (!fitted.current || !a.mods.length) { fit(s.cam, s.ctl, g); fitted.current = a.mods.length > 0; }
    })();
    return () => { alive = false; };
  }, [a, mats]);

  return (
    <div className="calc-3d">
      <div ref={host} className="calc-3d-canvas" style={{ height }} />
      <div className="calc-3d-bar">
        <span className="muted small">Arraste para girar, roda do mouse para aproximar, botão direito para mover.</span>
        <button className="mini" onClick={() => { const s = st.current; if (s?.group) fit(s.cam, s.ctl, s.group); }}>Centralizar</button>
      </div>
    </div>
  );
});

function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => { const x = o as THREE.Mesh; x.geometry?.dispose(); });
}

/** Câmera de frente, um pouco à esquerda e de cima, enquadrando tudo. */
function fit(cam: THREE.PerspectiveCamera, ctl: OrbitControls, g: THREE.Object3D) {
  // Só os móveis (parede e chão ficam de fora do enquadramento)
  const box = new THREE.Box3();
  g.children.forEach((o) => { if (!o.userData.bg) box.expandByObject(o); });
  if (box.isEmpty()) { cam.position.set(0, 1.4, 4); ctl.target.set(0, 1, 0); return; }
  const c = box.getCenter(new THREE.Vector3());
  const sz = box.getSize(new THREE.Vector3());
  const r = Math.max(sz.x, sz.y * 1.4, 1.2);
  const d = (r / (2 * Math.tan((cam.fov * Math.PI) / 360))) * 1.05 + sz.z;
  cam.position.set(c.x - r * 0.28, Math.max(1.3, c.y + r * 0.18), c.z + d);
  ctl.target.copy(c);
  ctl.update();
}

/** Monta os módulos em metros. Origem: canto esquerdo, chão, parede. */
function build(a: CalcAmb, esp: number, mt: Mats) {
  const g = new THREE.Group();
  const T = esp / 1000;
  const lines = new THREE.LineBasicMaterial({ color: '#3b342c', transparent: true, opacity: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: '#2d2a26', metalness: 0.6, roughness: 0.35 });
  const shadow = new THREE.MeshStandardMaterial({ color: '#d9d2c6', roughness: 0.9 });

  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, tex?: THREE.Texture | null, edges = false) => {
    if (w <= 0 || h <= 0 || d <= 0) return;
    let m = mat;
    if (tex) {
      // Textura proporcional ao tamanho da peça (cada foto vale ~60 cm de chapa).
      const t = tex.clone();
      t.needsUpdate = true;
      t.repeat.set(Math.max(w, d) / 0.6, Math.max(h, d) / 0.6);
      m = (mat as THREE.MeshStandardMaterial).clone();
      (m as THREE.MeshStandardMaterial).map = t;
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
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

  const list: Mod[] = [];
  a.mods.forEach((m) => { for (let i = 0; i < Math.max(0, Math.min(20, Math.round(m.qtd))); i++) list.push(m); });
  let xf = 0, xu = 0, floorH = 0;
  const tampos: Mod[] = [];
  for (const m of list) {
    const W = m.l / 1000, H = m.a / 1000, D = m.p / 1000;
    if (m.tipo === 'tampo') { tampos.push(m); continue; }
    if (m.tipo === 'painel') { ext(W, H, FRONT / 1000, xf, 0, 0); xf += W; continue; }
    if (m.tipo === 'prateleira') { ext(W, FRONT / 1000, D, xu, 1.3, 0); xu += W; continue; }
    const floor = FLOOR.includes(m.tipo);
    const x = floor ? xf : xu;
    const y = floor ? 0 : Math.max(1.3, TOP_LINE / 1000 - H);
    if (floor) { xf += W; if (m.tipo === 'balcao' || m.tipo === 'gaveteiro') floorH = Math.max(floorH, H); } else xu += W;
    caixa(m, x, y, W, H, D);
  }
  // Tampos em cima dos balcões, a partir da esquerda
  let xt = 0;
  for (const m of tampos) {
    const W = m.l / 1000, D = m.p / 1000, th = Math.max(0.012, (m.a || 18) / 1000);
    ext(W, th, D + (FRONT + 10) / 1000, xt, floorH || 0.9, 0);
    xt += W;
  }
  // Parede e chão
  const span = Math.max(xf, xu, xt, 1.5) + 0.8;
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(span + 2, 2.7), new THREE.MeshStandardMaterial({ color: '#f7f5f1', roughness: 1 }));
  wall.position.set(span / 2 - 0.4, 1.35, -0.001);
  wall.receiveShadow = true;
  wall.userData.bg = true;
  g.add(wall);
  const floorM = new THREE.Mesh(new THREE.PlaneGeometry(span + 2, 3), shadow);
  floorM.rotation.x = -Math.PI / 2;
  floorM.position.set(span / 2 - 0.4, 0, 1.5);
  floorM.receiveShadow = true;
  floorM.userData.bg = true;
  g.add(floorM);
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
