/** Puxador cava (mesmas regras de apps/api/src/cutting/cava.ts), só para desenhar. */
export type CavaSide = 'esquerda' | 'direita' | 'baixo' | 'cima';
export type Cava = { side: CavaSide; start: number; end: number };
export const CAVA_SIDE_LABEL: Record<CavaSide, string> = { esquerda: 'Lado esquerdo', direita: 'Lado direito', baixo: 'Embaixo', cima: 'Em cima' };
/** Linha de centro a 45 mm da borda; a ferramenta de forma (Ø 45) passa a ±20,1 mm: a cava aberta vai ±42,6 mm. */
const EDGE = 45;
const REACH = 42.6;

export const cavasOf = (m: any): Cava[] => (m && Array.isArray(m.cavas) ? m.cavas : []);

/** Retângulo aproximado da cava na peça (lx = largura, ly = comprimento), cortado na borda da peça. */
export function cavaBox(c: Cava, L: number, W: number) {
  const lateral = c.side === 'esquerda' || c.side === 'direita';
  const along = lateral ? L : W;
  const u0 = c.start - REACH, u1 = along - c.end + REACH;
  if (lateral) {
    const vc = c.side === 'esquerda' ? EDGE : W - EDGE;
    return clip({ x0: vc - REACH, x1: vc + REACH, y0: u0, y1: u1 }, L, W);
  }
  const vc = c.side === 'baixo' ? EDGE : L - EDGE;
  return clip({ x0: u0, x1: u1, y0: vc - REACH, y1: vc + REACH }, L, W);
}
const clip = (b: { x0: number; x1: number; y0: number; y1: number }, L: number, W: number) => ({
  x0: Math.max(0, b.x0), x1: Math.min(W, b.x1), y0: Math.max(0, b.y0), y1: Math.min(L, b.y1),
});
