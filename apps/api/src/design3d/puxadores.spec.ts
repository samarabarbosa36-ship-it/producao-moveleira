import { guardarPuxadores, limpar, limparPadroes, type Mat3D, modulo, type Modulo3D, novoModulo, paraDinabox, type Projeto3D, VAZIO } from './engine';
import { adivinharPux, idPux, puxDoId, limparPuxador, LUGAR_PUX, pousarPux, PUX_SISTEMA, type Puxador3D } from './puxadores';

const mats: Mat3D[] = [{ id: 'b', nome: 'Branco TX', esp: 15 }, { id: 'f', nome: 'Freijo', esp: 15 }, { id: 'u', nome: 'Fundo', esp: 6 }];
const x = (id: string, q: Partial<Puxador3D> = {}): Puxador3D => limparPuxador({ id, nome: `Puxador ${id}`, modelo: 'barra', ...q });
const lib = [x('A', { prod: 'pa', un: 'un' }), x('B', { prod: 'pb', un: 'un' }), x('P', { modelo: 'perfil', inteiro: true, prod: 'pp', un: 'm' }), x('N')];
const proj = (q: Partial<Projeto3D>, m: Partial<Modulo3D> = {}, tipo: 'portas' | 'gavetas' = 'portas') => guardarPuxadores({ ...VAZIO, mats: { caixa: 'b', frente: 'f', fundo: 'u' }, mods: [novoModulo(tipo, 1, { l: 800, ...m })], ...q }, [...lib, ...PUX_SISTEMA]);
const pux = (d: Projeto3D) => modulo(d.mods[0], d, mats).ferr.filter((f) => f.k === 'puxador').map((f) => [f.pux, f.prod, f.q]);

