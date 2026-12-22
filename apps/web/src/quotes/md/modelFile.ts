/**
 * Lê um modelo da empresa (PDF ou foto de orçamento/contrato) no próprio navegador e tira dele o visual:
 * cabeçalho, rodapé, cores e letra. O arquivo não vai para nenhum serviço nem fica guardado: só o recorte
 * do cabeçalho e do rodapé, que a pessoa confere na tela antes de salvar.
 */
import type { FontKey } from './look';

export type Colors = { hdr?: string; bar?: string; sec?: string; tot?: string; date?: string };
/** `guess`: o arquivo não tem tabela colorida, a cor saiu da logo. */
/** Alturas em fração da folha: o cabeçalho vai de `top` a `head`, o rodapé de `foot` a `bottom`. */
export type Cut = { top: number; head: number; foot: number; bottom: number };
export type Model = { page: HTMLCanvasElement; cut: Cut; colors: Colors; guess: boolean; font?: FontKey };

const BIG = 1600, SMALL = 700, MAX_PAGES = 12;
const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h); return c; };
const pixels = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;

async function openPdf(f: File) {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  lib.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  const task = lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) });
  let doc;
  try { doc = await task.promise; } catch (e) {
    throw new Error((e as Error).name === 'PasswordException' ? 'Este PDF tem senha. Salve uma cópia sem senha e tente de novo.' : 'Não consegui abrir este PDF. Salve de novo como PDF e tente outra vez.');
  }
  try {
    const n = Math.min(doc.numPages, MAX_PAGES);
    const big: HTMLCanvasElement[] = [], small: HTMLCanvasElement[] = [];
    const chars: Record<string, number> = {};
    for (let i = 1; i <= n; i++) {
      const p = await doc.getPage(i);
      const w = i <= 2 ? BIG : SMALL;
      const vp = p.getViewport({ scale: w / p.getViewport({ scale: 1 }).width });
      const c = canvas(vp.width, vp.height);
      await p.render({ canvas: c, viewport: vp }).promise;
      if (i <= 2) big.push(c);
      small.push(shrink(c));
      const tx = await p.getTextContent();
      for (const it of tx.items) {
        if (!('str' in it) || !it.str.trim() || !p.commonObjs.has(it.fontName)) continue;
        const nm = String((p.commonObjs.get(it.fontName) as { name?: string }).name ?? '');
        chars[nm] = (chars[nm] ?? 0) + it.str.length;
      }
      p.cleanup();
    }
    return { big, small, font: fontOf(chars) };
  } finally { void task.destroy(); }
}

function shrink(c: HTMLCanvasElement) {
  if (c.width <= SMALL) return c;
  const s = canvas(SMALL, (c.height * SMALL) / c.width);
  const g = s.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingEnabled = false; // mantém as cores chapadas
  g.drawImage(c, 0, 0, s.width, s.height);
  return s;
}

async function openImage(f: File) {
  const url = URL.createObjectURL(f);
  try {
    const i = new Image();
    i.src = url;
    await i.decode();
    const c = canvas(BIG, (i.naturalHeight * BIG) / i.naturalWidth);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(i, 0, 0, c.width, c.height);
    return { big: [c], small: [shrink(c)], font: undefined };
  } catch { throw new Error('Não consegui abrir esta imagem. Use PNG ou JPG.'); } finally { URL.revokeObjectURL(url); }
}

/** Letra mais usada no arquivo, entre as que o sistema tem. */
function fontOf(chars: Record<string, number>): FontKey | undefined {
  const n: Partial<Record<FontKey, number>> = {};
  for (const [name, q] of Object.entries(chars)) {
    const k: FontKey = /montserrat/i.test(name) ? 'montserrat' : /raleway/i.test(name) ? 'raleway' : /times|serif(?!.*sans)|georgia|garamond|cambria/i.test(name) && !/sans/i.test(name) ? 'serif' : 'inter';
    n[k] = (n[k] ?? 0) + q;
  }
  return (Object.entries(n) as [FontKey, number][]).sort((a, b) => b[1] - a[1])[0]?.[0];
}

