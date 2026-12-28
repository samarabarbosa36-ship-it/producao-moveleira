import { readFileSync } from 'fs';
import { join } from 'path';
import { areaDe, encaixa, ladoCerto, limpar, Mat3D, medirParede, novoModulo, paraDinabox, paredes, pecasDe, pegada, Projeto3D, reencaixar, resolver, vaoLivre, VAZIO } from './engine';

/**
 * Balcões que a fábrica já cortou (projetados no Dinabox, CSV do Speedy). O nosso gerador tem que dar as mesmas peças:
 * medidas, fitas e furos. Diferenças aceitas, todas de propósito, estão em `normal()`.
 */
type Real = { nome: string; c: number; l: number; e: number; mat: string; fita: Record<string, string>; A: any[]; B: any[]; C: any[]; D: any[] };
const reais: Record<string, Real[]> = JSON.parse(readFileSync(join(__dirname, '../../test/fixtures/design3d/balcoes-reais.json'), 'utf8'));

const nomeBase = (n: string) => n.split(' - ').slice(0, n.startsWith('Gaveta') ? 2 : 1).join(' - ').trim();
/** Um furo como texto, com 0,1 mm de arredondamento. */
const furo = (f: any) => [f.t, ...['x', 'x1', 'x2', 'y', 'z', 'd'].map((k) => (f[k] === undefined ? '-' : (Math.round(f[k] * 10 + 1e-6)).toString()))].join('/');
/**
 * O Dinabox repete, só do lado esquerdo da gaveta, um segundo jogo de parafusos (um furo repetido e um no meio, de 12 mm).
 * O nosso sai igual dos dois lados, sem esse jogo repetido. Aqui o lado esquerdo real é comparado com o direito.
 */
function normal(ps: Real[]): Real[] {
  const dir = (n: string) => ps.find((p) => nomeBase(p.nome) === n)!;
  return ps.map((p) => {
    if (nomeBase(p.nome) === 'Gaveta - Lateral esquerda') return { ...p, A: dir('Gaveta - Lateral direita').B.map((f) => ({ ...f, t: f.t.replace('2', '1') })) };
    if (nomeBase(p.nome) === 'Gaveta - Contra posterior') return { ...p, C: p.D.map((f) => ({ ...f, t: 'F3' })) };
    return p;
  });
}
const linha = (nome: string, c: number, l: number, e: number, fita: boolean[], f: any[]) => `${nome} ${c.toFixed(1)}x${l.toFixed(1)}x${e} fita ${fita.map(Number).join('')} ${f.map(furo).sort().join(' ')}`;
const doReal = (ps: Real[]) => normal(ps).map((p) => linha(nomeBase(p.nome), p.c, p.l, p.e, ['left', 'right', 'top', 'bottom'].map((k) => !!p.fita[k]), [...p.A, ...p.B, ...p.C, ...p.D])).sort();
const doNosso = (m: ReturnType<typeof novoModulo>) => pecasDe(m, 15, 15).pecas.map((p) => linha(p.nome, p.c, p.l, p.e, [p.fita.left, p.fita.right, p.fita.top, p.fita.bottom], [...p.A, ...p.B, ...p.C, ...p.D])).sort();

