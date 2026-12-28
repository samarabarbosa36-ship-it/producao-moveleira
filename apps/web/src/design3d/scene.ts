import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { getToken } from '../api';
import { type Mat3D, type Modulo3D, modulo, paredes, type Peca3D, type Ponto, type Projeto3D, type Sala } from '../../../api/src/design3d/engine';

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

export type Pintura = Map<string, THREE.MeshStandardMaterial>;
/** Prepara as chapas usadas no projeto (com a foto do cadastro, quando tem). */
export async function pintar(d: Projeto3D, mats: Mat3D[]): Promise<Pintura> {
  const ids = new Set([d.mats.caixa, d.mats.frente, d.mats.fundo, ...d.mods.flatMap((m) => [m.matCaixa, m.matFrente])].filter(Boolean) as string[]);
  // O fundo pode sair da chapa de 6 mm de mesmo nome.
  for (const m of d.mods) { const f = modulo(m, d, mats).mats.fundo; if (f) ids.add(f.id); }
  const out: Pintura = new Map();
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
const reserva = { caixa: lisa(COR.caixa), frente: lisa(COR.frente), fundo: lisa(COR.fundo) };

/** Caixa com a foto no tamanho real e o veio no sentido do comprimento da peça. */
function geoPeca(w: number, h: number, d: number, veio: 0 | 1 | 2) {
  const g = new THREE.BoxGeometry(w, h, d);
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

export type Vista = { aberto?: boolean; explodir?: number; puxador?: boolean; tampo?: string };
export function desenharModulo(m: Modulo3D, d: Projeto3D, mats: Mat3D[], tintas: Pintura, v: Vista = {}): THREE.Group {
  const g = new THREE.Group();
  g.name = `M${m.n} ${m.nome}`;
  const r = modulo(m, d, mats);
  const k = 1 / 1000, rod = m.rodape * k;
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
    const t = r.mats[p.grupo], mat = (t && tintas.get(t.id)) ?? reserva[p.grupo];
    const veio = ([w, h, dp].reduce((b, q, i) => (Math.abs(q - p.c) < Math.abs([w, h, dp][b] - p.c) ? i : b), 0)) as 0 | 1 | 2;
    const mesh = new THREE.Mesh(geoPeca(w * k, h * k, dp * k, veio), mat);
    mesh.name = `M${m.n} ${p.nome}`;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData = { mod: m.id, ref: p.ref };
    const c = [x + w / 2, y + h / 2, z + dp / 2];
    mesh.position.set((c[0] + (c[0] - cen[0]) * ex) * k, rod + (c[1] + (c[1] - cen[1]) * ex) * k, (c[2] + (c[2] - cen[2]) * ex * 1.6) * k);
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), linha);
    mesh.add(l);
    if (v.puxador && p.grupo === 'frente' && p.abre) puxa(mesh, p, w * k, h * k, dp * k);
    if (!v.aberto || !p.abre || ex) { g.add(mesh); continue; }
    if (p.abre === 'g') { mesh.position.z += 0.32; g.add(mesh); continue; }
    const pv = eixos.get(p.ref) ?? new THREE.Group();
    pv.position.set((p.abre === 'e' ? x : x + w) * k, 0, z * k);
    mesh.position.sub(pv.position);
    pv.rotation.y = p.abre === 'e' ? -1.75 : 1.75;
    pv.add(mesh);
    g.add(pv);
  }
  if (v.tampo && !ex) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(m.l * k, 0.03, (m.p + 45) * k), lisa(v.tampo, { roughness: 0.25, name: 'Tampo' }));
    b.position.set((m.l * k) / 2, rod + m.a * k + 0.015, ((m.p + 45) * k) / 2);
    b.castShadow = b.receiveShadow = true;
    b.name = `M${m.n} Tampo`;
    b.userData = { mod: m.id };
    g.add(b);
  }
  if (rod > 0 && !ex) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(m.l * k, rod, 0.02), madeira);
    b.position.set((m.l * k) / 2, rod / 2, (m.p - 50) * k);
    b.castShadow = b.receiveShadow = true;
    b.name = `M${m.n} Rodapé`;
    b.userData = { mod: m.id };
    g.add(b);
  }
  return g;
}
function puxa(alvo: THREE.Mesh, p: Peca3D, w: number, h: number, e: number) {
  const deitado = p.abre === 'g';
  const L = Math.min(0.16, (deitado ? w : h) * 0.4);
  const b = new THREE.Mesh(new THREE.BoxGeometry(deitado ? L : 0.012, deitado ? 0.012 : L, 0.022), metal);
  b.position.set(deitado ? 0 : (p.abre === 'e' ? 1 : -1) * (w / 2 - 0.04), deitado ? h / 2 - 0.04 : h / 2 - L / 2 - 0.05, e / 2 + 0.011);
  b.castShadow = true;
  b.userData = alvo.userData;
  alvo.add(b);
}
export function lugar(g: THREE.Object3D, m: Pick<Modulo3D, 'parede' | 's'>, s: Sala) {
  const w = paredes(s).find((x) => x.i === m.parede);
  g.visible = !!w;
  if (!w) return;
  g.position.set((w.a.x + w.dir.x * m.s) / 1000, 0, (w.a.y + w.dir.y * m.s) / 1000);
  g.rotation.y = -Math.atan2(w.dir.y, w.dir.x);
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
function prisma(pts: Ponto[], y: number, alt: number, mat: THREE.Material, nome: string) {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x / 1000, p.y / 1000))), { depth: alt, bevelEnabled: false });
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
export function desenharSala(s: Sala): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Ambiente';
  g.userData.bg = true;
  g.add(prisma(chaoDe(s), -0.06, 0.06, lisa('#dcd7cf', { roughness: 0.95, name: 'Piso' }), 'chao'));
  const f = porFora(s), n = s.pts.length;
  for (const w of paredes(s)) {
    const j = (w.i + 1) % n, q = [s.pts[w.i], s.pts[j], f[j], f[w.i]];
    const p = prisma(q, 0, s.alt / 1000, lisa('#f3f1ee', { roughness: 1, name: 'Parede' }), 'parede');
    const topo = prisma(q, s.alt / 1000, 0.012, lisa('#c9c3b9', { roughness: 1 }), 'borda');
    const sub = new THREE.Group();
    sub.name = `Parede ${w.i + 1}`;
    sub.userData = { parede: w.i, a: w.a, dentro: w.dentro };
    sub.add(p, topo);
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
  g.add(desenharSala(d.sala));
  for (const m of d.mods) {
    const x = desenharModulo(m, d, mats, tintas, { tampo: d.tampo, ...v });
    lugar(x, m, d.sala);
    if (x.visible) g.add(x);
  }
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
export function criarPalco(el: HTMLElement) {
  const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  r.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFShadowMap;
  r.outputColorSpace = THREE.SRGBColorSpace;
  el.appendChild(r.domElement);
  const cena = new THREE.Scene();
  cena.background = new THREE.Color('#eef0f7');
  cena.add(new THREE.HemisphereLight('#ffffff', '#b9b2a6', 1.35));
  const sol = new THREE.DirectionalLight('#ffffff', 1.7);
  sol.castShadow = true;
  sol.shadow.mapSize.set(1024, 1024);
  sol.shadow.normalBias = 0.02;
  cena.add(sol, sol.target);
  const cam = new THREE.PerspectiveCamera(40, 1, 0.05, 200);
  const ctl = new OrbitControls(cam, r.domElement);
  ctl.enableDamping = true;
  ctl.maxPolarAngle = Math.PI / 2 - 0.02;

  const mods = new Map<string, THREE.Group>(), chaves = new Map<string, string>();
  let sala: THREE.Group | null = null, salaK = '', tintas: Pintura = new Map(), tintaK = '', vez = 0;
  let marca: THREE.LineSegments | null = null, alvo: { mod: string; ref?: string } | null = null;
  let sujo = true, raf = 0;
  const mexeu = () => { sujo = true; };
  ctl.addEventListener('change', mexeu);
  const laco = () => {
    ctl.update();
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
  const marcar = () => {
    if (marca) { marca.removeFromParent(); marca.geometry.dispose(); (marca.material as THREE.Material).dispose(); marca = null; }
    const g = alvo && mods.get(alvo.mod);
    if (g) {
      // Contorno no sistema do próprio módulo: acompanha o giro da parede.
      let o: THREE.Object3D = g;
      if (alvo!.ref) g.traverse((x) => { if (x.userData.ref === alvo!.ref && x.parent?.userData.ref !== alvo!.ref) o = x; });
      g.updateMatrixWorld(true);
      const inv = o.matrixWorld.clone().invert(), b = new THREE.Box3();
      o.traverse((x) => { const q = x as THREE.Mesh; if (!q.isMesh) return; q.geometry.computeBoundingBox(); b.union(q.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, q.matrixWorld))); });
      const c = b.getCenter(new THREE.Vector3()), t = b.getSize(new THREE.Vector3()).addScalar(0.006), cx = new THREE.BoxGeometry(t.x, t.y, t.z);
      marca = new THREE.LineSegments(new THREE.EdgesGeometry(cx), new THREE.LineBasicMaterial({ color: alvo!.ref ? 0xdc2626 : 0x2563eb, depthTest: false }));
      cx.dispose();
      marca.position.copy(c);
      marca.renderOrder = 9;
      o.add(marca);
    }
    sujo = true;
  };

  return {
    cam, ctl, mexeu,
    /** Põe na tela o projeto (só refaz o que mudou). */
    async mostrar(d: Projeto3D, mats: Mat3D[], v: Vista & { abertos?: string[]; so?: string } = {}) {
      const eu = ++vez;
      const tk = JSON.stringify([d.mats, d.mods.map((m) => [m.matCaixa, m.matFrente, m.tipo, m.fundo]), mats.length]);
      let novas: Pintura | null = null;
      if (tk !== tintaK) { novas = await pintar(d, mats); if (eu !== vez) return; }
      const refaz = !!novas;
      if (novas) { tintas = novas; tintaK = tk; }
      const sk = JSON.stringify(d.sala);
      if (sk !== salaK) {
        if (sala) { cena.remove(sala); soltar(sala); }
        sala = desenharSala(d.sala);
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
        const { parede: _p, s: _s, ...forma } = m;
        const vm: Vista = { aberto: v.aberto || v.abertos?.includes(m.id), explodir: v.explodir, puxador: v.puxador, tampo: v.tampo };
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
        if (v.so && v.so !== m.id) g.visible = false; // separar as peças de um módulo: os outros saem da frente
      }
      for (const [id, g] of [...mods]) if (!ids.has(id)) { cena.remove(g); soltar(g); mods.delete(id); chaves.delete(id); }
      marcar();
    },
    /** Move na tela enquanto arrasta (sem gravar). */
    mover(id: string, p: Pick<Modulo3D, 'parede' | 's'>, s: Sala) { const g = mods.get(id); if (g) { lugar(g, p, s); sujo = true; } },
    destacar(a: { mod: string; ref?: string } | null) { alvo = a; marcar(); },
    /** Módulo e peça embaixo do dedo/mouse. */
    pegar(cx: number, cy: number): { mod: string; ref?: string } | null {
      const h = raio(cx, cy).intersectObjects([...mods.values()].filter((g) => g.visible), true).find((x) => (x.object as THREE.Mesh).isMesh);
      return h ? { mod: h.object.userData.mod, ref: h.object.userData.ref } : null;
    },
    /** Ponto do chão (mm, em planta) embaixo do dedo/mouse. */
    chao(cx: number, cy: number): Ponto | null {
      const p = new THREE.Vector3();
      return raio(cx, cy).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p) ? { x: p.x * 1000, y: p.z * 1000 } : null;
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
        const dir = new THREE.Vector3((ux - uy * 0.35) * 1.2, 0.95, (uy + ux * 0.35) * 1.2).normalize();
        const cantos = c.flatMap((p) => [0, 1].map((h) => new THREE.Vector3(p.x / 1000, h, p.y / 1000)));
        for (let q = 2.2; q < 80; q *= 1.05) {
          cam.position.copy(ctl.target).addScaledVector(dir, q);
          cam.lookAt(ctl.target);
          cam.updateMatrixWorld(true);
          if (cantos.every((v) => { const n = v.clone().project(cam); return Math.abs(n.x) < 0.95 && Math.abs(n.y) < 0.9 && n.z < 1; })) break;
        }
      }
      ctl.update();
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
      cancelAnimationFrame(raf); ro.disconnect(); ctl.dispose();
      mods.forEach(soltar);
      if (sala) soltar(sala);
      vez++;
      r.dispose(); r.forceContextLoss(); el.innerHTML = '';
    },
  };
}
