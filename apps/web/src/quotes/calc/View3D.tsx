import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CalcAmb, CalcCfg, MatPrice, ProdPrice } from './calcModel';
import { autoLayout, disposeGroup, loadMats, placedAll, roomLayout } from './build3d';

/**
 * Vista 3D dos módulos da calculadora: mesmas medidas, portas, gavetas e prateleiras, com a foto das chapas.
 * Se o ambiente foi montado no "Montar em 3D", cada módulo fica no seu lugar da sala; senão os de chão ficam lado a lado
 * e os aéreos/nichos numa fileira em cima, na ordem da lista.
 */
export type View3DHandle = { snapshot: () => string | null; view: () => { cam: THREE.PerspectiveCamera; target: THREE.Vector3 } | null };

export const View3D = forwardRef<View3DHandle, { a: CalcAmb; mats: MatPrice[]; height?: number; cfg?: CalcCfg; prods?: ProdPrice[] }>(function View3D({ a, mats, height = 460, cfg, prods }, ref) {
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
    view() {
      const s = st.current;
      return s ? { cam: s.cam, target: s.ctl.target.clone() } : null;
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
    (async () => {
      const { m, esp } = await loadMats(a, mats, cfg, prods);
      if (!alive) return;
      const g = placedAll(a) ? roomLayout(a, esp, m) : autoLayout(a, esp, m);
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

/** Câmera de frente, um pouco à esquerda e de cima, enquadrando tudo. */
export function fit(cam: THREE.PerspectiveCamera, ctl: OrbitControls, g: THREE.Object3D) {
  // Só os móveis (parede e chão ficam de fora do enquadramento)
  const box = new THREE.Box3();
  g.children.forEach((o) => { if (!o.userData.bg) box.expandByObject(o); });
  if (box.isEmpty()) g.children.forEach((o) => box.expandByObject(o));
  if (box.isEmpty()) { cam.position.set(0, 1.4, 4); ctl.target.set(0, 1, 0); return; }
  const c = box.getCenter(new THREE.Vector3());
  const sz = box.getSize(new THREE.Vector3());
  const r = Math.max(sz.x, sz.y * 1.4, 1.2);
  const d = (r / (2 * Math.tan((cam.fov * Math.PI) / 360))) * 1.05 + sz.z;
  cam.position.set(c.x - r * 0.28, Math.max(1.3, c.y + r * 0.18), c.z + d);
  ctl.target.copy(c);
  ctl.update();
}
