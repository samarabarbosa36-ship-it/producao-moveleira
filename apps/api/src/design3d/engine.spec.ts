import { readFileSync } from 'fs';
import { join } from 'path';
import { areaDe, limparPadroes, PADROES0, REGRAS0, ROD0, vestir, encaixa, ladoCerto, limpar, Mat3D, medirParede, novoModulo, paraDinabox, paredes, pecasDe, pegada, Projeto3D, reencaixar, resolver, rodapes, SOLTO, vaoLivre, VAZIO } from './engine';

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
  it('lote 33 M2: três gavetas altas (dois parafusos por canto), menos a travessa em pé', () => {
    const semTrav = (l: string[]) => l.filter((x) => !/^(Travessa|Lateral (esq|dir))/.test(x));
    const m = novoModulo('gavetas', 2, { l: 900, a: 690, p: 600, gavetas: 3, folgaGaveta: 54, travTras: false });
    expect(semTrav(doNosso(m))).toEqual(semTrav(doReal(reais['lote33-M2'])));
    // Furos da corrediça na lateral (os rasos, de 2 mm)
    const rasos = (f: any[]) => f.filter((x) => x.z === 0.2).map(furo).sort();
    const lat = (n: string) => pecasDe(m, 15, 15).pecas.find((p) => p.nome === n)!;
    const latR = (n: string) => reais['lote33-M2'].find((p) => p.nome === n)!;
    expect(rasos(lat('Lateral esquerda').A)).toEqual(rasos(latR('Lateral esquerda').A));
    expect(rasos(lat('Lateral direita').B)).toEqual(rasos(latR('Lateral direita').B));
    // Com a travessa em pé, só a gaveta de cima fica mais baixa e passa por baixo dela.
    const pe = pecasDe({ ...m, travFrente: 'pe' }, 15, 15), alt = (k: string) => pe.pecas.find((p) => p.k === k)!;
    expect(pe.avisos.filter((a) => a.nivel === 'erro')).toEqual([]);
    expect([1, 2, 3].map((i) => alt(`g${i}.latE`).l)).toEqual([172, 172, 129]);
    expect(alt('g3.latE').box[1] + alt('g3.latE').box[4]).toBeLessThan(alt('travF').box[1]);
    // O furo da corrediça acompanha o meio da gaveta mais baixa.
    expect(alt('latE').A.filter((f) => f.z === 0.2).map((f) => f.y)).toContain((alt('g3.latE').box[1] + 129 / 2 - 15) / 10);
    expect(pecasDe(novoModulo('gavetas', 2, { a: 660, travFrente: 'pe' }), 15, 15).avisos[0].txt).toContain('travessa em pé');
  });
});

/**
 * Projeto ÁREA GOURMET que a fábrica mandou de exemplo (lote 60) e um armário fechado do lote 47: aéreo com fundo no rasgo,
 * nicho com divisória, corrediça invisível, porta provençal, prateleira parafusada e porta que passa para baixo.
 */
const outros: Record<string, Real[]> = JSON.parse(readFileSync(join(__dirname, '../../test/fixtures/design3d/modulos-reais.json'), 'utf8'));
const TROCA: [RegExp, string][] = [[/^Peca p\/ Provencal/, 'Tampa'], [/^(Porta (Esq|Dir)\.).*/, '$1']];
const real2 = (k: string, so: RegExp, fita = true) => normal(outros[k]).map((p) => ({ ...p, nome: TROCA.reduce((n, [a, b]) => n.replace(a, b), p.nome) })).filter((p) => so.test(p.nome))
  .map((p) => linha(nomeBase(p.nome), p.c, p.l, p.e, ['left', 'right', 'top', 'bottom'].map((q) => fita && !!p.fita[q as 'left']), [...p.A, ...p.B, ...p.C, ...p.D])).sort();
const nosso2 = (m: ReturnType<typeof novoModulo>, so: RegExp, fita = true) => pecasDe(m, 15, 15).pecas.filter((p) => so.test(p.nome))
  .map((p) => linha(p.nome, p.c, p.l, p.e, [p.fita.left, p.fita.right, p.fita.top, p.fita.bottom].map((x) => fita && x), [...p.A, ...p.B, ...p.C, ...p.D])).sort();
