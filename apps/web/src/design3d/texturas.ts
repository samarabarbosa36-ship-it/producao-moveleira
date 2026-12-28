import * as THREE from 'three';
import type { Acab3D, Desenho3D, TipoAcab } from '../../../api/src/design3d/formas';
import { getToken } from '../api';

/** Pedras, pisos e tintas: os que já vêm no sistema e os da empresa, e a textura de cada um. */
export const TIPOS: [TipoAcab, string, string][] = [['pedra', 'Pedras', 'pedra'], ['piso', 'Pisos', 'piso'], ['tinta', 'Tintas', 'tinta']];
export const DESENHOS: [Desenho3D, string][] = [['liso', 'Cor lisa'], ['granito', 'Granito (pintinhas)'], ['marmore', 'Mármore (veios)'], ['cimento', 'Cimento queimado'], ['placa', 'Placa com rejunte'], ['madeira', 'Régua de madeira']];
const a = (id: string, tipo: TipoAcab, nome: string, cor: string, desenho: Desenho3D = 'liso', brilho: Acab3D['brilho'] = 'fosco', w = 1000, h = 1000): Acab3D => ({ id: `sis-${id}`, nome, tipo, cor, desenho, brilho, w, h });
export const SISTEMA: Acab3D[] = [
  a('preto', 'pedra', 'Granito preto', '#1d1d1f', 'granito', 'polido'), a('cinza', 'pedra', 'Granito cinza', '#9b9a96', 'granito', 'polido'),
  a('branco', 'pedra', 'Granito branco', '#dcd8cf', 'granito', 'polido'), a('verde', 'pedra', 'Granito verde', '#2c3a30', 'granito', 'polido'),
  a('marrom', 'pedra', 'Granito marrom', '#4e3527', 'granito', 'polido'), a('ocre', 'pedra', 'Granito amarelo', '#c2a878', 'granito', 'polido'),
  a('marmore', 'pedra', 'Mármore branco', '#ecebe8', 'marmore', 'polido', 1600, 1600), a('marmorep', 'pedra', 'Mármore preto', '#1c1c1f', 'marmore', 'polido', 1600, 1600),
  a('marmoreb', 'pedra', 'Mármore bege', '#d9cbb4', 'marmore', 'polido', 1600, 1600), a('quartzo', 'pedra', 'Quartzo branco', '#f1f0ec', 'liso', 'polido'), a('quartzoc', 'pedra', 'Quartzo cinza', '#8d8d8b', 'liso', 'polido'),
  a('porc', 'piso', 'Porcelanato claro 90 × 90', '#dbd5ca', 'placa', 'polido', 900, 900), a('porcc', 'piso', 'Porcelanato cinza 90 × 90', '#a6a5a1', 'placa', 'acetinado', 900, 900),
  a('porcb', 'piso', 'Porcelanato branco 60 × 60', '#efeeea', 'placa', 'polido', 600, 600), a('azulejo', 'piso', 'Azulejo branco 20 × 10', '#f4f3ef', 'placa', 'polido', 200, 100),
  a('cimento', 'piso', 'Cimento queimado', '#8f8d88', 'cimento', 'acetinado', 2000, 2000), a('regua', 'piso', 'Madeira clara', '#c19a6b', 'madeira', 'acetinado', 1200, 1200), a('reguae', 'piso', 'Madeira escura', '#6b4a31', 'madeira', 'acetinado', 1200, 1200),
  a('tbranco', 'tinta', 'Branco', '#f6f5f2'), a('tgelo', 'tinta', 'Gelo', '#e6e5e0'), a('tcinza', 'tinta', 'Cinza claro', '#c9c9c7'), a('tgrafite', 'tinta', 'Grafite', '#55575b'),
  a('tareia', 'tinta', 'Areia', '#dccfb8'), a('tfendi', 'tinta', 'Fendi', '#b9ac9b'), a('tterra', 'tinta', 'Terracota', '#b5694c'), a('tverde', 'tinta', 'Verde sálvia', '#a3ad97'), a('tazul', 'tinta', 'Azul petróleo', '#2f4f5b'),
];
const todos = new Map<string, Acab3D>(SISTEMA.map((x) => [x.id, x]));
/** Guarda os da empresa, para o desenho achar pelo id. */
export function registrar(l: Acab3D[]) { for (const x of l) todos.set(x.id, x); }
export const acab = (id?: string) => (id ? todos.get(id) : undefined);
/** Muda quando muda o jeito de desenhar: serve de chave. */
export const chaveAcab = (id?: string) => { const x = acab(id); return x ? [x.id, x.cor, x.desenho, x.w, x.h, x.brilho, x.foto ?? ''].join() : ''; };