// ---------- cabeçalho e rodapé ----------

/** Linhas da folha que têm alguma coisa impressa. */
function inkRows(c: HTMLCanvasElement) {
  const d = pixels(c), w = c.width, out = new Uint8Array(c.height);
  for (let y = 0; y < c.height; y++) {
    let k = 0;
    for (let x = 0; x < w; x += 2) { const i = (y * w + x) * 4; if (Math.min(d[i], d[i + 1], d[i + 2]) < 249 && ++k > 2) { out[y] = 1; break; } }
  }
  return out;
}

export function findCut(pages: HTMLCanvasElement[]): Cut {
  const a = pages[0], b = pages[1], H = a.height, w = a.width;
  const ink = inkRows(a);
  const first = Math.max(0, ink.indexOf(1));
  let head = 0, foot = H, top = first, bottom = H;
  if (b && b.width === w && b.height === H) {
    // Papel timbrado: o que é igual nas duas primeiras folhas é o cabeçalho e o rodapé.
    const da = pixels(a), db = pixels(b);
    const same = (y: number) => {
      let k = 0;
      for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 60 && ++k > 2) return false; }
      return true;
    };
    let y = 0;
    while (y < H && same(y)) y++;
    if (y < H) {
      let e = y - 1;
      while (e > first && !ink[e]) e--;
      // Texto logo abaixo pode começar igual nas duas folhas: só vale se houver um espaço em branco antes da diferença.
      if (e === y - 1) { while (e > first && ink[e]) e--; while (e > first && !ink[e]) e--; }
      if (e - first > H * 0.02 && e < H * 0.35) head = e + 1;
      let z = H - 1;
      while (z > y && same(z)) z--;
      let s = z + 1;
      while (s < H && ink[s] && s === z + 1) { while (s < H && ink[s]) s++; }
      while (s < H && !ink[s]) s++;
      let t = H - 1;
      while (t > s && !ink[t]) t--;
      if (s < H && t - s > H * 0.008 && s > H * 0.75) { foot = s; bottom = t + 1; }
    }
  }
  if (!head) {
    // Uma folha só: o cabeçalho acaba na primeira linha de tabela que cruza a folha, ou no primeiro espaço em branco.
    const d = pixels(a);
    const rule = (y: number) => {
      let run = 0, best = 0;
      for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (d[i] + d[i + 1] + d[i + 2] < 450) { if (++run > best) best = run; } else run = 0; }
      return best > w * 0.5;
    };
    if (rule(top)) { while (top < H && rule(top)) top++; top += 3; }
    let gap = 0;
    for (let y = top + Math.round(H * 0.04); y < Math.min(H, top + H * 0.28); y++) {
      if (rule(y)) { head = y; break; }
      gap = ink[y] ? 0 : gap + 1;
      if (gap > H * 0.012) { head = y - gap + 1; break; }
    }
    if (!head) head = Math.min(H, top + Math.round(H * 0.13));
  }
  return { top: top / H, head: head / H, foot: foot / H, bottom: bottom / H };
}

