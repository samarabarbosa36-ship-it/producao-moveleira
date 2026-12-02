import { FIELDS, FieldKey, ResolvedMapping } from './fields';

export type IssueLevel = 'error' | 'warning';
export interface Issue {
  field?: FieldKey;
  level: IssueLevel;
  code: string;
  message: string;
}

export interface NormalizedPiece {
  externalId: string | null;
  name: string | null;
  lengthMm: string | null; // decimal como texto, para não perder precisão
  widthMm: string | null;
  thicknessMm: string | null;
  material: string | null;
  quantity: number | null;
  lotCode: string | null;
  furnitureNumber: string | null;
  moduleCode: string | null;
  pieceCode: string | null;
  rotation90: boolean | null;
  rotationFlag: boolean | null;
  furnitureName: string | null;
  environment: string | null;
  client: string | null;
  notes: string | null;
  drillingB: string | null;
  machining: unknown | null;
  edgeTop: string | null;
  edgeLeft: string | null;
  edgeRight: string | null;
  edgeBottom: string | null;
  groupCode: string | null;
  qrcode: string | null;
  manufacturer: string | null;
  productLine: string | null;
}

export interface RowInput {
  rowNumber: number;
  original: Record<string, string>;
  overrides: Partial<Record<FieldKey, string>>;
  excluded: boolean;
}

export interface ValidatedRow {
  rowNumber: number;
  excluded: boolean;
  values: NormalizedPiece;
  issues: Issue[];
}

export interface ValidationContext {
  /** Nomes de material conhecidos (nome do cadastro ou apelido), em minúsculas. */
  knownMaterials: Map<string, { id: string; thicknessMm: string }>;
  /** IDs originais de peças que já estão em lotes ativos: externalId -> código do lote. */
  existingExternalIds: Map<string, string>;
}

export function materialKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Converte texto em número decimal (como texto).
 * Aceita "670.000", "670,5" e "1.234,5". Retorna null se não for número.
 */
export function parseDecimal(raw: string): string | null {
  let s = raw.trim();
  if (s === '') return null;
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  // Normaliza sem passar por float: remove zeros à esquerda e à direita.
  const neg = s.startsWith('-');
  let [int, frac = ''] = (neg ? s.slice(1) : s).split('.');
  int = int.replace(/^0+(?=\d)/, '');
  frac = frac.replace(/0+$/, '');
  return (neg ? '-' : '') + int + (frac ? '.' + frac : '');
}

export function parseBool(raw: string): boolean | null | undefined {
  const s = raw.trim().toLowerCase();
  if (s === '') return null;
  if (['1', '90', 'true', 'sim', 's', 'yes'].includes(s)) return true;
  if (['0', 'false', 'nao', 'não', 'n', 'no'].includes(s)) return false;
  return undefined; // valor não reconhecido
}

function cleanText(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const s = raw.trim();
  return s === '' ? null : s;
}

/** Valor bruto de um campo: correção do usuário, senão a coluna mapeada. */
function rawValue(row: RowInput, mapping: ResolvedMapping, key: FieldKey): string | undefined {
  if (row.overrides[key] !== undefined) return row.overrides[key];
  const col = mapping[key];
  return col ? row.original[col] : undefined;
}

export function normalizeRow(row: RowInput, mapping: ResolvedMapping): { values: NormalizedPiece; issues: Issue[] } {
  const issues: Issue[] = [];
  const values: Record<string, unknown> = {};

  for (const f of FIELDS) {
    const raw = rawValue(row, mapping, f.key);
    const text = cleanText(raw);
    if (text === null) {
      values[f.key] = null;
      if (f.required) {
        issues.push({ field: f.key, level: 'error', code: 'obrigatorio', message: `${f.label} não informado.` });
      }
      continue;
    }
    switch (f.type) {
      case 'number': {
        const n = parseDecimal(text);
        values[f.key] = n;
        if (n === null) {
          issues.push({ field: f.key, level: 'error', code: 'numero_invalido', message: `${f.label}: "${text}" não é um número.` });
        } else if (Number(n) <= 0) {
          issues.push({ field: f.key, level: 'error', code: 'dimensao_invalida', message: `${f.label} deve ser maior que zero (veio ${text}).` });
        }
        break;
      }
      case 'int': {
        const n = parseDecimal(text);
        if (n === null || !/^\d+$/.test(n) || Number(n) <= 0) {
          values[f.key] = null;
          issues.push({ field: f.key, level: 'error', code: 'inteiro_invalido', message: `${f.label}: "${text}" não é um número inteiro positivo.` });
        } else values[f.key] = Number(n);
        break;
      }
      case 'bool': {
        const b = parseBool(text);
        values[f.key] = b ?? null;
        if (b === undefined) {
          issues.push({ field: f.key, level: 'warning', code: 'valor_desconhecido', message: `${f.label}: valor "${text}" não reconhecido.` });
        }
        break;
      }
      case 'json': {
        try {
          values[f.key] = JSON.parse(text);
        } catch {
          values[f.key] = null;
          issues.push({ field: f.key, level: 'error', code: 'json_invalido', message: `${f.label} não pôde ser lida (JSON inválido).` });
        }
        break;
      }
      default:
        values[f.key] = text;
    }
  }

  // Fita de borda com espessura mas sem cor (ex.: "0.45 ").
  const semCor: string[] = [];
  for (const [key, lado] of [['edgeTop', 'superior'], ['edgeLeft', 'esquerda'], ['edgeRight', 'direita'], ['edgeBottom', 'inferior']] as const) {
    const raw = rawValue(row, mapping, key);
    if (raw && raw.trim() !== '' && /^\s*[\d.,]+\s*$/.test(raw)) semCor.push(`${lado} (${raw.trim()})`);
  }
  if (semCor.length) {
    issues.push({ field: 'edgeTop', level: 'warning', code: 'fita_sem_cor', message: `Fita sem cor informada: ${semCor.join(', ')}.` });
  }

  return { values: values as unknown as NormalizedPiece, issues };
}

