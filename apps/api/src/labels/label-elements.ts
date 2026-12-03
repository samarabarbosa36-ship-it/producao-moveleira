import { BadRequestException } from '@nestjs/common';

/**
 * Elementos de um modelo de etiqueta. Posições e tamanhos em mm a partir do canto superior esquerdo.
 * Com rotação 90/270 a caixa (x, y, w, h) continua sendo a área ocupada; o conteúdo é girado dentro dela.
 * Textos, códigos de barras e QR aceitam variáveis {{NOME}} (ver LABEL_VARIABLES).
 */
export const ELEMENT_TYPES = ['text', 'rect', 'rectFill', 'edges', 'barcode', 'qrcode', 'pieceThumb', 'sheetThumb', 'image'] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];

export interface LabelElement {
  id: string;
  type: ElementType;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: 0 | 90 | 180 | 270;
  text?: string; // text
  fontSize?: number; // pt
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  invert?: boolean; // texto branco em fundo preto
  strokeMm?: number; // rect, edges
  value?: string; // barcode, qrcode
  showValue?: boolean; // barcode: número embaixo
  src?: string; // image: data URL
}

export const LABEL_VARIABLES = {
  PECA: [
    ['CLIENTE', 'Cliente'],
    ['PROJETO_CODIGO', 'Código do projeto'],
    ['PROJETO_NOME', 'Nome do projeto'],
    ['LOTE', 'Número do lote'],
    ['MODULO', 'ID do módulo (Speedy)'],
    ['MOVEL', 'Nome do móvel'],
    ['NUM_MOVEL', 'Número do móvel'],
    ['AMBIENTE', 'Ambiente'],
    ['PECA_ID', 'Nome do ficheiro (ID da peça no Speedy)'],
    ['PECA_CODIGO', 'IdPeca (P1, P2...)'],
    ['PECA_NOME', 'Nome da peça'],
    ['COMPRIMENTO', 'Comprimento (mm)'],
    ['LARGURA', 'Largura (mm)'],
    ['ESPESSURA', 'Espessura (mm)'],
    ['MATERIAL', 'Material'],
    ['MATERIAL_CODIGO', 'Código do material'],
    ['OBS', 'Observações da peça'],
    ['FITA_SUP', 'Fita superior'],
    ['FITA_INF', 'Fita inferior'],
    ['FITA_ESQ', 'Fita esquerda'],
    ['FITA_DIR', 'Fita direita'],
    ['QRCODE', 'Campo QRCode do CSV'],
    ['CHAPA', 'Número da chapa no plano'],
    ['NUM', 'Número da peça na chapa'],
    ['INDICE', 'Chapa.peça (ex.: 3.12)'],
    ['TOTAL_CHAPAS', 'Total de chapas do plano'],
    ['COPIA', 'Cópia / quantidade (ex.: 2/4)'],
    ['PLANO_VERSAO', 'Versão do plano'],
    ['DATA', 'Data de impressão'],
  ],
  RETALHO: [
    ['CODIGO', 'Código do retalho (R-000001)'],
    ['MATERIAL', 'Material'],
    ['MATERIAL_CODIGO', 'Código do material'],
    ['ESPESSURA', 'Espessura (mm)'],
    ['COMPRIMENTO', 'Comprimento (mm)'],
    ['LARGURA', 'Largura (mm)'],
    ['LOTE', 'Lote de origem'],
    ['CHAPA', 'Chapa de origem no plano'],
    ['LOCAL', 'Local (colmeia / prateleira)'],
    ['OBS', 'Observações'],
    ['DATA', 'Data de impressão'],
  ],
} as const;

const fin = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

