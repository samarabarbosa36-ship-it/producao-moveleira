import { abrirLugar, antesDoCanto, comTamp, encaixa, entra, limpar, type Mat3D, type Modulo3D, novoModulo, paraDinabox, pecasDe, pegada, type Projeto3D, resolver, rodapes, sobras, VAZIO } from './engine';
import { pieceShape } from '../cutting/shape';
import { cruzaVao, limparVaos, lugarVao, type Vao3D, vaosDe, vaosNasParedes } from './vaos';

const mats: Mat3D[] = [{ id: 'b15', nome: 'Branco TX', esp: 15 }, { id: 'b6', nome: 'Branco TX', esp: 6 }, { id: 'f15', nome: 'Freijo', esp: 15 }];
const sala = { alt: 2700, esp: 150, fechado: true, pts: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }] };
const proj = (p: Partial<Projeto3D> = {}): Projeto3D => ({ ...VAZIO, sala, mats: { caixa: 'b15', frente: 'f15' }, ...p });
const lado = (p: { c: number; l: number }) => [p.c, p.l].sort((a, b) => b - a);
const avisos = (d: Projeto3D) => resolver(d, mats).flatMap((r) => r.avisos.map((a) => a.txt));

describe('Projeto 3D: canto em L', () => {
  // Medidas do balcão de canto que a fábrica cortou (lote 65, M8): caixa 992 x 959, altura 695, fundos 545 e 555.
  const real = novoModulo('portas', 8, { canto: 'L', l: 992, l2: 959, a: 695, p: 545, p2: 555, prateleiras: 1, folgaTopo: 25 });
  const ps = pecasDe(real, 15, 15), p = (k: string) => ps.pecas.find((x) => x.k === k)!;
  it('dá as mesmas peças do balcão de canto já cortado', () => {
    expect(ps.avisos).toEqual([]);
    expect(lado(p('base'))).toEqual([992, 959]);
    expect([p('latD'), p('latE')].map(lado)).toEqual([[680, 545], [680, 555]]);
    expect([p('fundo'), p('fundo2')].map(lado)).toEqual([[977, 350], [929, 350]]);
    expect(['travF2', 'travT2', 'travF', 'travT'].map((k) => p(k).c)).toEqual([399, 929, 962, 977]);
    expect(['travF', 'travT'].map((k) => p(k).l)).toEqual([70, 70]);
    expect([p('porta1').l, p('porta2').l]).toEqual([416, 408]);
  });
  it('o recorte do L passa no plano de corte e no formato real', () => {
    const b = p('base'), c = b.A.find((x) => x.t === 'C1')!;
    // Igual ao contorno real: 434 x 411 de sobra, com o centro da fresa a 3 mm da peça.
    expect(c.steps!.map((s) => [s.x, s.y])).toEqual([[0, 43.4], [41.1, 43.4], [41.1, 0]]);
    expect(c.z).toBeCloseTo(1.52);
    const s = pieceShape(b.c, b.l, b.e, { A: b.A, B: b.B, C: null, D: null })!;
    expect(s.polygon).toHaveLength(6);
    expect(s.removedArea).toBeCloseTo(434 * 411, -3);
    for (const x of ps.pecas) for (const f of [...x.A, ...x.B]) if (f.x !== undefined && f.t[0] === 'F') { expect(f.x * 10).toBeGreaterThan(0); expect(f.x * 10).toBeLessThan(x.l); expect(f.y * 10).toBeGreaterThan(0); expect(f.y * 10).toBeLessThan(x.c); }
  });
  const casos: [string, Partial<Modulo3D> & { tipo: 'portas' | 'aereo' }][] = [
    ['balcão', { tipo: 'portas', l: 900, l2: 1100, lado: 'd' }], ['aéreo com fundo no rasgo', { tipo: 'aereo', l: 700, l2: 650 }],
    ['aéreo com fundo por trás', { tipo: 'aereo', l: 700, l2: 650, fundo: 'sobreposto', pratFixa: true, provencal: true }], ['balcão sem porta', { tipo: 'portas', l: 900, l2: 900, portas: 0, pratFixa: true, travTras: false }],
  ];
  it.each(casos)('%s: nenhuma peça dentro da outra, furos no lugar', (_, q) => {
    for (const [T, Tf] of [[15, 15], [15, 18], [18, 18]]) {
      const r = pecasDe(novoModulo(q.tipo, 1, { canto: 'L', ...q }), T, Tf);
      expect(r.avisos.filter((a) => a.nivel === 'erro')).toEqual([]);
      const l = r.pecas.filter((x) => !(x.grupo === 'fundo' && q.fundo !== 'sobreposto'));
      for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) if (entra(l[i], l[j], 0.11)) throw new Error(`${l[i].nome} cruza ${l[j].nome}`);
      for (const x of r.pecas) for (const f of [...x.A, ...x.B]) if (f.t[0] === 'F') { expect(f.x! * 10).toBeGreaterThan(0); expect(f.x! * 10).toBeLessThan(x.l); expect(f.y * 10).toBeGreaterThan(0); expect(f.y * 10).toBeLessThan(x.c); }
    }
  });
  it('dobradiça na lateral do lado escolhido, e ferragem de canto', () => {
    for (const [l, lat, pres] of [['d', 'latD', 'porta1'], ['e', 'latE', 'porta2']] as const) {
      const r = pecasDe({ ...real, lado: l }, 15, 15), q = (k: string) => r.pecas.find((x) => x.k === k)!, rasos = (k: string) => [...q(k).A, ...q(k).B].filter((f) => f.z === 0.2 && f.d === 0.3);
      expect(rasos(lat)).toHaveLength(4);
      expect(rasos(lat).map((f) => f.x)).toEqual([3.7, 3.7, 3.7, 3.7]);
      expect(rasos(lat === 'latD' ? 'latE' : 'latD')).toHaveLength(0);
      expect(q(pres).B.filter((f) => f.d === 3.5)).toHaveLength(2);
      expect(q(pres === 'porta1' ? 'porta2' : 'porta1').B).toHaveLength(0);
      expect(r.ferr.find((f) => f.k === 'dobCanto')!.q).toBe(4);
    }
  });
  it('o aéreo leva os dois rasgos do fundo, em cima e embaixo', () => {
    const r = pecasDe(novoModulo('aereo', 1, { canto: 'L', l: 700, l2: 700 }), 15, 15), q = (k: string) => r.pecas.find((x) => x.k === k)!;
    expect(q('base').A.map((f) => f.t[0]).filter((t) => t !== 'F').sort()).toEqual(['C', 'C', 'R']);
    expect(q('topo').B.map((f) => f.t[0]).filter((t) => t !== 'F').sort()).toEqual(['C', 'C', 'R']);
    expect(q('base').A.find((f) => f.t[0] === 'C' && f.z === 0.8)!.steps!.map((s) => s.y)).toEqual([68.15, 68.15]);
    for (const k of ['latE', 'latD']) expect([...q(k).A, ...q(k).B].filter((f) => f.t[0] === 'R')).toHaveLength(1);
  });
  it('só encosta no encontro de duas paredes, e o vizinho começa depois dele', () => {
    const m = novoModulo('portas', 1, { canto: 'L', l: 900, l2: 1000 }), d = proj({ mods: [m] });
    expect([0, 1, 2, 3].map((i) => encaixa(m, i, 500, proj()))).toEqual([0, 0, 0, 0]);
    expect(encaixa(m, 0, 0, proj({ sala: { ...sala, fechado: false } }))).toBeNull();
    expect(antesDoCanto(sala, 0)!.i).toBe(3);
    expect(encaixa(novoModulo('portas', 2, { l: 600 }), 0, 0, d)).toBe(900);
    expect(encaixa(novoModulo('portas', 2, { l: 600 }), 3, 3000, d)).toBe(1400);
    const viz = [m, novoModulo('portas', 2, { l: 600, s: 900 }), novoModulo('portas', 3, { l: 600, parede: 3, s: 1400 })];
    expect(avisos(proj({ mods: viz }))).toEqual([]);
    expect(avisos(proj({ mods: [m, { ...viz[1], s: 850 }] })).join()).toContain('em cima do M');
    expect(avisos(proj({ mods: [{ ...m, s: 300 }] })).join()).toContain('encontro de duas paredes');
    // Dois quadros de rodapé: 900 x 510 e, encostado nele, 1000 - 510 = 490 x 510. A ponta com vizinho não leva fita.
    const rod = rodapes(proj({ mods: [viz[0], viz[1]] })).filter((r) => r.ns[0] === 1);
    expect(rod.map((r) => [r.c, r.p, r.fita])).toEqual([[900, 510, 0.39], [490, 510, 1]]);
  });
  it('guarda e manda para a produção com o aviso da fita', () => {
    const m = novoModulo('portas', 1, { canto: 'L', l: 900, l2: 1000, p2: 500 });
    expect(limpar(proj({ mods: [m] })).mods[0]).toEqual(m);
    const raw = paraDinabox(proj({ mods: [m] }), mats, [], { codigo: 'x', nome: '', cliente: '', autor: '', versao: 1, visor: '', designId: '' });
    expect(raw.woodwork[0].parts[0]).toMatchObject({ name: 'Base canto', note: 'Fitar o recorte do L a mao' });
    expect(pecasDe({ ...m, l: 650 }, 15, 15).avisos[0].txt).toContain('curto');
  });
});

