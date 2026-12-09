import { GcodeMachine, GcodePlacement, generateSheetGcode } from './gcode';

const ROUTER = { id: '00000000-0000-0000-0000-000000000001', number: 1, name: 'Fresa 6x20mm', diameterMm: 6, rpm: 20000 };
const F10 = { id: '00000000-0000-0000-0000-000000000010', number: 13, name: 'Fresa 10mm', diameterMm: 10, rpm: 18000 };
const B5 = { id: '00000000-0000-0000-0000-000000000005', number: 7, name: 'Broca 5mm', diameterMm: 5, rpm: 18000 };
const B5b = { id: '00000000-0000-0000-0000-000000000055', number: 12, name: 'Broca 5mm longa', diameterMm: 5, rpm: 18000 };
const MACHINE: GcodeMachine = { axisXMm: 1850, axisYMm: 2750, drills: [B5], router: ROUTER, contourTool: ROUTER, tools: [ROUTER, F10, B5, B5b] };
const piece = (machining: unknown): GcodePlacement => ({ label: 'p', thicknessMm: 15, machining, rotated: false, xMm: 10, yMm: 10, pieceLengthMm: 800, pieceWidthMm: 500 });
const gen = (m: unknown) => generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [piece(m)] }, MACHINE);

describe('Ferramenta escolhida no editor de usinagens', () => {
  it('rasgo com a fresa de 10 mm sai num bloco próprio com T13', () => {
    const r = gen({ A: [{ t: 'R1', x1: 0, x2: 80, y: 5, z: 0.8, d: 1, tool: F10.id }] });
    expect(r.errors).toEqual([]);
    expect(r.stats.grooves).toBe(1);
    expect(r.lines).toContain('(#### Desbaste Fresa 10mm ####)');
    expect(r.lines).toContain('T13 M6');
    expect(r.lines).not.toContain('(#### Desbaste ####)');
  });

  it('rasgo mais estreito que a ferramenta escolhida não é feito', () => {
    const r = gen({ A: [{ t: 'R1', x1: 0, x2: 80, y: 5, z: 0.8, d: 0.7, tool: F10.id }] });
    expect(r.stats.grooves).toBe(0);
    expect(r.warnings.join(' ')).toContain('10 mm');
  });

  it('furo com outra broca do mesmo diâmetro usa a escolhida; diâmetro diferente é recusado', () => {
    const r = gen({ A: [{ t: 'F1', x: 10, y: 10, z: 1, d: 0.5 }, { t: 'F1', x: 20, y: 20, z: 1, d: 0.5, tool: B5b.id }, { t: 'F1', x: 30, y: 30, z: 1, d: 0.5, tool: F10.id }] });
    expect(r.stats.holes).toBe(2);
    expect(r.lines).toContain('T7 M6');
    expect(r.lines).toContain('T12 M6');
    expect(r.warnings.join(' ')).toContain('mesmo diâmetro');
  });

  it('ferramenta apagada do cadastro: avisa e não faz', () => {
    const r = gen({ A: [{ t: 'F1', x: 10, y: 10, z: 1, d: 0.5, tool: '00000000-0000-0000-0000-00000000dead' }] });
    expect(r.stats.holes).toBe(0);
    expect(r.warnings.join(' ')).toContain('não está mais cadastrada');
  });

  it('contorno com ferramenta escolhida sai no bloco dela', () => {
    const steps = [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }, { x: 10, y: 20 }, { x: 10, y: 10 }];
    const r = gen({ A: [{ t: 'C1', z: 0.5, steps, tool: F10.id }] });
    expect(r.stats.contours).toBe(1);
    expect(r.lines).toContain('(#### Usinagem linha Fresa 10mm ####)');
  });
});

import { validateMachining } from '../lots/machining-edit';
describe('validação da ferramenta escolhida', () => {
  it('guarda o id da ferramenta e recusa valor estranho', () => {
    const ok = validateMachining({ A: [{ t: 'F1', x: 1, y: 1, z: 1, d: 0.5, tool: F10.id }, { t: 'C1', z: 0.5, steps: [], tool: '' }] }) as any;
    expect(ok.A[0].tool).toBe(F10.id);
    expect(ok.A[1].tool).toBeUndefined();
    expect(() => validateMachining({ A: [{ t: 'F1', x: 1, y: 1, z: 1, d: 0.5, tool: 'T13' }] })).toThrow('Ferramenta inválida');
  });
});

describe('Trava da fresa de contorno', () => {
  it('não gera o arquivo quando a fresa padrão de contorno é bem maior que a do projeto (Bit V no lugar da 6 mm)', () => {
    const vbit = { number: 8, name: 'Bit V - 90°', diameterMm: 50.8, rpm: 18000 };
    const machining = { A: [{ t: 'C1', x: 10, y: 10, z: 1.6, d: 0.6, steps: [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }, { x: 10, y: 20 }, { x: 10, y: 10 }] }] };
    const placements = [{ label: 'P', pieceLengthMm: 600, pieceWidthMm: 400, thicknessMm: 15, machining, xMm: 10, yMm: 10, rotated: false }];
    const bad = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements }, { ...MACHINE, contourTool: vbit, tools: [vbit] });
    expect(bad.errors.join(' ')).toMatch(/fresa padrão de Contorno.*50.8 mm.*6 mm/);
    const ok = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements }, MACHINE);
    expect(ok.errors).toEqual([]);
    expect(ok.stats.contours).toBe(1);
  });
});

describe('Formato da ferramenta', () => {
  it('V-Bit como padrão de Contorno ou de Corte: arquivo não sai', () => {
    const v = { number: 8, name: 'Bit V - 90°', diameterMm: 6, rpm: 18000, shape: 'V_BIT' };
    const p = [{ label: 'P', pieceLengthMm: 600, pieceWidthMm: 400, thicknessMm: 15, machining: {}, xMm: 10, yMm: 10, rotated: false }];
    expect(generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: p }, { ...MACHINE, contourTool: v }).errors.join(' ')).toMatch(/padrão de Contorno.*V-Bit/);
    expect(generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: p }, { ...MACHINE, router: v }).errors.join(' ')).toMatch(/padrão de Corte.*V-Bit/);
  });
});