describe('Projeto 3D: puxadores', () => {
  it('vale o da porta, depois o do módulo, depois o do projeto', () => {
    expect(pux(proj({ pux: 'A' }))).toEqual([['A', 'pa', 1], ['A', 'pa', 1]]);
    expect(pux(proj({ pux: 'A' }, { pux: 'B' }))).toEqual([['B', 'pb', 1], ['B', 'pb', 1]]);
    expect(pux(proj({ pux: 'A' }, { pux: 'B', aj: { porta1: { pux: 'N' } } }))).toEqual([['N', undefined, 1], ['B', 'pb', 1]]);
    expect(pux(proj({ pux: 'A' }, { aj: { porta1: { pux: 'sem' } } }))).toEqual([['A', 'pa', 1]]);
    expect(pux(proj({ pux: 'sem' }))).toEqual([]);
  });
  it('perfil comprado por metro soma a largura das frentes; projeto antigo segue com o produto dele', () => {
    const q = pux(proj({ pux: 'P' })).map((f) => f[2] as number);
    expect(q[0] + q[1]).toBeCloseTo((800 - 9) / 1000, 2);
    expect(pux(proj({ ferr: { puxador: 'velho' } }))).toEqual([[undefined, undefined, 1], [undefined, undefined, 1]]);
  });
  it('vai para a produção o produto certo, e nunca o de outro puxador', () => {
    const o = (d: Projeto3D) => JSON.stringify(paraDinabox(d, mats, [{ id: 'pa', code: 'CA', name: 'PA' }, { id: 'velho', code: 'CV', name: 'PV' }] as never, { codigo: 'x', nome: '', cliente: null, autor: '', versao: 1, visor: '', designId: '' }));
    expect(o(proj({ pux: 'A' }))).toContain('PA');
    expect(o(proj({ pux: 'N', ferr: { puxador: 'velho' } }))).not.toContain('PV');
  });
  it('guarda só as cópias usadas; produto ligado depois passa a valer; quem saiu da biblioteca fica', () => {
    const d = proj({ pux: 'N', puxPos: { ...LUGAR_PUX, portas: 'deitado' } });
    expect(d.puxs?.map((p) => p.id)).toEqual(['N']);
    expect(limpar(d)).toMatchObject({ pux: 'N', puxPos: { portas: 'deitado' }, puxs: [{ id: 'N' }] });
    expect(pux(guardarPuxadores(d, [x('N', { prod: 'novo' })]))[0]).toEqual(['N', 'novo', 1]);
    expect(pux(guardarPuxadores(d, []))).toHaveLength(2);
    expect(limparPadroes({ pux: 'A' }).pux).toBe('A');
    const some = { ...d, puxs: undefined };
    expect(modulo(some.mods[0], some, mats).avisos.some((a) => a.txt.includes('biblioteca'))).toBe(true);
  });
  it('avisa quando é maior que a frente', () => {
    const d = guardarPuxadores({ ...proj({ pux: 'G' }, {}, 'gavetas') }, [x('G', { comp: 1200 })]);
    expect(modulo(d.mods[0], d, mats).avisos.some((a) => a.txt.includes('maior que a frente'))).toBe(true);
  });
  it('fica no lado que abre: em cima no balcão, embaixo no aéreo, na altura da mão na torre', () => {
    const b = x('A', { comp: 200, esp: 12 }), f = { l: 400, a: 700, abre: 'e' as const, chao: 100 };
    expect(pousarPux(b, f)).toEqual({ u: 360, v: 540, comp: 200, deitado: false });
    expect(pousarPux(b, { ...f, abre: 'd' }).u).toBe(40);
    expect(pousarPux(b, { ...f, chao: 1400 }).v).toBe(160);
    expect(pousarPux(b, { ...f, a: 2000 }).v).toBe(900);
    expect(pousarPux(b, { ...f, abre: 'g', a: 200 })).toEqual({ u: 200, v: 160, comp: 200, deitado: true });
    expect(pousarPux(b, { ...f, abre: 'g', a: 200 }, { ...LUGAR_PUX, gavetas: 'meio' }).v).toBe(100);
    expect(pousarPux(x('P', { modelo: 'perfil', inteiro: true }), f)).toMatchObject({ v: 700, comp: 400 });
    expect(pousarPux(x('P', { modelo: 'perfil', inteiro: true }), { ...f, chao: 1400 })).toMatchObject({ v: 0, embaixo: true });
  });
  it('lê o modelo, a cor e a medida do nome', () => {
    expect(adivinharPux('Puxador Alça Zamak 128mm Preto Fosco')).toEqual({ modelo: 'alca', cor: 'preto', furos: 128, comp: 138 });
    expect(adivinharPux('Puxador Perfil Alumínio Champanhe 3m')).toEqual({ modelo: 'perfil', cor: 'champanhe', comp: 3000 });
    expect(adivinharPux('Puxador Botão Dourado 30 mm')).toEqual({ modelo: 'botao', cor: 'dourado', comp: 30 });
    expect(adivinharPux('1 par de macaneta borboleta com decoracao dourada')).toEqual({ modelo: 'botao', cor: 'dourado' });
    expect(adivinharPux('Puxador 160')).toEqual({});
  });
  it('limpa o que vem de fora', () => {
    expect(limparPuxador({ id: '<x>', nome: 'a', modelo: '__proto__', cor: 'constructor', comp: 1e9, link: 'javascript:alert(1)', foto: '../1' })).toEqual({ id: 'x', nome: 'a', modelo: 'barra', cor: 'preto', comp: 3000, furos: 128, esp: 12, sai: 35 });
  });
});

describe('puxador montado por tipo, cor e tamanho', () => {
  it('o código diz tudo, e o projeto guarda ele mesmo sem biblioteca', () => {
    expect(puxDoId(idPux('alca', 'dourado', 160))).toMatchObject({ id: 'sis-alca-dourado-160', modelo: 'alca', cor: 'dourado', furos: 160, comp: 170 });
    expect(puxDoId(idPux('perfil', 'inox', 0))).toMatchObject({ inteiro: true });
    expect(puxDoId(idPux('botao', 'preto', 25))).toMatchObject({ comp: 25, furos: 0 });
    const d = guardarPuxadores({ ...VAZIO, pux: 'sis-concha-cobre-96' }, []);
    expect(d.puxs).toEqual([puxDoId('sis-concha-cobre-96')]);
    expect(limpar(JSON.parse(JSON.stringify(d))).puxs).toEqual(d.puxs);
  });
  it('código estranho não vira puxador', () => {
    for (const x of [undefined, '', 'sis-barra', 'sis-constructor-preto-96', 'sis-barra-toString-96', 'sis-barra-preto-abc']) expect(puxDoId(x)).toBeUndefined();
  });
});
