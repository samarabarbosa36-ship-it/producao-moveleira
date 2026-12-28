import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { ReactNode } from 'react';

/** Elemento de etiqueta. Medidas em mm a partir do canto superior esquerdo (mesmo formato da API). */
export interface LabelElement {
  id: string;
  type: 'text' | 'rect' | 'rectFill' | 'edges' | 'barcode' | 'qrcode' | 'pieceThumb' | 'sheetThumb' | 'image';
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: 0 | 90 | 180 | 270;
  text?: string;
  fontSize?: number;
  bold?: boolean;
  underline?: boolean;
  align?: 'left' | 'center' | 'right';
  invert?: boolean;
  strokeMm?: number;
  value?: string;
  showValue?: boolean;
  src?: string;
}

export interface LabelTemplate {
  id?: string;
  name: string;
  type: 'PECA' | 'RETALHO' | 'VOLUME' | 'MODULO' | 'FERRAMENTA';
  widthMm: number | string;
  heightMm: number | string;
  elements: LabelElement[];
  isDefault?: boolean;
}

export interface LabelItem {
  key: string;
  vars: Record<string, string>;
  piece: { lengthMm: number; widthMm: number; edges: { top: boolean; bottom: boolean; left: boolean; right: boolean } };
  sheet?: { index: number; placement: number };
}

export interface SheetLayout {
  index: number;
  lengthMm: number;
  widthMm: number;
  placements: { x: number; y: number; l: number; w: number }[];
}

export const ELEMENT_LABELS: Record<LabelElement['type'], string> = {
  rect: 'Retângulo',
  rectFill: 'Retângulo preenchido',
  edges: 'Laminação (fitas)',
  barcode: 'Código de barras',
  qrcode: 'QR Code',
  sheetThumb: 'Miniatura da chapa',
  pieceThumb: 'Miniatura da peça',
  image: 'Imagem',
  text: 'Texto',
};

const PT = 0.3528; // 1 pt em mm
const FONT = 'Arial, Helvetica, sans-serif';

export function fill(s: string | undefined, vars?: Record<string, string>): string {
  if (!s) return '';
  if (!vars) return s;
  return s.replace(/\{\{\s*([A-Z0-9_]+)\s*\}\}/g, (_, k: string) => vars[k] ?? '');
}

let ctx: CanvasRenderingContext2D | null = null;
function textWidthMm(t: string, sizeMm: number, bold: boolean): number {
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return t.length * sizeMm * 0.55;
  ctx.font = `${bold ? 'bold ' : ''}100px ${FONT}`;
  return (ctx.measureText(t).width / 100) * sizeMm;
}

const barcodeCache = new Map<string, string | null>();
function barcodeBits(v: string): string | null {
  if (!barcodeCache.has(v)) {
    try {
      const o: { encodings?: { data: string }[] } = {};
      JsBarcode(o, v, { format: 'CODE128' });
      barcodeCache.set(v, (o.encodings ?? []).map((e) => e.data).join(''));
    } catch {
      barcodeCache.set(v, null);
    }
  }
  return barcodeCache.get(v)!;
}

const qrCache = new Map<string, { size: number; path: string } | null>();
function qrPath(v: string) {
  if (!qrCache.has(v)) {
    try {
      // Link longo: correção L (menos módulos, cada um maior). Código curto: M.
      const m = QRCode.create(v, { errorCorrectionLevel: v.length > 40 ? 'L' : 'M' }).modules;
      let d = '';
      // Módulos escuros vizinhos na mesma linha viram um retângulo só (sem frestas brancas entre eles na impressão).
      for (let r = 0; r < m.size; r++) {
        for (let c = 0; c < m.size; ) {
          if (!m.data[r * m.size + c]) { c++; continue; }
          let e = c;
          while (e < m.size && m.data[r * m.size + e]) e++;
          d += `M${c} ${r}h${e - c}v1h${c - e}z`;
          c = e;
        }
      }
      qrCache.set(v, { size: m.size, path: d });
    } catch {
      qrCache.set(v, null);
    }
  }
  return qrCache.get(v)!;
}

