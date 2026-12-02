import * as iconv from 'iconv-lite';
import { parse } from 'csv-parse/sync';

export type SupportedEncoding = 'utf-8' | 'windows-1252';
export const DELIMITERS = [';', ',', '\t', '|'] as const;

/**
 * Detecta a codificação do arquivo.
 * - BOM UTF-8 ou bytes que formam UTF-8 válido => utf-8
 * - caso contrário => windows-1252 (padrão de exportação de programas Windows no Brasil)
 */
export function detectEncoding(buf: Buffer): SupportedEncoding {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return 'utf-8';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

export function decode(buf: Buffer, encoding: SupportedEncoding): string {
  const text = iconv.decode(buf, encoding);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Escolhe o delimitador que mais aparece na linha de cabeçalho (fora de aspas). */
export function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  let best: string = ';';
  let bestCount = -1;
  for (const d of DELIMITERS) {
    let count = 0;
    let inQuotes = false;
    for (const ch of firstLine) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (!inQuotes && ch === d) count++;
    }
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

export interface ParsedCsv {
  encoding: SupportedEncoding;
  delimiter: string;
  headers: string[];
  /** Cada linha como {coluna: valor}, com o número da linha no arquivo (cabeçalho = 1). */
  rows: { rowNumber: number; values: Record<string, string> }[];
}

export class CsvFormatError extends Error {}

export function readCsv(
  buf: Buffer,
  opts: { delimiter?: string | null; encoding?: SupportedEncoding | null } = {},
): ParsedCsv {
  const encoding = opts.encoding ?? detectEncoding(buf);
  const text = decode(buf, encoding);
  const delimiter = opts.delimiter || detectDelimiter(text);

  let records: string[][];
  try {
    records = parse(text, {
      delimiter,
      relax_column_count: true,
      // Campos entre aspas são aceitos; aspas no meio de um campo (JSON de usinagem do Speedy)
      // são mantidas como texto.
      relax_quotes: true,
      skip_empty_lines: false,
      bom: true,
    }) as string[][];
  } catch (e) {
    throw new CsvFormatError(`Não foi possível ler o CSV: ${(e as Error).message}`);
  }
  if (records.length === 0) throw new CsvFormatError('Arquivo vazio.');

  const headers = records[0].map((h) => h.trim());
  if (headers.length < 2) {
    throw new CsvFormatError(
      `Só foi encontrada 1 coluna com o delimitador "${delimiter}". Verifique o delimitador.`,
    );
  }
  const dup = headers.find((h, i) => h && headers.indexOf(h) !== i);
  if (dup) throw new CsvFormatError(`Coluna repetida no cabeçalho: "${dup}".`);

  const rows: ParsedCsv['rows'] = [];
  records.slice(1).forEach((rec, i) => {
    if (rec.every((v) => v.trim() === '')) return; // linha em branco
    const values: Record<string, string> = {};
    headers.forEach((h, idx) => {
      values[h] = rec[idx] ?? '';
    });
    // Colunas a mais que o cabeçalho são preservadas, nunca descartadas.
    rec.slice(headers.length).forEach((v, k) => {
      values[`__extra_${k + 1}`] = v;
    });
    rows.push({ rowNumber: i + 2, values });
  });
  return { encoding, delimiter, headers, rows };
}
