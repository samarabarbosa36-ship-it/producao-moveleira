import { readFileSync } from 'fs';
import { join } from 'path';
import { LACUT_HEADER, lotCsvRows, pieceNote } from './lot-csv';

const PEDIDO = JSON.parse(readFileSync(join(__dirname, '../../test/fixtures/dinabox/pedido-0717815036.json'), 'utf8'));
const SPEEDY = readFileSync(join(__dirname, '../../test/fixtures/dinabox/Lote 83_Corte.csv'), 'utf8').trim().split(/\r?\n/).map((l) => l.split(';'));

describe('Lote a partir do Dinabox = CSV de corte do Speedy (lote 83, projeto 0717815036)', () => {
  let seq = 500001;
  const ours = lotCsvRows([PEDIDO], { lotCode: '83', nextCode: () => String(seq++), preMontagem: (_p, mid) => mid !== 'T1' });
  const col = (name: string) => LACUT_HEADER.indexOf(name);

  it('mesmo cabeçalho e mesmo número de peças', () => {
    expect(SPEEDY[0]).toEqual(LACUT_HEADER);
    expect(ours).toHaveLength(SPEEDY.length - 1);
    expect(ours[0][0]).toBe('500001');
  });

  it('cada peça igual ao Speedy em todas as colunas, menos o código dele', () => {
    const qr = col('QRCODE');
    const byQr = new Map(ours.map((r) => [r[qr], r]));
    // Colunas que o Speedy preenche com dados dele: código da peça, "b"+código na Furação B, nome do móvel
    // (ele põe só numa peça de cada módulo) e o número do orçamento no Ambiente ("225-").
    const own = ['Nome do Ficheiro', 'Furacao B', 'Nome do Movel', 'Ambiente'].map(col);
    for (const s of SPEEDY.slice(1)) {
      const o = byQr.get(s[qr]);
      expect(o).toBeDefined();
      LACUT_HEADER.forEach((h, i) => {
        if (own.includes(i)) return;
        expect({ peca: s[col('IdPeca')], modulo: s[col('ID Modulo')], coluna: h, valor: o![i] }).toEqual({ peca: s[col('IdPeca')], modulo: s[col('ID Modulo')], coluna: h, valor: s[i] });
      });
      expect(o![col('Furacao B')] !== '').toBe(s[col('Furacao B')] !== '');
      expect(s[col('Ambiente')]).toBe(`225-${o![col('Ambiente')]}`);
    }
  });

  it('observação: laminação, cor da fita, furos e Pré Montagem', () => {
    expect(pieceNote({ edge_left: 'Poente', material_name: 'Branco TX', holes: { A: [{}] } }, true)).toBe('Lam. 1C (Poente) c/ furos, enc. p/ Pre Montagem');
    expect(pieceNote({ edge_left: 'X', edge_right: 'X', edge_top: 'X', edge_bottom: 'X', material_name: 'X', holes: {} }, true)).toBe('Lam. 4L, enc. p/ Pre Montagem');
    expect(pieceNote({ edge_left: 'X', edge_top: 'X', edge_bottom: 'X', material_name: 'X', holes: {} }, false)).toBe('Lam. 1C e 2L');
    expect(pieceNote({ material_name: 'X', holes: {} }, true)).toBe('Enc. p/ Pre Montagem');
  });
});