const compara = (m: ReturnType<typeof novoModulo>, k: string, so: RegExp, fita = true) => { const r = real2(k, so, fita); expect(r.length).toBeGreaterThan(0); expect(nosso2(m, so, fita)).toEqual(r); };
const gourmet = { travTras: false, p: 560, provencal: true, dobPonta: 80 };
describe('Projeto 3D: peças iguais às do projeto ÁREA GOURMET', () => {
  it('M105: balcão de duas portas provençais', () => {
    const m = novoModulo('portas', 105, { l: 1000, a: 740, folgaTopo: 15, ...gourmet });
    compara(m, 'lote60-M105', /^(Base|Lateral|Travessa|Prateleira|Porta)/);
    const mold = pecasDe(m, 15, 15).pecas.filter((p) => p.grupo === 'moldura');
    expect(mold).toHaveLength(2);
    expect(mold[0]).toMatchObject({ c: 722, l: 495.5, e: 6, A: [{ t: 'C1', x: 4.3, y: 67.9, z: 0.62, d: 0.6, steps: [{ x: 4.3, y: 67.9 }, { x: 45.25, y: 67.9 }, { x: 45.25, y: 4.3 }, { x: 4.3, y: 4.3 }, { x: 4.3, y: 67.9 }] }] });
  });
  it('M118: aéreo com fundo no rasgo e prateleira parafusada', () => {
    const m = novoModulo('aereo', 118, { l: 953.3, a: 570, p: 370, pratFixa: true, provencal: true, dobPonta: 80 });
    compara(m, 'lote60-M118', /^(Base|Topo|Lateral|Fundo|Prateleira)/);
    compara(m, 'lote60-M118', /^Porta/, false); // lá uma porta saiu com fita e a outra sem
  });
  it('M132: nicho com divisória fora do meio', () => {
    compara(novoModulo('aereo', 132, { l: 1430, a: 405, p: 350, portas: 0, prateleiras: 0, divs: 1, aj: { div1: { anda: [322.5 - 715, 0, 0] } } }), 'lote60-M132', /./);
  });
  it('M107 e M31: gavetas com corrediça invisível', () => {
    const m107 = novoModulo('gavetas', 107, { l: 435, a: 740, gavetas: 4, corr: 'invisivel', travFrente: 'pe', folgaTopo: 18, folgaGaveta: 57.5, ...gourmet, aj: { travF: { sem: true } } });
    // A gaveta de cima (100 mm) foi escolhida à mão: compara as de 120 mm (a esquerda o Dinabox repete furo, ver normal()).
    const alta = (l: string[]) => [...new Set(l.filter((x) => !/x(100|76)\.0x|Lateral esq/.test(x)))];
    expect(alta(nosso2(m107, /^(Gaveta|Tampa|Base)/))).toEqual(alta(real2('lote60-M107', /^(Gaveta|Tampa|Base)/)));
    // Com a travessa no lugar, a gaveta de cima sai com 100 mm, igual à que foi cortada.
    const tr = pecasDe({ ...m107, aj: undefined }, 15, 15).pecas;
    expect([1, 2, 3, 4].map((i) => tr.find((p) => p.k === `g${i}.latD`)!.l)).toEqual([120, 120, 120, 100]);
    const m31 = novoModulo('gavetas', 31, { l: 383, a: 745, p: 614, gavetas: 2, corr: 'invisivel', travTras: false, travFrente: 'pe', folgaTopo: 17, folgaGaveta: 96 });
    compara(m31, 'lote60-M31', /^(Gaveta|Base|Travessa)/);
    const f = (ps: string) => ps.match(/F1\/(37|261)\/-\/-\/28\/\S+/g);
    expect(f(nosso2(m31, /^Lateral esq/)[0])).toHaveLength(2); // primeira corrediça: 28 mm do pé da lateral
    expect(f(nosso2(m31, /^Lateral esq/)[0])).toEqual(f(real2('lote60-M31', /^Lateral esq/)[0]));
  });
  it('M28: gaveta embaixo e vão do micro-ondas em cima', () => {
    const m = novoModulo('gavetas', 28, { l: 662, a: 745, p: 614, gavetas: 1, vaoTopo: 526, folgaTopo: 17, corr: 'invisivel', travTras: false, travFrente: 'pe' });
    compara(m, 'lote60-M28', /^(Gaveta|Base|Lateral|Travessa)/);
  });
  it('lote 47 M16: armário fechado, porta passando 35 mm para baixo', () => {
    const m = novoModulo('aereo', 16, { l: 920, a: 735, p: 624, folgaBaixo: -35, pratFixa: true, fundo: 'sobreposto' });
    compara(m, 'lote47-M16', /^(?!Topo)/);
    // No topo o Dinabox pôs o parafuso de trás a 20 mm da ponta; o nosso fica a 40, igual à base e aos outros topos.
    expect(nosso2(m, /^Topo/)[0].replaceAll('/584/', '/604/').replaceAll('F2/584', 'F2/604')).toEqual(real2('lote47-M16', /^Topo/)[0]);
  });
});

