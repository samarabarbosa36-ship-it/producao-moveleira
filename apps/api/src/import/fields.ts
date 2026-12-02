/**
 * Campos do sistema que podem receber colunas do CSV.
 * Os nomes de coluna padrão vêm dos CSVs reais exportados pelo Speedy Factory
 * (lotes 28, 43, 71 e 76 enviados em 02/12/2026).
 */
export type FieldType = 'text' | 'number' | 'int' | 'bool' | 'json';

export interface FieldDef {
  key: FieldKey;
  label: string;
  type: FieldType;
  required: boolean;
}

export const FIELDS = [
  { key: 'externalId', label: 'ID original da peça', type: 'text', required: true },
  { key: 'name', label: 'Nome da peça', type: 'text', required: true },
  { key: 'lengthMm', label: 'Comprimento (mm)', type: 'number', required: true },
  { key: 'widthMm', label: 'Largura (mm)', type: 'number', required: true },
  { key: 'thicknessMm', label: 'Espessura (mm)', type: 'number', required: true },
  { key: 'material', label: 'Material', type: 'text', required: true },
  { key: 'quantity', label: 'Quantidade', type: 'int', required: true },
  { key: 'lotCode', label: 'Lote', type: 'text', required: true },
  { key: 'furnitureNumber', label: 'Número do móvel', type: 'text', required: false },
  { key: 'moduleCode', label: 'ID do módulo', type: 'text', required: false },
  { key: 'pieceCode', label: 'ID da peça no módulo', type: 'text', required: false },
  { key: 'rotation90', label: 'Rotação permitida (0,90)', type: 'bool', required: false },
  { key: 'rotationFlag', label: 'Rotação permitida (0,1)', type: 'bool', required: false },
  { key: 'furnitureName', label: 'Nome do móvel', type: 'text', required: false },
  { key: 'environment', label: 'Ambiente', type: 'text', required: false },
  { key: 'client', label: 'Cliente', type: 'text', required: false },
  { key: 'notes', label: 'Observação', type: 'text', required: false },
  { key: 'drillingB', label: 'Furação B', type: 'text', required: false },
  { key: 'machining', label: 'Usinagem (JSON)', type: 'json', required: false },
  { key: 'edgeTop', label: 'Fita superior', type: 'text', required: false },
  { key: 'edgeLeft', label: 'Fita esquerda', type: 'text', required: false },
  { key: 'edgeRight', label: 'Fita direita', type: 'text', required: false },
  { key: 'edgeBottom', label: 'Fita inferior', type: 'text', required: false },
  { key: 'groupCode', label: 'ID grupo projeto', type: 'text', required: false },
  { key: 'qrcode', label: 'QR Code', type: 'text', required: false },
  { key: 'manufacturer', label: 'Fabricante', type: 'text', required: false },
  { key: 'productLine', label: 'Linha', type: 'text', required: false },
] as const satisfies readonly { key: string; label: string; type: FieldType; required: boolean }[];

export type FieldKey = (typeof FIELDS)[number]['key'];

/** Modelo padrão: para cada campo, os nomes de coluna aceitos (o primeiro encontrado vale). */
export const SPEEDY_DEFAULT_MAPPING: Record<FieldKey, string[]> = {
  externalId: ['Nome do Ficheiro'],
  name: ['Nome da Peca'],
  lengthMm: ['Comprimento'],
  widthMm: ['Largura'],
  thicknessMm: ['Espessura'],
  material: ['Material'],
  quantity: ['Quantidade'],
  lotCode: ['Lote'],
  furnitureNumber: ['Numero do Movel'],
  moduleCode: ['ID Modulo'],
  pieceCode: ['IdPeca'],
  rotation90: ['Rotacao Permitida (0,90)'],
  rotationFlag: ['Rotacao Permitida (0,1)'],
  furnitureName: ['Nome do Movel'],
  environment: ['Ambiente'],
  client: ['Nome Cliente', 'Nome Obra'],
  notes: ['Observacao'],
  drillingB: ['Furacao B'],
  machining: ['Usinagem'],
  edgeTop: ['Top'],
  edgeLeft: ['Left'],
  edgeRight: ['Right'],
  edgeBottom: ['Bottom'],
  groupCode: ['ID grupo projeto'],
  qrcode: ['QRCODE'],
  manufacturer: ['Fabricante'],
  productLine: ['Linha'],
};

export type ResolvedMapping = Partial<Record<FieldKey, string | null>>;

/** Para cada campo, escolhe a primeira coluna candidata que existe no arquivo. */
export function resolveMapping(
  candidates: Partial<Record<FieldKey, string[]>>,
  headers: string[],
): ResolvedMapping {
  const set = new Set(headers);
  const out: ResolvedMapping = {};
  for (const f of FIELDS) {
    const found = (candidates[f.key] ?? []).find((c) => set.has(c));
    out[f.key] = found ?? null;
  }
  return out;
}