/** Sorteio sempre igual, para a pedra não mudar a cada vez que abre. */
function sorteio(t: string) { let s = 7; for (const c of t) s = (s * 31 + c.charCodeAt(0)) >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let x = s; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
const tom = (cor: string, k: number) => { const c = new THREE.Color(cor); return `#${(k > 0 ? c.lerp(new THREE.Color('#ffffff'), k) : c.lerp(new THREE.Color('#000000'), -k)).getHexString()}`; };

/** Desenha o acabamento num quadro que emenda com ele mesmo dos quatro lados. */
export function pintarQuadro(x: Pick<Acab3D, 'cor' | 'desenho' | 'w' | 'h'>, L = 1024): HTMLCanvasElement {
  const c = document.createElement('canvas'), H = Math.max(64, Math.round((L * x.h) / x.w / 2) * 2), g0 = c.getContext('2d')!, r = sorteio(x.cor + x.desenho);
  c.width = L; c.height = H;
  g0.fillStyle = x.cor;
  g0.fillRect(0, 0, L, H);
  const g = g0, escuro = new THREE.Color(x.cor).getHSL({ h: 0, s: 0, l: 0 }).l < 0.35;
  // Tudo que passa da beira aparece também do outro lado.
  const emenda = (f: () => void, m = L / 4) => { for (const dx of [-L, 0, L]) for (const dy of [-H, 0, H]) { if (m === 0 && (dx || dy)) continue; g.save(); g.translate(dx, dy); f(); g.restore(); } };
  const nuvem = (n: number, forca: number, raio: number) => {
    for (let i = 0; i < n; i++) {
      const px = r() * L, py = r() * H, R = raio * (0.5 + r()), k = tom(x.cor, r() < 0.5 ? 0.35 : -0.35), al = forca * r();
      emenda(() => { const q = g.createRadialGradient(px, py, 0, px, py, R); q.addColorStop(0, k); q.addColorStop(1, `${k}00`); g.globalAlpha = al; g.fillStyle = q; g.fillRect(px - R, py - R, 2 * R, 2 * R); });
    }
    g.globalAlpha = 1;
  };
  if (x.desenho === 'granito') {
    nuvem(30, 0.13, L / 5);
    const tons = escuro ? [0.12, 0.25, 0.45, -0.5, -0.3] : [-0.75, -0.5, -0.28, 0.35, 0.6], n = Math.round((9000 * H) / L);
    for (let i = 0; i < n; i++) {
      const px = r() * L, py = r() * H, R = (0.8 + r() * r() * 6) * (L / 1024), k = tom(x.cor, tons[Math.floor(r() * tons.length)]), al = 0.25 + r() * 0.6, gi = r() * 3, ach = 0.45 + r() * 0.5;
      g.fillStyle = k; g.globalAlpha = al;
      const f = () => { g.beginPath(); g.ellipse(px, py, R, R * ach, gi, 0, 7); g.fill(); };
      if (px < 8 || py < 8 || px > L - 8 || py > H - 8) emenda(f); else f();
    }
  } else if (x.desenho === 'marmore') {
    nuvem(22, 0.22, L / 4);
    for (let v = 0; v < 15; v++) {
      const forte = v < 4, pts: [number, number][] = [];
      let px = r() * L, py = r() * H, an = 0.75 + (r() - 0.5) * 0.7;
      for (let i = 0; i < 26; i++) { pts.push([px, py]); an += (r() - 0.5) * 0.7; an += (0.75 - an) * 0.15; px += Math.cos(an) * (L / 28); py += Math.sin(an) * (L / 28); }
      const k = tom(x.cor, escuro ? 0.75 : -0.5), esp = (forte ? 2.6 : 1) * (0.6 + r());
      emenda(() => {
        g.lineJoin = g.lineCap = 'round'; g.strokeStyle = k;
        for (const [w, al] of [[esp * 7, 0.05], [esp * 3, 0.1], [esp, forte ? 0.5 : 0.28]]) { g.globalAlpha = al; g.lineWidth = w; g.beginPath(); pts.forEach(([a1, b1], i) => { const [a2, b2] = pts[Math.min(i + 1, pts.length - 1)]; if (i) g.quadraticCurveTo(a1, b1, (a1 + a2) / 2, (b1 + b2) / 2); else g.moveTo(a1, b1); }); g.stroke(); }
      });
    }
  } else if (x.desenho === 'cimento') { nuvem(70, 0.24, L / 5); nuvem(260, 0.16, L / 28); }
  else if (x.desenho === 'placa') {
    nuvem(16, 0.05, L / 3);
    const w = Math.max(2, (2.5 * L) / x.w); // rejunte de 2,5 mm
    g.fillStyle = tom(x.cor, -0.28);
    g.fillRect(0, 0, L, w / 2); g.fillRect(0, H - w / 2, L, w / 2); g.fillRect(0, 0, w / 2, H); g.fillRect(L - w / 2, 0, w / 2, H);
  } else if (x.desenho === 'madeira') {
    const n = Math.max(1, Math.round(x.h / 200)), rh = H / n;
    for (let i = 0; i < n; i++) {
      const y = i * rh, corte = r() * L;
      g.save(); g.beginPath(); g.rect(0, y, L, rh); g.clip();
      g.fillStyle = tom(x.cor, (r() - 0.5) * 0.24); g.fillRect(0, y, L, rh);
      for (let j = 0; j < 46; j++) { const yy = y + r() * rh, al = 0.05 + r() * 0.16, on = r() * 5, f = 1 + Math.floor(r() * 2); g.globalAlpha = al; g.strokeStyle = tom(x.cor, r() < 0.7 ? -0.55 : 0.3); g.lineWidth = 0.6 + r() * 2; g.beginPath(); for (let q = 0; q <= 32; q++) { const X = (q / 32) * L; g.lineTo(X, yy + Math.sin((q / 32) * Math.PI * 2 * f + on) * 5); } g.stroke(); }
      g.globalAlpha = 0.55; g.fillStyle = tom(x.cor, -0.65); g.fillRect(0, y, L, 1.6); g.fillRect(corte, y, 1.6, rh);
      g.restore();
    }
  }
  g.globalAlpha = 1;
  return c;
}

const texturas = new Map<string, Promise<THREE.Texture | null>>();
/** Textura do acabamento (foto da empresa ou desenho feito na hora); null = cor lisa. */
export function textura(x: Acab3D): Promise<THREE.Texture | null> {
  const k = chaveAcab(x.id) || JSON.stringify(x);
  if (!texturas.has(k)) {
    texturas.set(k, (async () => {
      let t: THREE.Texture;
      if (x.foto) {
        const r = await fetch(`/api/projetos-3d/acabamentos/${encodeURIComponent(x.id)}/foto?v=${x.foto}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } });
        if (!r.ok) throw new Error('sem foto');
        t = await new THREE.TextureLoader().loadAsync(URL.createObjectURL(await r.blob()));
        // Foto de chapa de pedra não emenda: espelhada, a divisa não aparece.
        t.wrapS = t.wrapT = x.tipo === 'pedra' ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
      } else {
        if (x.desenho === 'liso') return null;
        t = new THREE.CanvasTexture(pintarQuadro(x));
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
      }
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      return t;
    })().catch(() => { texturas.delete(k); return null; }));
  }
  return texturas.get(k)!;
}
const ASPERO = { polido: 0.12, acetinado: 0.45, fosco: 0.92 } as const;
export async function tintaDe(id: string): Promise<THREE.MeshStandardMaterial | null> {
  const x = acab(id);
  if (!x) return null;
  const t = await textura(x);
  return new THREE.MeshStandardMaterial({ name: x.nome, color: t ? '#ffffff' : x.cor, map: t, roughness: ASPERO[x.brilho] });
}
/** Encaixa a foto no tamanho real: em cada face, na direção dela; em cima, na direção do lado mais comprido. */
export function uvReal(g: THREE.BufferGeometry, id: string | undefined, dir = { x: 1, y: 0 }) {
  const x = acab(id), w = (x?.w ?? 1000) / 1000, h = (x?.h ?? 1000) / 1000;
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i);
    if (Math.abs(n.getY(i)) > 0.5) uv.setXY(i, (X * dir.x + Z * dir.y) / w, (Z * dir.x - X * dir.y) / h);
    else uv.setXY(i, (X * n.getZ(i) - Z * n.getX(i)) / w, Y / h);
  }
  uv.needsUpdate = true;
}

/** Diminui a foto antes de mandar: 1600 px bastam para o desenho. */
export async function encolher(f: File): Promise<{ b: Blob; prop: number }> {
  const u = URL.createObjectURL(f);
  try {
    const img = await new Promise<HTMLImageElement>((ok, ruim) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ruim(new Error('Não deu para abrir essa foto. Use JPG, PNG ou WEBP.')); i.src = u; });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise<Blob>((ok, ruim) => c.toBlob((b) => (b ? ok(b) : ruim(new Error('Não deu para preparar a foto.'))), 'image/jpeg', 0.86));
    return { b, prop: c.height / c.width };
  } finally { URL.revokeObjectURL(u); }
}
