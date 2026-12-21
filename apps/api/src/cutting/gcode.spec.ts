import { readFileSync } from 'fs';
import { join } from 'path';
import { layoutOffcuts } from './optimizer';
import { GcodeMachine, GcodePlacement, generateOtherSideGcode, generateSheetGcode, LACUT_DEFAULTS, needsOtherSide } from './gcode';

/**
 * Comparação linha a linha com os arquivos que o Lacut gerou para a ALCA em 03/12 (fixtures/gcode).
 * As ferramentas aqui usam os mesmos nomes do Lacut só para os comentários baterem.
 */
const lacut = (name: string) =>
  readFileSync(join(__dirname, '../../test/fixtures/gcode', name), 'utf8')
    .split(/\r?\n/)
    .filter((l, i, all) => !(l === '' && i === all.length - 1) && l !== '');

const MACHINE: GcodeMachine = {
  axisXMm: 1850,
  axisYMm: 2750,
  drills: [
    { number: 4, name: 'Broca 35mm', diameterMm: 35, rpm: 20000 },
    { number: 2, name: 'Broca 3mm', diameterMm: 3, rpm: 9000 },
  ],
  router: { number: 1, name: 'Fresa 6x20mm', diameterMm: 6, rpm: 20000 },
};

const piece = (p: Partial<GcodePlacement> & { pieceLengthMm: number; pieceWidthMm: number; xMm: number; yMm: number }): GcodePlacement => ({
  label: 'peça',
  thicknessMm: 15,
  machining: {},
  rotated: false,
  ...p,
});

