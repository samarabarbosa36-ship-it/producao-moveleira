import { limpar, limparPadroes, type Mat3D, modulo, type Modulo3D, novoModulo, paraDinabox, type Projeto3D, VAZIO } from './engine';

const mats: Mat3D[] = [{ id: 'b', nome: 'Branco TX', esp: 15 }, { id: 'f', nome: 'Freijo', esp: 15 }, { id: 'p', nome: 'Preto', esp: 15 }];
const proj = (m: Partial<Modulo3D> = {}, q: Partial<Projeto3D['mats']> = {}): Projeto3D => ({ ...VAZIO, mats: { caixa: 'b', frente: 'f', ...q }, mods: [novoModulo('portas', 1, { l: 800, prateleiras: 1, ...m })] });
const cor = (d: Projeto3D, k: string) => modulo(d.mods[0], d, mats).pecas.find((p) => p.k === k)!.fitaId;

describe('Projeto 3D: cor da fita', () => {
  it('sem escolher nada: borda da caixa na cor das frentes, prateleira na cor da caixa', () => {
    expect(['latE', 'latD', 'base', 'porta1', 'prat1'].map((k) => cor(proj(), k))).toEqual(['f', 'f', 'f', 'f', 'b']);
  });
  it('a escolha do projeto muda a caixa e as peças de dentro, nunca as portas', () => {
    expect(['latE', 'base', 'porta1', 'prat1'].map((k) => cor(proj({}, { fitaCaixa: 'caixa', fitaDentro: 'frente' }), k))).toEqual(['b', 'b', 'f', 'f']);
    expect(['latE', 'porta1', 'prat1'].map((k) => cor(proj({}, { fitaCaixa: 'p' }), k))).toEqual(['p', 'f', 'b']);
  });
  it('a escolha da peça vale mais, e vai para a produção', () => {
    const d = proj({ aj: { prat1: { fitaMat: 'p' }, latE: { mat: 'p' } } });
    expect(['prat1', 'latE', 'latD'].map((k) => cor(d, k))).toEqual(['p', 'p', 'f']);
    const o = paraDinabox(d, mats, [], { codigo: 'x', nome: '', cliente: null, autor: '', versao: 1, visor: '', designId: '' }).woodwork[0].parts;
    const fitas = (n: string) => { const p = o.find((x) => x.name === n) as unknown as Record<string, string | null>; return [p.edge_left, p.edge_right, p.edge_top, p.edge_bottom].filter(Boolean); };
    expect([fitas('Prateleira'), fitas('Lateral direita'), fitas('Base')]).toEqual([['Preto'], ['Freijo'], ['Freijo']]);
  });
  it('guarda a escolha e avisa quando a cor some do cadastro', () => {
    const d = proj({ aj: { prat1: { fitaMat: 'p' } } }, { fitaCaixa: 'caixa', fitaDentro: 'p' });
    expect(limpar(d)).toMatchObject({ mats: d.mats, mods: [{ aj: d.mods[0].aj }] });
    expect(limparPadroes({ mats: d.mats }).mats).toEqual(d.mats);
    const s = proj({}, { fitaCaixa: 'sumiu' });
    expect(modulo(s.mods[0], s, mats).avisos.some((a) => a.nivel === 'erro' && a.txt.includes('fita'))).toBe(true);
  });
});