describe('Projeto 3D: canto reto', () => {
  it.each(['e', 'd'] as const)('parte escondida do lado %s, com montante para a porta', (cegoLado) => {
    const m = novoModulo('portas', 1, { canto: 'reto', l: 1050, cego: 620, cegoLado, portas: 1, lado: cegoLado }), r = pecasDe(m, 15, 15), q = (k: string) => r.pecas.find((x) => x.k === k)!;
    expect(r.avisos.filter((a) => a.nivel === 'erro')).toEqual([]);
    expect([q('cego').l, q('porta1').l]).toEqual([617, 424]);
    expect([...q('mont').A, ...q('mont').B].filter((f) => f.z === 0.2)).toHaveLength(4);
    expect([...q('cego').A, ...q('cego').B]).toHaveLength(0);
    for (let i = 0; i < r.pecas.length; i++) for (let j = i + 1; j < r.pecas.length; j++) expect(entra(r.pecas[i], r.pecas[j], 0.11)).toBe(false);
    expect(limpar(proj({ mods: [m] })).mods[0]).toEqual(m);
  });
  it('a parte sem porta muda de tamanho sem mexer na porta, até 1600 mm no total', () => {
    const f = (cego: number, l: number) => pecasDe(novoModulo('portas', 1, { canto: 'reto', l, cego, cegoLado: 'e', portas: 1, lado: 'd' }), 15, 15), q = (r: ReturnType<typeof f>, k: string) => r.pecas.find((x) => x.k === k)!;
    expect([[350, 780], [900, 1330], [1170, 1600]].map(([c, l]) => { const r = f(c, l); return [q(r, 'cego').l, q(r, 'porta1').l, q(r, 'base').c, r.avisos.length]; })).toEqual([[347, 424, 780, 0], [897, 424, 1330, 0], [1167, 424, 1600, 0]]);
    expect(f(1200, 1630).avisos[0].nivel).toBe('erro');
    expect(f(900, 1050).avisos[0].txt).toContain('parte sem porta');
  });
});