/** Recorta uma faixa da folha, sem as margens brancas nem a moldura dos lados. Nulo se não tiver nada nela. */
export function crop(c: HTMLCanvasElement, from: number, to: number): string | undefined {
  const y0 = Math.round(from * c.height), h = Math.round((to - from) * c.height);
  if (h < 8) return undefined;
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, y0, c.width, h).data, w = c.width;
  const col = (x: number) => { let ink = 0, dark = 0; for (let y = 0; y < h; y++) { const i = (y * w + x) * 4, m = Math.max(d[i], d[i + 1], d[i + 2]); if (Math.min(d[i], d[i + 1], d[i + 2]) < 249) ink++; if (m < 150) dark++; } return { ink: ink > 1, dark }; };
  let l = 0, r = w - 1;
  while (l < r && !col(l).ink) l++;
  while (r > l && !col(r).ink) r--;
  if (r - l < 20) return undefined;
  // Moldura da tabela nos lados: tira a linha fina e o que sobrar dela na beirada. Logo escura não é moldura: continua para dentro.
  const near = [...Array(14).keys()];
  const framed = (at: (k: number) => number) => near.some((k) => col(at(k)).dark > h * 0.8) && [16, 20, 24].every((k) => col(at(k)).dark < h * 0.2);
  if (framed((k) => l + k) || framed((k) => r - k)) {
    l += Math.max(-1, ...near.filter((k) => col(l + k).dark > 1)) + 1;
    r -= Math.max(-1, ...near.filter((k) => col(r - k).dark > 1)) + 1;
  }
  // Logo sem fundo: devolve a folga dos lados, para não ficar colada na borda. Faixa colorida vai de ponta a ponta.
  const solid = (x: number) => { let n = 0; for (let y = 0; y < h; y++) if (d[(y * w + x) * 4] < 249 || d[(y * w + x) * 4 + 2] < 249) n++; return n > h * 0.6; };
  const pad = solid(l + 1) && solid(r - 1) ? 0 : Math.round(w * 0.02);
  const vp = pad ? Math.round(pad * 0.6) : 0;
  const out = canvas(r - l + 1 + 2 * pad, h + 2 * vp);
  const g = out.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(c, l, y0, r - l + 1, h, pad, vp, r - l + 1, h);
  const png = out.toDataURL('image/png');
  return png.length < 500_000 ? png : out.toDataURL('image/jpeg', 0.92);
}

// ---------- cores ----------

const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
type Tone = { r: number; g: number; b: number; n: number; mid: number; wide: number; tall: number };

