/** Fitas das peças no plano de corte: desenho nos lados, resumo na lista, cores por fita e legenda. */

export type Side = 'top' | 'bottom' | 'left' | 'right';
type Sides = Record<Side, string>;

const clean = (v?: string | null) => (v ?? '').trim();

/**
 * Lados com fita no sistema do plano (peça deitada: x = comprimento, y = largura), já com a peça virada e/ou girada.
 *
 * No Speedy a peça fica em pé (X = largura, Y = comprimento): Left/Right são os lados do COMPRIMENTO e
 * Bottom/Top os da LARGURA. No plano a peça é guardada deitada (como o desenho das usinagens):
 * y = 0 é o Left do Speedy, y = largura o Right, x = 0 o Bottom, x = comprimento o Top.
 */
export function planSides(pl: any, flipped: boolean): Sides {
  const p = pl.piece;
  const e: Sides = { top: clean(p.edgeLeft), bottom: clean(p.edgeRight), left: clean(p.edgeBottom), right: clean(p.edgeTop) };
  // Peça virada (em torno do comprimento): os dois lados do comprimento trocam.
  const pc = flipped ? { ...e, top: e.bottom, bottom: e.top } : e;
  // Girada 90°: os lados giram junto.
  const turned = pl.rotated ? { top: pc.right, right: pc.bottom, bottom: pc.left, left: pc.top } : pc;
  // Girada 180°: cada lado vai para o oposto.
  return pl.turned ? { top: turned.bottom, bottom: turned.top, left: turned.right, right: turned.left } : turned;
}

/** Do plano para a tela em retrato: (x, y) → (y, L − x). */
export function screenSides(pl: any, flipped: boolean): Sides {
  const s = planSides(pl, flipped);
  return { left: s.top, right: s.bottom, bottom: s.left, top: s.right };
}

/** Quantos lados do comprimento (C) e da largura (L) levam fita: "2C + 1L"; vazio se nenhum. */
export function edgeSummary(p: any): string {
  const c = [p.edgeLeft, p.edgeRight].filter(clean).length;
  const l = [p.edgeTop, p.edgeBottom].filter(clean).length;
  return [c && `${c}C`, l && `${l}L`].filter(Boolean).join(' + ');
}

const bandsOf = (p: any) => [p.edgeLeft, p.edgeRight, p.edgeTop, p.edgeBottom].map(clean).filter(Boolean);

// Azul primeiro, como no Dinabox. Longe do vermelho das usinagens e do rosa de "fora da peça".
const COLORS = ['#1d4ed8', '#15803d', '#111827', '#0e7490', '#713f12', '#ea580c'];

export type BandColors = Map<string, string>;

/**
 * Uma cor por fita, a mesma no plano todo: a mais usada fica com o azul. Com mais fitas do que cores,
 * a cor só se repete entre fitas que não estão na mesma chapa (quando dá).
 */
export function bandColors(sheets: any[]): BandColors {
  const n = new Map<string, number>();
  const bySheet = sheets.map((s) => new Set<string>(s.placements.flatMap((pl: any) => bandsOf(pl.piece))));
  for (const s of sheets) for (const pl of s.placements) for (const b of bandsOf(pl.piece)) n.set(b, (n.get(b) ?? 0) + 1);
  const colors: BandColors = new Map();
  for (const [name] of [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    const near = new Set(bySheet.filter((q) => q.has(name)).flatMap((q) => [...q].map((o) => colors.get(o))));
    const uses = (c: string) => [...colors.values()].filter((v) => v === c).length;
    const free = COLORS.filter((c) => !near.has(c));
    colors.set(name, (free.length ? free : COLORS).reduce((m, c) => (uses(c) < uses(m) ? c : m)));
  }
  return colors;
}

const colorOf = (colors: BandColors | undefined, band: string) => colors?.get(band) ?? COLORS[0];

/**
 * Linha grossa nos lados com fita, por dentro da peça e um pouco afastada da borda (não se junta com a da vizinha). No formato real, a faixa acompanha o contorno: vale o trecho que está
 * na borda daquele lado; se o recorte tirou a borda inteira (ex.: lado inclinado), vale o trecho que ficou no lugar dela.
 */
export function EdgeBands({ pl, flipped, t, colors }: { pl: any; flipped: boolean; t: number; colors?: BandColors }) {
  const x = Number(pl.xMm), y = Number(pl.yMm), w = Number(pl.lengthMm), h = Number(pl.widthMm);
  const sides = planSides(pl, flipped);
  const taped = (Object.keys(sides) as Side[]).filter((s) => sides[s]);
  if (!pl.outline) {
    const g = t * 0.4;
    const box = {
      top: { x: x + g, y: y + g, width: w - 2 * g, height: t },
      bottom: { x: x + g, y: y + h - t - g, width: w - 2 * g, height: t },
      left: { x: x + g, y: y + g, width: t, height: h - 2 * g },
      right: { x: x + w - t - g, y: y + g, width: t, height: h - 2 * g },
    };
    return <>{taped.map((s) => <rect key={s} {...box[s]} fill={colorOf(colors, sides[s])} className="edge" />)}</>;
  }
  return (
    <>
      {taped.flatMap((s) => outlineSide(pl.outline, s, { x, y, w, h }).map(([a, b], i) => (
        // Metade do traço cai fora do contorno e é cortada pelo clip da peça.
        <line key={`${s}${i}`} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} strokeWidth={2 * t} stroke={colorOf(colors, sides[s])} className="edge-line" />
      )))}
    </>
  );
}