describe('Projeto 3D: tamponamento', () => {
  const m = (n: number, s: number, q: Partial<Modulo3D> = {}) => novoModulo('portas', n, { l: 800, s, ...q });
  it('sai no tamanho do módulo com a porta, até o chão ou só na caixa', () => {
    const a = comTamp(m(1, 500), ['e', 'd'], true, 15), r = pecasDe(a, 15, 15), t = r.pecas.filter((x) => x.nome === 'Tamponamento');
    expect(t.map((x) => [x.c, x.l, x.e])).toEqual([[820, 575, 15], [820, 575, 15]]);
    expect(t.map((x) => x.box.slice(0, 3))).toEqual([[-15, -100, 0], [800, -100, 0]]);
    expect(r.avisos).toEqual([]);
    expect(pecasDe(comTamp(a, ['d'], false, 15), 15, 15).pecas.find((x) => x.k === 'x.tampD')!.c).toBe(720);
    expect(sobras(a)).toEqual({ e: 15, d: 15, t: 0 });
    expect(limpar(proj({ mods: [a] })).mods[0].extras).toEqual(a.extras);
    expect(comTamp(a, [], true, 15).extras).toBeUndefined();
  });
  it('abre lugar: empurra o vizinho, ou vai para o outro lado, ou avisa', () => {
    const pos = (d: Projeto3D | null) => d && d.mods.map((x) => x.s), com = (mods: Modulo3D[], i: number, l: ('e' | 'd')[]) => proj({ mods: mods.map((x, j) => (j === i ? comTamp(x, l, true, 15) : x)) });
    const d = com([m(1, 0), m(2, 800), m(3, 1600)], 0, ['d']), r = abrirLugar(d, d.mods[0].id)!;
    expect(pos(r)).toEqual([0, 815, 1615]);
    expect(avisos(r)).toEqual([]);
    const c = com([m(1, 0), m(2, 800)], 0, ['e']);
    expect(pos(abrirLugar(c, c.mods[0].id))).toEqual([15, 815]); // no canto da parede: anda ele e o vizinho
    const f = com([m(1, 2400), m(2, 3200)], 1, ['d']);
    expect(pos(abrirLugar(f, f.mods[1].id))).toEqual([2385, 3185]);
    const cheio = com([0, 800, 1600, 2400, 3200].map((s, i) => m(i + 1, s)), 1, ['d']);
    expect(abrirLugar(cheio, cheio.mods[1].id)).toBeNull();
  });
  it('o próximo módulo encosta no tamponamento', () => {
    const a = comTamp(m(1, 0), ['d'], true, 18);
    expect(encaixa(m(2, 0), 0, 700, proj({ mods: [a] }))).toBe(818);
    expect(encaixa(comTamp(m(2, 0), ['e'], true, 15), 0, 0, proj())).toBe(15);
  });
  it('no canto em L vai na ponta de cada braço', () => {
    const a = comTamp(novoModulo('portas', 1, { canto: 'L', l: 900, l2: 1000 }), ['e', 'd'], true, 15), r = pecasDe(a, 15, 15);
    expect(r.avisos).toEqual([]);
    expect(r.pecas.filter((x) => x.nome === 'Tamponamento').map((x) => x.box)).toEqual([[0, -100, 1000, 575, 820, 15], [900, -100, 0, 15, 820, 575]]);
    expect(Math.max(...pegada(a, sala)!.map((q) => q.y))).toBe(1015);
  });
});