function Text({ el, w, h, vars }: { el: LabelElement; w: number; h: number; vars?: Record<string, string> }) {
  const lines = fill(el.text, vars).split('\n');
  const size = (el.fontSize ?? 7) * PT;
  const bold = !!el.bold;
  const lineH = size * 1.15;
  const total = lineH * lines.length;
  const top = Math.max(0, (h - total) / 2);
  const anchor = el.align === 'center' ? 'middle' : el.align === 'right' ? 'end' : 'start';
  const pad = el.invert ? 0.6 : 0.2;
  const ax = el.align === 'center' ? w / 2 : el.align === 'right' ? w - pad : pad;
  const avail = w - 2 * pad;
  return (
    <>
      {el.invert && <rect x={0} y={0} width={w} height={h} fill="#000" />}
      {lines.map((ln, i) => {
        const tw = textWidthMm(ln, size, bold);
        const squeeze = tw > avail && avail > 0;
        const y = top + lineH * i + size * 0.86;
        const uw = el.underline && ln ? Math.min(tw, avail) : 0;
        const ux = anchor === 'middle' ? ax - uw / 2 : anchor === 'end' ? ax - uw : ax;
        return (
          <g key={i}>
          {uw > 0 && <rect x={ux} y={y + size * 0.1} width={uw} height={Math.max(0.15, size * 0.07)} fill={el.invert ? '#fff' : '#000'} />}
          <text x={ax} y={y} fontSize={size} fontFamily={FONT} fontWeight={bold ? 700 : 400}
            textAnchor={anchor} fill={el.invert ? '#fff' : '#000'} {...(squeeze ? { textLength: avail, lengthAdjust: 'spacingAndGlyphs' } : {})}
            style={{ whiteSpace: 'pre' }}>
            {ln}
          </text>
          </g>
        );
      })}
    </>
  );
}

function Barcode({ el, w, h, vars }: { el: LabelElement; w: number; h: number; vars?: Record<string, string> }) {
  const v = fill(el.value, vars);
  const bits = v ? barcodeBits(v) : null;
  if (!bits) return <rect width={w} height={h} fill="none" stroke="#999" strokeDasharray="1 1" strokeWidth={0.2} />;
  const textH = el.showValue ? Math.min(h * 0.3, 2.6) : 0;
  const unit = w / bits.length;
  let d = '';
  for (let i = 0; i < bits.length; ) {
    if (bits[i] === '1') {
      let j = i;
      while (j < bits.length && bits[j] === '1') j++;
      d += `M${i * unit} 0h${(j - i) * unit}v${h - textH}h${-(j - i) * unit}z`;
      i = j;
    } else i++;
  }
  return (
    <>
      <path d={d} fill="#000" />
      {el.showValue && <text x={w / 2} y={h - 0.2} fontSize={textH * 0.95} fontFamily={FONT} textAnchor="middle">{v}</text>}
    </>
  );
}

function Qr({ w, h, value }: { w: number; h: number; value: string }) {
  const q = value ? qrPath(value) : null;
  if (!q) return <rect width={w} height={h} fill="none" stroke="#999" strokeDasharray="1 1" strokeWidth={0.2} />;
  // Margem branca de 2 módulos em volta (zona de silêncio), dentro da caixa do elemento: sem ela o leitor
  // confunde o QR com linhas e textos encostados.
  const quiet = 2;
  const s = Math.min(w, h);
  const k = s / (q.size + 2 * quiet);
  return (
    <>
      <rect x={(w - s) / 2} y={(h - s) / 2} width={s} height={s} fill="#fff" />
      <path d={q.path} transform={`translate(${(w - s) / 2 + quiet * k} ${(h - s) / 2 + quiet * k}) scale(${k})`} fill="#000" shapeRendering="crispEdges" />
    </>
  );
}

/** Peça proporcional, com as fitas (comprimento = lados de cima/baixo) em traço grosso. */
function PieceThumb({ w, h, item }: { w: number; h: number; item?: LabelItem }) {
  const L = item?.piece.lengthMm ?? 2;
  const W = item?.piece.widthMm ?? 1;
  const e = item?.piece.edges ?? { top: true, bottom: false, left: true, right: false };
  // Deita a peça na direção maior da caixa.
  const swap = (w >= h) !== (L >= W);
  const pl = swap ? W : L;
  const pw = swap ? L : W;
  const k = Math.min((w - 1.6) / pl, (h - 1.6) / pw);
  const rw = pl * k;
  const rh = pw * k;
  const x0 = (w - rw) / 2;
  const y0 = (h - rh) / 2;
  const t = 0.9;
  // Lados com fita: sem giro, cima/baixo = comprimento. Girado, viram esquerda/direita.
  const sides = swap
    ? { top: e.left, bottom: e.right, left: e.top, right: e.bottom }
    : e;
  return (
    <>
      <rect x={x0} y={y0} width={rw} height={rh} fill="#fff" stroke="#000" strokeWidth={0.25} />
      {sides.top && <rect x={x0} y={y0 - t} width={rw} height={t} fill="#000" />}
      {sides.bottom && <rect x={x0} y={y0 + rh} width={rw} height={t} fill="#000" />}
      {sides.left && <rect x={x0 - t} y={y0} width={t} height={rh} fill="#000" />}
      {sides.right && <rect x={x0 + rw} y={y0} width={t} height={rh} fill="#000" />}
    </>
  );
}

