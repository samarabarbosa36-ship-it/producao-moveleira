import { BadRequestException } from '@nestjs/common';

/**
 * Relatório de estoque exportado do Speedy ("Fabricados.csv" / "Comprados.csv"):
 * REFERENCIA;PRODUTO;UNIDADE;ESTOQUE;ESTOQUE RESERVADO;ESTOQUE DISPONIVEL;PONTO DE REPOSICAO;CUSTO;LOCALIZACAO
 * Separador ';', decimal com vírgula, Windows-1252, CRLF. A mesma referência pode aparecer em mais de uma linha
 * (ex.: DOB_DIV_RETA_AMORT com 4 produtos), por isso o produto é achado pela referência + nome.
 */
export const SPEEDY_STOCK_HEADER = ['REFERENCIA', 'PRODUTO', 'UNIDADE', 'ESTOQUE', 'ESTOQUE RESERVADO', 'ESTOQUE DISPONIVEL', 'PONTO DE REPOSICAO', 'CUSTO', 'LOCALIZACAO'];

export interface SpeedyStockRow {
  line: number;
  code: string;
  name: string;
  unit: string;
  stock: number;
  reserved: number;
  reorderPoint: number | null;
  cost: number | null;
  location: string | null;
}

/** UTF-8 quando o arquivo é UTF-8 válido; senão Windows-1252 (o que o Speedy gera). */
export function decodeText(buf: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

function decimal(v: string, line: number, col: string): number {
  const s = v.trim();
  if (!s) return 0;
  const n = Number(s.replace(/\./g, s.includes(',') ? '' : '.').replace(',', '.'));
  if (!Number.isFinite(n)) throw new BadRequestException(`Linha ${line}: "${col}" não é número (${v}).`);
  return n;
}

export function parseSpeedyStock(buf: Buffer): SpeedyStockRow[] {
  const lines = decodeText(buf).split(/\r?\n/);
  const head = (lines[0] ?? '').split(';').map((h) => h.trim().toUpperCase());
  if (SPEEDY_STOCK_HEADER.some((h, i) => head[i] !== h)) {
    throw new BadRequestException(`Arquivo não reconhecido. A primeira linha deve ser: ${SPEEDY_STOCK_HEADER.join(';')}`);
  }
  const rows: SpeedyStockRow[] = [];
  lines.slice(1).forEach((raw, i) => {
    const line = i + 2;
    if (!raw.trim()) return;
    const c = raw.split(';');
    const code = (c[0] ?? '').trim();
    if (!code) return;
    const rp = (c[6] ?? '').trim();
    const cost = (c[7] ?? '').trim();
    rows.push({
      line, code, name: (c[1] ?? '').trim() || code, unit: (c[2] ?? '').trim() || 'un',
      stock: decimal(c[3] ?? '', line, 'ESTOQUE'), reserved: decimal(c[4] ?? '', line, 'ESTOQUE RESERVADO'),
      reorderPoint: rp ? decimal(rp, line, 'PONTO DE REPOSICAO') : null,
      cost: cost ? decimal(cost, line, 'CUSTO') : null,
      location: (c[8] ?? '').trim() || null,
    });
  });
  return rows;
}

/** Para comparar nomes: sem acento, maiúsculo, espaços únicos. Caracteres perdidos na conversão (�) viram curinga. */
export function normName(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
}

export function sameName(a: string, b: string): boolean {
  const x = normName(a);
  const y = normName(b);
  if (x === y) return true;
  if (!x.includes('�') && !y.includes('�')) return false;
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i] && x[i] !== '�' && y[i] !== '�') return false;
  return true;
}

/** Grupo sugerido pela referência (o usuário pode trocar). Ordem importa: o primeiro que bate vale. */
const GROUPS: [RegExp, string][] = [
  [/^CH\d/, 'Chapas'],
  [/^FT\d/, 'Fitas de borda'],
  [/^CORR/, 'Corrediças'],
  [/^(DOB|CALC$|CARP_PIVO|KIT_PIVO)/, 'Dobradiças'],
  [/^(PERF_LED|LED|LD_|LUM|FITLED|FER$)/, 'Iluminação'],
  [/^(PAR|PREG|BUCHA|CAV\d|REBPOP|PINFIX|CONINV|DISF|VBDUPLO)/, 'Parafusos e fixação'],
  [/^(PUX|PX_|PON|PERF|PER_|POPERF|CORRER_PUX|POALUM)/, 'Puxadores e perfis'],
  [/^(PIST|ART|KIT_ESCAM|SUPTAMRET|GIROFIX)/, 'Pistões e articuladores'],
  [/^(FEC|FERAUT|TRAGAV|TAR)/, 'Fechaduras e travas'],
  [/^(SUP|CANT|CIOBA|SAPATA|ROD(IZIO|POR)|PE_|CAB|GANPIT|PLACFIX|GRA|GUIUNIV|KIT)/, 'Suportes e acessórios'],
  [/^(SIL|COL|ADESICON|TAPFUR)/, 'Silicones, colas e tapa-furo'],
  [/^(EMBAL|FIT(CRE|ADES)|ETIQUETA|EST$|LIXA|WD40|WHILUB|BRIMOV|TINSP|LIQCOLAD|FELPRO)/, 'Consumo da fábrica'],
  [/^(ESPELHO|VIDR|PRAT_VIDRO)/, 'Vidros e espelhos'],
];

export function suggestCategory(code: string, kind: 'FABRICADO' | 'COMPRADO'): string {
  const c = code.toUpperCase().trim();
  for (const [re, g] of GROUPS) if (re.test(c)) return g;
  return kind === 'FABRICADO' ? 'Itens de produção' : 'Outros';
}