export function validateElements(raw: unknown, widthMm: number, heightMm: number): LabelElement[] {
  if (!Array.isArray(raw)) throw new BadRequestException('"elements" deve ser uma lista.');
  if (raw.length > 200) throw new BadRequestException('No máximo 200 elementos por etiqueta.');
  const size = JSON.stringify(raw).length;
  if (size > 1_500_000) throw new BadRequestException('Modelo muito grande (imagens pesadas). Use imagens menores.');
  return raw.map((e: any, i: number) => {
    const n = i + 1;
    if (!e || typeof e !== 'object') throw new BadRequestException(`Elemento ${n} inválido.`);
    if (!ELEMENT_TYPES.includes(e.type)) throw new BadRequestException(`Elemento ${n}: tipo "${e.type}" desconhecido.`);
    for (const k of ['x', 'y']) if (!fin(e[k], -widthMm - heightMm, widthMm + heightMm)) throw new BadRequestException(`Elemento ${n}: posição inválida.`);
    for (const k of ['w', 'h']) if (!fin(e[k], 0.1, 2 * (widthMm + heightMm))) throw new BadRequestException(`Elemento ${n}: tamanho inválido.`);
    const el: LabelElement = { id: typeof e.id === 'string' && e.id ? e.id.slice(0, 40) : `e${n}`, type: e.type, x: e.x, y: e.y, w: e.w, h: e.h };
    if (e.rotation !== undefined) {
      if (![0, 90, 180, 270].includes(e.rotation)) throw new BadRequestException(`Elemento ${n}: rotação deve ser 0, 90, 180 ou 270.`);
      el.rotation = e.rotation;
    }
    if (e.text !== undefined) {
      if (typeof e.text !== 'string' || e.text.length > 1000) throw new BadRequestException(`Elemento ${n}: texto inválido.`);
      el.text = e.text;
    }
    if (e.value !== undefined) {
      if (typeof e.value !== 'string' || e.value.length > 500) throw new BadRequestException(`Elemento ${n}: valor inválido.`);
      el.value = e.value;
    }
    if (e.fontSize !== undefined) {
      if (!fin(e.fontSize, 2, 72)) throw new BadRequestException(`Elemento ${n}: fonte entre 2 e 72 pt.`);
      el.fontSize = e.fontSize;
    }
    if (e.strokeMm !== undefined) {
      if (!fin(e.strokeMm, 0.05, 10)) throw new BadRequestException(`Elemento ${n}: espessura de linha inválida.`);
      el.strokeMm = e.strokeMm;
    }
    if (e.align !== undefined) {
      if (!['left', 'center', 'right'].includes(e.align)) throw new BadRequestException(`Elemento ${n}: alinhamento inválido.`);
      el.align = e.align;
    }
    for (const k of ['bold', 'invert', 'showValue'] as const) {
      if (e[k] !== undefined) {
        if (typeof e[k] !== 'boolean') throw new BadRequestException(`Elemento ${n}: "${k}" deve ser verdadeiro/falso.`);
        el[k] = e[k];
      }
    }
    if (e.src !== undefined) {
      if (typeof e.src !== 'string' || !/^data:image\/(png|jpeg|gif|svg\+xml|webp);base64,/.test(e.src)) {
        throw new BadRequestException(`Elemento ${n}: imagem deve ser PNG, JPG, GIF, SVG ou WEBP.`);
      }
      el.src = e.src;
    }
    return el;
  });
}

// ---------- Modelos padrão (criados na primeira vez que a tela de etiquetas é aberta) ----------

const T = (id: string, x: number, y: number, w: number, h: number, text: string, extra: Partial<LabelElement> = {}): LabelElement => ({
  id, type: 'text', x, y, w, h, text, fontSize: 7, ...extra,
});

