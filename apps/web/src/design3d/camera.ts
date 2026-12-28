import * as THREE from 'three';

/**
 * A vista andando igual à do SketchUp:
 * roda apertada = girar em volta do ponto que está embaixo do mouse; roda + Shift (ou + botão esquerdo) = arrastar a vista;
 * rodar a roda = aproximar para onde o mouse aponta; dois cliques na roda = traz o ponto para o meio da tela.
 * O botão esquerdo só mexe na vista quando a ferramenta escolhida é de vista.
 */
export type FerramentaVista = 'girar' | 'mao' | 'zoom';
type Ajuda = {
  /** Ponto do desenho embaixo do mouse (null = no vazio). */
  ponto: (x: number, y: number) => THREE.Vector3 | null;
  /** Meio do projeto, para girar quando o mouse está no vazio. */
  meio: () => THREE.Vector3;
  mexeu: () => void;
};
const CIMA = new THREE.Vector3(0, 1, 0);
const PERTO = 0.12; // m: a roda nunca atravessa a peça
const POLO = 0.0005; // quase reto para cima ou para baixo, sem virar a vista de ponta-cabeça

export function criarVista(tela: HTMLElement, cam: THREE.PerspectiveCamera, alvo: THREE.Vector3, a: Ajuda) {
  let ferr: FerramentaVista | null = null;
  let g: { id: number; botao: number; x: number; y: number; x0: number; y0: number; pivo: THREE.Vector3; longe: number; andou: boolean } | null = null;
  let ultimoMeio = { t: 0, x: 0, y: 0 };
  const frente = () => cam.getWorldDirection(new THREE.Vector3());
  /** O alvo fica sempre na frente da câmera, na distância do que está sendo olhado. */
  const mirar = (longe = Math.max(PERTO, cam.position.distanceTo(alvo))) => { alvo.copy(cam.position).addScaledVector(frente(), longe); cam.updateMatrixWorld(true); a.mexeu(); };
  const raio = (x: number, y: number) => {
    const b = tela.getBoundingClientRect(), r = new THREE.Raycaster();
    r.setFromCamera(new THREE.Vector2(((x - b.left) / b.width) * 2 - 1, 1 - ((y - b.top) / b.height) * 2), cam);
    return r.ray;
  };
  const fundura = (p: THREE.Vector3) => Math.max(PERTO, p.clone().sub(cam.position).dot(frente()));

  const girar = (pivo: THREE.Vector3, dx: number, dy: number) => {
    const b = tela.getBoundingClientRect();
    const f = frente(), el = Math.acos(THREE.MathUtils.clamp(f.dot(CIMA), -1, 1)); // 0 = olhando para o céu
    const sobe = THREE.MathUtils.clamp(el + (dy / b.height) * Math.PI, POLO, Math.PI - POLO) - el;
    const lado = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const q = new THREE.Quaternion().setFromAxisAngle(CIMA, (-dx / b.width) * Math.PI * 2).multiply(new THREE.Quaternion().setFromAxisAngle(lado, -sobe));
    cam.position.sub(pivo).applyQuaternion(q).add(pivo);
    cam.quaternion.premultiply(q).normalize();
    mirar();
  };
  const arrastar = (longe: number, dx: number, dy: number) => {
    const k = (2 * longe * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) / tela.getBoundingClientRect().height;
    cam.position.add(new THREE.Vector3(-dx * k, dy * k, 0).applyQuaternion(cam.quaternion));
    mirar();
  };
  /** Anda uma parte do caminho até o ponto (f > 1 = afasta); o ponto não sai de baixo do mouse. */
  const chegar = (p: THREE.Vector3, f: number) => {
    const v = p.clone().sub(cam.position), L = v.length();
    if (L < 1e-6 || (f < 1 && L <= PERTO) || (f > 1 && L > 150)) return;
    cam.position.addScaledVector(v, 1 - Math.max(f, f < 1 ? PERTO / L : 0));
    mirar(fundura(p));
  };
  const semPonto = (x: number, y: number) => { const r = raio(x, y), f = frente(); return r.at(Math.max(PERTO, cam.position.distanceTo(alvo)) / Math.max(0.2, r.direction.dot(f)), new THREE.Vector3()); };
  const centrar = (x: number, y: number) => { const p = a.ponto(x, y); if (!p) return; const longe = fundura(p); cam.position.copy(p).addScaledVector(frente(), -longe); mirar(longe); };

  const desce = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || g || !(e.button === 1 || (e.button === 0 && ferr))) return;
    e.preventDefault();
    const p = a.ponto(e.clientX, e.clientY);
    g = { id: e.pointerId, botao: e.button, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, pivo: p ?? a.meio(), longe: fundura(p ?? alvo), andou: false };
    tela.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!dx && !dy) return;
    g.x = e.clientX; g.y = e.clientY;
    if (Math.hypot(g.x - g.x0, g.y - g.y0) > 4) g.andou = true;
    const mao = e.shiftKey || (g.botao === 1 ? (e.buttons & 1) === 1 : ferr === 'mao');
    if (mao) arrastar(g.longe, dx, dy);
    else if (g.botao === 0 && ferr === 'zoom') { const b = tela.getBoundingClientRect(); chegar(a.ponto(b.left + b.width / 2, b.top + b.height / 2) ?? alvo.clone(), Math.exp((dy / b.height) * 3)); }
    else girar(g.pivo, dx, dy);
  };
  const solta = (e: PointerEvent) => {
    // Com a roda e o esquerdo apertados juntos, só termina quando solta a roda.
    if (!g || e.pointerId !== g.id || (e.type === 'pointerup' && e.buttons & (g.botao === 1 ? 4 : 1))) return;
    const { andou, botao } = g;
    g = null;
    if (andou || botao !== 1) return;
    const t = Date.now();
    if (t - ultimoMeio.t < 450 && Math.hypot(e.clientX - ultimoMeio.x, e.clientY - ultimoMeio.y) < 8) { centrar(e.clientX, e.clientY); ultimoMeio.t = 0; } else ultimoMeio = { t, x: e.clientX, y: e.clientY };
  };
  const roda = (e: WheelEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (g) return;
    // Mouse comum manda 100 ou 120 por dente; touchpad manda pouquinho de cada vez.
    const d = THREE.MathUtils.clamp(e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1), -300, 300);
    chegar(a.ponto(e.clientX, e.clientY) ?? semPonto(e.clientX, e.clientY), Math.exp(d * 0.0016));
  };
  const semRolar = (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); }; // o navegador não liga a rolagem dele na roda
  const semMenu = (e: Event) => e.preventDefault();
  const dois = (e: MouseEvent) => { if (e.button === 0 && ferr === 'girar') centrar(e.clientX, e.clientY); };
  tela.addEventListener('pointerdown', desce);
  tela.addEventListener('pointermove', move);
  tela.addEventListener('pointerup', solta);
  tela.addEventListener('pointercancel', solta);
  tela.addEventListener('lostpointercapture', solta);
  tela.addEventListener('wheel', roda, { passive: false });
  tela.addEventListener('mousedown', semRolar);
  tela.addEventListener('contextmenu', semMenu);
  tela.addEventListener('dblclick', dois);

  return {
    /** Ferramenta de vista no botão esquerdo (null = o esquerdo é da ferramenta de desenho). */
    usar(f: FerramentaVista | null) { ferr = f; },
    /** A vista está sendo mexida agora? (a ferramenta de desenho espera) */
    get mexendo() { return !!g; },
    /** Enquadrar: tudo cabe na tela, sem mudar o lado de que se está olhando. */
    enquadrar(pts: THREE.Vector3[], folga = 0.94) {
      if (!pts.length) return;
      cam.updateMatrixWorld(true);
      const X = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), Y = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion), F = frente();
      const tv = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * folga, th = tv * cam.aspect;
      const lim = (eixo: THREE.Vector3, t: number) => {
        let m = -Infinity, n = -Infinity;
        for (const p of pts) { const u = p.dot(eixo), f = p.dot(F) * t; m = Math.max(m, u - f); n = Math.max(n, -u - f); }
        return { meio: (m - n) / 2, f: -(m + n) / (2 * t) };
      };
      const x = lim(X, th), y = lim(Y, tv), f = Math.min(x.f, y.f, Math.min(...pts.map((p) => p.dot(F))) - PERTO);
      cam.position.set(0, 0, 0).addScaledVector(X, x.meio).addScaledVector(Y, y.meio).addScaledVector(F, f);
      const c = pts.reduce((s, p) => s + p.dot(F), 0) / pts.length;
      mirar(Math.max(PERTO, c - f));
    },
    fim() {
      tela.removeEventListener('pointerdown', desce);
      tela.removeEventListener('pointermove', move);
      tela.removeEventListener('pointerup', solta);
      tela.removeEventListener('pointercancel', solta);
      tela.removeEventListener('lostpointercapture', solta);
      tela.removeEventListener('wheel', roda);
      tela.removeEventListener('mousedown', semRolar);
      tela.removeEventListener('contextmenu', semMenu);
      tela.removeEventListener('dblclick', dois);
    },
  };
}
