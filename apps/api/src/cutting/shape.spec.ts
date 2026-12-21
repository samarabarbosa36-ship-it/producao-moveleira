import { checkLayout, optimize, OptItem, OptSheet } from './optimizer';
import { generateSheetGcode, LACUT_DEFAULTS, outlinePath } from './gcode';
import { pieceShape, polygonArea } from './shape';

// Peça real 180076 "Base canto - M8" (lote 65, Stanley): 959 × 992 com o canto de 434 × 411 cortado (C1 passante, cm).
const BASE_CANTO = { A: [{ t: 'C1', x: 43.4, y: 95.9, z: 1.52, d: 0.6, steps: [{ x: 43.4, y: 95.9 }, { x: 43.4, y: 54.8 }, { x: 0, y: 54.8 }] }] };

/** Peça em L no sistema do Speedy: tira o canto [a..W] × [b..L] (lx = largura, ly = comprimento), em cm. */
const corner = (L: number, W: number, a: number, b: number, face = 'A') => ({
  [face]: [{ t: 'C1', z: 1.52, steps: [{ x: a / 10, y: L / 10 }, { x: a / 10, y: b / 10 }, { x: W / 10, y: b / 10 }] }],
});

describe('Formato real da peça', () => {
  it('peça em L do Speedy: a peça é a parte maior e o canto sai', () => {
    const s = pieceShape(959, 992, 15, BASE_CANTO)!;
    expect(s).not.toBeNull();
    expect(s.removedArea).toBeCloseTo(434 * 411, 0);
    expect(polygonArea(s.polygon)).toBeCloseTo(959 * 992 - 434 * 411, 0);
    expect(s.ops).toEqual([0]);
    // Cobertura exata com dois retângulos.
    expect(s.parts.reduce((t, p) => t + p.length * p.width, 0)).toBeCloseTo(959 * 992 - 434 * 411, 0);
  });

  it('chanfro pequeno, contorno fechado e contorno raso não mudam o formato', () => {
    // Chanfro de 100 × 100 (Divisória do lote 73).
    expect(pieceShape(1114, 253, 15, { A: [{ t: 'C1', z: 1.52, steps: [{ x: 25.3, y: 111.4 }, { x: 10, y: 111.4 }, { x: 0, y: 101.4 }, { x: 0, y: 10 }, { x: 10, y: 0 }, { x: 25.3, y: 0 }] }] })).toBeNull();
    // Recorte fechado (furo/muxarabi).
    expect(pieceShape(1000, 600, 15, { A: [{ t: 'C1', z: 1.52, steps: [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }, { x: 10, y: 10 }] }] })).toBeNull();
    // Rebaixo (não passa a chapa).
    expect(pieceShape(959, 992, 15, { A: [{ ...BASE_CANTO.A[0], z: 0.8 }] })).toBeNull();
  });

  it('contorno fechado que encosta na borda (canto que sai, como no print da peça 1.1): recorta o canto', () => {
    // 2006 × 1406: sai o canto da largura 650..1406 × comprimento 476..2006, contorno fechado passando 3 mm para fora.
    const ring = [[140.9, 47.6], [65, 47.6], [65, 200.9], [140.9, 200.9], [140.9, 47.6]].map(([x, y]) => ({ x, y }));
    const s = pieceShape(2006, 1406, 18, { A: [{ t: 'C1', z: 1.8, d: 0.6, steps: ring }] })!;
    expect(s).not.toBeNull();
    expect(s.removedArea).toBeCloseTo(756 * 1530, 0);
    expect(s.ops).toEqual([0]);
    // Contorno desenhando a peça inteira em L (passa pelas bordas, cantos chanfrados): a peça é o que fica dentro.
    const whole = [[-0.3, 1], [-0.3, 200.9], [64, 200.9], [65, 199.9], [65, 48.6], [66, 47.6], [140.9, 47.6], [140.9, 1], [139.9, -0.3], [1, -0.3], [-0.3, 1]].map(([x, y]) => ({ x, y }));
    const w = pieceShape(2006, 1406, 18, { A: [{ t: 'C1', z: 1.8, steps: whole }] })!;
    expect(w).not.toBeNull();
    expect(w.removedArea).toBeGreaterThan(756 * 1530);
    expect(w.removedArea).toBeLessThan(756 * 1530 + 1000);
    // Contorno em volta da peça retangular inteira: continua retângulo.
    const rect = [[-0.3, -0.3], [140.9, -0.3], [140.9, 200.9], [-0.3, 200.9], [-0.3, -0.3]].map(([x, y]) => ({ x, y }));
    expect(pieceShape(2006, 1406, 18, { A: [{ t: 'C1', z: 1.8, steps: rect }] })).toBeNull();
    // O mesmo recorte por dentro da peça (furo) e um entalhe pequeno de muxarabi na borda não mudam nada.
    const hole = [[30, 30], [60, 30], [60, 60], [30, 60], [30, 30]].map(([x, y]) => ({ x, y }));
    expect(pieceShape(2006, 1406, 18, { A: [{ t: 'C1', z: 1.8, steps: hole }] })).toBeNull();
    const notch = [[1.7, 11.7], [-1.7, 11.7], [-1.7, 8.3], [1.7, 8.3], [1.7, 11.7]].map(([x, y]) => ({ x, y }));
    expect(pieceShape(1870, 100, 15, { B: [{ t: 'C2', z: 1.5, steps: notch }] })).toBeNull();
  });

  it('peça virada (usinagem só na face B): o formato espelha a largura e o comprimento (face B no sistema dela)', () => {
    const a = pieceShape(1000, 600, 15, corner(1000, 600, 300, 500, 'A'))!;
    const b = pieceShape(1000, 600, 15, corner(1000, 600, 300, 500, 'B'))!;
    expect(b.face).toBe('B');
    const has = (s: typeof a, x: number, y: number) => s.parts.some((p) => x > p.x && x < p.x + p.length && y > p.y && y < p.y + p.width);
    // Face A: o canto que sai fica no comprimento 500..1000 e na largura 300..600.
    expect([has(a, 750, 100), has(a, 750, 500), has(a, 250, 500)]).toEqual([true, false, true]);
    // Virada: o canto vai para o comprimento 0..500 e a largura 0..300 (giro de meia volta do desenho da face B).
    expect([has(b, 250, 100), has(b, 250, 500), has(b, 750, 100)]).toEqual([false, true, true]);
  });
});

