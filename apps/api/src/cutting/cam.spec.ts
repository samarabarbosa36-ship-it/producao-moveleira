/** Desenho de usinagem estilo Aspire: vetores + percursos (Perfil, Bolso, Furação, Chanfro V) e modelos. */
import { camToolpath, CamDesign, fitDesign, passZs, validateCam, vectorPath } from './cam';
import { generateSheetGcode, GcodeMachine, LACUT_DEFAULTS } from './gcode';

const TOOLS = [
  { id: 't1', number: 1, name: 'Fresa 6 mm', diameterMm: 6, rpm: 20000 },
  { id: 't16', number: 16, name: 'Fresa 8x32', diameterMm: 8, rpm: 18000, feed: 6000, plunge: 2000 },
  { id: 't8', number: 8, name: 'Bit V 90', diameterMm: 50.8, rpm: 18000, shape: 'V_BIT' },
  { id: 't13', number: 13, name: 'Broca 8', diameterMm: 8, rpm: 6000 },
];
const bbox = (pts: [number, number][]) => ({
  x0: Math.min(...pts.map((p) => p[0])), x1: Math.max(...pts.map((p) => p[0])),
  y0: Math.min(...pts.map((p) => p[1])), y1: Math.max(...pts.map((p) => p[1])),
});
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.05);

