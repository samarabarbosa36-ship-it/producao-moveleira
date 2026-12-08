import { GcodeMachine, GcodePlacement, generateSheetGcode, LACUT_DEFAULTS } from './gcode';

const MACHINE: GcodeMachine = { axisXMm: 1850, axisYMm: 2750, drills: [], router: { number: 1, name: 'Fresa 6x20mm', diameterMm: 6, rpm: 20000 } };
const piece = (xMm: number, yMm: number, pieceLengthMm: number, pieceWidthMm: number): GcodePlacement => ({
  label: 'p', thicknessMm: 15, machining: {}, rotated: false, xMm, yMm, pieceLengthMm, pieceWidthMm,
});

/** Trechos cortados na profundidade total (Z-0.2), em pedaços de 1 mm, contando quantas vezes cada um passa. */
function cutCoverage(lines: string[]) {
  let x = 0, y = 0, z = 50;
  const seen = new Map<string, number>();
  for (const l of lines.slice(lines.findIndex((s) => s.includes('#### Corte ####')))) {
    if (!/^G[01] /.test(l)) continue;
    const g = (a: string) => { const m = new RegExp(`${a}(-?[0-9.]+)`).exec(l); return m ? Number(m[1]) : undefined; };
    const nx = g('X') ?? x, ny = g('Y') ?? y, nz = g('Z') ?? z;
    if (l.startsWith('G1') && nz <= -0.19 && z <= -0.19 && (nx !== x || ny !== y)) {
      const len = Math.round(Math.hypot(nx - x, ny - y));
      for (let i = 0; i < len; i++) {
        const t = (i + 0.5) / len;
        const k = `${(x + (nx - x) * t).toFixed(1)},${(y + (ny - y) * t).toFixed(1)}`;
        seen.set(k, (seen.get(k) ?? 0) + 1);
      }
    }
    x = nx; y = ny; z = nz;
  }
  return seen;
}

describe('Corte único (linha comum entre peças, como o Lacut)', () => {
  // Chapa 0005_BRANCO TX 15MM do Lacut (DRA DALVA): 2 peças altas lado a lado e 4 peças na coluna da direita,
  // todas a 6 mm (uma fresa) uma da outra.
  const placements = [
    piece(10, 10, 2556, 674), piece(10, 690, 2556, 674),
    piece(10, 1370, 674, 320), piece(690, 1370, 674, 320), piece(1370, 1370, 674, 320), piece(2050, 1370, 674, 320),
  ];
  const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements }, MACHINE, LACUT_DEFAULTS);

  it('corta as linhas de fresa do Lacut, cada trecho uma vez só', () => {
    expect(r.errors).toEqual([]);
    expect(r.stats.commonLines).toBe(1);
    const cov = cutCoverage(r.lines);
    expect([...cov.entries()].filter(([, v]) => v > 1)).toEqual([]); // nenhum trecho cortado duas vezes na profundidade total
    // Linhas do .nc do Lacut: X=7, 687, 1367, 1693 e Y=7, 2569, 687, 1367, 2047, 2727
    for (const p of ['7.0,1000.5', '687.0,1000.5', '1367.0,300.5', '1367.0,2300.5', '1693.0,1000.5', '300.5,7.0', '1000.5,7.0', '300.5,2569.0', '1000.5,2569.0', '1500.5,687.0', '1500.5,1367.0', '1500.5,2047.0', '1500.5,2727.0']) {
      expect([p, cov.get(p) ?? 0]).toEqual([p, 1]);
    }
    // A área de cima da coluna da esquerda (acima de Y2569) não é peça: não leva corte em Y2727.
    expect(cov.get('300.5,2727.0')).toBeUndefined();
  });

  it('menos caminho que cortar cada peça com a própria volta', () => {
    const own = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements }, MACHINE, { ...LACUT_DEFAULTS, commonCut: 0 });
    const total = (c: Map<string, number>) => [...c.values()].reduce((a, b) => a + b, 0);
    expect(total(cutCoverage(r.lines))).toBeLessThan(total(cutCoverage(own.lines)) * 0.75);
    expect(own.stats.commonLines).toBe(0);
  });

  it('peças afastadas mais que uma fresa continuam com a volta normal', () => {
    const far = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [piece(10, 10, 600, 400), piece(10, 500, 600, 400)] }, MACHINE);
    expect(far.stats.commonLines).toBe(0);
  });

  it('espaço do plano maior que a fresa: avisa que o corte único ficou desligado', () => {
    const wide = generateSheetGcode({ marginMm: 10, kerfMm: 7, placements: [piece(10, 10, 600, 400), piece(10, 417, 600, 400)] }, MACHINE);
    expect(wide.stats.commonLines).toBe(0);
    expect(wide.warnings.join(' ')).toContain('Corte único desligado');
  });
});
