import { readFileSync } from 'fs';
import { join } from 'path';
import { readCsv, detectEncoding, detectDelimiter } from './csv-reader';
import { resolveMapping, SPEEDY_DEFAULT_MAPPING } from './fields';
import { validateRows, summarize, parseDecimal, materialKey, ValidationContext, RowInput } from './validate';
import * as iconv from 'iconv-lite';

const fixture = (n: string) => readFileSync(join(__dirname, '../../test/fixtures', n));

function ctxWithAll(rows: { values: Record<string, string> }[]): ValidationContext {
  const known = new Map<string, { id: string; thicknessMm: string }>();
  for (const r of rows) {
    known.set(materialKey(r.values['Material']), { id: 'x', thicknessMm: r.values['Espessura'] });
  }
  return { knownMaterials: known, existingExternalIds: new Map() };
}
const toInput = (rows: { rowNumber: number; values: Record<string, string> }[]): RowInput[] =>
  rows.map((r) => ({ rowNumber: r.rowNumber, original: r.values, overrides: {}, excluded: false }));

describe('leitura dos CSVs reais do Speedy', () => {
  const casos: [string, number, string][] = [
    ['lote71.csv', 27, '71'],
    ['lote76.csv', 315, '76'],
    ['lote43.csv', 660, '43'],
    ['lote28.csv', 454, '28'],
  ];
  it.each(casos)('%s: lê %i peças do lote %s sem perder colunas', (file, count, lot) => {
    const csv = readCsv(fixture(file));
    expect(csv.delimiter).toBe(';');
    expect(csv.encoding).toBe('utf-8');
    expect(csv.rows).toHaveLength(count);
    // Todas as colunas originais são preservadas em cada linha.
    for (const r of csv.rows) expect(Object.keys(r.values)).toEqual(csv.headers);

    const mapping = resolveMapping(SPEEDY_DEFAULT_MAPPING, csv.headers);
    const validated = validateRows(toInput(csv.rows), mapping, ctxWithAll(csv.rows));
    const s = summarize(validated);
    expect(s.lotCodes).toEqual([lot]);
    expect(s.errorRows).toBe(0);
    expect(s.canConfirm).toBe(true);
    // Usinagem chega como objeto com as faces A..F.
    expect(Object.keys(validated[0].values.machining as object)).toEqual(
      expect.arrayContaining(['A', 'B', 'C', 'D', 'E', 'F']),
    );
  });

  it('lote 76 usa "Nome Obra" como coluna de cliente', () => {
    const csv = readCsv(fixture('lote76.csv'));
    const mapping = resolveMapping(SPEEDY_DEFAULT_MAPPING, csv.headers);
    expect(mapping.client).toBe('Nome Obra');
  });

  it('lote 28 não tem Fabricante, Linha nem IdPeca', () => {
    const csv = readCsv(fixture('lote28.csv'));
    const mapping = resolveMapping(SPEEDY_DEFAULT_MAPPING, csv.headers);
    expect(mapping.manufacturer).toBeNull();
    expect(mapping.productLine).toBeNull();
    expect(mapping.pieceCode).toBeNull();
  });

  it('preserva medidas decimais exatas', () => {
    const csv = readCsv(fixture('lote76.csv'));
    const mapping = resolveMapping(SPEEDY_DEFAULT_MAPPING, csv.headers);
    const v = validateRows(toInput(csv.rows), mapping, ctxWithAll(csv.rows));
    const row = v.find((r) => r.values.lengthMm === '2155.4');
    expect(row).toBeDefined();
  });

  it('aponta fita de borda sem cor ("0.45 ") como aviso', () => {
    const csv = readCsv(fixture('lote76.csv'));
    const mapping = resolveMapping(SPEEDY_DEFAULT_MAPPING, csv.headers);
    const v = validateRows(toInput(csv.rows), mapping, ctxWithAll(csv.rows));
    const avisos = v.flatMap((r) => r.issues).filter((i) => i.code === 'fita_sem_cor');
    expect(avisos.length).toBeGreaterThan(0);
    expect(avisos.every((i) => i.level === 'warning')).toBe(true);
  });
});