const deitada = { travFrente: 'deitada' as const, travTras: false, travLarg: 60 };
describe('Projeto 3D: peças iguais às dos balcões já cortados', () => {
  it('lote 54 M24: duas portas e prateleira, travessa deitada', () => {
    expect(doNosso(novoModulo('portas', 24, { l: 614.6, a: 644, p: 580, ...deitada }))).toEqual(doReal(reais['lote54-M24']));
  });
  it('lote 55 M130: duas portas abrindo por cima (25 mm), travessa em pé', () => {
    expect(doNosso(novoModulo('portas', 130, { l: 685, a: 790, p: 540, travTras: false, folgaTopo: 25 }))).toEqual(doReal(reais['lote55-M130']));
  });
  it('lote 33 M1: duas portas sem prateleira', () => {
    const real = reais['lote33-M1'].map((p) => (p.nome === 'Lateral esquerda' ? { ...p, fita: { ...p.fita, right: '', top: '' } } : p)); // lateral aparente: fita a mais escolhida à mão
    expect(doNosso(novoModulo('portas', 1, { l: 900, a: 690, p: 600, travTras: false, prateleiras: 0 }))).toEqual(doReal(real));
  });
  it('lote 54 M17: quatro gavetas', () => {
    expect(doNosso(novoModulo('gavetas', 17, { l: 307.3, a: 644, p: 580, ...deitada }))).toEqual(doReal(reais['lote54-M17']));
  });
  it('lote 33 M2: três gavetas altas (dois parafusos por canto), menos a travessa em pé, que trava a gaveta', () => {
    const semTrav = (l: string[]) => l.filter((x) => !/^(Travessa|Lateral (esq|dir))/.test(x));
    const m = novoModulo('gavetas', 2, { l: 900, a: 690, p: 600, gavetas: 3, folgaGaveta: 54, travTras: false });
    expect(semTrav(doNosso(m))).toEqual(semTrav(doReal(reais['lote33-M2'])));
    // Furos da corrediça na lateral (os rasos, de 2 mm)
    const rasos = (f: any[]) => f.filter((x) => x.z === 0.2).map(furo).sort();
    const lat = (n: string) => pecasDe(m, 15, 15).pecas.find((p) => p.nome === n)!;
    const latR = (n: string) => reais['lote33-M2'].find((p) => p.nome === n)!;
    expect(rasos(lat('Lateral esquerda').A)).toEqual(rasos(latR('Lateral esquerda').A));
    expect(rasos(lat('Lateral direita').B)).toEqual(rasos(latR('Lateral direita').B));
    expect(pecasDe({ ...m, travFrente: 'pe' }, 15, 15)).toMatchObject({ pecas: [], avisos: [{ nivel: 'erro' }] });
  });
});

describe('Projeto 3D: o 3D bate com as medidas de corte', () => {
  const casos = [
    ...[1, 2].flatMap((portas) => [15, 18].flatMap((T) => [15, 18].map((Tf) => ({ m: novoModulo('portas', 1, { portas: portas as 1 | 2, l: portas === 1 ? 400 : 800, fundo: 'sobreposto' }), T, Tf })))),
    ...[1, 2, 3, 4].map((gavetas) => ({ m: novoModulo('gavetas', 1, { gavetas }), T: 15, Tf: 18 })),
  ];
  it.each(casos)('caso %#', ({ m, T, Tf }) => {
    const { pecas, avisos } = pecasDe(m, T, Tf);
    expect(avisos.filter((a) => a.nivel === 'erro')).toEqual([]);
    for (const p of pecas) {
      const [, , , w, h, d] = p.box;
      expect([w, h, d].sort((a, b) => a - b).map((v) => Math.round(v * 10) / 10)).toEqual([p.c, p.l, p.e].sort((a, b) => a - b));
      // Todo furo dentro da peça
      for (const f of [...p.A, ...p.B]) {
        if (f.x !== undefined) { expect(f.x * 10).toBeGreaterThan(0); expect(f.x * 10).toBeLessThan(p.l); }
        expect(f.y * 10).toBeGreaterThan(0);
        expect(f.y * 10).toBeLessThan(f.x === undefined ? p.l : p.c);
      }
    }
    // Nenhuma peça dentro da outra (o fundo da gaveta entra 7 mm no rasgo da lateral)
    for (let i = 0; i < pecas.length; i++) for (let j = i + 1; j < pecas.length; j++) {
      const a = pecas[i], b = pecas[j];
      if (a.nome === 'Gaveta - Fundo' || b.nome === 'Gaveta - Fundo') continue;
      const dentro = [0, 1, 2].every((k) => a.box[k] < b.box[k] + b.box[k + 3] - 0.11 && b.box[k] < a.box[k] + a.box[k + 3] - 0.11);
      if (dentro) throw new Error(`${a.nome} cruza ${b.nome}`);
    }
  });
});

