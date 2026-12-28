import { limpar, SALA0 } from './engine';
import { andar, type Bloco3D, embaixoDe, empurrar, furar, girar90, grossura, ladoDe, limparAcab, limparBlocos, medir, metros2, retangulo, tintasNasParedes } from './formas';

const R = (l: number, p: number, q: Partial<Bloco3D> = {}): Bloco3D => ({ id: 'a', nome: 'Pedra', pts: [{ x: 0, y: 0 }, { x: l, y: 0 }, { x: l, y: p }, { x: 0, y: p }], y: 820, alt: 1, ...q });

describe('formas livres (pedras)', () => {
  it('face fina ganha espessura para cima ou para baixo, e volta a empurrar somando', () => {
    const b = R(1200, 600), s = empurrar(b, { t: 'topo' }, 20)!;
    expect(s).toMatchObject({ y: 820, alt: 20 });
    expect(empurrar(s, { t: 'topo' }, 15)).toMatchObject({ y: 820, alt: 35 });
    expect(empurrar(s, { t: 'base' }, 10)).toMatchObject({ y: 810, alt: 30 });
    expect(empurrar(b, { t: 'topo' }, -20)).toMatchObject({ y: 800, alt: 20 });
    expect(empurrar(s, { t: 'topo' }, -20)).toBeNull();
  });
  it('frontão: face em pé, fina, sai da parede com a espessura digitada', () => {
    const f = R(1200, 1, { alt: 600 }), i = ladoDe(f.pts, { x: 0, y: 1 }, { x: 300, y: 1 });
    expect(i).toBe(2);
    const b = empurrar(f, { t: 'lado', i }, 20)!;
    expect([grossura(b, { t: 'lado', i }), retangulo(b)]).toEqual([20, { l: 1200, p: 20 }]);
    expect(metros2(b)).toBeCloseTo(0.72);
    expect(retangulo(empurrar(f, { t: 'lado', i }, -20)!)).toEqual({ l: 1200, p: 20 });
  });
  it('empurrar um lado estica a pedra em L sem entortar, e não deixa virar do avesso', () => {
    const L: Bloco3D = R(0, 0, { alt: 20, pts: [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 600 }, { x: 600, y: 600 }, { x: 600, y: 1800 }, { x: 0, y: 1800 }] });
    expect(metros2(L)).toBeCloseTo(1.92);
    expect(empurrar(L, { t: 'lado', i: 1 }, 100)!.pts[1]).toEqual({ x: 2100, y: 0 });
    expect(empurrar(L, { t: 'lado', i: 1 }, -1500)).toBeNull();
    expect(retangulo(L)).toBeNull();
  });
  it('recorte da cuba: só quando está em cima de uma pedra e não encosta na beira', () => {
    const p = R(1200, 600, { alt: 20 }), c = andar(R(500, 400, { id: 'c', y: 840 }), { x: 300, y: 0, z: 100 });
    expect(embaixoDe(c, [p, c])).toBe(p);
    expect(embaixoDe(andar(c, { x: 0, y: 0, z: 100 }), [p])).toBeUndefined();
    expect(embaixoDe(andar(c, { x: 0, y: 50, z: 0 }), [p])).toBeUndefined();
    const f = furar(p, c);
    expect(metros2(f)).toBeCloseTo(0.72 - 0.2);
    expect(empurrar(f, { t: 'lado', i: 1 }, -500)).toBeNull(); // cortaria o furo no meio
    expect(andar(f, { x: 10, y: 0, z: 0 }).furos![0][0]).toEqual({ x: 310, y: 100 });
  });
  it('medidas do painel e giro', () => {
    expect(retangulo(medir(R(1200, 600), 'l', 1500)!)).toEqual({ l: 1500, p: 600 });
    expect(medir(R(1200, 600), 'p', 650)!.pts[0]).toEqual({ x: 0, y: 0 });
    expect(girar90(R(1200, 600)).pts[0]).toEqual({ x: 900, y: -300 });
  });
  it('guarda só o que é forma de verdade; tira o tampo antigo', () => {
    const b = limparBlocos([{ id: 'x', pts: [{ x: 0, y: 0 }] }, { ...R(100, 100), pts: [...R(100, 100).pts].reverse(), cor: 'p1', lixo: 1 }, R(10, 10)]);
    expect(b.map((x) => x.id)).toEqual(['a', 'ax']);
    expect(b[0]).toEqual({ id: 'a', nome: 'Pedra', pts: expect.any(Array), y: 820, alt: 1, cor: 'p1' });
    const d = limpar({ sala: SALA0, tampo: '#d9d6d0', piso: 'p', tintas: { 0: 't', x: 'u', 1: 5 }, blocos: [R(10, 10)] });
    expect(d).toMatchObject({ piso: 'p', tintas: { 0: 't' } });
    expect(d).not.toHaveProperty('tampo');
    expect(limparAcab({ nome: ' Granito ', tipo: 'tinta', desenho: 'marmore', cor: 'red', w: 1 })).toEqual({ nome: 'Granito', tipo: 'tinta', cor: '#d9d6d0', desenho: 'liso', w: 50, h: 1000, brilho: 'acetinado' });
  });
  it('a tinta acompanha a parede quando o ambiente muda ou vira', () => {
    const s = { ...SALA0, pts: [{ x: 0, y: 3000 }, { x: 0, y: 0 }, { x: 4000, y: 0 }] };
    expect(tintasNasParedes(s, { ...s, pts: [...s.pts].reverse() }, { 1: 'azul' })).toEqual({ 0: 'azul' });
    expect(tintasNasParedes(s, { ...s, pts: [{ x: 0, y: 3500 }, { x: 0, y: 0 }, { x: 4600, y: 0 }] }, { 0: 'a', 1: 'b' })).toEqual({ 0: 'a', 1: 'b' });
  });
});