describe('Projeto 3D: portas e janelas', () => {
  const porta: Vao3D = { id: 'p', tipo: 'porta', modelo: 'giro', parede: 0, s: 1000, l: 800, a: 2100, y: 0, lado: 'e' }, janela: Vao3D = { ...porta, id: 'j', tipo: 'janela', modelo: 'correr', s: 2200, l: 1200, a: 1000, y: 1100 };
  const w = { i: 0, comp: 4000 };
  it('gruda no meio e nas pontas, e não entra em outra', () => {
    expect(lugarVao(porta, w, 1590, [], 2700)!.s).toBe(1600);
    expect(lugarVao(porta, w, -300, [], 2700)!.s).toBe(0);
    expect(lugarVao(porta, w, 2300, [janela], 2700)!.s).toBe(1400);
    expect(lugarVao({ ...porta, a: 2690 }, w, 0, [], 2700)).toBeNull();
    expect(cruzaVao(porta, { ...janela, s: 1500 })).toBe(true);
    expect(vaosDe([porta, { ...janela, s: 1500 }, { ...janela, id: 'k', s: 3500 }], w, 2700).map((v) => v.id)).toEqual(['p']);
  });
  it('módulo novo não para na frente da porta; o aéreo desvia da janela e o balcão não', () => {
    const d = proj({ vaos: [porta, janela] });
    expect(encaixa(novoModulo('portas', 1, { l: 700 }), 0, 1100, d)).toBe(1800);
    expect(encaixa(novoModulo('portas', 1, { l: 700 }), 0, 2500, d)).toBe(2500);
    expect(encaixa(novoModulo('aereo', 1, { l: 500 }), 0, 2900, d)).toBe(3400);
    expect(avisos(proj({ vaos: [porta], mods: [novoModulo('portas', 1, { l: 700, s: 900 })] })).join()).toContain('na frente da porta da parede 1');
    // O balcão da parede ao lado também tapa a porta que fica no canto.
    expect(avisos(proj({ vaos: [{ ...porta, s: 100 }], mods: [novoModulo('portas', 1, { l: 700, parede: 3, s: 2300 })] })).join()).toContain('na frente da porta');
    expect(avisos(proj({ vaos: [janela], mods: [novoModulo('portas', 1, { l: 700, s: 2300 })] }))).toEqual([]);
  });
  it('acompanha a parede quando ela muda ou vira', () => {
    const viradas = { ...sala, pts: [...sala.pts].reverse() }; // a parede de 0 a 1 vira a de 2 a 3
    expect(vaosNasParedes(sala, viradas, [porta])).toEqual([{ ...porta, parede: 2, s: 2200 }]);
    expect(vaosNasParedes(sala, { ...sala, pts: sala.pts.map((q) => ({ ...q, x: Math.min(q.x, 1500) })) }, [porta])[0].s).toBe(700);
    expect(limparVaos([porta, porta, { id: '<x>', tipo: 'z', l: 'a' }])).toEqual([porta, { id: 'x', tipo: 'porta', modelo: 'giro', parede: 0, s: 0, l: 800, a: 2100, y: 0, lado: 'e' }]);
    expect(limpar(proj({ vaos: [porta] })).vaos).toEqual([porta]);
  });
});
