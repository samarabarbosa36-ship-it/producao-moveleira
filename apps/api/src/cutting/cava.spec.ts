/**
 * Cava do puxador: o caminho tem que sair igual ao do Aspire (porta esquerda de 400 x 1170, chapa de 15 mm,
 * test/fixtures/gcode/aspire-cava-esquerda.nc), só deslocado para onde a porta está na chapa.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { generateSheetGcode, GcodeMachine, LACUT_DEFAULTS } from './gcode';

const MACHINE: GcodeMachine = {
  axisXMm: 1850,
  axisYMm: 2750,
  drills: [],
  router: { number: 1, name: 'Fresa 6x20mm', diameterMm: 6, rpm: 20000 },
  tools: [
    { number: 1, name: 'Fresa 6x20mm', diameterMm: 6, rpm: 20000 },
    { number: 16, name: 'Fresa 8x32mm', diameterMm: 8, rpm: 20000 },
    { number: 5, name: 'Cava', diameterMm: 45, rpm: 19000 },
  ],
};

type M = { t: number | null; x: number; y: number; z: number };
/** Lê um .nc e devolve as posições depois de cada movimento G1 (com a ferramenta ativa). */
function cuts(text: string) {
  const out: M[] = [];
  let g = 0, t: number | null = null, x = 0, y = 0, z = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\(.*?\)/g, '').toUpperCase();
    const tm = /T(\d+)\s*M6/.exec(line.replace(/\s/g, ''));
    if (tm) { t = Number(tm[1]); continue; }
    const words = [...line.matchAll(/([GXYZ])(-?\d*\.?\d+)/g)];
    let moved = false;
    for (const [, k, v] of words) {
      if (k === 'G' && (v === '0' || v === '1' || v === '00' || v === '01')) g = Number(v);
      if (k === 'X') { x = Number(v); moved = true; }
      if (k === 'Y') { y = Number(v); moved = true; }
      if (k === 'Z') { z = Number(v); moved = true; }
    }
    if (moved && g === 1) out.push({ t, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, z: Math.round(z * 1000) / 1000 });
  }
  return out;
}

const door = (side: string, start: number, end: number, at = { x: 0, y: 0 }) => ({
  label: 'Porta',
  pieceLengthMm: 1170,
  pieceWidthMm: 400,
  thicknessMm: 15,
  machining: { cavas: [{ side, start, end }] },
  xMm: at.x,
  yMm: at.y,
  rotated: false,
  outline: false,
});

describe('puxador cava', () => {
  it('porta esquerda: mesmos cortes do Aspire (desbaste T16 e acabamento T5)', () => {
    const aspire = cuts(readFileSync(join(__dirname, '../../test/fixtures/gcode/aspire-cava-esquerda.nc'), 'utf8'));
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [door('esquerda', 29.9, 29.9)] }, MACHINE, LACUT_DEFAULTS);
    expect(r.errors).toEqual([]);
    expect(r.stats.cavas).toBe(1);
    const ours = cuts(r.lines.join('\n'));
    // O Aspire desce de Z25,2 e o sistema de Z16 (aproximação do Lacut): os pontos de corte são os mesmos.
    expect(ours).toEqual(aspire);
  });

  it('desloca para a posição da porta na chapa e estica para outras distâncias', () => {
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [door('direita', 100, 0, { x: 300, y: 500 })] }, MACHINE, LACUT_DEFAULTS);
    expect(r.errors).toEqual([]);
    const c = cuts(r.lines.join('\n'));
    const t16 = c.filter((m) => m.t === 16);
    // Porta em X 500..900 (largura) e Y 300..1470 (comprimento); centro a 45 mm da borda direita = X 855.
    expect(t16[1]).toEqual({ t: 16, x: 855, y: 420.1, z: 5.2 }); // vetor a 100 mm: linha de centro a 120,1
    expect(Math.max(...t16.map((m) => m.y))).toBeCloseTo(1470 + 50 - 20.1 + 26, 3); // rente: vetor começa 50 mm fora da peça
  });

  it('não faz a cava rente se a ferramenta chegaria na peça vizinha', () => {
    const other = { ...door('esquerda', 50, 50, { x: 1180, y: 0 }), machining: null, label: 'Vizinha' };
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [door('esquerda', 0, 0, { x: 0, y: 0 }), other] }, MACHINE, LACUT_DEFAULTS);
    expect(r.stats.cavas).toBe(0);
    expect(r.warnings.join(' ')).toMatch(/cava \(esquerda\).*vizinha/);
  });

  it('cima/baixo gira a cava 90° e avisa se faltar a ferramenta', () => {
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [{ ...door('cima', 50, 50, { x: 100, y: 100 }), pieceLengthMm: 400, pieceWidthMm: 1170 }] }, { ...MACHINE, tools: MACHINE.tools!.filter((t) => t.number !== 5) }, LACUT_DEFAULTS);
    expect(r.errors.join(' ')).toMatch(/T5/);
    // Com a ferramenta: cava "embaixo" fica a 45 mm da ponta Y 0 da porta, ao longo da largura.
    const door2 = { ...door('baixo', 100, 100, { x: 0, y: 0 }), pieceLengthMm: 600, pieceWidthMm: 1000 };
    const ok = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [{ ...door2, xMm: 100, yMm: 100 }] }, MACHINE, LACUT_DEFAULTS);
    const t16 = cuts(ok.lines.join('\n')).filter((m) => m.t === 16);
    // Peça sem giro: X da máquina = largura (lx), Y = comprimento (ly). Linha de centro em ly 45 → Y 145.
    expect(t16[1]).toMatchObject({ x: 220.1, y: 145 }); // vetor a 100 mm da ponta: linha de centro a 120,1
    expect(t16.slice(0, 11).map((m) => m.y).every((y) => Math.abs(y - 145) < 0.5)).toBe(true);
  });
  it('cava curta rente (print do Michael 10/12): vetor de 100 mm que começa 50 mm fora da peça, 50 mm na peça', () => {
    const d = { ...door('esquerda', 0, 0, { x: 200, y: 300 }), machining: { cavas: [{ side: 'esquerda', start: 0, end: 0, length: 50 }] } };
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [d] }, MACHINE, LACUT_DEFAULTS);
    expect(r.errors).toEqual([]);
    expect(r.stats.cavas).toBe(1);
    const t5 = cuts(r.lines.join('\n')).filter((m) => m.t === 5);
    // Peça começa em Y 200 (ponta de baixo): o vetor da T5 vai de Y 150 a Y 250.
    expect(Math.min(...t5.map((m) => m.y))).toBeCloseTo(150, 3);
    expect(Math.max(...t5.map((m) => m.y))).toBeCloseTo(250, 3);
  });
});
