import { readFileSync } from 'fs';
import { join } from 'path';
import { readCsv } from '../import/csv-reader';
import { checkLayout, optimize, OptItem, OptSheet } from './optimizer';

// Valores informados pela fábrica: chapa 2750 × 1840, fresa 7 mm, refilo 10 mm.
const SHEET: OptSheet = { length: 2750, width: 1840, margin: 10, kerf: 7 };

const item = (key: string, length: number, width: number, rotation: OptItem['rotation'] = 'free'): OptItem => ({ key, length, width, rotation });

describe('Otimizador de corte', () => {
  it('coloca uma peça no canto da área útil, respeitando o refilo', () => {
    const r = optimize([item('a', 500, 300, 'none')], SHEET);
    expect(r.sheets).toHaveLength(1);
    expect(r.sheets[0].placements[0]).toMatchObject({ key: 'a', x: 10, y: 10, length: 500, width: 300, rotated: false });
  });

  it('uma peça do tamanho exato da área útil cabe; 1 mm a mais não cabe', () => {
    expect(optimize([item('a', 2730, 1820)], SHEET).sheets).toHaveLength(1);
    const r = optimize([item('b', 2731, 1820, 'none')], SHEET);
    expect(r.sheets).toHaveLength(0);
    expect(r.unplaced[0].key).toBe('b');
  });

  it('deixa exatamente a fresa entre duas peças que dividem a chapa', () => {
    // Duas peças de (2730 - 7) / 2 = 1361,5 no comprimento ocupam a área útil inteira com uma fresa no meio.
    const r = optimize([item('a', 1361.5, 1820, 'none'), item('b', 1361.5, 1820, 'none')], SHEET);
    expect(r.sheets).toHaveLength(1);
    expect(checkLayout(r.sheets[0].placements, SHEET)).toEqual([]);
    const xs = r.sheets[0].placements.map((p) => p.x).sort((a, b) => a - b);
    expect(xs).toEqual([10, 10 + 1361.5 + 7]);
  });

  it('respeita o veio: "none" nunca gira e "forced" sempre gira', () => {
    const a = optimize([item('a', 1800, 400, 'none')], SHEET).sheets[0].placements[0];
    expect(a.rotated).toBe(false);
    const b = optimize([item('b', 1800, 400, 'forced')], SHEET).sheets[0].placements[0];
    expect(b).toMatchObject({ rotated: true, length: 400, width: 1800 });
    // Peça de 2000 de comprimento com veio na largura não cabe (largura útil 1820).
    expect(optimize([item('c', 2000, 400, 'forced')], SHEET).unplaced).toHaveLength(1);
  });

  it('gira quando é a única forma de caber e a rotação é livre', () => {
    const r = optimize([item('a', 1000, 2700)], SHEET);
    expect(r.sheets[0].placements[0].rotated).toBe(true);
  });

  it('abre chapas novas quando necessário e nunca sobrepõe', () => {
    const items = Array.from({ length: 40 }, (_, i) => item(`p${i}`, 900, 600));
    const r = optimize(items, SHEET);
    const total = r.sheets.reduce((s, sh) => s + sh.placements.length, 0);
    expect(total).toBe(40);
    // Área útil comporta 3 × 3 = 9 peças de 900 × 600 com fresa: (900+7)*3 = 2721 <= 2737; (600+7)*3 = 1821 <= 1827.
    expect(r.sheets).toHaveLength(5);
    for (const sh of r.sheets) expect(checkLayout(sh.placements, SHEET)).toEqual([]);
  });

  it('lista sobras aproveitáveis acima do mínimo sem sobrepor peças', () => {
    const r = optimize([item('a', 1000, 1820, 'none')], SHEET, { minOffcutLength: 500, minOffcutWidth: 500 });
    const off = r.sheets[0].offcuts;
    expect(off).toHaveLength(1);
    // Sobra: do fim da peça + fresa até o refilo.
    expect(off[0]).toMatchObject({ x: 1017, y: 10, length: 2740 - 1017, width: 1820 });
    expect(checkLayout([...r.sheets[0].placements, ...off], SHEET)).toEqual([]);
  });

  it('não lista sobra menor que o mínimo', () => {
    const r = optimize([item('a', 2730, 1500, 'none')], SHEET, { minOffcutLength: 500, minOffcutWidth: 500 });
    expect(r.sheets[0].offcuts).toEqual([]);
  });

  it('processa um lote real (lote 43) sem sobreposições e com bom aproveitamento', () => {
    const csv = readCsv(readFileSync(join(__dirname, '../../test/fixtures/lote43.csv')));
    const byMaterial = new Map<string, OptItem[]>();
    for (const row of csv.rows) {
      const m = row.values['Material'];
      if (/retalho/i.test(m)) continue;
      const list = byMaterial.get(m) ?? [];
      list.push(item(String(row.rowNumber), Number(row.values['Comprimento']), Number(row.values['Largura'])));
      byMaterial.set(m, list);
    }
    const started = Date.now();
    for (const items of byMaterial.values()) {
      const r = optimize(items, SHEET);
      expect(r.unplaced).toEqual([]);
      expect(r.sheets.reduce((s, sh) => s + sh.placements.length, 0)).toBe(items.length);
      for (const sh of r.sheets) expect(checkLayout(sh.placements, SHEET)).toEqual([]);
      // Limite inferior: área total das peças / área útil. O resultado não pode usar mais que o dobro disso + 1.
      const area = items.reduce((s, i) => s + i.length * i.width, 0);
      expect(r.sheets.length).toBeLessThanOrEqual(Math.ceil((2 * area) / (2730 * 1820)) + 1);
    }
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});

describe('retalho do estoque (fillOne)', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { fillOne } = require('./cut-plans.service');
  it('coloca no retalho só as peças que cabem, respeitando refilo e fresa', () => {
    const sheet = { length: 800, width: 600, margin: 10, kerf: 6 };
    const items = [
      { key: 'a', length: 700, width: 300, rotation: 'none' as const },
      { key: 'b', length: 700, width: 270, rotation: 'none' as const },
      { key: 'c', length: 900, width: 100, rotation: 'free' as const },
      { key: 'd', length: 500, width: 700, rotation: 'none' as const },
    ];
    const r = fillOne(items, sheet, {});
    expect(r.placements.map((p: any) => p.key).sort()).toEqual(['a', 'b']);
    expect(checkLayout(r.placements, sheet)).toEqual([]);
    expect(fillOne([items[2]], sheet, {})).toBeNull();
  });
});

describe('Formato real que não encosta nos cantos (erro "reading bin" na fábrica)', () => {
  const S: OptSheet = { length: 2750, width: 1840, margin: 10, kerf: 6 };
  // Peça em cruz: nenhum retângulo encosta ao mesmo tempo na esquerda e em cima/embaixo.
  const cross = (key: string, L: number, W: number): OptItem => ({
    key, length: L, width: W, rotation: 'none',
    parts: [
      { x: 0, y: W / 3, length: L, width: W / 3 },
      { x: L / 3, y: 0, length: L / 3, width: W },
    ],
  });
  it('não quebra e posiciona a peça (cabendo justo na chapa)', () => {
    const r = optimize([cross('c1', 2730, 1820), cross('c2', 900, 600), cross('c3', 900, 600)], S);
    expect(r.unplaced).toEqual([]);
    const keys = r.sheets.flatMap((s) => s.placements.map((p) => p.key)).sort();
    expect(keys).toEqual(['c1', 'c2', 'c3']);
  });
  it('estratégia de sobras e alternativas também', () => {
    for (const strategy of ['min', 'offcuts', 'strips'] as const) {
      const r = optimize([cross('c1', 2730, 1820), cross('c2', 1200, 900)], S, { strategy, alternative: 2 });
      expect(r.sheets.flatMap((s) => s.placements.map((p) => p.key)).sort()).toEqual(['c1', 'c2']);
    }
  });
});