/** Etiqueta de peça 100 × 50 mm, com os campos da etiqueta do Lacut e o layout de referência do Dinabox. */
export const DEFAULT_PECA: LabelElement[] = [
  T('fs', 4, 0.6, 70, 2.6, 'Fita sup.: {{FITA_SUP}}', { fontSize: 5 }),
  T('fe', 0.2, 4, 2.6, 42, 'Fita esq.: {{FITA_ESQ}}', { fontSize: 5, rotation: 270 }),
  T('fd', 97.2, 4, 2.6, 42, 'Fita dir.: {{FITA_DIR}}', { fontSize: 5, rotation: 90 }),
  T('fi', 4, 46.8, 70, 2.6, 'Fita inf.: {{FITA_INF}}', { fontSize: 5 }),
  { id: 'box', type: 'rect', x: 3, y: 3.5, w: 94, h: 43, strokeMm: 0.4 },
  T('cli', 3.2, 3.7, 62, 4.3, '{{CLIENTE}}', { fontSize: 9, bold: true, invert: true }),
  T('proj', 3.2, 8, 62, 3.6, '{{PROJETO_NOME}} · Lote {{LOTE}}', { fontSize: 7, bold: true, invert: true }),
  { id: 'bar', type: 'barcode', x: 66, y: 4, w: 30.5, h: 7.4, value: '{{PECA_ID}}', showValue: true },
  T('mod', 4, 12.4, 62, 3, 'Módulo: {{MODULO}}  {{MOVEL}}', { bold: true }),
  T('nome', 4, 15.4, 62, 3, 'Peça: {{PECA_CODIGO}} - {{PECA_NOME}}', { bold: true }),
  T('cod', 4, 18.4, 62, 3, 'Cód.: {{PECA_ID}}', { bold: true }),
  T('tam', 4, 21.4, 62, 3, 'Tamanho: {{COMPRIMENTO}} x {{LARGURA}} mm', { bold: true }),
  T('mat', 4, 24.4, 62, 3, 'Material: {{MATERIAL}}', { bold: true }),
  { id: 'qr', type: 'qrcode', x: 4, y: 28, w: 13, h: 13, value: '{{PECA_ID}}' },
  T('amb', 19, 28.5, 28, 3, 'Ambiente: {{AMBIENTE}}', { fontSize: 6 }),
  T('chapa', 19, 32, 28, 3, 'Chapa {{CHAPA}} de {{TOTAL_CHAPAS}}', { fontSize: 6 }),
  T('idx-l', 48, 30, 18, 2.6, 'Índice', { fontSize: 5, align: 'center' }),
  T('idx', 48, 32.6, 18, 6, '{{INDICE}}', { fontSize: 14, bold: true, align: 'center' }),
  { id: 'thumb', type: 'pieceThumb', x: 68, y: 13, w: 28, h: 28 },
  T('obs', 3.2, 42.2, 93.6, 4, 'Obs.: {{OBS}}', { fontSize: 6.5, bold: true, invert: true }),
];

/** Etiqueta de retalho 100 × 50 mm ("Sobra de material" no Lacut). */
export const DEFAULT_RETALHO: LabelElement[] = [
  { id: 'box', type: 'rect', x: 2, y: 2, w: 96, h: 46, strokeMm: 0.4 },
  T('tit', 2.2, 2.2, 95.6, 6, 'RETALHO {{CODIGO}}', { fontSize: 13, bold: true, invert: true, align: 'center' }),
  T('mat', 5, 10, 60, 4.5, '{{MATERIAL}}', { fontSize: 9, bold: true }),
  T('esp', 5, 15, 60, 3.6, 'Espessura: {{ESPESSURA}} mm', { fontSize: 7 }),
  T('med', 5, 19.5, 60, 7, '{{COMPRIMENTO}} x {{LARGURA}}', { fontSize: 17, bold: true }),
  T('orig', 5, 27.5, 60, 3.6, 'Origem: lote {{LOTE}}, chapa {{CHAPA}}', { fontSize: 7 }),
  T('loc', 5, 31.5, 60, 3.6, 'Local: {{LOCAL}}', { fontSize: 7 }),
  T('data', 5, 35.5, 60, 3.6, 'Data: {{DATA}}', { fontSize: 7 }),
  { id: 'qr', type: 'qrcode', x: 70, y: 10, w: 25, h: 25, value: '{{CODIGO}}' },
  { id: 'bar', type: 'barcode', x: 5, y: 39.5, w: 90, h: 7.5, value: '{{CODIGO}}', showValue: false },
];