const mats: Mat3D[] = [
  { id: 'b15', nome: 'Branco TX', esp: 15 }, { id: 'b6', nome: 'Branco TX', esp: 6 }, { id: 'f18', nome: 'Freijo', esp: 18, fabricante: 'Fab', linha: 'Lin' },
];
const proj = (p: Partial<Projeto3D> = {}): Projeto3D => ({ ...VAZIO, mats: { caixa: 'b15', frente: 'f18' }, ...p });

describe('Projeto 3D: montagem editada à mão', () => {
  const p = (m: ReturnType<typeof novoModulo>, k: string) => pecasDe(m, 15, 18).pecas.find((x) => x.k === k)!;
  const m0 = novoModulo('portas', 1, { l: 800, a: 720, p: 560 });
  it('peça tirada some com os furos e a ferragem dela', () => {
    const m = { ...m0, aj: { travT: { sem: true }, porta1: { sem: true } } }, r = pecasDe(m, 15, 18);
    expect(r.avisos).toEqual([]);
    expect(r.pecas.map((x) => x.k)).toEqual(['base', 'latE', 'latD', 'travF', 'prat1', 'porta2']);
    expect(p(m, 'latE').A).toHaveLength(2); // só a travessa da frente: sem dobradiça e sem a de trás
    expect(p(m, 'latD').B).toHaveLength(6);
    expect(r.ferr.filter((f) => f.k === 'dobradica')).toHaveLength(1);
  });
  it('lateral que cresce para trás e para baixo leva os furos no lugar certo', () => {
    const a = p(m0, 'latE'), b = p({ ...m0, aj: { latE: { mais: { t: 40, c: 0, b: -10 } } } }, 'latE');
    expect([b.c, b.l]).toEqual([a.c - 10, a.l + 40]);
    const cal = (x: typeof a) => x.A.filter((f) => f.z === 0.2).map((f) => [f.x, Math.round((f.y + (x.box[1] - 15) / 10) * 100) / 100]);
    expect(cal(b)).toEqual(cal(a)); // a dobradiça não anda
  });
  it('prateleira parafusada, chapa e fita trocadas numa peça só', () => {
    const m = { ...m0, aj: { prat1: { preso: true, mat: 'frente15', fita: { f: true, e: true }, nome: 'Prateleira X' } } }, r = pecasDe(m, 15, 18, 6, { frente15: 15 });
    const x = r.pecas.find((q) => q.k === 'prat1')!;
    expect(x).toMatchObject({ nome: 'Prateleira X', matId: 'frente15', fita: { left: true } });
    expect(x.fita.top || x.fita.bottom).toBe(true);
    expect(r.pecas.find((q) => q.k === 'latE')!.A.filter((f) => f.x === 11 || f.x === 52)).toHaveLength(2);
    expect(pecasDe(m, 15, 18, 6, { frente15: 25 }).avisos[0].nivel).toBe('erro');
  });
  it('peça a mais com conta, presa nas vizinhas', () => {
    const extra = { id: 'q1', nome: 'Divisao', ori: 'lado' as const, mat: 'caixa', w: 'E', h: 'A-2*E', d: 'P-20', x: 'L/2-E/2', y: 'E', z: '0', fita: ['f' as const], preso: true };
    const r = pecasDe({ ...m0, prateleiras: 0, extras: [extra] }, 15, 18), d = r.pecas.find((q) => q.k === 'x.q1')!;
    expect(r.avisos).toEqual([]);
    expect(d).toMatchObject({ nome: 'Divisao', c: 690, l: 540, e: 15, fita: { left: true, right: false } });
    expect(r.pecas.find((q) => q.k === 'base')!.A.filter((f) => f.y === 40)).toHaveLength(3); // três parafusos por baixo
    expect(r.pecas.find((q) => q.k === 'travT')!.B.concat(r.pecas.find((q) => q.k === 'travT')!.A)).toHaveLength(2);
    expect(pecasDe({ ...m0, extras: [{ ...extra, h: 'A+' }] }, 15, 18).avisos[0].txt).toContain('Divisao');
    expect(pecasDe({ ...m0, extras: [extra] }, 15, 18).avisos[0].txt).toContain('entrando');
  });
  it('sem lateral para a dobradiça não deixa passar', () => {
    expect(pecasDe({ ...m0, aj: { latE: { sem: true } } }, 15, 18)).toMatchObject({ pecas: [], avisos: [{ nivel: 'erro' }] });
    expect(pecasDe(novoModulo('aereo', 1, { l: 1600, portas: 4 }), 15, 18).avisos[0].txt).toContain('divisória');
    const r = pecasDe(novoModulo('aereo', 1, { l: 1600, portas: 4, divs: 1 }), 15, 18);
    expect(r.avisos).toEqual([]);
    const d = r.pecas.find((q) => q.k === 'div1')!;
    expect([d.A.length, d.B.length]).toEqual([4, 4]);
  });
  it('o que vem da tela é limpo sem perder a edição', () => {
    const m = { ...m0, id: 'abc', aj: { latE: { mais: { t: 40 } }, prat1: { preso: true } }, extras: [{ id: 'q1', nome: 'X', ori: 'lado' as const, mat: 'caixa', w: 'E', h: 'A', d: 'P', x: '0', y: '0', z: '0', fita: ['f' as const], preso: true }] };
    expect(limpar({ mods: [m] }).mods[0]).toEqual(m);
    expect(limpar({ mods: [{ ...m, extras: [{ ...m.extras[0], w: 'alert(1)' }], aj: { '<x>': { sem: true } } }] }).mods[0]).toMatchObject({ extras: [{ w: 'aler(1)' }] });
  });
});

