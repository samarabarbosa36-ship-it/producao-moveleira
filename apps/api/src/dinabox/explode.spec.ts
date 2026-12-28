import { readFileSync } from 'fs';
import { join } from 'path';
import { buildLines, CatalogProduct, explodeProject, inputDescription, Rule, summarize } from './explode';

// Projeto real do Dinabox (GUARDA ROUPA, 0717815036) e o resultado que o Speedy gerou para ele (orçamento 225 do backup de 07/12).
const raw = JSON.parse(readFileSync(join(__dirname, '../../test/fixtures/dinabox/pedido-0717815036.json'), 'utf8'));

const prod = (id: string, code: string, kind: 'FABRICADO' | 'COMPRADO', operation: string | null, stock = 0, reserved = 0): CatalogProduct => ({
  id, code, name: code, kind, unit: 'un', location: null, stock, reserved, routes: operation ? [{ name: code, operation, packaging: false }] : [],
});
const products: CatalogProduct[] = [
  prod('pc', 'PC_GEN', 'FABRICADO', 'Corte'),
  prod('pm', 'PREMONT', 'FABRICADO', 'Pré Montagem'),
  prod('gv', 'GAVETA', 'FABRICADO', 'Corte'),
  prod('tr', 'TRILHO', 'FABRICADO', 'Aluminio'),
  prod('ps', 'PUX_PER_SLIM_CURVO', 'FABRICADO', 'Aluminio'),
  prod('ch', 'CH15_BRANCO TX', 'COMPRADO', 'Chapas e Fitas de borda', 0, 22),
  prod('p16', 'PAR40X16', 'COMPRADO', 'Almoxarifado', 1638),
  prod('p45', 'PAR40X45', 'COMPRADO', 'Almoxarifado', 3852),
  prod('kit', 'KIT_JOEJP8540R_DESLIZ', 'COMPRADO', 'Almoxarifado', 1, 0),
];
const rule = (sort: number, field: Rule['field'], match: Rule['match'], value: string, extra: Partial<Rule> = {}): Rule => ({
  sort, field, match, value, block: false, ...extra,
});
const rules: Rule[] = [
  rule(101, 'REFERENCIA', 'IGUAL', 'COMPRADO_GEN', { field2: 'DESCRICAO', match2: 'COMECA', value2: 'Metalon', block: true }),
  rule(112, 'REFERENCIA', 'IGUAL', 'MODULO_GEN', { newReference: 'PREMONT', newKind: 'FABRICADO' }),
  rule(116, 'REFERENCIA', 'IGUAL', 'COMPRADO_GEN', { field2: 'DESCRICAO', match2: 'COMECA', value2: 'Trilho para porta de correr', newReference: 'TRILHO', newKind: 'FABRICADO' }),
  rule(117, 'REFERENCIA', 'IGUAL', 'MODULO_GEN', { field2: 'DESCRICAO', match2: 'COMECA', value2: 'Itens Personalizados', block: true }),
  rule(129, 'DESCRICAO', 'COMECA', 'Parafuso 4.0 x 45', { newReference: 'PAR40x45', newKind: 'COMPRADO' }),
  rule(132, 'DESCRICAO', 'COMECA', 'Parafuso 4.0 x 16', { newReference: 'PAR40x16', newKind: 'COMPRADO' }),
  rule(136, 'REFERENCIA', 'IGUAL', 'PC_GEN', { field2: 'DESCRICAO', match2: 'COMECA', value2: 'Gaveta ', newReference: 'GAVETA' }),
  rule(137, 'REFERENCIA', 'IGUAL', 'PC_GEN', { field2: 'DESCRICAO', match2: 'COMECA', value2: 'Gaveteiro', newReference: 'GAVETA' }),
];