/** Valida todas as linhas, incluindo verificações entre linhas e contra o banco. */
export function validateRows(rows: RowInput[], mapping: ResolvedMapping, ctx: ValidationContext): ValidatedRow[] {
  const out: ValidatedRow[] = rows.map((r) => {
    const { values, issues } = normalizeRow(r, mapping);
    return { rowNumber: r.rowNumber, excluded: r.excluded, values, issues };
  });
  const active = out.filter((r) => !r.excluded);

  // Linhas duplicadas: mesmo ID original no arquivo.
  const byId = new Map<string, number[]>();
  for (const r of active) {
    if (!r.values.externalId) continue;
    const list = byId.get(r.values.externalId) ?? [];
    list.push(r.rowNumber);
    byId.set(r.values.externalId, list);
  }
  for (const r of active) {
    const id = r.values.externalId;
    if (!id) continue;
    const same = byId.get(id)!;
    if (same.length > 1) {
      r.issues.push({
        field: 'externalId', level: 'error', code: 'duplicada',
        message: `ID ${id} repetido nas linhas ${same.join(', ')}.`,
      });
    }
    const lot = ctx.existingExternalIds.get(id);
    if (lot !== undefined) {
      r.issues.push({
        field: 'externalId', level: 'error', code: 'ja_importada',
        message: `Peça ${id} já foi importada no lote ${lot}.`,
      });
    }
  }

  // Mais de um lote no mesmo arquivo.
  const lots = new Set(active.map((r) => r.values.lotCode).filter(Boolean));
  if (lots.size > 1) {
    for (const r of active) {
      r.issues.push({
        field: 'lotCode', level: 'error', code: 'varios_lotes',
        message: `O arquivo tem mais de um lote (${[...lots].join(', ')}). Importe um lote por arquivo ou corrija.`,
      });
    }
  }

  for (const r of active) {
    const v = r.values;
    if (v.material) {
      const known = ctx.knownMaterials.get(materialKey(v.material));
      if (!known) {
        r.issues.push({
          field: 'material', level: 'error', code: 'material_nao_cadastrado',
          message: `Material "${v.material}" não cadastrado.`,
        });
      } else if (v.thicknessMm && Number(known.thicknessMm) !== Number(v.thicknessMm)) {
        r.issues.push({
          field: 'thicknessMm', level: 'error', code: 'espessura_divergente',
          message: `Espessura ${v.thicknessMm} mm diferente da cadastrada no material (${Number(known.thicknessMm)} mm).`,
        });
      }
      // O nome do material do Speedy traz a espessura (ex.: "Poente 15mm").
      const m = /(\d+(?:[.,]\d+)?)\s*mm\b/i.exec(v.material);
      if (m && v.thicknessMm && Number(m[1].replace(',', '.')) !== Number(v.thicknessMm)) {
        r.issues.push({
          field: 'thicknessMm', level: 'warning', code: 'espessura_nome_material',
          message: `Espessura ${v.thicknessMm} mm diferente da indicada no nome do material (${m[1]} mm).`,
        });
      }
    }
  }
  return out;
}

export function summarize(rows: ValidatedRow[]) {
  const active = rows.filter((r) => !r.excluded);
  const errorRows = active.filter((r) => r.issues.some((i) => i.level === 'error')).length;
  const warningRows = active.filter((r) => r.issues.some((i) => i.level === 'warning')).length;
  const byCode: Record<string, number> = {};
  for (const r of active) for (const i of r.issues) byCode[i.code] = (byCode[i.code] ?? 0) + 1;
  const unknownMaterials = [
    ...new Set(
      active
        .filter((r) => r.issues.some((i) => i.code === 'material_nao_cadastrado'))
        .map((r) => r.values.material!),
    ),
  ].sort();
  const lotCodes = [...new Set(active.map((r) => r.values.lotCode).filter(Boolean))] as string[];
  const clients = [...new Set(active.map((r) => r.values.client).filter(Boolean))] as string[];
  return {
    totalRows: rows.length,
    activeRows: active.length,
    excludedRows: rows.length - active.length,
    errorRows,
    warningRows,
    issuesByCode: byCode,
    unknownMaterials,
    lotCodes,
    clients,
    canConfirm: active.length > 0 && errorRows === 0,
  };
}