function outlineSide(outline: number[][], side: Side, r: { x: number; y: number; w: number; h: number }): [number[], number[]][] {
  const tol = 1;
  const onBorder = (p: number[]) =>
    side === 'top' ? Math.abs(p[1] - r.y) <= tol
      : side === 'bottom' ? Math.abs(p[1] - r.y - r.h) <= tol
        : side === 'left' ? Math.abs(p[0] - r.x) <= tol
          : Math.abs(p[0] - r.x - r.w) <= tol;
  const segs = outline.map((a, i) => [a, outline[(i + 1) % outline.length]] as [number[], number[]]);
  const len = ([a, b]: [number[], number[]]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const border = segs.filter(([a, b]) => onBorder(a) && onBorder(b));
  const full = side === 'top' || side === 'bottom' ? r.w : r.h;
  if (border.reduce((s, q) => s + len(q), 0) > full * 0.05) return border;
  // Normal para fora de cada trecho (depende do sentido do contorno).
  const area = segs.reduce((s, [a, b]) => s + a[0] * b[1] - b[0] * a[1], 0);
  const sign = area > 0 ? 1 : -1;
  return segs.filter(([a, b]) => {
    const nx = sign * (b[1] - a[1]), ny = -sign * (b[0] - a[0]);
    if (Math.abs(nx) > Math.abs(ny)) return side === (nx > 0 ? 'right' : 'left');
    return side === (ny > 0 ? 'bottom' : 'top');
  });
}

/** Lista da chapa: desenhinho da peça na mesma posição do plano, com os lados que levam fita, e a contagem. */
export function EdgeCell({ pl, flipped, colors, land }: { pl: any; flipped: boolean; colors?: BandColors; land?: boolean }) {
  const s = (land ? planSides : screenSides)(pl, flipped);
  const text = edgeSummary(pl.piece);
  if (!text) return <span className="muted" title="Sem fita">—</span>;
  // Com a chapa em pé, x = comprimento do plano vai para a vertical da tela.
  const vertical = land ? Number(pl.widthMm) > Number(pl.lengthMm) : Number(pl.lengthMm) > Number(pl.widthMm);
  const w = vertical ? 13 : 22, h = vertical ? 22 : 13, t = 3.5;
  return (
    <span className="edge-cell" title={[...new Set(bandsOf(pl.piece))].join(' · ')}>
      <span className="ico">
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
          <rect x={0.5} y={0.5} width={w - 1} height={h - 1} className="base" />
          {s.top && <rect width={w} height={t} fill={colorOf(colors, s.top)} />}
          {s.bottom && <rect y={h - t} width={w} height={t} fill={colorOf(colors, s.bottom)} />}
          {s.left && <rect width={t} height={h} fill={colorOf(colors, s.left)} />}
          {s.right && <rect x={w - t} width={t} height={h} fill={colorOf(colors, s.right)} />}
        </svg>
      </span>
      <b>{text.replace(/ /g, '')}</b>
    </span>
  );
}

/** Fitas usadas na chapa, com a cor de cada uma. */
export function EdgeLegend({ sheet, colors }: { sheet: any; colors: BandColors }) {
  const used = new Set(sheet.placements.flatMap((pl: any) => bandsOf(pl.piece)));
  const list = [...colors].filter(([name]) => used.has(name));
  return (
    <div className="edge-legend">
      <b>Fitas desta chapa:</b>
      {list.length ? list.map(([name, color]) => <span key={name}><i style={{ background: color }} />{name}</span>) : <span>nenhuma peça leva fita</span>}
      {list.length > 0 && <span className="muted">C = lado do comprimento · L = lado da largura</span>}
    </div>
  );
}
