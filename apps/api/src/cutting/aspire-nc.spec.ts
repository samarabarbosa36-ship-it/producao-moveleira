/** Programa do Aspire por peça: lido do .nc da fábrica e levado para a posição da peça na chapa. */
import { readFileSync } from 'fs';
import { join } from 'path';
import { parseAspireNc } from './aspire-nc';
import { generateSheetGcode, GcodeMachine, LACUT_DEFAULTS } from './gcode';

const MACHINE: GcodeMachine = {
  axisXMm: 1850,
  axisYMm: 2750,
  drills: [],
  router: { number: 1, name: 'Fresa 6x20mm', diameterMm: 6, rpm: 20000 },
  tools: [
    { number: 1, name: 'Fresa 6x20mm', diameterMm: 6, rpm: 20000 },
    { number: 16, name: 'Fresa 8x32mm', diameterMm: 8, rpm: 18000 },
    { number: 5, name: 'Cava', diameterMm: 45, rpm: 19000 },
  ],
};
const ESQ = readFileSync(join(__dirname, '../../test/fixtures/gcode/aspire-cava-esquerda.nc'), 'utf8');
const DIR = readFileSync(join(__dirname, '../../test/fixtures/gcode/aspire-cava-direita.nc'), 'utf8');

type M = { t: number | null; g: number; x: number; y: number; z: number };
function cuts(text: string, from = 0) {
  const out: M[] = [];
  let g = 0, t: number | null = null, x = 0, y = 0, z = 0;
  for (const raw of text.split(/\r?\n/).slice(from)) {
    const line = raw.replace(/\(.*?\)/g, '').toUpperCase().replace(/\s/g, '');
    const tm = /T(\d+)M6/.exec(line);
    if (tm) { t = Number(tm[1]); continue; }
    let moved = false;
    for (const [, k, v] of line.matchAll(/([GXYZ])(-?\d*\.?\d+)/g)) {
      if (k === 'G' && ['0', '1', '2', '3', '00', '01'].includes(v)) g = Number(v);
      if (k === 'X') { x = Number(v); moved = true; }
      if (k === 'Y') { y = Number(v); moved = true; }
      if (k === 'Z') { z = Number(v); moved = true; }
    }
    if (moved && g !== 0) out.push({ t, g, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, z: Math.round(z * 1000) / 1000 });
  }
  return out;
}
const pl = (nc: string, at: { x: number; y: number }, extra: object = {}) => ({
  label: 'Porta (500027)', pieceLengthMm: 1170, pieceWidthMm: 400, thicknessMm: 15, machining: null, nc, xMm: at.x, yMm: at.y, rotated: false, ...extra,
});

