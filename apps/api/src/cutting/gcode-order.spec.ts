import { GcodeMachine, GcodePlacement, generateSheetGcode, LACUT_DEFAULTS } from './gcode';
import { sameCuts, simulateGcode } from './gcode-sim';

/** Ordem de corte otimizada: mesmos cortes, mesmo cabeçalho e trocas de ferramenta; só anda menos (ou igual) no ar. */
const MACHINE: GcodeMachine = {
  axisXMm: 1850,
  axisYMm: 2750,
  drills: [{ number: 2, name: 'Broca 3mm', diameterMm: 3, rpm: 9000 }, { number: 4, name: 'Broca 35mm', diameterMm: 35, rpm: 20000 }],
  router: { number: 1, name: 'Fresa 6x20mm', diameterMm: 6, rpm: 20000 },
};

// Gerador pseudoaleatório fixo: o teste é sempre o mesmo.
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function sheet(): GcodePlacement[] {
  const out: GcodePlacement[] = [];
  let x = 10;
  let n = 0;
  while (x < 2600) {
    const L = 150 + Math.round(rnd() * 500);
    let y = 10;
    while (y < 1700) {
      const W = 80 + Math.round(rnd() * 400);
      if (y + W > 1830 || x + L > 2740) break;
      const holes = Array.from({ length: Math.round(rnd() * 4) }, () => ({ t: 'F1', x: (2 + rnd() * (W - 4)) / 10, y: (2 + rnd() * (L - 4)) / 10, z: 0.2, d: rnd() < 0.3 ? 3.5 : 0.3 }));
      out.push({ label: `p${++n}`, pieceLengthMm: L, pieceWidthMm: W, thicknessMm: 15, xMm: x, yMm: y, rotated: false, machining: { A: holes } });
      y += W + 6;
    }
    x += L + 6;
  }
  return out;
}

describe('Ordem de corte otimizada', () => {
  it('desligada: o arquivo é o mesmo de antes; ligada: mesmos cortes e nunca anda mais no ar', () => {
    for (let k = 0; k < 6; k++) {
      const placements = sheet();
      const base = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements }, MACHINE, LACUT_DEFAULTS);
      const opt = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements }, MACHINE, { ...LACUT_DEFAULTS, optimizeOrder: 1 });
      expect(base.errors).toEqual([]);
      expect(opt.errors).toEqual([]);
      expect(opt.stats).toEqual(base.stats);
      expect(sameCuts(base.lines, opt.lines)).toEqual({ ok: true, why: null });
      const a = simulateGcode(base.lines).summary;
      const b = simulateGcode(opt.lines).summary;
      expect(b.airMm).toBeLessThanOrEqual(a.airMm);
      expect(b.cutMm).toBeCloseTo(a.cutMm, 0);
      expect(b.lifts).toBe(a.lifts);
      expect(b.toolChanges).toBe(a.toolChanges);
      // Toda descida acontece depois de subir ao Z seguro e ir no alto até o ponto (nunca anda baixo no ar).
      const moves = simulateGcode(opt.lines).moves;
      for (const m of moves.filter((x) => x.k === 'rapid')) expect(Math.max(m.a[2], m.b[2])).toBe(LACUT_DEFAULTS.safeZ);
    }
  });

  it('leitura do arquivo: separa ar, corte, entradas e subidas', () => {
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [{ label: 'p', pieceLengthMm: 600, pieceWidthMm: 400, thicknessMm: 15, xMm: 10, yMm: 10, rotated: false, machining: {} }] }, MACHINE);
    const s = simulateGcode(r.lines).summary;
    expect(s.toolChanges).toBe(1);
    expect(s.entries).toBe(1);
    expect(s.lifts).toBe(1);
    // Volta na peça 600 × 400 com o centro da fresa a 3 mm: 2 × (606 + 406) mais o repasse da rampa (50 mm).
    expect(s.cutMm).toBeGreaterThan(2 * (606 + 406));
    expect(s.cutMm).toBeLessThan(2 * (606 + 406) + 60);
  });
});
