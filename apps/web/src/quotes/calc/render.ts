import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { CalcAmb, CalcCfg, MatPrice, ProdPrice } from './calcModel';
import { autoLayout, disposeGroup, loadMats, placedAll, roomLayout } from './build3d';

/**
 * "Render bonito" grátis, feito no próprio navegador: a mesma cena do 3D, mas com luz de ambiente (reflexos),
 * sombras macias, sombra de contato nos cantos (oclusão), piso de porcelanato e cores de foto.
 * Não é foto (isso só a IA faz), mas fica bem melhor que a maquete para mandar ao cliente.
 */

/** Espera a foto da chapa carregar (senão o render sai sem textura). */
function waitTex(t: THREE.Texture | null, ms = 6000) {
  return new Promise<void>((ok) => {
    if (!t) return ok();
    const t0 = Date.now();
    const chk = () => {
      const img = t.image as HTMLImageElement | undefined;
      if ((img && (img.complete ?? true) && (img.width || (img as any).naturalWidth)) || Date.now() - t0 > ms) ok();
      else setTimeout(chk, 60);
    };
    chk();
  });
}

/** Piso de porcelanato claro 90×90 cm (desenhado na hora, sem baixar nada). */
function floorTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#c9c1b5';
  g.fillRect(0, 0, 512, 512);
  // leve variação de cor, como pedra
  for (let i = 0; i < 2600; i++) {
    const v = 200 + Math.floor(Math.random() * 30);
    g.fillStyle = `rgba(${v},${v - 4},${v - 10},0.18)`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 2 + Math.random() * 8, 2 + Math.random() * 8);
  }
  g.strokeStyle = '#a39a8d';
  g.lineWidth = 3;
  g.strokeRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

export type RenderOpts = { w?: number; h?: number; parede?: string; cfg?: CalcCfg; prods?: ProdPrice[] };

/** Desenha a cena vista pela câmera dada e devolve a imagem (JPEG, data URL). */
export async function renderBonito(a: CalcAmb, mats: MatPrice[], from: THREE.PerspectiveCamera, target: THREE.Vector3, o: RenderOpts = {}): Promise<string> {
  const { m, esp } = await loadMats(a, mats, o.cfg, o.prods);
  await Promise.all([waitTex(m.intTex), waitTex(m.extTex)]);
  const g = placedAll(a) ? roomLayout(a, esp, m) : autoLayout(a, esp, m);
  try { return renderGrupo(g, from, target, o); } finally { disposeGroup(g); }
}

/**
 * Desenha qualquer grupo 3D já pronto (com as texturas carregadas). Espera malhas 'chao', 'parede' e 'borda' para o ambiente
 * e troca os materiais delas: passe um grupo só para isso.
 */
export function renderGrupo(g: THREE.Object3D, from: THREE.PerspectiveCamera, target: THREE.Vector3, o: Pick<RenderOpts, 'w' | 'h' | 'parede'> = {}): string {
  const w = o.w ?? 1920, h = o.h ?? 1080;
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  r.setPixelRatio(1);
  r.setSize(w, h, false);
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 0.8;
  r.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e8e4de');
  const pm = new THREE.PMREMGenerator(r);
  const envScene = new RoomEnvironment();
  const env = pm.fromScene(envScene, 0.04).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.35;

  scene.add(g);
  const floorT = floorTex();
  const own: THREE.Material[] = [];
  g.traverse((x) => {
    if ((x as THREE.LineSegments).isLineSegments) { x.visible = false; return; }
    const mesh = x as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Pedra, piso e tinta escolhidos no projeto ficam como estão.
    if (mesh.userData.pintado) { mesh.castShadow = !!mesh.userData.bloco; return; }
    const isFloor = mesh.name === 'chao' || (mesh.userData.bg && (mesh.geometry as THREE.PlaneGeometry).type === 'PlaneGeometry' && Math.abs(mesh.rotation.x + Math.PI / 2) < 0.01);
    if (isFloor) {
      const t = floorT.clone();
      t.needsUpdate = true;
      const sz = new THREE.Box3().setFromObject(mesh).getSize(new THREE.Vector3());
      t.repeat.set(Math.max(1, sz.x / 0.9), Math.max(1, sz.z / 0.9));
      const fm = new THREE.MeshStandardMaterial({ map: t, roughness: 0.35, metalness: 0 });
      own.push(fm);
      mesh.material = fm;
      mesh.castShadow = false;
    } else if (mesh.name === 'borda') {
      mesh.visible = false;
    } else if (mesh.name === 'parede' || mesh.userData.bg || mesh.parent?.userData.bg) {
      const wm = new THREE.MeshStandardMaterial({ color: new THREE.Color(o.parede ?? '#f1eee9').multiplyScalar(0.9), roughness: 0.95 });
      own.push(wm);
      mesh.material = wm;
      mesh.castShadow = false;
    } else {
      const mt = mesh.material as THREE.MeshStandardMaterial;
      if (mt?.isMeshStandardMaterial && mt.metalness < 0.3) { mt.roughness = mt.map ? 0.5 : 0.6; mt.envMapIntensity = 0.8; }
    }
  });

  // Luzes: sol entrando pela janela (sombra macia) + luz de preenchimento
  const box = new THREE.Box3();
  g.children.forEach((c) => { if (!c.userData.bg) box.expandByObject(c); });
  if (box.isEmpty()) box.setFromObject(g);
  const c = box.getCenter(new THREE.Vector3());
  const sz = box.getSize(new THREE.Vector3());
  const R = Math.max(sz.x, sz.z, 2) * 0.9 + 1;
  scene.add(new THREE.HemisphereLight('#ffffff', '#b5ab9c', 0.25));
  const sun = new THREE.DirectionalLight('#fff3e2', 2.0);
  sun.position.set(c.x + R * 0.55, c.y + R * 1.4, c.z + R * 1.1);
  sun.target.position.copy(c);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.radius = 5;
  sun.shadow.blurSamples = 16;
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.015;
  Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 0.1, far: R * 5 });
  scene.add(sun, sun.target);
  const fill = new THREE.DirectionalLight('#e3ebff', 0.45);
  fill.position.set(c.x - R, c.y + R * 0.6, c.z + R);
  scene.add(fill);

  const cam = from.clone();
  cam.aspect = w / h;
  cam.updateProjectionMatrix();
  cam.lookAt(target);

  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
  const comp = new EffectComposer(r, rt);
  comp.setSize(w, h);
  comp.addPass(new RenderPass(scene, cam));
  const ao = new GTAOPass(scene, cam, w, h);
  ao.blendIntensity = 1;
  ao.updateGtaoMaterial({ radius: 0.5, distanceFallOff: 1, thickness: 1, scale: 1 });
  comp.addPass(ao);
  comp.addPass(new OutputPass());
  comp.render();
  const url = r.domElement.toDataURL('image/jpeg', 0.92);

  comp.dispose();
  ao.dispose();
  rt.dispose();
  env.dispose();
  pm.dispose();
  envScene.traverse((x) => { (x as THREE.Mesh).geometry?.dispose(); });
  floorT.dispose();
  own.forEach((x) => { (x as THREE.MeshStandardMaterial).map?.dispose(); x.dispose(); });
  r.dispose();
  r.forceContextLoss();
  return url;
}