describe('detecção de formato', () => {
  it('detecta windows-1252 e decodifica acentos', () => {
    const buf = iconv.encode('Peça;Descrição\nGaveta;Ação\n', 'windows-1252');
    expect(detectEncoding(buf)).toBe('windows-1252');
    const csv = readCsv(buf);
    expect(csv.headers).toEqual(['Peça', 'Descrição']);
    expect(csv.rows[0].values['Descrição']).toBe('Ação');
  });
  it('detecta vírgula e tabulação', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
    expect(detectDelimiter('a;b;"x;y"')).toBe(';');
  });
  it('mantém colunas extras além do cabeçalho', () => {
    const csv = readCsv(Buffer.from('a;b\n1;2;3\n'));
    expect(csv.rows[0].values).toEqual({ a: '1', b: '2', __extra_1: '3' });
  });
  it('rejeita cabeçalho com coluna repetida', () => {
    expect(() => readCsv(Buffer.from('a;a\n1;2\n'))).toThrow(/repetida/);
  });
});

describe('validação', () => {
  const header = 'Nome do Ficheiro;Nome da Peca;Comprimento;Largura;Espessura;Material;Quantidade;Lote';
  const build = (lines: string[]) => {
    const csv = readCsv(Buffer.from([header, ...lines].join('\r\n')));
    const mapping = resolveMapping(SPEEDY_DEFAULT_MAPPING, csv.headers);
    return { csv, mapping, input: toInput(csv.rows) };
  };
  const ctx = (): ValidationContext => ({
    knownMaterials: new Map([['poente 15mm', { id: 'm1', thicknessMm: '15' }]]),
    existingExternalIds: new Map([['999', '70']]),
  });
  const codes = (r: { issues: { code: string }[] }) => r.issues.map((i) => i.code);

  it('acusa peça sem dimensões, número inválido e material não cadastrado', () => {
    const { input, mapping } = build([
      '1;Lateral;;400;15;Poente 15mm;1;71',
      '2;Lateral;abc;400;15;Poente 15mm;1;71',
      '3;Lateral;700;400;15;Inexistente 15mm;1;71',
      '4;Lateral;0;400;15;Poente 15mm;1;71',
    ]);
    const v = validateRows(input, mapping, ctx());
    expect(codes(v[0])).toContain('obrigatorio');
    expect(codes(v[1])).toContain('numero_invalido');
    expect(codes(v[2])).toContain('material_nao_cadastrado');
    expect(codes(v[3])).toContain('dimensao_invalida');
    expect(summarize(v).canConfirm).toBe(false);
    expect(summarize(v).unknownMaterials).toEqual(['Inexistente 15mm']);
  });

  it('acusa duplicadas no arquivo e peças já importadas', () => {
    const { input, mapping } = build([
      '1;A;700;400;15;Poente 15mm;1;71',
      '1;B;700;400;15;Poente 15mm;1;71',
      '999;C;700;400;15;Poente 15mm;1;71',
    ]);
    const v = validateRows(input, mapping, ctx());
    expect(codes(v[0])).toContain('duplicada');
    expect(codes(v[1])).toContain('duplicada');
    expect(codes(v[2])).toContain('ja_importada');
  });

  it('acusa espessura divergente do cadastro e mais de um lote', () => {
    const { input, mapping } = build(['1;A;700;400;18;Poente 15mm;1;71', '2;B;700;400;15;Poente 15mm;1;72']);
    const v = validateRows(input, mapping, ctx());
    expect(codes(v[0])).toContain('espessura_divergente');
    expect(codes(v[0])).toContain('varios_lotes');
  });

  it('correção do usuário substitui o valor sem alterar o original', () => {
    const { input, mapping } = build(['1;A;;400;15;Poente 15mm;1;71']);
    input[0].overrides = { lengthMm: '700' };
    const v = validateRows(input, mapping, ctx());
    expect(v[0].issues).toEqual([]);
    expect(v[0].values.lengthMm).toBe('700');
    expect(input[0].original['Comprimento']).toBe('');
  });

  it('linha excluída não bloqueia a importação', () => {
    const { input, mapping } = build(['1;A;700;400;15;Poente 15mm;1;71', '2;B;;400;15;Poente 15mm;1;71']);
    input[1].excluded = true;
    expect(summarize(validateRows(input, mapping, ctx())).canConfirm).toBe(true);
  });

  it('converte decimais com ponto e com vírgula sem perder precisão', () => {
    expect(parseDecimal('670.000')).toBe('670');
    expect(parseDecimal('2155.400')).toBe('2155.4');
    expect(parseDecimal('738,8')).toBe('738.8');
    expect(parseDecimal('1.234,5')).toBe('1234.5');
    expect(parseDecimal('12a')).toBeNull();
  });
});
