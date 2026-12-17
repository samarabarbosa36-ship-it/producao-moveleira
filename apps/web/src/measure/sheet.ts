/**
 * Folha da medição: foto ou croqui (papel quadriculado) com paredes, cotas, móveis/vãos (retângulos),
 * símbolos (tomada, água, gás...), textos e traço livre. Coordenadas em pixels da folha.
 */
export type Pt = [number, number];
export type SymKind = 'tomada' | 'interruptor' | 'agua' | 'esgoto' | 'gas' | 'luz' | 'ar' | 'janela' | 'porta';
export type Ann =
  | { id: string; t: 'cota'; a: Pt; b: Pt; mm: number | null; label: string }
  | { id: string; t: 'parede'; pts: Pt[]; mms: (number | null)[]; label: string; closed?: boolean }
  | { id: string; t: 'ret'; a: Pt; b: Pt; label: string }
  | { id: string; t: 'simbolo'; p: Pt; kind: SymKind }
  | { id: string; t: 'texto'; p: Pt; text: string }
  | { id: string; t: 'caneta'; pts: Pt[] };

export type Sheet = {
  id: string;
  env: string;
  kind: 'foto' | 'croqui' | 'arquivo';
  name: string;
  w: number;
  h: number;
  /** Foto (já reduzida) ou o arquivo anexado como está (vídeo, PDF...). Croqui não tem. */
  blob?: Blob;
  mime?: string;
  anns: Ann[];
};

export const SYMBOLS: Record<SymKind, { label: string; code: string; color: string }> = {
  tomada: { label: 'Tomada', code: 'T', color: '#dc2626' },
  interruptor: { label: 'Interruptor', code: 'I', color: '#ea580c' },
  luz: { label: 'Ponto de luz', code: 'L', color: '#ca8a04' },
  agua: { label: 'Ponto de água', code: 'ÁG', color: '#2563eb' },
  esgoto: { label: 'Esgoto', code: 'ES', color: '#4b5563' },
  gas: { label: 'Gás', code: 'GÁS', color: '#16a34a' },
  ar: { label: 'Ar-condicionado', code: 'AR', color: '#0891b2' },
  janela: { label: 'Janela', code: 'JN', color: '#0284c7' },
  porta: { label: 'Porta', code: 'PT', color: '#7c3aed' },
};

export const CROQUI_W = 2000;
export const CROQUI_H = 1400;
export const GRID = CROQUI_W / 40;
export const uid = () => Math.random().toString(36).slice(2, 10);
export const unit = (s: { w: number; h: number }) => Math.max(s.w, s.h) / 100;
export const fmtMm = (mm: number | null) => (mm == null ? '?' : mm.toLocaleString('pt-BR'));
export const cotaText = (c: { mm: number | null; label: string }) => `${c.label ? `${c.label}: ` : ''}${fmtMm(c.mm)}`;

/** Lados das paredes e cotas soltas: o que precisa de medida. */
export type Measure = { annId: string; seg: number; label: string; mm: number | null };
export function measuresOf(s: Sheet): Measure[] {
  const out: Measure[] = [];
  for (const a of s.anns) {
    if (a.t === 'cota') out.push({ annId: a.id, seg: -1, label: a.label || 'Cota', mm: a.mm });
    if (a.t === 'parede') a.mms.forEach((mm, i) => out.push({ annId: a.id, seg: i, label: `${a.label || 'Parede'} ${String.fromCharCode(65 + i)}`, mm }));
  }
  return out;
}

/** Reduz a foto do celular (até 2400 px) para a medição não pesar. */
export async function photoToSheet(f: File, env: string, n: number): Promise<Sheet> {
  const bmp = await createImageBitmap(f);
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k);
  const h = Math.round(bmp.height * k);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  const blob = await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('foto'))), 'image/jpeg', 0.88));
  return { id: uid(), env, kind: 'foto', name: `Foto ${n}`, w, h, blob, mime: 'image/jpeg', anns: [] };
}

export const newCroqui = (env: string, n: number): Sheet => ({ id: uid(), env, kind: 'croqui', name: `Croqui ${n}`, w: CROQUI_W, h: CROQUI_H, anns: [] });

const ORANGE = '#e0662c';
const INK = '#1f2937';

/** Texto com fundo branco, girado junto com a linha (sempre de pé para ler). */
function tag(g: CanvasRenderingContext2D, text: string, x: number, y: number, u: number, color: string, ang = 0, size = 2.6) {
  let a = ang;
  if (a > Math.PI / 2) a -= Math.PI;
  if (a < -Math.PI / 2) a += Math.PI;
  g.save();
  g.translate(x, y);
  g.rotate(a);
  g.font = `600 ${u * size}px Inter, Arial, sans-serif`;
  const w = g.measureText(text).width;
  g.fillStyle = 'rgba(255,255,255,0.94)';
  g.beginPath();
  (g as any).roundRect ? (g as any).roundRect(-w / 2 - u * 0.8, -u * size * 0.72, w + u * 1.6, u * size * 1.44, u * 0.6) : g.rect(-w / 2 - u * 0.8, -u * size * 0.72, w + u * 1.6, u * size * 1.44);
  g.fill();
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 0, u * 0.1);
  g.restore();
}