describe('Projeto do Dinabox -> itens como o Speedy', () => {
  const items = explodeProject(raw);
  const lines = buildLines(items, rules, products);
  const total = (ref: string) => lines.filter((l) => !l.blocked && l.reference.toUpperCase() === ref.toUpperCase()).reduce((a, l) => a + l.quantity, 0);

  it('monta descrição de comprado como o plugin', () => {
    expect(inputDescription('Parafuso', '4.0 x 45 mm')).toBe('Parafuso 4.0 x 45');
    expect(inputDescription('Kit Porta de Correr Joeline JP8540R', '867.5 MM')).toBe('Kit Porta de Correr Joeline JP8540R 867.5');
    expect(inputDescription('Perfil Slim Curvo- Alumínio', '2440 x 15 mm ?(PUX_PER_SLIM_CURVO)')).toBe('Perfil Slim Curvo- Alumínio');
  });

  it('pega ferragem presa na peça e itens soltos do projeto', () => {
    const raw = {
      inputs: [{ name: 'Passa Fio Redondo', dimensions: '4.6 cm', uref: 'PASS_FIO', qt: 5 }],
      woodwork: [{ ref: 'M1', name: 'Balcão', qt: 2, parts: [{ ref: 'P1', id: '9', name: 'Porta', count: 1, height: 700, width: 400, thickness: 15,
        inputs: [{ name: 'Fechadura', dimensions: '22 x 17mm', uref: 'FECH', qt: 1 }] }], inputs: [] }],
    };
    const got = explodeProject(raw).filter((i) => i.source === 'COMPRADO').map((i) => [i.reference, i.quantity, i.moduleRef, i.pieceRef]);
    expect(got).toEqual([['FECH', 2, 'M1', 'P1'], ['PASS_FIO', 5, 'PROJETO', null]]);
  });

  it('quantidades batem com o Speedy', () => {
    expect(total('CH15_Branco TX')).toBeCloseTo(15.9223, 3);
    expect(total('CH15_Poente')).toBeCloseTo(7.8173, 3);
    expect(total('CH6_Branco TX')).toBeCloseTo(5.5436, 3);
    expect(total('FT19x0.45_Branco TX')).toBeCloseTo(20.0549, 3);
    expect(total('FT19x0.45_Poente')).toBeCloseTo(61.312, 2);
    expect(total('PAR40x45')).toBe(60);
    expect(total('PAR40x16')).toBe(48);
    expect(total('KIT_JOEJP8540R_DESLIZ')).toBe(2);
    expect(total('CORR_HAF450_TEL_COMUM')).toBe(4);
    expect(total('TRILHO')).toBe(2);
    expect(total('PREMONT')).toBe(4); // 4 torres; "Itens Personalizados" fica bloqueado
    expect(total('GAVETA')).toBe(29);
    expect(total('PC_GEN')).toBe(45);
  });

  it('bloqueia Itens Personalizados e manda cada item para a etapa do roteiro', () => {
    expect(lines.filter((l) => l.blocked).map((l) => l.description)).toEqual(['Itens Personalizados']);
    const ops = summarize(lines, products);
    const names = ops.map((g) => g.operation);
    expect(names).toEqual(expect.arrayContaining(['Corte', 'Pré Montagem', 'Almoxarifado', 'Aluminio', 'Chapas e Fitas de borda', 'Conferir COMPRADO']));
    // CORR_HAF450_TEL_COMUM não está neste cadastro de teste: vai para "Conferir COMPRADO" com aviso.
    const conf = ops.find((g) => g.operation === 'Conferir COMPRADO')!;
    expect(conf.rows.find((r) => r.reference === 'CORR_HAF450_TEL_COMUM')?.warning).toBe('Referência sem cadastro');
  });

  it('Pré Montagem: uma linha por módulo, com ID e medidas (igual ao Speedy)', () => {
    const pm = summarize(lines, products).find((g) => g.operation === 'Pré Montagem')!;
    expect(pm.rows.map((r) => [r.module?.id, r.quantity, r.module?.lengthMm, r.module?.widthMm, r.module?.thicknessMm])).toEqual([
      ['M7', 1, 867.5, 514, 1950], ['M8', 1, 867.5, 514, 1950], ['M9', 1, 867.5, 514, 525], ['M10', 1, 867.5, 514, 525],
    ]);
  });

  it('marca em vermelho comprado sem saldo', () => {
    const ops = summarize(lines, products);
    const row = (op: string, ref: string) => ops.find((g) => g.operation === op)!.rows.find((r) => r.reference.toUpperCase() === ref.toUpperCase())!;
    expect(row('Chapas e Fitas de borda', 'CH15_Branco TX').missing).toBe(true); // disponível -22
    expect(row('Almoxarifado', 'PAR40x45').missing).toBe(false); // 3852 em estoque
    expect(row('Almoxarifado', 'KIT_JOEJP8540R_DESLIZ').missing).toBe(true); // precisa 2, tem 1
  });
});