describe('Projeto 3D: padrões da empresa', () => {
  it('padrão salvo volta igual, e limites seguram valor errado', () => {
    expect(limparPadroes(PADROES0)).toEqual(PADROES0);
    expect(limparPadroes(null)).toEqual(PADROES0);
    const r = limparPadroes({ regras: { folga: 500, corrs: [], dob: { faixas: [900, 100, 'x'] } }, mods: { aereo: { a: 700, l: 99, provencal: true } }, ocultos: ['p1', '<b>'] });
    expect(r.regras).toMatchObject({ folga: 10, dob: { faixas: [900, 900, 2000] }, corrs: REGRAS0.corrs });
    expect(r.mods.aereo).toMatchObject({ a: 700, provencal: true });
    expect(r.mods.aereo).not.toHaveProperty('l');
    expect(r.ocultos).toEqual(['p1']);
  });
  it('módulo novo nasce com o padrão, e a gaveta não bate na travessa', () => {
    const p = limparPadroes({ ...PADROES0, mods: { ...PADROES0.mods, balcao: { ...PADROES0.mods.balcao, a: 745, travTras: false, provencal: true, corr: 'invisivel' } } });
    expect(vestir(novoModulo('portas', 1, { l: 900 }), 'balcao', p)).toMatchObject({ l: 900, a: 745, travTras: false, provencal: true, travFrente: 'pe' });
    const g = vestir(novoModulo('gavetas', 1), 'balcao', p);
    expect(g).toMatchObject({ corr: 'invisivel', a: 745 });
    expect(pecasDe(g, 15, 15, 6, {}, p.regras).avisos).toEqual([]);
    expect(vestir(novoModulo('gavetas', 1), 'balcao', PADROES0)).toMatchObject({ travFrente: 'pe' });
    expect(vestir(novoModulo('gavetas', 1), 'balcao', { ...PADROES0, mods: { ...PADROES0.mods, balcao: { ...PADROES0.mods.balcao, a: 660 } } })).toMatchObject({ travFrente: 'deitada' });
  });
  it('as regras mudam as peças: folga, dobradiças, parafuso e corrediça pelo tamanho', () => {
    const R = { ...REGRAS0, folga: 4, dob: { ...REGRAS0.dob, ponta: 80, faixas: [600, 1500, 2000] as [number, number, number] }, fix: { ...REGRAS0.fix, ponta: 50 }, corrs: [{ ...REGRAS0.corrs[0], comps: [{ c: 350, tras: 289, prod: 'c350' }, { c: 450, tras: 389, prod: 'c450' }, { c: 500, tras: 439 }] }] };
    const ps = pecasDe(novoModulo('portas', 1), 15, 15, 6, {}, R).pecas, porta = ps.find((x) => x.k === 'porta1')!;
    expect(porta).toMatchObject({ c: 713, l: 394 });
    expect(porta.B.filter((f) => f.d === 3.5).map((f) => f.y)).toEqual([8, 35.65, 63.3]);
    expect(ps.find((x) => x.k === 'base')!.A.map((f) => f.x)).toContain(5);
    const g = (p: number) => pecasDe(novoModulo('gavetas', 1, { p }), 15, 15, 6, {}, R);
    expect([370, 460, 560].map((p) => g(p).pecas.find((x) => x.k === 'g1.latE')!.c)).toEqual([350, 450, 500]);
    expect(g(460).ferr.find((f) => f.k === 'corredica')!.prod).toBe('c450');
    expect(g(350).avisos[0].txt).toContain('360');
    const raw = paraDinabox(proj({ regras: R, mods: [novoModulo('gavetas', 1, { p: 460 })] }), mats, [{ id: 'c450', code: 'C450', name: 'Corr', unit: 'par' }], { codigo: 'x', nome: '', cliente: '', autor: '', versao: 1, visor: '', designId: '' });
    expect(raw.woodwork[0].inputs).toMatchObject([{ uref: 'C450', qt: 4, dimensions: 'Telescópica 450 mm' }]);
  });
});

