import { GcodeMachine, GcodePlacement, generateSheetGcode, LACUT_DEFAULTS, steepEntries, toolCutLength } from './gcode';
import { simulateGcode } from './gcode-sim';

/** Proteção da fresa de 6 mm (22/12: quebrou na fábrica). A fresa nunca desce quase reta num corte. */
const T1 = { id: 't1', number: 1, name: 'Fresa de Corte', diameterMm: 6, rpm: 20000, feed: 10000, plunge: 3000 };
const T16 = { id: 't16', number: 16, name: 'Fresa 8x32', diameterMm: 8, rpm: 18000 };
const M: GcodeMachine = { axisXMm: 1850, axisYMm: 2750, drills: [], router: T1, contourTool: T1, tools: [T1, T16] };
const pl = (label: string, x: number, y: number, L: number, W: number, T = 15, machining: unknown = null): GcodePlacement => ({
  label, pieceLengthMm: L, pieceWidthMm: W, thicknessMm: T, machining, xMm: x, yMm: y, rotated: false,
});

/** Menor razão entre andar e descer nas entradas cortando. */
function worstRatio(lines: string[]) {
  const { moves } = simulateGcode(lines);
  let worst = Infinity;
  for (let i = 0; i < moves.length; i++) {
    if (moves[i].k !== 'entry') continue;
    let xy = 0, j = i;
    for (; moves[j]?.k === 'entry'; j++) xy += Math.hypot(moves[j].b[0] - moves[j].a[0], moves[j].b[1] - moves[j].a[1]);
    worst = Math.min(worst, xy / (moves[i].a[2] - moves[j - 1].b[2]));
    i = j - 1;
  }
  return worst;
}

describe('Proteção da fresa', () => {
  it('corte único com pedaço curto de linha: a rampa vai e volta em vez de descer reta', () => {
    // Peças vizinhas com comprimentos parecidos deixam degraus de 4 a 40 mm entre as linhas.
    let shortOnes = 0;
    for (const step of [0.4, 1.8, 4, 9, 17, 23, 40]) {
      const placements = [
        pl('a', 10, 10, 600, 400), pl('b', 10, 416, 600 + step, 400), pl('c', 10, 822, 600, 400),
        pl('d', 616 + step, 10, 500, 700), pl('e', 616 + step, 716, 500, 500),
      ];
      const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements, lengthMm: 2750, widthMm: 1840 }, M);
      expect(r.errors).toEqual([]);
      expect(r.stats.commonPieces).toBeGreaterThan(1);
      expect(worstRatio(r.lines)).toBeGreaterThan(2.4);
      const { moves } = simulateGcode(r.lines);
      shortOnes += moves.filter((m, i) => m.k === 'entry' && moves[i + 1]?.k === 'entry' && Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]) < 45).length;
    }
    expect(shortOnes).toBeGreaterThan(0); // o caso aconteceu mesmo no teste
  });

  it('contorno passante menor que a rampa desce em mais de uma volta', () => {
    const q = (x: number, y: number) => ({ x: x / 10, y: y / 10 });
    const machining = { A: [{ t: 'C1', z: 1.5, d: 0.6, steps: [q(100, 100), q(105, 100), q(105, 105), q(100, 105), q(100, 100)] }] };
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl('a', 10, 10, 600, 400, 15, machining)] }, M);
    expect(r.errors).toEqual([]);
    expect(r.stats.contours).toBe(1);
    expect(worstRatio(r.lines)).toBeGreaterThan(2.4);
  });

  it('desenho de usinagem com a fresa de 6 desce em rampa; com a de 8 mergulha como no Aspire', () => {
    const cam = (tool: string) => ({
      cam: {
        vectors: [{ id: 'q', kind: 'rect', x: 100, y: 100, w: 80, h: 200 }, { id: 'l', kind: 'line', pts: [[250, 100], [270, 100]] }],
        toolpaths: [
          { id: 'p', name: 'Recorte', type: 'perfil', side: 'dentro', vectors: ['q'], tool, depth: 15 },
          { id: 's', name: 'Risco', type: 'perfil', side: 'sobre', vectors: ['l'], tool, depth: 8 },
        ],
      },
    });
    const a = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl('a', 10, 10, 600, 400, 15, cam('t1'))] }, M);
    expect(a.errors).toEqual([]);
    expect(a.stats.cam).toBe(2);
    expect(worstRatio(a.lines)).toBeGreaterThan(2.4);
    const b = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl('a', 10, 10, 600, 400, 15, cam('t16'))] }, M);
    expect(worstRatio(b.lines)).toBe(0);
  });

  it('material mais grosso que o corte da fresa não gera arquivo', () => {
    const sheet = (T: number) => ({ marginMm: 10, kerfMm: 6, placements: [pl('a', 10, 10, 600, 400, T)] });
    expect(generateSheetGcode(sheet(18), M).errors).toEqual([]);
    expect(generateSheetGcode(sheet(30), M).errors.join(' ')).toMatch(/30 mm de fundo.*corta até 20 mm/);
    expect(generateSheetGcode(sheet(30), M, { ...LACUT_DEFAULTS, toolCutLengthMm: 32 }).errors).toEqual([]);
    expect(toolCutLength(T16, LACUT_DEFAULTS)).toBe(32);
    expect(toolCutLength({ ...T1, name: 'Fresa 6x22mm' }, LACUT_DEFAULTS)).toBe(22);
  });

  it('chapa mais grossa que as peças: aproxima acima da chapa e avisa; rampa pequena na configuração não vale', () => {
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, thicknessMm: 18, placements: [pl('a', 10, 10, 600, 400)] }, M, { ...LACUT_DEFAULTS, rampLengthMm: 5 });
    expect(r.errors).toEqual([]);
    expect(r.lines).toContain('G0 Z19.000');
    expect(r.warnings.join(' ')).toMatch(/cadastrado com 18 mm/);
    expect(worstRatio(r.lines)).toBeGreaterThan(2.4);
  });

  it('a conferência final recusa descida íngreme e rápido abaixo do topo', () => {
    const f = ['(#### Corte ####)', 'T1 M6', 'G0 X10.000 Y10.000 Z50.000', 'G0 Z16.000', 'G1 Y12.000 Z-0.200 F4000.000', 'G0 X200.000'];
    const e = steepEntries(f, 15).join(' ');
    expect(e).toMatch(/quase reta/);
    expect(e).toMatch(/movimento rápido/);
  });
});