describe('programa do Aspire na peça', () => {
  it('lê o .nc da fábrica: ferramentas, rotação, fundo e área de corte', () => {
    const p = parseAspireNc(ESQ, 15);
    expect(p.errors).toEqual([]);
    expect(p.tools).toEqual([16, 5]);
    expect(p.segments.map((s) => s.rpm)).toEqual([20000, 19000]);
    expect(p.minZ).toBeCloseTo(5.2, 6);
    expect(p.cutBox).toEqual({ x0: 19, y0: 24, x1: 71, y1: 1146 });
  });

  it('no G-code da chapa: mesmos cortes do Aspire, só deslocados para a peça; cabeçalho do Lacut com o S do Aspire', () => {
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl(ESQ, { x: 300, y: 500 })] }, MACHINE, LACUT_DEFAULTS);
    expect(r.errors).toEqual([]);
    expect(r.stats.aspire).toBe(2);
    const text = r.lines.join('\n');
    expect(text).toMatch(/\(#### Aspire Fresa 8x32mm ####\)\n\(#### TROCA DE FERRAMENTAS ####\)\n\(#### FERRAMENTA: Fresa 8x32mm - 8\.00mm ####\)\nM5\nT16 M6\nS20000 M3\nG43 H16 M8/);
    const start = r.lines.findIndex((l) => l.startsWith('(#### Aspire'));
    const end = r.lines.findIndex((l, i) => i > start && /^\(#### (Corte|Usinagem)/.test(l));
    const ours = cuts(r.lines.slice(start, end).join('\n')).map((m) => ({ ...m, x: Math.round((m.x - 500) * 1000) / 1000, y: Math.round((m.y - 300) * 1000) / 1000 }));
    expect(ours).toEqual(cuts(ESQ));
  });

  it('peça girada no plano: gira os pontos e o centro dos arcos (I/J)', () => {
    const nc = 'T1M6\nG0Z65.200H1\nG0X0Y0S18000M3\nG0X50Y100\nG1Z10F2000\nG2X100Y150I50J0F4000\nG0Z65.2\nM30\n';
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl(nc, { x: 100, y: 100 }, { rotated: true })] }, MACHINE, LACUT_DEFAULTS);
    expect(r.errors).toEqual([]);
    // Girada: X = X0 + L - ly, Y = Y0 + lx (X0 = 100, Y0 = 100, L = 1170). (50,100) → (1170, 150); (100,150) → (1120, 200); I,J (50,0) → (0, 50).
    expect(r.lines).toContain('G2 X1120.000 Y200.000 I0.000 J50.000 F4000.000');
    expect(r.lines).toContain('S18000 M3');
  });

  it('recusa o que não sabe ler ou que passaria da mesa', () => {
    expect(parseAspireNc('G20\nT1M6\nS1000M3\nG1X1Y1Z5F100', 15).errors.join(' ')).toMatch(/polegadas/);
    expect(parseAspireNc('T1M6\nS1000M3\nG91\nG1X1F100', 15).errors.join(' ')).toMatch(/incrementais/);
    expect(parseAspireNc('T1M6\nS1000M3\nM7\nG1X1Z5F100', 15).errors.join(' ')).toMatch(/M7/);
    expect(parseAspireNc('T1M6\nS1000M3\nG2X1Y1R5F100', 15).errors.join(' ')).toMatch(/com R/);
    const deep = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl('T1M6\nS18000M3\nG0X10Y10\nG1Z-3F1000\nM30', { x: 100, y: 100 })] }, MACHINE, LACUT_DEFAULTS);
    expect(deep.errors.join(' ')).toMatch(/Z-3\.000, abaixo do limite/);
    const noTool = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl('T9M6\nS18000M3\nG0X10Y10\nG1Z5F1000\nM30', { x: 100, y: 100 })] }, MACHINE, LACUT_DEFAULTS);
    expect(noTool.errors.join(' ')).toMatch(/T9, que não está cadastrada/);
  });

  it('não faz o programa se a ferramenta chegaria na peça vizinha', () => {
    const viz = { ...pl('', { x: 1176, y: 0 }), nc: null, label: 'Vizinha' };
    // Cava rente que passa 25 mm da ponta de cima da porta (Y 1195): a vizinha começa 6 mm depois.
    const nc = 'T16M6\nS20000M3\nG0X45Y1100\nG1Z5.2F2500\nG1Y1195F8500\nG0Z65.2\nM30';
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl(nc, { x: 0, y: 0 }), viz] }, MACHINE, LACUT_DEFAULTS);
    expect(r.stats.aspire).toBe(0);
    expect(r.warnings.join(' ')).toMatch(/programa do Aspire \(T16\).*vizinha/);
  });

  it('cava entre duas portas (sobre a borda da peça) na beira da chapa: pula e diz que é a beira', () => {
    // Pedido do Michael 11/12: "PUXADOR CAVA DUAS PORTAS", linha em X0 de baixo até 1100; peça encostada no refilo.
    const nc = 'T16M6\nS20000M3\nG0X0Y-50\nG1Z5.2F2500\nG1Y1100F5000\nG0Z65.2\nM30';
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl(nc, { x: 0, y: 0 })] }, MACHINE, LACUT_DEFAULTS);
    expect(r.stats.aspire).toBe(0);
    expect(r.warnings.join(' ')).toMatch(/passa da borda da peça e sairia da área da máquina/);
  });

  it('troca de ferramenta sem subir (porta direita do Aspire): nunca anda no rápido abaixo do topo', () => {
    // No .nc da direita a T16 termina em Z5.2, vem "T5M6" e depois "G0X334.9Y29.9" sem Z: a troca da máquina sobe.
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl(DIR, { x: 300, y: 500 })] }, MACHINE, LACUT_DEFAULTS);
    expect(r.errors).toEqual([]);
    expect(r.stats.aspire).toBe(2); // um trecho por ferramenta (T16 e T5)
    let z = 50;
    let x = '', y = '';
    for (const line of r.lines) {
      if (/^\(/.test(line)) continue;
      const g0 = /^G0\b/.test(line);
      const nz = /Z(-?[\d.]+)/.exec(line), nx = /X(-?[\d.]+)/.exec(line), ny = /Y(-?[\d.]+)/.exec(line);
      const moved = (nx && nx[1] !== x) || (ny && ny[1] !== y);
      if (g0 && moved) expect(Math.min(z, nz ? Number(nz[1]) : z)).toBeGreaterThanOrEqual(15);
      if (nz) z = Number(nz[1]);
      if (nx) x = nx[1];
      if (ny) y = ny[1];
    }
  });

  it('recusa rápido (G0) andando dentro da peça e corte sem Z depois da troca', () => {
    const rapid = 'T16M6\nS20000M3\nG0Z65\nG0X100Y100\nG1Z5F2500\nG0X200Y100\nM30';
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl(rapid, { x: 300, y: 500 })] }, MACHINE, LACUT_DEFAULTS);
    expect(r.errors.join(' ')).toMatch(/rápido \(G0\) com a ferramenta abaixo do topo/);
    expect(parseAspireNc('T16M6\nS20000M3\nG1X10Y10F2000\nM30', 15).errors.join(' ')).toMatch(/sem dizer o Z/);
  });

  it('recusa andar de lado cortando com uma broca (T4 = caneco na ALCA)', () => {
    // Arquivo de frentes do Michael (15/12): "T4M6" com uma rampa em X a 45°; na ALCA a T4 é a broca de 35.
    const nc = 'T4M6\nS20000M3\nG0X60Y206\nG0Z65\nG1Z15F2500\nG1X160Z10\nG1X60Z5\nG1X494F4500\nG0Z65\nM30';
    const m = { ...MACHINE, tools: [...(MACHINE.tools ?? []), { number: 4, name: 'Furo canecos', diameterMm: 35, rpm: 18000, type: 'BROCA' }] };
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl(nc, { x: 300, y: 500 })] }, m, LACUT_DEFAULTS);
    expect(r.errors.join(' ')).toMatch(/anda de lado cortando com a T4.*broca/);
    expect(r.stats.aspire).toBe(0);
  });
});