describe('Encaixe pelo formato real', () => {
  const L_PARTS = pieceShape(1000, 1000, 15, corner(1000, 1000, 400, 400))!.parts;

  it('outra peça entra no canto livre da peça em L', () => {
    const sheet: OptSheet = { length: 1100, width: 1100, margin: 10, kerf: 6 };
    const items: OptItem[] = [
      { key: 'L', length: 1000, width: 1000, rotation: 'none' },
      { key: 'q', length: 500, width: 500, rotation: 'none' },
    ];
    expect(optimize(items, sheet).sheets).toHaveLength(2); // como retângulo não cabe
    const r = optimize([{ ...items[0], parts: L_PARTS }, items[1]], sheet);
    expect(r.sheets).toHaveLength(1);
    expect(checkLayout(r.sheets[0].placements, sheet)).toEqual([]);
  });

  it('duas peças em L se encaixam girando uma delas 180° (mesmo com veio, que não muda)', () => {
    // 1200 × 600 sem o canto de 600 × 300: juntas ocupam 1206 × 906.
    const parts = pieceShape(1200, 600, 15, corner(1200, 600, 300, 600))!.parts;
    const sheet: OptSheet = { length: 1240, width: 930, margin: 10, kerf: 6 };
    const it = (key: string): OptItem => ({ key, length: 1200, width: 600, rotation: 'none', parts });
    expect(optimize([{ ...it('a'), parts: undefined }, { ...it('b'), parts: undefined }], sheet).sheets).toHaveLength(2);
    const r = optimize([it('a'), it('b')], sheet);
    expect(r.sheets).toHaveLength(1);
    const pl = r.sheets[0].placements;
    expect(pl.map((p) => p.turned).sort()).toEqual([false, true]);
    expect(pl.every((p) => !p.rotated)).toBe(true);
    expect(checkLayout(pl, sheet)).toEqual([]);
  });

  it('confere a sobreposição pelo formato: peça dentro do canto passa, peça sobre o L não', () => {
    const sheet: OptSheet = { length: 1100, width: 1100, margin: 10, kerf: 6 };
    const Lp = { x: 10, y: 10, length: 1000, width: 1000, parts: L_PARTS.map((p) => ({ ...p, x: p.x + 10, y: p.y + 10 })) };
    expect(checkLayout([Lp, { x: 500, y: 500, length: 400, width: 400 }], sheet)).toEqual([]);
    expect(checkLayout([Lp, { x: 300, y: 500, length: 400, width: 400 }], sheet)).toHaveLength(1);
  });
});