/**
 * Cota técnica: linhas de chamada, linha de cota afastada (off), marcas a 45° nas pontas
 * (padrão de desenho de arquitetura) e o valor em cima da linha.
 */
export function drawDim(g: CanvasRenderingContext2D, a: Pt, b: Pt, text: string, u: number, color = ORANGE, off = 0, arrows = false) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const nx = -Math.sin(ang);
  const ny = Math.cos(ang);
  const A: Pt = [a[0] + nx * off, a[1] + ny * off];
  const B: Pt = [b[0] + nx * off, b[1] + ny * off];
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = u * 0.28;
  if (off) {
    const ext = Math.sign(off) * u * 1.2;
    for (const [p, q] of [[a, A], [b, B]] as const) {
      g.beginPath();
      g.moveTo(p[0] + nx * Math.sign(off) * u * 0.6, p[1] + ny * Math.sign(off) * u * 0.6);
      g.lineTo(q[0] + nx * ext, q[1] + ny * ext);
      g.stroke();
    }
  }
  g.beginPath();
  g.moveTo(A[0], A[1]);
  g.lineTo(B[0], B[1]);
  g.stroke();
  for (const [p, dir] of [[A, 0], [B, Math.PI]] as const) {
    if (arrows) {
      const d = ang + dir;
      g.beginPath();
      g.moveTo(p[0], p[1]);
      g.lineTo(p[0] + Math.cos(d + 0.4) * u * 1.8, p[1] + Math.sin(d + 0.4) * u * 1.8);
      g.lineTo(p[0] + Math.cos(d - 0.4) * u * 1.8, p[1] + Math.sin(d - 0.4) * u * 1.8);
      g.closePath();
      g.fill();
    } else {
      const d = ang + Math.PI / 4;
      g.lineWidth = u * 0.45;
      g.beginPath();
      g.moveTo(p[0] - Math.cos(d) * u * 1.1, p[1] - Math.sin(d) * u * 1.1);
      g.lineTo(p[0] + Math.cos(d) * u * 1.1, p[1] + Math.sin(d) * u * 1.1);
      g.stroke();
      g.lineWidth = u * 0.28;
    }
  }
  const mx = (A[0] + B[0]) / 2 + nx * Math.sign(off || 1) * u * 1.9;
  const my = (A[1] + B[1]) / 2 + ny * Math.sign(off || 1) * u * 1.9;
  tag(g, text, off ? mx : (A[0] + B[0]) / 2, off ? my : (A[1] + B[1]) / 2, u, text.includes('?') ? '#b00020' : color, ang);
}

/** Lado das cotas da parede: para fora do desenho (do lado contrário ao centro da parede). */
function wallOffset(a: Ann & { t: 'parede' }, i: number, u: number) {
  const p = a.pts[i];
  const q = a.pts[i + 1];
  const cx = a.pts.reduce((s, x) => s + x[0], 0) / a.pts.length;
  const cy = a.pts.reduce((s, x) => s + x[1], 0) / a.pts.length;
  const ang = Math.atan2(q[1] - p[1], q[0] - p[0]);
  const nx = -Math.sin(ang);
  const ny = Math.cos(ang);
  const mx = (p[0] + q[0]) / 2;
  const my = (p[1] + q[1]) / 2;
  const out = (mx - cx) * nx + (my - cy) * ny >= 0 ? 1 : -1;
  return out * u * 4.5;
}

export function drawGrid(g: CanvasRenderingContext2D, w: number, h: number) {
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  for (let i = 1, x = GRID; x < w; x += GRID, i++) {
    g.strokeStyle = i % 5 ? '#eef2f7' : '#d9e2ec';
    g.lineWidth = i % 5 ? 1.5 : 2.5;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
  }
  for (let i = 1, y = GRID; y < h; y += GRID, i++) {
    g.strokeStyle = i % 5 ? '#eef2f7' : '#d9e2ec';
    g.lineWidth = i % 5 ? 1.5 : 2.5;
    g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
  }
}

