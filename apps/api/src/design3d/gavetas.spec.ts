import { limpar, novoModulo, pecasDe, type Peca3D, VAZIO } from './engine';

/** Gavetas mudadas uma por uma: gavs[0] é a de baixo. */
const frentes = (ps: Peca3D[]) => ps.filter((p) => p.grupo === 'frente').sort((a, b) => a.box[1] - b.box[1]);
const laterais = (ps: Peca3D[]) => ps.filter((p) => /^Gaveta - Lateral direita/.test(p.nome)).sort((a, b) => a.box[1] - b.box[1]);
const m = (gavs?: object[]) => novoModulo('gavetas', 1, { l: 600, gavetas: 3, ...(gavs ? { gavs } : {}) });
const gera = (gavs?: object[]) => pecasDe(m(gavs), 15, 15);

describe('Projeto 3D: cada gaveta separada', () => {
  it('sem mudar nada, as peças são as de antes', () => {
    expect(gera([{}, {}, {}]).pecas).toEqual(gera().pecas);
  });
  it('recuo só na de cima baixa a lateral dela, sem mexer nas frentes nem nas outras', () => {
    const a = gera(), b = gera([{}, {}, { menor: 100 }]);
    expect(frentes(b.pecas).map((p) => p.box)).toEqual(frentes(a.pecas).map((p) => p.box));
    const la = laterais(a.pecas), lb = laterais(b.pecas);
    expect(lb.slice(0, 2).map((p) => p.box)).toEqual(la.slice(0, 2).map((p) => p.box));
    expect(lb[2].box[4]).toBeCloseTo(frentes(b.pecas)[2].box[4] - 100);
    expect(lb[2].box[1]).toBeCloseTo(la[2].box[1]); // desce o topo, não o fundo
  });
  it('altura escolhida em uma: as outras dividem o que sobra e o total não muda', () => {
    const a = frentes(gera().pecas), b = frentes(gera([{ a: 300 }]).pecas), topo = (l: Peca3D[]) => l[2].box[1] + l[2].box[4];
    expect(b[0].box[4]).toBe(300);
    expect(b[1].box[4]).toBeCloseTo(b[2].box[4]);
    expect(topo(b)).toBeCloseTo(topo(a));
  });
  it('altura que não fecha é erro, não peça errada', () => {
    const r = gera([{ a: 300 }, { a: 300 }, { a: 300 }]);
    expect(r.avisos.some((x) => x.nivel === 'erro')).toBe(true);
  });
  it('guarda só o que é medida', () => {
    const d = limpar({ ...VAZIO, mods: [m([{ a: 200, x: 1 }, { menor: 'oi' }, null as never])] });
    expect(d.mods[0].gavs?.[0]).toEqual({ a: 200 });
    expect(JSON.stringify(d.mods[0].gavs)).not.toMatch(/oi|"x"/);
  });
});
