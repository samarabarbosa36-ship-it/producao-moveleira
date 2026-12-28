import * as THREE from 'three';

/** Onde o mouse gruda: canto, meio ou beira do que está desenhado; e as bolinhas que mostram isso, como no SketchUp. */
export type Ima = 'canto' | 'meio' | 'beira' | 'face';
type Reta = { a: THREE.Vector3; b: THREE.Vector3; dono: THREE.Object3D };
export type Grude = { p: THREE.Vector3; ima: Ima };
const NOME: Record<Ima, string> = { canto: 'Canto', meio: 'Meio', beira: 'Na beira', face: '' };
const COR: Record<Ima, string> = { canto: '#16a34a', meio: '#0891b2', beira: '#dc2626', face: '#2563eb' };

/** Todas as linhas dos objetos, no lugar em que estão. */
export function retas(objs: THREE.Object3D[], soMalha: boolean): Reta[] {
  const out: Reta[] = [];
  for (const dono of objs) {
    dono.updateMatrixWorld(true);
    dono.traverse((x) => {
      const m = x as THREE.Mesh, l = x as THREE.LineSegments;
      let g: THREE.BufferGeometry | null = null, minha = false;
      if (soMalha) { if (m.isMesh && x.name !== 'borda') { g = new THREE.EdgesGeometry(m.geometry); minha = true; } } else if (l.isLineSegments && x.name !== 'marca') g = l.geometry;
      const at = g?.getAttribute('position');
      if (at) for (let i = 0; i + 1 < at.count; i += 2) {
        const a = new THREE.Vector3().fromBufferAttribute(at, i).applyMatrix4(x.matrixWorld), b = new THREE.Vector3().fromBufferAttribute(at, i + 1).applyMatrix4(x.matrixWorld);
        if (Math.max(a.y, b.y) > -0.01 && Math.min(a.y, b.y) > -0.01) out.push({ a, b, dono });
      }
      if (minha) g!.dispose();
    });
  }
  return out;
}

/** O melhor lugar para grudar perto do mouse. "fortes" = cantos do módulo inteiro, que ganham dos cantos de cada peça. */
export function grudar(cx: number, cy: number, cam: THREE.PerspectiveCamera, b: DOMRect, linhas: Reta[], fortes: THREE.Vector3[], aparece: (p: THREE.Vector3) => boolean): Grude | null {
  cam.updateMatrixWorld();
  const M = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), q = new THREE.Vector4();
  const tela = (p: THREE.Vector3) => { q.set(p.x, p.y, p.z, 1).applyMatrix4(M); return q.w < cam.near ? null : { x: b.left + ((q.x / q.w + 1) / 2) * b.width, y: b.top + ((1 - q.y / q.w) / 2) * b.height, w: q.w }; };
  const c: { p: THREE.Vector3; ima: Ima; n: number }[] = [], vistos = new Set<string>();
  const soma = (p: THREE.Vector3, ima: Ima, n: number) => { const k = ima + [p.x, p.y, p.z].map((v) => Math.round(v * 1000)).join(); if (!vistos.has(k)) { vistos.add(k); c.push({ p, ima, n }); } };
  for (const p of fortes) { const t = tela(p), d = t ? Math.hypot(t.x - cx, t.y - cy) : 99; if (d < 18) soma(p, 'canto', d - 8); }
  for (const l of linhas) {
    if (!l.dono.visible) continue;
    const A = tela(l.a), B = tela(l.b);
    if (!A || !B) continue;
    const dx = B.x - A.x, dy = B.y - A.y, q2 = dx * dx + dy * dy, t = q2 ? Math.max(0, Math.min(1, ((cx - A.x) * dx + (cy - A.y) * dy) / q2)) : 0;
    if (Math.hypot(A.x + dx * t - cx, A.y + dy * t - cy) > 14) continue;
    const da = Math.hypot(A.x - cx, A.y - cy), db = Math.hypot(B.x - cx, B.y - cy);
    if (da < 14) soma(l.a, 'canto', da);
    if (db < 14) soma(l.b, 'canto', db);
    if (q2 > 60 * 60) { const m = l.a.clone().lerp(l.b, 0.5), s = tela(m), d = s ? Math.hypot(s.x - cx, s.y - cy) : 99; if (d < 10) soma(m, 'meio', d + 20); }
    const na = Math.hypot(A.x + dx * t - cx, A.y + dy * t - cy);
    if (na < 7) soma(l.a.clone().lerp(l.b, (t * A.w) / ((1 - t) * B.w + t * A.w)), 'beira', na + 40);
  }
  c.sort((x, y) => x.n - y.n);
  for (const x of c.slice(0, 12)) if (aparece(x.p)) return { p: x.p, ima: x.ima };
  return null;
}

const disco = (dentro: string, fora: string) => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.beginPath(); g.arc(32, 32, 27, 0, 7); g.fillStyle = fora; g.fill();
  g.beginPath(); g.arc(32, 32, 19, 0, 7); g.fillStyle = dentro; g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};
/** As bolinhas na tela: pequenas nos cantos do que está embaixo do mouse; grande onde o clique vai cair. */
export function bolinhas(cena: THREE.Scene, el: HTMLElement, escala: number) {
  const pontos = (mapa: THREE.Texture, size: number, ordem: number) => {
    const p = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ map: mapa, size: size * escala, sizeAttenuation: false, depthTest: false, depthWrite: false, transparent: true }));
    p.renderOrder = ordem; p.frustumCulled = false; p.visible = false;
    cena.add(p);
    return p;
  };
  const peq = pontos(disco('#ffffff', '#2563eb'), 11, 11), mapas = Object.fromEntries(Object.entries(COR).map(([k, c]) => [k, disco(c, '#ffffff')])) as unknown as Record<Ima, THREE.Texture>, alvo = pontos(mapas.canto, 18, 12);
  const nome = document.createElement('div');
  nome.className = 'p3-ima';
  nome.hidden = true;
  el.appendChild(nome);
  return {
    cantos(l: THREE.Vector3[]) { peq.visible = l.length > 0; if (l.length) { peq.geometry.dispose(); peq.geometry = new THREE.BufferGeometry().setFromPoints(l); } },
    alvo(g: Grude | null, x = 0, y = 0, texto?: string) {
      alvo.visible = !!g;
      const t = g ? texto ?? NOME[g.ima] : '';
      nome.hidden = !t;
      if (!g) return;
      alvo.geometry.dispose();
      alvo.geometry = new THREE.BufferGeometry().setFromPoints([g.p]);
      const m = alvo.material as THREE.PointsMaterial;
      m.map = mapas[g.ima];
      m.size = (g.ima === 'face' ? 11 : 18) * escala;
      if (t) { nome.textContent = t; nome.style.transform = `translate(${Math.round(x + 18)}px, ${Math.round(y - 30)}px)`; nome.style.setProperty('--ima', COR[g.ima]); }
    },
    fim() { nome.remove(); for (const p of [peq, alvo]) { p.geometry.dispose(); (p.material as THREE.PointsMaterial).map?.dispose(); (p.material as THREE.Material).dispose(); } },
  };
}
