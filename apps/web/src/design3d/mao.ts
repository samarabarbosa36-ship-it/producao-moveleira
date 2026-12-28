import * as THREE from 'three';
import type { Modulo3D, Peca3D } from '../../../api/src/design3d/engine';
import { CORES_PUX, type CorPux, limparPuxador, type LugarPux, pousarPux, type Puxador3D } from '../../../api/src/design3d/puxadores';

const tintas = new Map<CorPux, THREE.MeshStandardMaterial>();
const tinta = (c: CorPux) => {
  if (!tintas.has(c)) { const x = CORES_PUX[c]; tintas.set(c, new THREE.MeshStandardMaterial({ color: x.cor, metalness: x.metal * 0.5, roughness: x.fosco, side: THREE.DoubleSide, name: `Puxador ${x.nome.toLowerCase()}` })); }
  return tintas.get(c)!;
};
/** Projeto antigo, com o produto escolhido mas sem modelo: a barra de sempre. */
const COMUM = limparPuxador({ id: 'comum', nome: 'Puxador', modelo: 'barra' });

/** Perfil na forma do contorno (x = para a frente, y = para cima), com o comprimento na largura da porta. */
function trilho(sh: THREE.Shape, comp: number) {
  const g = new THREE.ExtrudeGeometry(sh, { depth: comp, bevelEnabled: false, curveSegments: 6 });
  g.translate(0, 0, -comp / 2);
  return g.rotateY(-Math.PI / 2); // x do contorno vira a frente (z)
}
/** Formas de um puxador deitado, com o meio na origem: x = comprimento, y = para cima, z = para fora da porta. Tudo em metros. */
function formas(x: Puxador3D, comp: number, chapa: number, embaixo: boolean): THREE.BufferGeometry[] {
  const k = 1 / 1000, C = comp * k, e = x.esp * k, s = x.sai * k, meio = (x.furos || x.comp * 0.7) / 2 * k;
  const cil = (r: number, l: number, n = 24) => new THREE.CylinderGeometry(r, r, l, n);
  if (x.modelo === 'barra') {
    const corpo = cil(e / 2, C).rotateZ(Math.PI / 2).translate(0, 0, s - e / 2);
    return [corpo, ...[-meio, meio].map((u) => cil(e * 0.34, s - e / 2, 16).rotateX(Math.PI / 2).translate(u, 0, (s - e / 2) / 2))];
  }
  if (x.modelo === 'chato') {
    const g = e * 0.6;
    return [new THREE.BoxGeometry(C, e, g).translate(0, 0, s - g / 2), ...[-meio, meio].map((u) => new THREE.BoxGeometry(e * 0.7, e * 0.7, s - g).translate(u, 0, (s - g) / 2))];
  }
  if (x.modelo === 'alca') {
    // Um U de cantos redondos, visto de cima, com a grossura para cima.
    const t = e * 0.7, h = C / 2, r = Math.min(s * 0.55, h * 0.5), sh = new THREE.Shape(), ri = Math.max(0.001, r - t);
    sh.moveTo(-h, 0); sh.lineTo(-h, s - r); sh.absarc(-h + r, s - r, r, Math.PI, Math.PI / 2, true); sh.lineTo(h - r, s); sh.absarc(h - r, s - r, r, Math.PI / 2, 0, true); sh.lineTo(h, 0);
    sh.lineTo(h - t, 0); sh.lineTo(h - t, s - t - ri); sh.absarc(h - t - ri, s - t - ri, ri, 0, Math.PI / 2, false); sh.lineTo(-h + t + ri, s - t); sh.absarc(-h + t + ri, s - t - ri, ri, Math.PI / 2, Math.PI, false); sh.lineTo(-h + t, 0); sh.closePath();
    return [new THREE.ExtrudeGeometry(sh, { depth: e, bevelEnabled: false, curveSegments: 8 }).translate(0, 0, -e / 2).rotateX(Math.PI / 2)];
  }
  if (x.modelo === 'perfil') {
    // Abraça a borda da porta e vira para baixo na frente, onde a mão entra.
    const q = embaixo ? -1 : 1, aba = 0.014, tr = -Math.min(chapa, 0.018), y1 = q * 0.0006, y0 = y1 - q * e;
    const sh = new THREE.Shape([[tr, y1], [s, y1], [s, y1 - q * aba], [s - e, y1 - q * aba], [s - e, y0], [tr, y0]].map(([a, b]) => new THREE.Vector2(a, b)));
    return [trilho(sh, C)];
  }
  if (x.modelo === 'botao') {
    const R = C / 2, p = [[0, 0], [R * 0.42, 0], [R * 0.36, s * 0.35], [R * 0.5, s * 0.55], [R * 0.95, s * 0.68], [R, s * 0.8], [R * 0.93, s * 0.93], [R * 0.6, s], [0, s]];
    return [new THREE.LatheGeometry(p.map(([a, b]) => new THREE.Vector2(a, b)), 28).rotateX(Math.PI / 2)];
  }
  // Concha: um quarto de esfera achatado, com a boca para baixo.
  return [new THREE.SphereGeometry(1, 28, 12, 0, Math.PI, 0, Math.PI / 2).scale(C / 2, C / 2, s).translate(0, -C / 4, 0)];
}

/** Nome do grupo do puxador no desenho: ele não conta na caixa do módulo. */
export const MAO = 'Puxador';
/** Põe o puxador na frente (o meio dela está na origem do alvo). w, h, e = tamanho da peça em metros. */
export function porPuxador(alvo: THREE.Mesh, p: Peca3D, m: Modulo3D, x0: Puxador3D | undefined, lugar: LugarPux | undefined) {
  const x = x0 ?? COMUM, k = 1 / 1000, [, y, , w, h, d] = p.box, vira = p.eixos.e === 0, l = vira ? d : w, chapa = vira ? w : d;
  const q = pousarPux(x, { l, a: h, abre: p.abre!, chao: m.rodape + y }, lugar);
  const g = new THREE.Group(), cor = tinta(x.cor);
  g.name = MAO; g.userData = alvo.userData; // clicar no puxador é clicar na porta
  for (const f of formas(x, q.comp, chapa * k, !!q.embaixo)) {
    const o = new THREE.Mesh(f, cor);
    o.castShadow = o.receiveShadow = true; o.name = x.nome; o.userData = alvo.userData;
    g.add(o);
  }
  if (!q.deitado) g.children.forEach((o) => { o.rotation.z = Math.PI / 2; });
  // A moldura provençal fica por cima da porta.
  g.position.set((q.u - l / 2) * k, (q.v - h / 2) * k, (chapa / 2 + (m.provencal && x.modelo !== 'perfil' ? 6 : 0)) * k);
  if (!vira) { alvo.add(g); return; }
  const giro = new THREE.Group(); // folha do canto que olha para o lado
  giro.rotation.y = Math.PI / 2; giro.userData = alvo.userData;
  giro.add(g); alvo.add(giro);
}
