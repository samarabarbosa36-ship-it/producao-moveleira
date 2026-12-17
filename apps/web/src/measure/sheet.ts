/** Folha da medição: foto ou croqui (fundo quadriculado) com cotas, textos e traços desenhados por cima. */
export type Pt = [number, number];
export type Ann =
  | { id: string; t: 'cota'; a: Pt; b: Pt; mm: number | null; label: string }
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

export const CROQUI_W = 2000;
export const CROQUI_H = 1400;
export const uid = () => Math.random().toString(36).slice(2, 10);
export const unit = (s: { w: number; h: number }) => Math.max(s.w, s.h) / 100;
export const fmtMm = (mm: number | null) => (mm == null ? '?' : mm.toLocaleString('pt-BR'));
export const cotaText = (c: { mm: number | null; label: string }) => `${c.label ? `${c.label}: ` : ''}${fmtMm(c.mm)}`;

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

/** Desenha cota com setas nas pontas e o valor no meio, sobre um fundo branco para ler em cima da foto. */
function drawCota(g: CanvasRenderingContext2D, c: Extract<Ann, { t: 'cota' }>, u: number) {
  const [x1, y1] = c.a;
  const [x2, y2] = c.b;
  const ang = Math.atan2(y2 - y1, x2 - x1);
  g.strokeStyle = '#e0662c';
  g.fillStyle = '#e0662c';
  g.lineWidth = u * 0.45;
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x2, y2);
  g.stroke();
  for (const [x, y, dir] of [[x1, y1, 0], [x2, y2, Math.PI]] as const) {
    const a = ang + dir;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a + 0.45) * u * 2.2, y + Math.sin(a + 0.45) * u * 2.2);
    g.lineTo(x + Math.cos(a - 0.45) * u * 2.2, y + Math.sin(a - 0.45) * u * 2.2);
    g.closePath();
    g.fill();
    // tracinho perpendicular marcando a ponta
    g.beginPath();
    g.moveTo(x + Math.cos(ang + Math.PI / 2) * u * 1.5, y + Math.sin(ang + Math.PI / 2) * u * 1.5);
    g.lineTo(x - Math.cos(ang + Math.PI / 2) * u * 1.5, y - Math.sin(ang + Math.PI / 2) * u * 1.5);
    g.stroke();
  }
  label(g, cotaText(c), (x1 + x2) / 2, (y1 + y2) / 2, u, c.mm == null ? '#b00020' : '#e0662c');
}

function label(g: CanvasRenderingContext2D, text: string, x: number, y: number, u: number, color: string) {
  g.font = `bold ${u * 3}px sans-serif`;
  const w = g.measureText(text).width;
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.strokeStyle = color;
  g.lineWidth = u * 0.3;
  g.beginPath();
  g.rect(x - w / 2 - u, y - u * 2.1, w + u * 2, u * 4.2);
  g.fill();
  g.stroke();
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y + u * 0.1);
}

export function drawGrid(g: CanvasRenderingContext2D, w: number, h: number) {
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  const step = w / 40;
  g.strokeStyle = '#e8eef5';
  g.lineWidth = 2;
  for (let x = step; x < w; x += step) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  for (let y = step; y < h; y += step) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
}

export function drawAnns(g: CanvasRenderingContext2D, s: Sheet) {
  const u = unit(s);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const a of s.anns) {
    if (a.t === 'caneta' && a.pts.length > 1) {
      g.strokeStyle = '#1d4ed8';
      g.lineWidth = u * 0.5;
      g.beginPath();
      a.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    } else if (a.t === 'cota') drawCota(g, a, u);
    else if (a.t === 'texto') label(g, a.text, a.p[0], a.p[1], u, '#111827');
  }
}

/** Folha pronta (foto/croqui + desenho) em JPEG, para anexar ao cartão. */
export async function exportSheet(s: Sheet): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = s.w;
  c.height = s.h;
  const g = c.getContext('2d')!;
  if (s.kind === 'foto' && s.blob) g.drawImage(await createImageBitmap(s.blob), 0, 0, s.w, s.h);
  else drawGrid(g, s.w, s.h);
  drawAnns(g, s);
  // Rodapé com ambiente e nome da folha.
  const u = unit(s);
  g.font = `${u * 2.4}px sans-serif`;
  g.textAlign = 'left';
  g.textBaseline = 'bottom';
  const t = `${s.env} · ${s.name} · medidas em mm`;
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.fillRect(0, s.h - u * 4, g.measureText(t).width + u * 3, u * 4);
  g.fillStyle = '#111827';
  g.fillText(t, u * 1.5, s.h - u * 0.8);
  return new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('Não consegui gerar a imagem.'))), 'image/jpeg', 0.9));
}