const mats: Mat3D[] = [
  { id: 'b15', nome: 'Branco TX', esp: 15 }, { id: 'b6', nome: 'Branco TX', esp: 6 }, { id: 'f18', nome: 'Freijo', esp: 18, fabricante: 'Fab', linha: 'Lin' },
];
const proj = (p: Partial<Projeto3D> = {}): Projeto3D => ({ ...VAZIO, mats: { caixa: 'b15', frente: 'f18' }, ...p });

describe('Projeto 3D: ambiente e saída', () => {
  it('encosta no vizinho e no canto, e avisa quando não cabe', () => {
    const sala = { alt: 2700, esp: 150, fechado: false, pts: [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 2500 }] };
    const a = novoModulo('portas', 1, { l: 800, s: 0 });
    const d = proj({ sala, mods: [a] });
    const b = novoModulo('portas', 2, { l: 800 });
    expect(encaixa(b, 0, 100, d)).toBe(800);
    // Na parede da direita, começa depois do balcão que está no canto (profundidade + porta)
    const c = novoModulo('portas', 3, { l: 700, parede: 0 });
    const d2 = proj({ sala, mods: [a, { ...c, s: 1300 }] });
    expect(encaixa(b, 1, 0, d2)).toBe(578);
    expect(encaixa(novoModulo('portas', 4, { l: 1200 }), 0, 0, { ...d2 })).toBeNull();
    expect(areaDe([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }])).toBeGreaterThan(0);
  });
  it('avisa dois módulos no mesmo lugar e material que falta', () => {
    const r = resolver(proj({ mods: [novoModulo('portas', 1), novoModulo('gavetas', 2)] }), mats.filter((m) => m.id !== 'b6'));
    expect(r[0].avisos.map((a) => a.txt).join()).toContain('em cima do M2');
    expect(r[1].avisos.map((a) => a.txt).join()).toContain('chapa de 6 mm');
  });
  it('sai no formato do Dinabox, com ferragens somadas', () => {
    const raw = paraDinabox(proj({ mods: [novoModulo('gavetas', 7)], ferr: { corredica: 'c1' } }), mats, [{ id: 'c1', code: 'CORR450', name: 'Corrediça 450', unit: 'un' }],
      { codigo: '3D0001', nome: 'COZINHA', cliente: 'FULANO', autor: 'x', versao: 1, visor: 'http://x/m3d', designId: 'd' });
    const m = raw.woodwork[0] as any;
    expect(m).toMatchObject({ ref: 'M7', width: 500, height: 720, thickness: 560 });
    expect(m.inputs).toEqual([expect.objectContaining({ uref: 'CORR450', qt: 4 })]);
    expect(m.parts.find((p: any) => p.name === 'Tampa')).toMatchObject({ material_name: 'Freijo', thickness: 18, edge_left: 'Freijo', edge_thickness: 22 });
    expect(m.parts.find((p: any) => p.name === 'Gaveta - Fundo')).toMatchObject({ material_name: 'Branco TX', thickness: 6, edge_left: null });
    expect(new Set(m.parts.map((p: any) => p.id)).size).toBe(m.parts.length);
  });
  it('limpa o que vem da tela e não deixa repetir número de módulo', () => {
    const d = limpar({ mods: [{ n: 1, l: '800' }, { n: 1, l: 'abc', tipo: 'gavetas' }], sala: { pts: [{ x: 1 }] } });
    expect(d.mods.map((m) => m.n)).toEqual([1, 2]);
    expect(d.mods[1].l).toBe(500);
    expect(d.sala.pts).toHaveLength(2);
  });
  it('desenho feito ao contrário vira, com os módulos no mesmo lugar do ambiente', () => {
    const pts = [{ x: 0, y: 0 }, { x: 0, y: 3000 }, { x: 4000, y: 3000 }, { x: 4000, y: 0 }]; // anti-horário visto de cima
    const m = novoModulo('portas', 1, { parede: 1, s: 500 });
    const d = proj({ sala: { alt: 2700, esp: 150, pts, fechado: true }, mods: [m] });
    const r = ladoCerto(d);
    expect(areaDe(r.sala.pts)).toBeGreaterThan(0);
    const xs = (q: any) => [Math.min(...q.map((p: any) => p.x)), Math.max(...q.map((p: any) => p.x))];
    expect(xs(pegada(r.mods[0], r.sala))).toEqual(xs(pegada(m, d.sala)));
    expect(ladoCerto(r)).toBe(r); // já está certo
    for (let i = 0; i < 4; i++) { // qualquer parede, inclusive a que fecha
      const a = novoModulo('portas', 1, { parede: i, s: 100 }), b = ladoCerto({ ...d, mods: [a] });
      const w = paredes(b.sala).find((x) => x.i === b.mods[0].parede)!, v = paredes(d.sala)[i];
      expect(w.comp - b.mods[0].s - a.l).toBeCloseTo(100);
      expect([w.a, w.b]).toEqual([v.b, v.a]);
    }
    expect(ladoCerto({ sala: { alt: 2700, esp: 150, fechado: false, pts: [{ x: 3000, y: 0 }, { x: 0, y: 0 }] }, mods: [] }).sala.pts[0].x).toBe(0);
  });
  it('mudar a medida de uma parede mantém o ambiente fechado no esquadro', () => {
    const s = { alt: 2700, esp: 150, fechado: true, pts: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }] };
    for (let i = 0; i < 4; i++) {
      const p = medirParede(s, i, 3500)!, w = paredes({ ...s, pts: p });
      expect(w[i].comp).toBe(3500);
      expect(w[(i + 2) % 4].comp).toBe(3500);
      expect(w.every((x) => Math.abs(x.dir.x * x.dir.y) < 1e-9)).toBe(true);
    }
    expect(medirParede({ ...s, fechado: false }, 0, 3500)).toEqual([{ x: 0, y: 0 }, { x: 3500, y: 0 }, { x: 3500, y: 3000 }, { x: -500, y: 3000 }]);
    expect(medirParede(s, 0, 10)).toBeNull();
  });
  it('parede menor: o módulo que não cabe mais vai para outro lugar livre, o resto fica', () => {
    const sala = { alt: 2700, esp: 150, fechado: false, pts: [{ x: 0, y: 0 }, { x: 1500, y: 0 }, { x: 1500, y: 3000 }] };
    const r = reencaixar(proj({ sala, mods: [novoModulo('portas', 1, { s: 30 }), novoModulo('portas', 2, { s: 2000 }), novoModulo('portas', 3, { parede: 7 })] }));
    expect(r.mods[0]).toMatchObject({ parede: 0, s: 30 });
    expect(r.mods[1].parede).toBe(1);
    expect(resolver(r, mats).flatMap((x) => x.avisos.map((a) => a.txt)).filter((t) => /cima do|parede/.test(t))).toEqual([]);
  });
  it('acha o espaço livre entre os vizinhos (contando o balcão da parede do lado)', () => {
    const sala = { alt: 2700, esp: 150, fechado: false, pts: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 3000 }] };
    const meio = novoModulo('portas', 2, { l: 500, s: 1000 });
    const d = proj({ sala, mods: [novoModulo('portas', 1, { s: 0 }), meio, novoModulo('gavetas', 3, { parede: 1, s: 0 })] });
    expect(vaoLivre(meio, d)).toEqual({ s: 800, l: 3000 - 578 - 800 });
  });
});