describe('G-code no padrão do Lacut', () => {
  it('chapa 0001 (porta com dobradiças): arquivo inteiro igual ao do Lacut', () => {
    // Peça 279 × 2694 no canto da chapa, com 5 caixas de dobradiça de 35 mm e 10 furos de 3 mm (medidas em cm, como no Speedy).
    const A = [
      ...[10, 72.35, 134.7, 197.05, 259.4].map((y) => ({ t: 'F1', x: 25.65, y, z: 1.35, d: 3.5 })),
      ...[261.9, 256.9, 199.55, 194.55, 137.2, 132.2, 74.85, 69.85, 12.5, 7.5].map((y) => ({ t: 'F1', x: 25.1, y, z: 0.2, d: 0.3 })),
    ];
    const r = generateSheetGcode(
      { marginMm: 10, kerfMm: 6, placements: [piece({ pieceLengthMm: 2694, pieceWidthMm: 279, xMm: 10, yMm: 10, machining: { A } })] },
      MACHINE,
      LACUT_DEFAULTS,
    );
    expect(r.errors).toEqual([]);
    expect(r.lines).toEqual(lacut('lacut-0001.nc').map((l) => l));
  });

  it('chapa 0004: furação, rasgo e peças pequenas iguais ao Lacut; peças grandes com o contorno de cada peça', () => {
    // Peça real 222375 do lote 76 (Gaveta - Lateral esquerda 450 × 121,5), com a usinagem do CSV.
    const gaveta = {
      A: [
        { t: 'F1', x: 2.5, y: 0.75, z: 1.6, d: 0.3 },
        { t: 'F1', x: 5.375, y: 0.75, z: 1.2, d: 0.3 },
        { t: 'F1', x: 5.375, y: 44.25, z: 1.6, d: 0.3 },
        { t: 'R1', x1: 0, x2: 45, y: 10.25, z: 0.8, d: 0.7 },
      ],
    };
    const placements = [
      piece({ label: 'gaveta', pieceLengthMm: 450, pieceWidthMm: 121.5, xMm: 1989, yMm: 1702, machining: gaveta }),
      piece({ label: 'tira 1740', pieceLengthMm: 1740, pieceWidthMm: 40, xMm: 10, yMm: 1788 }),
      piece({ label: 'tira 1392', pieceLengthMm: 1392, pieceWidthMm: 40, xMm: 2671, yMm: 10, rotated: true }),
      piece({ pieceLengthMm: 2655, pieceWidthMm: 700, xMm: 10, yMm: 10 }),
      piece({ pieceLengthMm: 2655, pieceWidthMm: 700, xMm: 10, yMm: 716 }),
      piece({ pieceLengthMm: 732, pieceWidthMm: 274, xMm: 1989, yMm: 1422 }),
      piece({ pieceLengthMm: 1973, pieceWidthMm: 360, xMm: 10, yMm: 1422 }),
    ];
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements }, MACHINE, LACUT_DEFAULTS);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.stats).toMatchObject({ holes: 3, grooves: 1, smallPieces: 3, pieces: 7 });

    const ref = lacut('lacut-0004.nc');
    const upTo = (lines: string[]) => lines.slice(0, lines.indexOf('(#### Corte ####)'));
    const ours = upTo(r.lines);
    const theirs = upTo(ref);
    expect(ours.length).toBe(theirs.length);
    // Única diferença: na tira de 1740 a rampa começa 0,3 mm antes e desce até 0,05 mm diferente
    // (o Lacut mede o arco do canto de outro jeito). Só muda a descida da rampa; o caminho é o mesmo.
    const diffs = ours.map((l, i) => [i, l, theirs[i]] as const).filter(([, a, b]) => a !== b);
    expect(diffs.map(([, a, b]) => [a, b])).toEqual([
      ['G0 X1785.000 Y1724.708', 'G0 X1785.000 Y1725.000'],
      ['G1 Y1750.000 Z7.805', 'G1 Y1750.000 Z7.853'],
      ['G1 X1785.037 Y1750.469 Z7.653', 'G1 X1785.037 Y1750.469 Z7.700'],
      ['G1 X1785.147 Y1750.927 Z7.500', 'G1 X1785.147 Y1750.927 Z7.546'],
      ['G1 X1785.327 Y1751.362 Z7.348', 'G1 X1785.327 Y1751.362 Z7.392'],
      ['G1 X1785.573 Y1751.763 Z7.195', 'G1 X1785.573 Y1751.763 Z7.239'],
      ['G1 X1785.879 Y1752.121 Z7.043', 'G1 X1785.879 Y1752.121 Z7.085'],
      ['G1 X1786.237 Y1752.427 Z6.890', 'G1 X1786.237 Y1752.427 Z6.932'],
      ['G1 X1786.638 Y1752.673 Z6.738', 'G1 X1786.638 Y1752.673 Z6.778'],
      ['G1 X1787.073 Y1752.853 Z6.585', 'G1 X1787.073 Y1752.853 Z6.625'],
      ['G1 X1787.531 Y1752.963 Z6.433', 'G1 X1787.531 Y1752.963 Z6.471'],
      ['G1 X1788.000 Y1753.000 Z6.280', 'G1 X1788.000 Y1753.000 Z6.317'],
      ['G1 Y1724.708', 'G1 Y1725.000'],
    ]);
    // Fim do arquivo igual.
    expect(r.lines.slice(-5)).toEqual(ref.slice(-5));
  });

  it('nunca desce abaixo de Z-1 e não fura fora da peça', () => {
    const r = generateSheetGcode(
      {
        marginMm: 10,
        kerfMm: 6,
        placements: [
          piece({
            label: 'P',
            pieceLengthMm: 600,
            pieceWidthMm: 400,
            xMm: 10,
            yMm: 10,
            machining: { A: [{ t: 'F1', x: 5, y: 5, z: 2, d: 0.3 }, { t: 'F1', x: 45, y: 5, z: 0.2, d: 0.3 }, { t: 'F1', x: 5, y: 5, z: 0.2, d: 0.8 }] },
          }),
        ],
      },
      MACHINE,
    );
    expect(r.errors).toEqual([]);
    expect(r.lines).toContain('G1 Z-1.000 F3000.000');
    expect(r.stats.holes).toBe(1);
    expect(r.warnings.join('\n')).toMatch(/limitado a Z-1/);
    expect(r.warnings.join('\n')).toMatch(/fora da peça/);
    expect(r.warnings.join('\n')).toMatch(/nenhuma broca de 8 mm/);
  });

  it('peça virada (usinagem só na face B) espelha a largura e o comprimento; peça girada continua sem espelhar', () => {
    const B = { B: [{ t: 'F2', x: 5, y: 10, z: 0.2, d: 0.3 }] };
    const flip = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [piece({ pieceLengthMm: 600, pieceWidthMm: 400, xMm: 10, yMm: 10, machining: B })] }, MACHINE);
    // largura 400: x 50 vira 350 → X = 10 + 350; comprimento 600: y 100 vira 500 → Y = 10 + 500
    expect(flip.lines).toContain('G0 X360.000 Y510.000 Z50.000');
    const A = { A: [{ t: 'F1', x: 5, y: 10, z: 0.2, d: 0.3 }] };
    const rot = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [piece({ pieceLengthMm: 600, pieceWidthMm: 400, xMm: 10, yMm: 10, rotated: true, machining: A })] }, MACHINE);
    // girada: comprimento em X. X = 10 + 600 − 100 = 510, Y = 10 + 50 = 60 (rotação, não espelho)
    expect(rot.lines).toContain('G0 X510.000 Y60.000 Z50.000');
  });

  it('laterais esquerda (face A) e direita (só face B) furadas iguais ao Lacut (lote 76 Valéria, chapa 0013)', () => {
    // Mesmo módulo M71, 755 × 625, deitadas (comprimento em X). A direita tem os mesmos furos que a esquerda,
    // mas vem na face B, no sistema da própria face B: virada, o Lacut espelha a largura e o comprimento.
    const holes = (xs: number[][]) => xs.map(([x, y]) => ({ x, y, z: 0.2, d: 0.3 }));
    const esquerda = { A: holes([[3.7, 2.3], [26.1, 2.3], [3.7, 41.5], [26.1, 41.5], [5.2333333333333325, 58], [27.633333333333333, 58]]).map((h) => ({ t: 'F1', ...h })) };
    const direita = { B: holes([[3.7, 73.2], [26.1, 73.2], [3.7, 34], [26.1, 34], [5.2333333333333325, 17.5], [27.633333333333333, 17.5]]).map((h) => ({ t: 'F2', ...h })) };
    const r = generateSheetGcode({
      marginMm: 10, kerfMm: 6, placements: [
        piece({ label: '112', pieceLengthMm: 755, pieceWidthMm: 625, xMm: 1903, yMm: 771, rotated: true, machining: esquerda }),
        piece({ label: '111', pieceLengthMm: 755, pieceWidthMm: 625, xMm: 1272, yMm: 771, rotated: true, machining: direita }),
      ],
    }, MACHINE);
    expect(r.errors).toEqual([]);
    // Pontos de furação (X/Y modais) do bloco da broca de 3 mm.
    const pts: string[] = [];
    let x = 0, y = 0;
    const start = r.lines.indexOf('(#### Furação B3mm ####)');
    for (const l of r.lines.slice(start, r.lines.indexOf('(#### Corte ####)'))) {
      x = Number(/X(-?[\d.]+)/.exec(l)?.[1] ?? x);
      y = Number(/Y(-?[\d.]+)/.exec(l)?.[1] ?? y);
      if (/^G1 Z/.test(l)) pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    // Furos do arquivo 0013_BRANCO TX 15MM.nc do Lacut (Z13 = 2 mm de fundo).
    const lacutEsquerda = ['1503.0,1940.0', '1503.0,2164.0', '1111.0,1940.0', '1111.0,2164.0', '946.0,1955.3', '946.0,2179.3'];
    const lacutDireita = ['1503.0,1860.0', '1503.0,1636.0', '1111.0,1860.0', '1111.0,1636.0', '946.0,1844.7', '946.0,1620.7'];
    expect([...pts].sort()).toEqual([...lacutEsquerda, ...lacutDireita].sort());
  });

  it('peça pequena como no Lacut: largura < 150 mm ou área < 90 mm²×1000', () => {
    const count = (L: number, W: number, s = LACUT_DEFAULTS) =>
      generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [piece({ pieceLengthMm: L, pieceWidthMm: W, xMm: 10, yMm: 10 })] }, MACHINE, s).stats.smallPieces;
    expect(count(2000, 149)).toBe(1);
    expect(count(500, 160)).toBe(1); // 80.000 mm²
    expect(count(600, 160)).toBe(0); // 96.000 mm²
    expect(count(500, 160, { ...LACUT_DEFAULTS, smallMaxAreaM2: 0 })).toBe(0);
  });

  it('chapa 0007 (portas com contornos C1): "Usinagem linha" igual ao Lacut', () => {
    // O CSV dessa chapa não veio; os contornos são tirados do próprio arquivo do Lacut (centro da fresa = pontos
    // do Speedy) e postos numa peça de 6 mm que ocupa a chapa (início X10 Y10). Confere ordem, rampa, repasse,
    // alturas, avanços e o cabeçalho da fresa de 7 mm.
    const ref = lacut('lacut-0007-contornos.nc');
    const section = ref.slice(0, ref.indexOf('(#### Corte Small P1 ####)'));
    const C1: { t: string; z: number; d: number; steps: { x: number; y: number }[] }[] = [];
    let x = 0, y = 0, p0: [number, number] | null = null, pts: [number, number][] = [];
    for (const l of section) {
      const g = (a: string) => { const m = new RegExp(`${a}(-?[0-9.]+)`).exec(l); return m ? Number(m[1]) : undefined; };
      if (!/^G[01] /.test(l)) continue;
      x = g('X') ?? x;
      y = g('Y') ?? y;
      if (/Z-0.200/.test(l)) { p0 = [x, y]; pts = [p0]; }
      else if (/F5000/.test(l) && p0) {
        pts.pop(); // o último ponto do corpo é o começo da rampa, não um canto
        pts.push(p0);
        C1.push({ t: 'C1', z: 0.62, d: 0.7, steps: pts.map(([a, b]) => ({ x: (a - 10) / 10, y: (b - 10) / 10 })) });
        p0 = null;
      } else if (p0 && l.startsWith('G1')) pts.push([x, y]);
    }
    expect(C1.length).toBe(16);
    const r = generateSheetGcode(
      { marginMm: 10, kerfMm: 6, placements: [piece({ pieceLengthMm: 2730, pieceWidthMm: 1820, thicknessMm: 6, xMm: 10, yMm: 10, machining: { A: C1 } })] },
      { ...MACHINE, contourTool: { number: 9, name: 'Fresa 7x26mm', diameterMm: 7, rpm: 20000 } },
      LACUT_DEFAULTS,
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.stats.contours).toBe(16);
    const ours = r.lines.slice(0, r.lines.indexOf('(#### Corte ####)'));
    expect(ours).toEqual(section);
  });

  it('caminho aberto (rebaixo em linhas da porta pivotante) igual ao Lacut', () => {
    // Lote 42, peça 103676 (2370 × 847, usinagem só na face B): cada linha do rebaixo é um C2 aberto de 2 pontos.
    // Lacut (DR LEANDRO PAINEL E PORTA PIVOTANTE, chapa 0001): começa a 50 mm, desce voltando até a ponta, faz a linha.
    const B = [{ t: 'C2', x: 65.9, y: 0, z: 1.4, d: 0.6, steps: [{ x: 65.9, y: 0 }, { x: 65.9, y: 237 }] }];
    const r = generateSheetGcode(
      { marginMm: 10, kerfMm: 6, placements: [piece({ pieceLengthMm: 2370, pieceWidthMm: 847, xMm: 10, yMm: 10, machining: { B } })] },
      { ...MACHINE, contourTool: { number: 9, name: 'Fresa 7x26mm', diameterMm: 7, rpm: 20000 } },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    const i = r.lines.indexOf('(#### Usinagem linha ####)');
    expect(r.lines.slice(i, i + 13)).toEqual([
      '(#### Usinagem linha ####)',
      '(#### TROCA DE FERRAMENTAS ####)',
      '(#### FERRAMENTA: Fresa 7x26mm - 7.00mm ####)',
      'M5',
      'T9 M6',
      'S20000 M3',
      'G43 H9 M8',
      'G0 Z50.0',
      'G0 X198.000 Y60.000 Z50.000',
      'G0 Z16.000',
      'G1 Y10.000 Z1.000 F4000.000',
      'G1 Y2380.000 F10000.000',
      'G0 Z50.000',
    ]);
  });

  it('rasgo de 16 mm igual ao Lacut (duas voltas, de dentro para fora)', () => {
    // Lote 59, peça 153121 "Base" 890 × 634: R1 y 61,7 cm, 16 mm, fundo 12 mm. Lacut (ANA ÍRIS 29-10, chapa 0001).
    const A = [{ t: 'R1', x1: 0, x2: 89, y: 61.7, z: 1.2, d: 1.6 }];
    const r = generateSheetGcode(
      { marginMm: 10, kerfMm: 6, placements: [piece({ pieceLengthMm: 890, pieceWidthMm: 634, xMm: 1542, yMm: 816, machining: { A } })] },
      MACHINE,
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    const i = r.lines.indexOf('G0 X1443.000 Y1584.000 Z50.000');
    expect(r.lines.slice(i + 1, i + 13)).toEqual([
      'G0 Z16.000',
      'G1 Y1544.000 Z3.000 F4000.000',
      'G1 Y2430.000 F12000.000',
      'G1 X1439.000',
      'G1 Y1544.000',
      'G1 X1443.000',
      'G1 X1446.000 Y1541.000',
      'G1 Y2433.000',
      'G1 X1436.000',
      'G1 Y1541.000',
      'G1 X1446.000',
      'G0 Z50.000',
    ]);
  });

  it('furo de 6 mm sem broca sai como mergulho da fresa no Desbaste (Lacut)', () => {
    const A = [{ t: 'F1', x: 5, y: 10, z: 1.0, d: 0.6 }];
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [piece({ pieceLengthMm: 600, pieceWidthMm: 400, xMm: 10, yMm: 10, machining: { A } })] }, MACHINE);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    const i = r.lines.indexOf('(#### Desbaste ####)');
    expect(r.lines.slice(i + 8, i + 12)).toEqual(['G0 X60.000 Y110.000 Z50.000', 'G0 Z16.000', 'G1 Z5.000 F4000.000', 'G0 Z50.000']);
    expect(r.stats.holes).toBe(1);
  });

  it('contorno sem pontos vira aviso', () => {
    const A = [{ t: 'C1', z: 1.52, d: 0.6, steps: [{ x: 10, y: 0 }] }];
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [piece({ pieceLengthMm: 600, pieceWidthMm: 400, xMm: 10, yMm: 10, machining: { A } })] }, MACHINE);
    expect(r.errors).toEqual([]);
    expect(r.stats.contours).toBe(0);
    expect(r.warnings.join('\n')).toMatch(/C1 sem pontos/);
  });

  it('peça com faces A e B: a chapa faz a face A e avisa; a outra face sai sozinha, virada no zero, com batentes', () => {
    // Prateleira 600 × 400: furo na face A e rasgo de LED (contorno aberto) na face B.
    const machining = {
      A: [{ t: 'F1', x: 5, y: 10, z: 0.2, d: 0.3 }],
      B: [{ t: 'C2', x: 10, y: 5, z: 0.8, d: 0.6, steps: [{ x: 10, y: 5 }, { x: 10, y: 55 }] }],
    };
    expect(needsOtherSide(machining)).toBe(true);
    const sheet = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [piece({ label: 'P', pieceLengthMm: 600, pieceWidthMm: 400, xMm: 10, yMm: 10, machining })] }, MACHINE);
    expect(sheet.stats.otherSide).toBe(1);
    expect(sheet.lines).not.toContain('(#### Usinagem linha ####)');
    expect(sheet.warnings.join('\n')).toMatch(/Usinar do outro lado/);

    const r = generateOtherSideGcode({ label: 'P', lengthMm: 600, widthMm: 400, thicknessMm: 15, machining }, 'B', MACHINE);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.lines).not.toContain('(#### Corte ####)');
    expect(r.lines).not.toContain('(#### Furação B3mm ####)');
    // Virada pelo comprimento: x 100 vira 400 − 100 = 300; canto em X20 Y20 (batentes de 20 mm no zero).
    // Linha de 50 a 550 em Y → 70 a 570.
    const i = r.lines.indexOf('(#### Usinagem linha ####)');
    expect(r.lines.slice(i + 8, i + 13)).toEqual(['G0 X320.000 Y120.000 Z50.000', 'G0 Z16.000', 'G1 Y70.000 Z7.000 F4000.000', 'G1 Y570.000 F10000.000', 'G0 Z50.000']);
    expect(r.piece).toEqual({ x0: 20, y0: 20, x1: 420, y1: 620 });
    expect(r.stops.filter((st) => st.side === 'esquerda').length).toBe(2);
    expect(r.stops.filter((st) => st.side === 'baixo').length).toBe(2);
    expect(r.stops.every((st) => st.x1 <= 20 || st.y1 <= 20 || st.x0 >= 420 || st.y0 >= 620)).toBe(true);
    expect(r.stops.filter((st) => st.side === 'esquerda').every((st) => st.x0 === 0)).toBe(true);
    // Padrão: batentes de 70 mm. O pessoal do corte pode escolher 50 mm.
    expect(r.stops.every((st) => Math.max(st.x1 - st.x0, st.y1 - st.y0) === 70)).toBe(true);
    const r50 = generateOtherSideGcode({ label: 'P', lengthMm: 600, widthMm: 400, thicknessMm: 15, machining }, 'B', MACHINE, undefined, 50);
    expect(r50.lines).toEqual(r.lines);
    expect(r50.stops.length).toBeGreaterThanOrEqual(4);
    expect(r50.stops.every((st) => Math.max(st.x1 - st.x0, st.y1 - st.y0) === 50)).toBe(true);
    // Lado curto (100 mm): um batente só, no meio, mesmo passando da ponta.
    const small = generateOtherSideGcode({ label: 'P', lengthMm: 600, widthMm: 60, thicknessMm: 15, machining: {} }, 'B', MACHINE);
    expect(small.stops.filter((st) => st.side === 'baixo')).toEqual([{ side: 'baixo', x0: 15, x1: 85, y0: 0, y1: 20 }]);
  });

  it('recusa quando o espaço entre peças é menor que a fresa', () => {
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 4, placements: [piece({ pieceLengthMm: 600, pieceWidthMm: 400, xMm: 10, yMm: 10 })] }, MACHINE);
    expect(r.errors.join(' ')).toMatch(/menor que a fresa/);
  });

  it('corta os retalhos do plano no tamanho, com a fresa por fora, junto do corte único (linha comum cortada uma vez)', () => {
    const pl = piece({ pieceLengthMm: 1200, pieceWidthMm: 1820, xMm: 10, yMm: 10 });
    const offcuts = layoutOffcuts([{ x: 10, y: 10, length: 1200, width: 1820 }], { length: 2750, width: 1840, margin: 10, kerf: 6 }, { minOffcutLength: 500, minOffcutWidth: 500 });
    expect(offcuts).toEqual([{ x: 1216, y: 10, length: 1524, width: 1820 }]);
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl], offcuts }, MACHINE, LACUT_DEFAULTS);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.stats.offcuts).toBe(1);
    const from = r.lines.indexOf('(#### Corte ####)');
    const pts = r.lines.slice(from).filter((l) => /^G1 /.test(l));
    const vals = (a: string) => pts.map((l) => new RegExp(`${a}(-?[0-9.]+)`).exec(l)).filter(Boolean).map((m) => Number(m![1]));
    expect(Math.min(...vals('X'))).toBeCloseTo(7, 1);
    expect(Math.max(...vals('X'))).toBeCloseTo(1833, 1);
    expect(Math.min(...vals('Y'))).toBeCloseTo(7, 1);
    expect(Math.max(...vals('Y'))).toBeCloseTo(2743, 1);
    // a linha entre a peça e o retalho (Y1213) aparece num caminho só
    expect(pts.filter((l) => /Y1213\.000/.test(l)).length).toBeGreaterThan(0);
    expect(r.stats.commonLines).toBe(1);
  });

  it('sobra em L vira dois retângulos (retalhos do plano e corte da sobra)', () => {
    // Peça no canto de baixo: a sobra em volta é um L.
    const sheet = { length: 2750, width: 1840, margin: 10, kerf: 6 };
    const p = { x: 10, y: 10, length: 1500, width: 1000 };
    const offs = layoutOffcuts([p], sheet, { minOffcutLength: 500, minOffcutWidth: 500 });
    expect(offs).toHaveLength(2); // os dois braços do L, sem sobrepor
    const area = offs.reduce((a, o) => a + o.length * o.width, 0);
    expect(area).toBeGreaterThan(2730 * 1820 - 1506 * 1006 - 10000);
    // No G-code, sem retalhos no plano, a sobra também sai em retângulos (leftoverCut) quando o tamanho da chapa é conhecido.
    const pl = piece({ pieceLengthMm: 1500, pieceWidthMm: 1000, xMm: 10, yMm: 10 });
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl], lengthMm: 2750, widthMm: 1840 }, MACHINE, LACUT_DEFAULTS);
    expect(r.errors).toEqual([]);
    expect(r.stats.leftovers).toBe(2);
    const off = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl], lengthMm: 2750, widthMm: 1840 }, MACHINE, { ...LACUT_DEFAULTS, leftoverCut: 0 });
    expect(off.stats.leftovers).toBe(0);
  });

  it('não corta retalho que encostaria numa peça (aviso)', () => {
    const pl = piece({ pieceLengthMm: 1200, pieceWidthMm: 1820, xMm: 10, yMm: 10 });
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl], offcuts: [{ x: 1212, y: 10, length: 1500, width: 1820 }] }, MACHINE, LACUT_DEFAULTS);
    expect(r.stats.offcuts).toBe(0);
    expect(r.warnings.join(' ')).toMatch(/Retalho 1 .*não foi cortado/);
  });
});