function SheetThumb({ w, h, item, sheet }: { w: number; h: number; item?: LabelItem; sheet?: SheetLayout }) {
  const S = sheet ?? { index: 1, lengthMm: 2750, widthMm: 1840, placements: [{ x: 10, y: 10, l: 900, w: 600 }, { x: 917, y: 10, l: 900, w: 600 }] };
  const k = Math.min(w / S.lengthMm, h / S.widthMm);
  const x0 = (w - S.lengthMm * k) / 2;
  const y0 = (h - S.widthMm * k) / 2;
  const sel = item?.sheet?.placement ?? 0;
  return (
    <g transform={`translate(${x0} ${y0}) scale(${k})`}>
      <rect width={S.lengthMm} height={S.widthMm} fill="#fff" stroke="#000" strokeWidth={0.25 / k} />
      {S.placements.map((p, i) => (
        <rect key={i} x={p.x} y={p.y} width={p.l} height={p.w} fill={i === sel ? '#000' : '#ddd'} stroke="#000" strokeWidth={0.12 / k} />
      ))}
    </g>
  );
}

function Edges({ el, w, h, item }: { el: LabelElement; w: number; h: number; item?: LabelItem }) {
  const e = item?.piece.edges ?? { top: true, bottom: true, left: true, right: true };
  const thick = el.strokeMm ?? 0.8;
  const thin = 0.15;
  const line = (on: boolean, x1: number, y1: number, x2: number, y2: number) => (
    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#000" strokeWidth={on ? thick : thin} strokeDasharray={on ? undefined : '0.8 0.8'} />
  );
  const i = thick / 2;
  return (
    <>
      {line(e.top, 0, i, w, i)}
      {line(e.bottom, 0, h - i, w, h - i)}
      {line(e.left, i, 0, i, h)}
      {line(e.right, w - i, 0, w - i, h)}
    </>
  );
}

function content(el: LabelElement, w: number, h: number, item?: LabelItem, sheet?: SheetLayout): ReactNode {
  const vars = item?.vars;
  switch (el.type) {
    case 'text':
      return <Text el={el} w={w} h={h} vars={vars} />;
    case 'rect': {
      const s = el.strokeMm ?? 0.3;
      return <rect x={s / 2} y={s / 2} width={Math.max(0, w - s)} height={Math.max(0, h - s)} fill="none" stroke="#000" strokeWidth={s} />;
    }
    case 'rectFill':
      return <rect width={w} height={h} fill="#000" />;
    case 'edges':
      return <Edges el={el} w={w} h={h} item={item} />;
    case 'barcode':
      return <Barcode el={el} w={w} h={h} vars={vars} />;
    case 'qrcode':
      return <Qr w={w} h={h} value={fill(el.value, vars)} />;
    case 'pieceThumb':
      return <PieceThumb w={w} h={h} item={item} />;
    case 'sheetThumb':
      return <SheetThumb w={w} h={h} item={item} sheet={sheet} />;
    case 'image':
      // Logo sem imagem salva (modelo padrão criado pelo servidor): usa a logo da empresa.
      return el.src || el.id.startsWith('logo') ? <image href={el.src || '/logo-etiqueta.png'} width={w} height={h} preserveAspectRatio="xMidYMid meet" /> : <rect width={w} height={h} fill="#eee" />;
  }
}

/** Um elemento posicionado (com rotação em torno do centro da caixa). */
export function ElementView({ el, item, sheet }: { el: LabelElement; item?: LabelItem; sheet?: SheetLayout }) {
  const r = el.rotation ?? 0;
  const side = r === 90 || r === 270;
  const cw = side ? el.h : el.w;
  const ch = side ? el.w : el.h;
  return (
    <g transform={`translate(${el.x + el.w / 2} ${el.y + el.h / 2}) rotate(${r}) translate(${-cw / 2} ${-ch / 2})`}>
      <svg width={cw} height={ch} overflow="hidden">{content(el, cw, ch, item, sheet)}</svg>
    </g>
  );
}

/** Etiqueta inteira em SVG com unidades em mm. */
export function LabelSvg({ template, item, sheet, className, children, rotated }: {
  template: LabelTemplate; item?: LabelItem; sheet?: SheetLayout; className?: string; children?: ReactNode;
  /** Gira 90° (papel "em pé" na impressora: a página fica H × W). */
  rotated?: boolean;
}) {
  const W = Number(template.widthMm);
  const H = Number(template.heightMm);
  const PW = rotated ? H : W;
  const PH = rotated ? W : H;
  return (
    <svg className={className} viewBox={`0 0 ${PW} ${PH}`} width={`${PW}mm`} height={`${PH}mm`} xmlns="http://www.w3.org/2000/svg">
      <rect width={PW} height={PH} fill="#fff" />
      <g transform={rotated ? `translate(${H} 0) rotate(90)` : undefined}>
        {template.elements.map((el) => <ElementView key={el.id} el={el} item={item} sheet={sheet} />)}
        {children}
      </g>
    </svg>
  );
}