export function drawSymbol(g: CanvasRenderingContext2D, p: Pt, kind: SymKind, u: number) {
  const s = SYMBOLS[kind];
  const r = u * 2.2;
  g.fillStyle = '#fff';
  g.strokeStyle = s.color;
  g.lineWidth = u * 0.4;
  g.beginPath();
  if (kind === 'agua' || kind === 'esgoto' || kind === 'gas') g.rect(p[0] - r, p[1] - r, r * 2, r * 2);
  else if (kind === 'luz') { g.moveTo(p[0], p[1] - r * 1.15); g.lineTo(p[0] + r * 1.15, p[1]); g.lineTo(p[0], p[1] + r * 1.15); g.lineTo(p[0] - r * 1.15, p[1]); g.closePath(); }
  else g.arc(p[0], p[1], r, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.fillStyle = s.color;
  g.font = `800 ${u * (s.code.length > 2 ? 1.25 : 1.7)}px Inter, Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(s.code, p[0], p[1] + u * 0.1);
}

export function drawAnns(g: CanvasRenderingContext2D, s: Sheet, anns = s.anns) {
  const u = unit(s);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // Paredes por baixo de tudo.
  for (const a of anns) {
    if (a.t !== 'parede' || a.pts.length < 2) continue;
    g.strokeStyle = INK;
    g.lineWidth = u * 1.1;
    g.beginPath();
    a.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
    g.fillStyle = INK;
    for (const [x, y] of a.pts) { g.beginPath(); g.arc(x, y, u * 0.55, 0, Math.PI * 2); g.fill(); }
  }
  for (const a of anns) {
    if (a.t === 'caneta' && a.pts.length > 1) {
      g.strokeStyle = '#1d4ed8';
      g.lineWidth = u * 0.4;
      g.beginPath();
      a.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    } else if (a.t === 'ret') {
      g.strokeStyle = '#7c3aed';
      g.fillStyle = 'rgba(124,58,237,0.08)';
      g.lineWidth = u * 0.4;
      g.setLineDash([u * 1.2, u * 0.7]);
      const x = Math.min(a.a[0], a.b[0]);
      const y = Math.min(a.a[1], a.b[1]);
      g.fillRect(x, y, Math.abs(a.b[0] - a.a[0]), Math.abs(a.b[1] - a.a[1]));
      g.strokeRect(x, y, Math.abs(a.b[0] - a.a[0]), Math.abs(a.b[1] - a.a[1]));
      g.setLineDash([]);
      if (a.label) tag(g, a.label, (a.a[0] + a.b[0]) / 2, (a.a[1] + a.b[1]) / 2, u, '#6d28d9');
    } else if (a.t === 'parede') {
      for (let i = 0; i + 1 < a.pts.length; i++) {
        drawDim(g, a.pts[i], a.pts[i + 1], `${String.fromCharCode(65 + i)} ${fmtMm(a.mms[i] ?? null)}`, u, ORANGE, wallOffset(a, i, u));
      }
    } else if (a.t === 'cota') drawDim(g, a.a, a.b, cotaText(a), u, ORANGE, 0, true);
    else if (a.t === 'simbolo') drawSymbol(g, a.p, a.kind, u);
    else if (a.t === 'texto') tag(g, a.text, a.p[0], a.p[1], u, INK, 0, 2.8);
  }
}

/** Folha pronta (foto/croqui + desenho) em JPEG, com carimbo e legenda dos símbolos, para anexar ao cartão. */
export async function exportSheet(s: Sheet): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = s.w;
  c.height = s.h;
  const g = c.getContext('2d')!;
  if (s.kind === 'foto' && s.blob) g.drawImage(await createImageBitmap(s.blob), 0, 0, s.w, s.h);
  else drawGrid(g, s.w, s.h);
  drawAnns(g, s);
  const u = unit(s);
  // Carimbo: ambiente, folha, data, unidade.
  const lines = [`${s.env} · ${s.name}`, `Medidas em mm · ${new Date().toLocaleDateString('pt-BR')}`];
  g.font = `700 ${u * 2.2}px Inter, Arial, sans-serif`;
  const bw = Math.max(...lines.map((l) => g.measureText(l).width)) + u * 3;
  const bh = u * 6.4;
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.strokeStyle = ORANGE;
  g.lineWidth = u * 0.3;
  g.fillRect(s.w - bw - u, s.h - bh - u, bw, bh);
  g.strokeRect(s.w - bw - u, s.h - bh - u, bw, bh);
  g.fillStyle = INK;
  g.textAlign = 'left';
  g.textBaseline = 'top';
  g.fillText(lines[0], s.w - bw + u * 0.5, s.h - bh - u + u * 0.8);
  g.font = `${u * 1.9}px Inter, Arial, sans-serif`;
  g.fillText(lines[1], s.w - bw + u * 0.5, s.h - bh - u + u * 3.6);
  // Legenda dos símbolos usados.
  const used = [...new Set(s.anns.filter((a) => a.t === 'simbolo').map((a) => (a as Ann & { t: 'simbolo' }).kind))];
  if (used.length) {
    const lh = u * 5;
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.fillRect(u, s.h - u - lh * used.length - u, u * 26, lh * used.length + u);
    used.forEach((k, i) => {
      const y = s.h - u - lh * (used.length - i) + lh / 2 - u * 0.5;
      drawSymbol(g, [u * 4, y], k, u * 0.8);
      g.fillStyle = INK;
      g.font = `${u * 2}px Inter, Arial, sans-serif`;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(SYMBOLS[k].label, u * 7, y);
    });
  }
  return new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('Não consegui gerar a imagem.'))), 'image/jpeg', 0.9));
}