describe('Projeto 3D: rodapé de madeira e ilha', () => {
  const sala = { alt: 2700, esp: 150, fechado: true, pts: [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 4000 }, { x: 0, y: 4000 }] };
  it('um quadro para os balcões encostados, com divisória no máximo a cada 800 mm', () => {
    const d = proj({ sala, mods: [novoModulo('portas', 1, { l: 800, s: 0 }), novoModulo('gavetas', 2, { l: 1000, s: 800 }), novoModulo('portas', 3, { l: 800, s: 2500 })] });
    const [a, b] = rodapes(d);
    // 1800 mm: divisões de 600 mm; recuo de 50 da frente; fita na frente e na ponta livre (a outra está no canto)
    expect(a).toMatchObject({ ns: [1, 2], c: 1800, p: 510, a: 100, divs: 2, metros: 5.48, fita: 2.31 });
    expect(a.ripas).toEqual([{ nome: 'Frente e fundo', c: 1800, q: 2 }, { nome: 'Laterais', c: 470, q: 2 }, { nome: 'Divisórias', c: 470, q: 2 }]);
    expect(b).toMatchObject({ ns: [3], c: 800, divs: 0 });
    expect(rodapes({ ...d, regras: { ...REGRAS0, rod: { ...ROD0, recuo: 0, junto: false } } })).toHaveLength(3);
    expect(rodapes({ ...d, regras: { ...REGRAS0, rod: { ...ROD0, max: 1500 } } })).toHaveLength(3);
    const raw = paraDinabox({ ...d, ferr: { rodape: 'r' } }, mats, [{ id: 'r', code: 'ROD', name: 'Rodapé', unit: 'm' }], { codigo: 'x', nome: '', cliente: '', autor: '', versao: 1, visor: '', designId: '' });
    expect(raw.woodwork.map((w) => w.inputs.map((i) => i.qt))).toEqual([[5.48], [], [2 * 0.8 + 2 * 0.47]]);
    expect(raw.woodwork[0].inputs[0].dimensions).toBe('Quadro de madeira maciça 20 mm, 1800 x 510 x 100 mm: 2x 1800, 2x 470, 2x 470');
  });
  it('quadro avulso do tamanho que quiser e aéreo sem rodapé', () => {
    const r = rodapes(proj({ sala, mods: [novoModulo('rodape', 1, { l: 2000, p: 900, a: 80, parede: SOLTO, x: 1000, y: 1500 }), novoModulo('aereo', 2)] }));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ c: 2000, p: 900, a: 80, divs: 2, fita: 5.8 });
  });
  it('ilha solta no meio, aéreo por cima do balcão', () => {
    const m = novoModulo('portas', 1, { l: 800, s: 0 }), il = novoModulo('portas', 2, { parede: SOLTO, x: 1500, y: 2500, r: 180 }), a = novoModulo('aereo', 3, { s: 0 });
    const d = proj({ sala, mods: [m, il, a] });
    expect(resolver(d, mats).flatMap((r) => r.avisos)).toEqual([]);
    expect(pegada(il, sala)!.map((q) => [Math.round(q.x), Math.round(q.y)])).toEqual([[1500, 2500], [700, 2500], [700, 1922], [1500, 1922]]);
    expect(resolver(proj({ sala, mods: [m, { ...il, x: 900, y: 600 }] }), mats)[1].avisos[0].txt).toContain('em cima do M1');
    expect(resolver(proj({ sala, mods: [{ ...il, x: 100, y: 100 }] }), mats)[0].avisos[0].txt).toContain('parede');
    expect(reencaixar(d).mods[1]).toEqual(il);
    // Tamponamento por fora do módulo não pode entrar no vizinho.
    const tamp = { id: 't', nome: 'Tamp', ori: 'lado' as const, mat: 'frente', w: 'E', h: 'A', d: 'P', x: 'L', y: '0', z: '0', fita: [], preso: false }, viz = novoModulo('portas', 4, { l: 800, s: 800 });
    const av = (s: number) => resolver(proj({ sala, mods: [{ ...m, extras: [tamp] }, { ...viz, s }] }), mats).flatMap((r) => r.avisos.map((q) => q.txt)).join();
    expect(av(800)).toContain('entra no lugar do M4');
    expect(av(818)).toBe('');
  });
});