/** Cores chapadas (faixas e quadros) de uma folha, com tamanho, posição e altura do maior bloco. */
function tones(c: HTMLCanvasElement, y0: number, y1: number, into: Map<string, Tone>) {
  const d = pixels(c), w = c.width, min = Math.round(w * 0.05);
  const tall = new Map<string, number>();
  for (let y = y0; y < y1 - 3; y++) {
    const seen = new Set<string>();
    let x = 0;
    while (x < w) {
      const i = (y * w + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
      let e = x + 1;
      while (e < w) { const j = (y * w + e) * 4; if (Math.abs(d[j] - r) + Math.abs(d[j + 1] - g) + Math.abs(d[j + 2] - b) > 9) break; e++; }
      const len = e - x;
      if (len >= min && Math.min(r, g, b) < 248) {
        const m = ((y + 3) * w + x + (len >> 1)) * 4;
        if (Math.abs(d[m] - r) + Math.abs(d[m + 1] - g) + Math.abs(d[m + 2] - b) <= 9) { // linha fina não conta
          const k = [r, g, b].map((v) => Math.round(v / 6)).join();
          const t = into.get(k) ?? { r, g, b, n: 0, mid: 0, wide: 0, tall: 0 };
          t.mid = (t.mid * t.n + ((x + e) / 2 / w) * len) / (t.n + len);
          t.n += len;
          t.wide = Math.max(t.wide, len / w);
          into.set(k, t);
          seen.add(k);
        }
      }
      x = e;
    }
    for (const k of seen) { const h = (tall.get(k) ?? 0) + 1; tall.set(k, h); const t = into.get(k)!; t.tall = Math.max(t.tall, h / c.height); }
    for (const k of [...tall.keys()]) if (!seen.has(k)) tall.delete(k);
  }
}
const sat = (t: Tone) => { const M = Math.max(t.r, t.g, t.b); return M ? (M - Math.min(t.r, t.g, t.b)) / M : 0; };
const lum = (t: Tone) => (t.r * 0.299 + t.g * 0.587 + t.b * 0.114) / 255;
const toHex = (t: Tone) => hex(t.r, t.g, t.b);

export function findColors(small: HTMLCanvasElement[], cut: Cut): { colors: Colors; guess: boolean } {
  const m = new Map<string, Tone>();
  small.forEach((c) => tones(c, Math.round(cut.head * c.height) + 2, Math.round(cut.foot * c.height) - 2, m));
  const W = small[0].width;
  const any = [...m.values()].sort((a, b) => b.n - a.n), all = any.filter((t) => t.n > W * 2);
  const out: Colors = {};
  // Valor total: quadro colorido do lado direito. Data: quadro escuro do lado direito.
  // O quadro do valor é pequeno e o texto ocupa quase tudo, então aceita uma área menor.
  const tot = any.find((t) => t.n > W * 0.4 && sat(t) > 0.3 && t.mid > 0.65 && t.wide < 0.35 && lum(t) < 0.85);
  if (tot) out.tot = toHex(tot);
  const date = all.find((t) => t !== tot && lum(t) < 0.15 && t.mid > 0.7 && t.wide < 0.35);
  if (date) out.date = toHex(date);
  // Faixas das tabelas: as mais largas. Bloco alto é cabeçalho ou foto, não é faixa.
  const bars = all.filter((t) => t !== tot && t !== date && t.tall < 0.05 && t.mid < 0.75);
  const bar = bars.find((t) => t.wide > 0.25) ?? bars[0];
  if (bar) { out.bar = toHex(bar); out.sec = toHex(bar); }
  // Sem tabela colorida (ex.: só contrato): usa a cor do próprio cabeçalho.
  const h = new Map<string, Tone>();
  tones(small[0], Math.round(cut.top * small[0].height), Math.round(cut.head * small[0].height), h);
  const bg = [...h.values()].sort((a, b) => b.n - a.n).find((t) => t.wide > 0.2);
  if (bg) out.hdr = toHex(bg);
  const guess = !out.bar;
  if (guess) {
    const main = bg && (lum(bg) < 0.6 || sat(bg) > 0.25) ? toHex(bg) : inkOf(small[0], cut) ?? (bg && hex(bg.r * 0.95, bg.g * 0.95, bg.b * 0.95));
    if (main) { out.bar = main; out.sec = main; out.tot ??= main; }
  }
  return { colors: out, guess };
}

/** Cor principal da logo (escura ou forte), quando o cabeçalho não tem fundo colorido. */
function inkOf(c: HTMLCanvasElement, cut: Cut) {
  const d = pixels(c), w = c.width, y0 = Math.round(cut.top * c.height), y1 = Math.round(cut.head * c.height);
  const m = new Map<string, { r: number; g: number; b: number; n: number }>();
  for (let i = y0 * w * 4; i < y1 * w * 4; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], M = Math.max(r, g, b);
    if (M > 200 || (M - Math.min(r, g, b) < 8 && M > 90)) continue;
    const k = [r, g, b].map((v) => v >> 4).join(), t = m.get(k) ?? { r: 0, g: 0, b: 0, n: 0 };
    // Cor com tom vale mais que preto puro, que costuma ser só o texto.
    t.r += r; t.g += g; t.b += b; t.n++;
    m.set(k, t);
  }
  const score = (t: { r: number; g: number; b: number; n: number }) => t.n * (Math.max(t.r, t.g, t.b) - Math.min(t.r, t.g, t.b) > t.n * 8 ? 3 : 1);
  const best = [...m.values()].sort((a, b) => score(b) - score(a))[0];
  return best && best.n > 30 ? hex(best.r / best.n, best.g / best.n, best.b / best.n) : undefined;
}

export async function readModel(f: File): Promise<Model> {
  const pdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
  if (!pdf && !/^image\/(png|jpe?g|webp)$/.test(f.type)) throw new Error('Envie um PDF ou uma foto (PNG ou JPG). Se o modelo for Word ou Excel, abra o arquivo e use "Salvar como PDF".');
  if (f.size > 40_000_000) throw new Error('Arquivo grande demais (até 40 MB).');
  const { big, small, font } = pdf ? await openPdf(f) : await openImage(f);
  const cut = findCut(big);
  return { page: big[0], cut, ...findColors(small, cut), font };
}