describe('G-code do formato real', () => {
  const MACHINE = { axisXMm: 1850, axisYMm: 2750, drills: [], router: { number: 1, name: 'Fresa 6x20mm', diameterMm: 6, rpm: 20000 } };

  it('caminho da fresa: bordas a 3 mm por fora, trecho do Speedy com o centro da fresa sobre ele', () => {
    const s = pieceShape(959, 992, 15, BASE_CANTO)!;
    const path = outlinePath(s.polygon, 959, 992, 3);
    const has = (x: number, y: number) => path.some((p) => Math.abs(p[0] - x) < 1e-6 && Math.abs(p[1] - y) < 1e-6);
    // Sistema da peça: x = comprimento (0..959), y = largura (0..992); sai o canto [548..959] × [0..434]
    // (no Speedy: largura < 434 e comprimento > 548).
    expect(has(-3, -3)).toBe(true);
    expect(has(-3, 995)).toBe(true);
    expect(has(962, 995)).toBe(true);
    expect(has(962, 434)).toBe(true); // corte do Speedy em y = 434 sai pela borda do comprimento
    expect(has(548, 434)).toBe(true); // canto de dentro do L, centro da fresa no ponto do Speedy
    expect(has(548, -3)).toBe(true);
    expect(path).toHaveLength(6);
  });

  it('corta o contorno real e não repete o C1 como "Usinagem linha"; peça no canto fica livre', () => {
    const r = generateSheetGcode(
      {
        marginMm: 10,
        kerfMm: 6,
        placements: [
          { label: 'L', pieceLengthMm: 959, pieceWidthMm: 992, thicknessMm: 15, machining: BASE_CANTO, xMm: 10, yMm: 10, rotated: false },
          // Peça de 300 × 300 dentro do canto que sai (comprimento 548..959, largura 0..434), a uma fresa de distância.
          { label: 'q', pieceLengthMm: 300, pieceWidthMm: 300, thicknessMm: 15, machining: {}, xMm: 10 + 548 + 6, yMm: 10, rotated: false },
        ],
      },
      MACHINE,
      LACUT_DEFAULTS,
    );
    expect(r.errors).toEqual([]);
    expect(r.stats.contours).toBe(0);
    expect(r.lines.join('\n')).not.toContain('Usinagem linha');
    // Canto de dentro do L na máquina: X = 10 + 434, Y = 10 + 548.
    // (o G-code só escreve o eixo que muda: sobe até Y558 e anda até X444.)
    const i = r.lines.indexOf('G1 Y558.000');
    expect(i).toBeGreaterThan(0);
    expect(r.lines[i + 1]).toBe('G1 X444.000');
    expect(r.lines[i + 2]).toBe('G1 Y972.000');
  });

  it('giro de 180°: a usinagem vai para o lado oposto da peça', () => {
    const hole = { A: [{ t: 'F1', x: 5, y: 10, z: 1, d: 0.35 }] }; // lx 50, ly 100
    const m = { ...MACHINE, drills: [{ number: 2, name: 'Broca 3,5', diameterMm: 3.5, rpm: 9000 }] };
    const at = (turned: boolean, rotated = false) => {
      const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [{ label: 'p', pieceLengthMm: 800, pieceWidthMm: 400, thicknessMm: 15, machining: hole, xMm: 10, yMm: 10, rotated, turned }] }, m, LACUT_DEFAULTS);
      return r.lines.find((l) => l.startsWith('G0 X'))!;
    };
    expect(at(false)).toBe('G0 X60.000 Y110.000 Z50.000');
    expect(at(true)).toBe('G0 X360.000 Y710.000 Z50.000'); // X = 10 + 400 − 50, Y = 10 + 800 − 100
    expect(at(false, true)).toBe('G0 X710.000 Y60.000 Z50.000');
    expect(at(true, true)).toBe('G0 X110.000 Y360.000 Z50.000');
  });
});

describe('Pares de peças iguais encaixadas', () => {
  // Trapézio 690 × 643 com um lado inclinado (largura vai de 520 a 643), como as "Peça Avulsa" do Michael.
  const trap = pieceShape(690, 643, 15, { A: [{ t: 'C1', z: 1.52, steps: [{ x: 52.0, y: 0 }, { x: 64.3, y: 69.0 }] }] })!;
  const item = (key: string): OptItem => ({ key, length: 690, width: 643, rotation: 'none', parts: trap.parts, poly: trap.polygon });

  it('dois trapézios iguais saem encaixados (um girado 180°), a uma fresa pelo lado inclinado', () => {
    const sheet: OptSheet = { length: 720, width: 1210, margin: 10, kerf: 6 };
    // Separados não cabem (643 + 6 + 643 > 1190); encaixados ocupam 520 + 643 + pouco mais que a fresa.
    expect(optimize([{ ...item('a'), parts: undefined, poly: undefined }, { ...item('b'), parts: undefined, poly: undefined }], sheet).sheets).toHaveLength(2);
    const r = optimize([item('a'), item('b')], sheet);
    expect(r.sheets).toHaveLength(1);
    const pl = r.sheets[0].placements;
    expect(pl.map((p) => p.turned).sort()).toEqual([false, true]);
    expect(checkLayout(pl, sheet)).toEqual([]);
  });

  it('todas as estratégias dão planos válidos', () => {
    const sheet: OptSheet = { length: 2750, width: 1840, margin: 10, kerf: 6 };
    const items = [...Array.from({ length: 9 }, (_, i) => item(`t${i}`)), ...Array.from({ length: 12 }, (_, i): OptItem => ({ key: `r${i}`, length: 400 + i * 20, width: 300, rotation: 'free' }))];
    for (const strategy of ['min', 'offcuts', 'strips'] as const) {
      const r = optimize(items, sheet, { strategy, minOffcutLength: 500, minOffcutWidth: 500 });
      expect(r.unplaced).toEqual([]);
      expect(r.sheets.reduce((s, x) => s + x.placements.length, 0)).toBe(items.length);
      for (const s of r.sheets) expect(checkLayout(s.placements, sheet)).toEqual([]);
    }
  });
});