describe('Projeto 3D: o 3D bate com as medidas de corte', () => {
  const casos = [
    ...[1, 2].flatMap((portas) => [15, 18].flatMap((T) => [15, 18].map((Tf) => ({ m: novoModulo('portas', 1, { portas: portas as 1 | 2, l: portas === 1 ? 400 : 800, fundo: 'sobreposto' }), T, Tf })))),
    ...[1, 2, 3, 4].map((gavetas) => ({ m: novoModulo('gavetas', 1, { gavetas, corr: 'invisivel' }), T: 15, Tf: 18 })),
    { m: novoModulo('aereo', 1, { l: 1800, portas: 4, divs: 1, provencal: true }), T: 18, Tf: 18 }, { m: novoModulo('aereo', 1, { a: 2200, rodape: 100, prateleiras: 4, portas: 1 }), T: 15, Tf: 15 },
    { m: novoModulo('portas', 1, { l: 1800, portas: 4, divs: 1, fundo: 'encaixado', pratFixa: true }), T: 15, Tf: 18 },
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
      if ([a, b].some((q) => q.nome === 'Gaveta - Fundo' || (q.nome === 'Fundo' && m.fundo === 'encaixado'))) continue;
      const dentro = [0, 1, 2].every((k) => a.box[k] < b.box[k] + b.box[k + 3] - 0.11 && b.box[k] < a.box[k] + a.box[k + 3] - 0.11);
      if (dentro) throw new Error(`${a.nome} cruza ${b.nome}`);
    }
  });
});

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