describe('desenho de usinagem', () => {
  it('passadas: divide a profundidade; passante desce a -0,2', () => {
    expect(passZs(9, 2, 15, -0.2)).toEqual([10.5, 6]);
    expect(passZs(15, 1, 15, -0.2)).toEqual([-0.2]);
  });

  it('retângulo com canto arredondado fecha e passa pelos lados', () => {
    const p = vectorPath({ id: 'a', kind: 'rect', x: 0, y: 0, w: 100, h: 50, r: 10 });
    expect(p.closed).toBe(true);
    expect(p.pts[0]).toEqual(p.pts[p.pts.length - 1]);
    const b = bbox(p.pts);
    near(b.x0, 0); near(b.x1, 100); near(b.y0, 0); near(b.y1, 50);
  });

  it('perfil por fora afasta o raio da fresa; por dentro, para dentro', () => {
    const d: CamDesign = { vectors: [{ id: 'r', kind: 'rect', x: 10, y: 20, w: 100, h: 50 }], toolpaths: [] };
    const fora = camToolpath(d, { id: 'p', name: 'P', type: 'perfil', vectors: ['r'], tool: 't1', depth: 5, side: 'fora' }, TOOLS, 15);
    const b = bbox(fora.passes[0].paths[0].pts);
    near(b.x0, 7); near(b.x1, 113); near(b.y0, 17); near(b.y1, 73);
    expect(fora.passes[0].z).toBe(10);
    const dentro = camToolpath(d, { id: 'p', name: 'P', type: 'perfil', vectors: ['r'], tool: 't1', depth: 5, side: 'dentro' }, TOOLS, 15);
    const c = bbox(dentro.passes[0].paths[0].pts);
    near(c.x0, 13); near(c.x1, 107); near(c.y0, 23); near(c.y1, 67);
  });

  it('perfil por dentro num vetor da largura da ferramenta avisa para usar "sobre a linha" (cava com a T5)', () => {
    const d: CamDesign = { vectors: [{ id: 'r', kind: 'rect', x: 0, y: 0, w: 40, h: 300 }], toolpaths: [] };
    const tools = [...TOOLS, { id: 't5', number: 5, name: 'Cava 39,8', diameterMm: 39.8 }];
    const r = camToolpath(d, { id: 'p', name: 'Cava', type: 'perfil', vectors: ['r'], tool: 't5', depth: 9.8, side: 'dentro' }, tools, 15);
    expect(r.warnings.join(' ')).toMatch(/sobre a linha/);
    const ok = camToolpath(d, { id: 'p', name: 'Cava', type: 'perfil', vectors: ['r'], tool: 't5', depth: 9.8, side: 'sobre' }, tools, 15);
    expect(ok.passes[0].paths[0].pts).toHaveLength(5);
  });

  it('bolso: voltas de dentro para fora, passo em % do diâmetro, última volta na parede', () => {
    const d: CamDesign = { vectors: [{ id: 'q', kind: 'rect', x: 0, y: 0, w: 40, h: 40 }], toolpaths: [] };
    const r = camToolpath(d, { id: 'b', name: 'B', type: 'bolso', vectors: ['q'], tool: 't16', depth: 9.8, stepover: 50 }, TOOLS, 15);
    const rings = r.passes[0].paths;
    expect(rings).toHaveLength(4); // a 4, 8, 12 e 16 mm da borda
    const last = bbox(rings[3].pts);
    near(last.x0, 4); near(last.x1, 36);
    const first = bbox(rings[0].pts);
    near(first.x0, 16); near(first.x1, 24);
    expect(r.passes[0].z).toBeCloseTo(5.2, 6);
  });

  it('bolso com ilha: vetor dentro de vetor não é cortado', () => {
    const d: CamDesign = {
      vectors: [{ id: 'o', kind: 'rect', x: 0, y: 0, w: 100, h: 100 }, { id: 'i', kind: 'rect', x: 40, y: 40, w: 20, h: 20 }],
      toolpaths: [],
    };
    const r = camToolpath(d, { id: 'b', name: 'B', type: 'bolso', vectors: ['o', 'i'], tool: 't1', depth: 3 }, TOOLS, 15);
    // Centro da fresa sempre a pelo menos o raio (3 mm) da ilha.
    const toIsland = (x: number, y: number) => Math.hypot(Math.max(40 - x, 0, x - 60), Math.max(40 - y, 0, y - 60));
    for (const ring of r.passes[0].paths) for (const [x, y] of ring.pts) expect(toIsland(x, y)).toBeGreaterThan(3 - 0.05);
  });

  it('furação usa o centro do círculo e avisa diâmetro diferente da broca', () => {
    const d: CamDesign = { vectors: [{ id: 'c', kind: 'circle', cx: 50, cy: 60, d: 10 }], toolpaths: [] };
    const r = camToolpath(d, { id: 'f', name: 'F', type: 'furo', vectors: ['c'], tool: 't13', depth: 20 }, TOOLS, 15);
    expect(r.passes).toEqual([{ z: -0.2, paths: [{ pts: [[50, 60]], closed: false }] }]);
    expect(r.warnings.join(' ')).toMatch(/Ø 10/);
  });

  it('G-code: bloco do desenho com a ferramenta escolhida, depois das usinagens e antes do corte', () => {
    const machine: GcodeMachine = { axisXMm: 1850, axisYMm: 2750, drills: [], router: TOOLS[0], tools: TOOLS };
    const cam: CamDesign = {
      vectors: [{ id: 'q', kind: 'rect', x: 100, y: 100, w: 40, h: 200, r: 10 }, { id: 'v', kind: 'line', pts: [[100, 400], [300, 400]] }],
      toolpaths: [
        { id: 'b', name: 'Cava', type: 'bolso', vectors: ['q'], tool: 't16', depth: 9.8, passes: 2 },
        { id: 'c', name: 'Friso', type: 'chanfro', vectors: ['v'], tool: 't8', depth: 3 },
      ],
    };
    const r = generateSheetGcode(
      { marginMm: 10, kerfMm: 6, placements: [{ label: 'Porta 1.1 (500027)', pieceLengthMm: 700, pieceWidthMm: 400, thicknessMm: 15, machining: { cam }, xMm: 10, yMm: 10, rotated: false }] },
      machine,
      LACUT_DEFAULTS,
    );
    expect(r.errors).toEqual([]);
    expect(r.stats.cam).toBe(2);
    const text = r.lines.join('\n');
    const iDes = text.indexOf('(#### Desenho Fresa 8x32 ####)');
    const iV = text.indexOf('(#### Desenho Bit V 90 ####)');
    const iCut = text.indexOf('(#### Corte');
    expect(iDes).toBeGreaterThan(0);
    expect(iV).toBeGreaterThan(iDes);
    expect(iCut).toBeGreaterThan(iV);
    expect(text).toMatch(/T16 M6\nS18000 M3/);
    expect(text).toMatch(/Z5\.200 F2000\.000/); // 2ª passada no fundo, mergulho do cadastro
    expect(text).toMatch(/F6000\.000/); // avanço do cadastro
    expect(text).toMatch(/Z12\.000/); // chanfro 3 mm
    // Comentários sem parênteses dentro (o NcStudio fecha no primeiro ")").
    for (const l of r.lines.filter((x) => x.startsWith('('))) expect(l.slice(1, -1)).not.toMatch(/[()]/);
  });

  it('G-code: perfil por fora que chegaria na peça vizinha não é feito', () => {
    const machine: GcodeMachine = { axisXMm: 1850, axisYMm: 2750, drills: [], router: TOOLS[0], tools: TOOLS };
    const cam: CamDesign = { vectors: [{ id: 'q', kind: 'rect', x: 0, y: 0, w: 400, h: 700 }], toolpaths: [{ id: 'p', name: 'Borda', type: 'perfil', vectors: ['q'], tool: 't16', depth: 2, side: 'fora' }] };
    const pl = (x: number, m: unknown) => ({ label: `P${x}`, pieceLengthMm: 700, pieceWidthMm: 400, thicknessMm: 15, machining: m, xMm: x, yMm: 10, rotated: false });
    const r = generateSheetGcode({ marginMm: 10, kerfMm: 6, placements: [pl(10, { cam }), pl(716, null)] }, machine, LACUT_DEFAULTS);
    expect(r.stats.cam).toBe(0);
    expect(r.warnings.join(' ')).toMatch(/Perfil "Borda".*vizinha/);
  });

  it('modelo: âncora direita, esticar e espelhar', () => {
    const d: CamDesign = { vectors: [{ id: 'q', kind: 'rect', x: 335, y: 30, w: 40, h: 1110 }], toolpaths: [] };
    const a = fitDesign(d, 400, 1170, 500, 2000, 'direita', 'esticar');
    expect(a.vectors[0]).toMatchObject({ x: 435, w: 40, y: 30, h: 1940 }); // 25 mm da borda direita; 30 mm de cada ponta
    const m = fitDesign(d, 400, 1170, 500, 1170, 'direita', 'baixo', true);
    expect(m.vectors[0]).toMatchObject({ x: 25, w: 40 }); // espelhado: 25 mm da borda esquerda
    const c = fitDesign({ vectors: [{ id: 'c', kind: 'circle', cx: 200, cy: 100, d: 35 }], toolpaths: [] }, 400, 1000, 600, 1000, 'centro', 'cima');
    expect(c.vectors[0]).toMatchObject({ cx: 300, cy: 100 });
  });

  it('valida o desenho que vem da tela', () => {
    expect(() => validateCam({ vectors: [{ id: 'a', kind: 'estrela' }], toolpaths: [] })).toThrow('tipo inválido');
    const ok = validateCam({ vectors: [{ id: 'a', kind: 'rect', x: '1,5', y: 2, w: 10, h: 10 }], toolpaths: [{ id: 'p', type: 'perfil', vectors: ['a', 'x'], tool: 't1', depth: 3 }] });
    expect(ok.vectors[0]).toMatchObject({ x: 1.5 });
    expect(ok.toolpaths[0]).toMatchObject({ name: 'Perfil 1', side: 'fora', vectors: ['a'] });
  });
});
