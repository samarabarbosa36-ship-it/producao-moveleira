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
  underline?: boolean; // texto sublinhado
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
    ['TIPO_LOTE', 'Tipo do lote: PRODUÇÃO ou AVARIA'],
    ['REPOSICAO', 'Aviso "REPOSIÇÃO lote 43" em lote de avaria (vazio no lote normal)'],
    ['LOTE_ORIGEM', 'Lote original da peça (em lote de avaria, o lote de onde ela veio)'],
    ['MODULO', 'ID do módulo (Speedy)'],
    ['MOVEL', 'Nome do móvel'],
    ['NUM_MOVEL', 'Número do móvel'],
    ['AMBIENTE', 'Ambiente'],
    ['AMBIENTE_LETRA', 'Letra do ambiente no lote (A, B, C... na ordem do CSV)'],
    ['PECA_ID', 'Nome do ficheiro (ID da peça no Speedy)'],
    ['PECA_CODIGO', 'IdPeca (P1, P2...)'],
    ['PECA_NOME', 'Nome da peça'],
    ['COMPRIMENTO', 'Comprimento (mm)'],
    ['LARGURA', 'Largura (mm)'],
    ['ESPESSURA', 'Espessura (mm)'],
    ['MATERIAL', 'Material'],
    ['MATERIAL_CODIGO', 'Código do material'],
    ['OBS', 'Observações da peça'],
    ['FITA_SUP', 'Fita de cima (lado do comprimento, com a peça deitada)'],
    ['FITA_INF', 'Fita de baixo (outro lado do comprimento)'],
    ['FITA_ESQ', 'Fita da esquerda (lado da largura)'],
    ['FITA_DIR', 'Fita da direita (outro lado da largura)'],
    ['FITA_COMP', 'Fitas do comprimento (ex.: 2 × Branco 22x0,45)'],
    ['FITA_LARG', 'Fitas da largura'],
    ['QRCODE', 'Campo QRCode do CSV (link do projeto 3D; se vazio, o código da peça)'],
    ['CHAPA', 'Número da chapa no plano'],
    ['NUM', 'Número da peça na chapa'],
    ['INDICE', 'Chapa.peça (ex.: 3.12)'],
    ['TOTAL_CHAPAS', 'Total de chapas do plano'],
    ['COPIA', 'Cópia / quantidade (ex.: 2/4)'],
    ['PLANO_VERSAO', 'Versão do plano'],
    ['FACE_CIMA', 'Face que vai para cima na máquina (A ou B)'],
    ['VIRADA', 'Aviso "VIRADA" quando a usinagem é da face B'],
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
  VOLUME: [
    ['CLIENTE', 'Cliente'],
    ['PROJETO_CODIGO', 'Código do projeto'],
    ['PROJETO_NOME', 'Nome do projeto'],
    ['VOLUME', 'Número do volume no projeto'],
    ['TOTAL_VOLUMES', 'Total de volumes do projeto'],
    ['VOLUME_CODIGO', 'Código do volume (V000001), vai no código de barras'],
    ['DESCRICAO', 'Descrição do volume'],
    ['CONTEUDO', 'Resumo do conteúdo (módulos, nº de peças, ferragens)'],
    ['MODULOS', 'Módulos no volume (M7, M8...)'],
    ['QTD_ITENS', 'Quantidade de itens no volume'],
    ['PESO', 'Peso do volume em kg (peças a 700 kg/m³, como no Speedy)'],
    ['DATA', 'Data de impressão'],
  ],
  MODULO: [
    ['CLIENTE', 'Cliente'],
    ['PROJETO_CODIGO', 'Código do projeto'],
    ['PROJETO_NOME', 'Nome do projeto'],
    ['AMBIENTE', 'Ambiente (descrição do projeto no Dinabox)'],
    ['MODULO', 'ID do módulo (M7, M8...)'],
    ['MODULO_NOME', 'Nome do módulo (Torre, Balcão...)'],
    ['LARGURA', 'Largura do módulo (mm)'],
    ['ALTURA', 'Altura do módulo (mm)'],
    ['PROFUNDIDADE', 'Profundidade do módulo (mm)'],
    ['MEDIDAS', 'Largura × altura × profundidade'],
    ['QTD_PECAS', 'Quantidade de peças do módulo'],
    ['MODULO_CODIGO', 'Código do módulo (projeto.módulo), vai no código de barras'],
    ['COPIA', 'Unidade / quantidade (módulo repetido)'],
    ['DATA', 'Data de impressão'],
  ],
  FERRAMENTA: [
    ['NUMERO', 'Número da ferramenta (12)'],
    ['CODIGO', 'Código da ferramenta (FER-0012), vai no código de barras'],
    ['NOME', 'Nome da ferramenta'],
    ['DETALHES', 'Marca, modelo, nº de série ou patrimônio'],
    ['LOCAL', 'Onde fica guardada'],
    ['OBS', 'Observações'],
    ['LINK', 'Endereço da ferramenta no sistema (vai no QR: abre quem está com ela)'],
    ['EMPRESA', 'Nome da empresa'],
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
    for (const k of ['bold', 'underline', 'invert', 'showValue'] as const) {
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
  { id: 'qr', type: 'qrcode', x: 4, y: 28, w: 13, h: 13, value: '{{QRCODE}}' },
  T('amb', 19, 28.5, 28, 3, 'Ambiente: {{AMBIENTE}}', { fontSize: 6 }),
  T('chapa', 19, 32, 28, 3, 'Chapa {{CHAPA}} de {{TOTAL_CHAPAS}}', { fontSize: 6 }),
  T('vir', 19, 35.5, 28, 3, '{{VIRADA}}', { fontSize: 6, bold: true }),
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

/** Etiqueta de volume 100 × 50 mm: projeto, número do volume grande, conteúdo e código de barras para o carregamento. */
export const DEFAULT_VOLUME: LabelElement[] = [
  T('cli', 0, 0, 100, 6.5, '{{CLIENTE}}', { fontSize: 12, bold: true, invert: true }),
  T('proj', 2, 7.2, 66, 4.4, '{{PROJETO_CODIGO}} {{PROJETO_NOME}}', { fontSize: 9, bold: true }),
  T('desc', 2, 12, 66, 3.6, '{{DESCRICAO}}', { fontSize: 8, bold: true }),
  T('cont', 2, 16, 66, 14, '{{CONTEUDO}}', { fontSize: 7 }),
  { id: 'vbox', type: 'rect', x: 70, y: 7.2, w: 28, h: 22.5, strokeMm: 0.5 },
  T('vol-l', 70, 7.8, 28, 3, 'VOLUME', { fontSize: 7, bold: true, align: 'center' }),
  T('vol', 70, 11.2, 28, 11, '{{VOLUME}}', { fontSize: 30, bold: true, align: 'center' }),
  T('tot', 70, 23.6, 28, 4, 'de {{TOTAL_VOLUMES}}', { fontSize: 9, align: 'center' }),
  { id: 'bar', type: 'barcode', x: 2, y: 31, w: 74, h: 16, value: '{{VOLUME_CODIGO}}', showValue: true },
  T('peso', 78, 31.5, 20, 4.4, '{{PESO}} kg', { fontSize: 10, bold: true, align: 'right' }),
  T('data', 78, 44, 20, 3, '{{DATA}}', { fontSize: 6, align: 'right' }),
];
/** Etiqueta do módulo pré-montado 100 × 50 mm: ID grande, nome, medidas, projeto e código de barras para a embalagem. */
export const DEFAULT_MODULO: LabelElement[] = [
  T('cli', 0, 0, 100, 6.5, '{{CLIENTE}}', { fontSize: 12, bold: true, invert: true }),
  T('proj', 2, 7.2, 70, 4, '{{PROJETO_CODIGO}} {{PROJETO_NOME}}', { fontSize: 8.5, bold: true }),
  T('amb', 2, 11.4, 70, 3.4, '{{AMBIENTE}}', { fontSize: 7 }),
  T('nome', 2, 15.4, 70, 5, '{{MODULO_NOME}}', { fontSize: 12, bold: true }),
  T('med', 2, 21, 70, 4.4, 'L × A × P: {{MEDIDAS}} mm', { fontSize: 9, bold: true }),
  T('pc', 2, 25.8, 70, 3.4, '{{QTD_PECAS}} peças · {{COPIA}} · {{DATA}}', { fontSize: 7 }),
  { id: 'mbox', type: 'rect', x: 74, y: 7.2, w: 24, h: 22, strokeMm: 0.5 },
  T('mod-l', 74, 7.8, 24, 3, 'MÓDULO', { fontSize: 7, bold: true, align: 'center' }),
  T('mod', 74, 12, 24, 12, '{{MODULO}}', { fontSize: 26, bold: true, align: 'center' }),
  { id: 'bar', type: 'barcode', x: 2, y: 31, w: 96, h: 16.5, value: '{{MODULO_CODIGO}}', showValue: true },
];

/** Etiqueta de ferramenta 100 × 50 mm (Michael 28/12): logo, número grande, nome, onde fica e QR que abre a ferramenta no sistema. */
export const DEFAULT_FERRAMENTA: LabelElement[] = [
  { id: 'box', type: 'rect', x: 1, y: 1, w: 98, h: 48, strokeMm: 0.5 },
  { id: 'logo', type: 'image', x: 2.5, y: 2.5, w: 13, h: 11 },
  T('emp', 17, 2.5, 56, 4.4, '{{EMPRESA}}', { fontSize: 9, bold: true }),
  T('tit', 17, 7.4, 56, 5.4, 'FERRAMENTA', { fontSize: 11, bold: true, invert: true, align: 'center' }),
  { id: 'nbox', type: 'rect', x: 75, y: 2.5, w: 22, h: 11, strokeMm: 0.5 },
  T('num-l', 75, 2.8, 22, 2.8, 'Nº', { fontSize: 6, bold: true, align: 'center' }),
  T('num', 75, 5.2, 22, 8, '{{NUMERO}}', { fontSize: 20, bold: true, align: 'center' }),
  T('nome', 2.5, 15.5, 68, 9, '{{NOME}}', { fontSize: 13, bold: true }),
  T('det', 2.5, 25, 68, 4, '{{DETALHES}}', { fontSize: 8 }),
  T('loc', 2.5, 29.5, 68, 4, 'Guardar em: {{LOCAL}}', { fontSize: 8, bold: true }),
  { id: 'bar', type: 'barcode', x: 2.5, y: 35, w: 68, h: 12.5, value: '{{CODIGO}}', showValue: true },
  { id: 'qr', type: 'qrcode', x: 74, y: 15.5, w: 23.5, h: 23.5, value: '{{LINK}}' },
  T('qr-l', 72, 40, 27, 7, 'Aponte a câmera:\nveja quem está com ela', { fontSize: 5.5, align: 'center' }),
];
/** Ferramenta com o número bem grande, para achar de longe no painel. */
const FERRAMENTA_GRANDE: LabelElement[] = [
  T('tit', 0, 0, 100, 7, '{{EMPRESA}} · FERRAMENTA', { fontSize: 10, bold: true, invert: true, align: 'center' }),
  T('num', 2, 8, 44, 22, '{{NUMERO}}', { fontSize: 54, bold: true, align: 'center' }),
  T('nome', 48, 8.5, 50, 12, '{{NOME}}', { fontSize: 12, bold: true }),
  T('loc', 48, 21.5, 50, 4, '{{LOCAL}}', { fontSize: 8 }),
  { id: 'qr', type: 'qrcode', x: 74, y: 26, w: 22, h: 22, value: '{{LINK}}' },
  { id: 'bar', type: 'barcode', x: 2, y: 32, w: 68, h: 16, value: '{{CODIGO}}', showValue: true },
];

const VOLUME_LOGO: LabelElement[] = [...DEFAULT_VOLUME, { id: 'logo', type: 'image', x: 82, y: 36.5, w: 12, h: 7.5 }];

// ---------- Galeria de modelos prontos (100 × 50 mm) ----------
// Elementos de imagem com id começando em "logo" e sem src recebem a logo da empresa na tela antes de salvar.

export interface LabelPreset {
  key: string;
  type: 'PECA' | 'RETALHO' | 'VOLUME' | 'MODULO' | 'FERRAMENTA';
  name: string;
  description: string;
  elements: LabelElement[];
}

const LEITURA_RAPIDA: LabelElement[] = [
  T('nome', 0, 0, 100, 7, '{{PECA_CODIGO}} - {{PECA_NOME}}', { fontSize: 12, bold: true, invert: true }),
  T('med', 2, 7.6, 64, 9, '{{COMPRIMENTO}} × {{LARGURA}}', { fontSize: 24, bold: true }),
  T('esp', 2, 17, 64, 4, '{{ESPESSURA}} mm · {{MATERIAL}}', { fontSize: 8, bold: true }),
  T('cli', 2, 21.4, 64, 3.4, 'Cliente: {{CLIENTE}}'),
  T('mov', 2, 24.8, 64, 3.4, 'Móvel: {{MOVEL}} · {{AMBIENTE}}'),
  T('lote', 2, 28.2, 64, 3.4, 'Lote {{LOTE}} · chapa {{CHAPA}} de {{TOTAL_CHAPAS}} · {{COPIA}}  {{VIRADA}}'),
  { id: 'thumb', type: 'pieceThumb', x: 68, y: 8, w: 30, h: 24 },
  { id: 'bar', type: 'barcode', x: 2, y: 33.5, w: 62, h: 14, value: '{{PECA_ID}}', showValue: true },
  { id: 'ibox', type: 'rect', x: 66, y: 33.5, w: 32, h: 14, strokeMm: 0.4 },
  T('idx-l', 66, 34, 32, 2.8, 'ÍNDICE', { fontSize: 5.5, align: 'center' }),
  T('idx', 66, 37, 32, 9.5, '{{INDICE}}', { fontSize: 22, bold: true, align: 'center' }),
];

const FITAS_NA_BORDA: LabelElement[] = [
  { id: 'fitas', type: 'edges', x: 0.6, y: 0.6, w: 98.8, h: 48.8, strokeMm: 1.4 },
  T('c', 20, 2.4, 60, 3.4, 'comprimento {{COMPRIMENTO}} mm', { fontSize: 7, bold: true, align: 'center' }),
  T('l', 2.4, 10, 3.4, 30, 'largura {{LARGURA}} mm', { fontSize: 7, bold: true, align: 'center', rotation: 270 }),
  T('nome', 7, 6.5, 62, 5.5, '{{PECA_CODIGO}} - {{PECA_NOME}}', { fontSize: 11, bold: true }),
  T('med', 7, 12.3, 62, 5, '{{COMPRIMENTO}} × {{LARGURA}} × {{ESPESSURA}} mm', { fontSize: 10, bold: true }),
  T('mat', 7, 17.6, 62, 3.4, '{{MATERIAL}}'),
  T('cli', 7, 21, 62, 3.4, '{{CLIENTE}} · {{MOVEL}}'),
  T('lote', 7, 24.4, 62, 3.4, 'Lote {{LOTE}} · módulo {{MODULO}}  {{VIRADA}}'),
  { id: 'qr', type: 'qrcode', x: 74, y: 6, w: 21, h: 21, value: '{{QRCODE}}' },
  { id: 'bar', type: 'barcode', x: 7, y: 30, w: 60, h: 12, value: '{{PECA_ID}}', showValue: true },
  T('idx', 69, 29, 27, 9, '{{INDICE}}', { fontSize: 20, bold: true, align: 'center' }),
  T('cop', 69, 38.4, 27, 3.2, '{{COPIA}}', { fontSize: 7, align: 'center' }),
  T('leg', 20, 44.6, 60, 2.6, 'traço grosso na borda = lado com fita', { fontSize: 5, align: 'center' }),
];

const MONTAGEM: LabelElement[] = [
  T('cli', 0, 0, 100, 6.5, '{{CLIENTE}} · {{AMBIENTE}}', { fontSize: 11, bold: true, invert: true }),
  T('mov', 2, 7.2, 72, 5, 'Móvel {{NUM_MOVEL}}: {{MOVEL}}', { fontSize: 10, bold: true }),
  T('mod', 2, 12.4, 72, 3.6, 'Módulo {{MODULO}} · Lote {{LOTE}}  {{VIRADA}}', { fontSize: 7.5 }),
  { id: 'sep', type: 'rectFill', x: 2, y: 16.6, w: 72, h: 0.3 },
  T('nome', 2, 17.6, 72, 4.6, '{{PECA_CODIGO}} - {{PECA_NOME}}', { fontSize: 10, bold: true }),
  T('med', 2, 22.4, 72, 4, '{{COMPRIMENTO}} × {{LARGURA}} × {{ESPESSURA}} mm', { fontSize: 9 }),
  T('mat', 2, 26.6, 72, 3.4, '{{MATERIAL}}'),
  T('obs', 2, 30.2, 72, 3.4, '{{OBS}}', { fontSize: 7, bold: true }),
  { id: 'qr', type: 'qrcode', x: 76, y: 7.5, w: 22, h: 22, value: '{{QRCODE}}' },
  T('idx', 76, 30, 22, 5, '{{INDICE}}', { fontSize: 12, bold: true, align: 'center' }),
  { id: 'bar', type: 'barcode', x: 2, y: 35.5, w: 72, h: 12.5, value: '{{PECA_ID}}', showValue: true },
  { id: 'thumb', type: 'pieceThumb', x: 76, y: 36, w: 22, h: 12 },
];

const COM_LOGO: LabelElement[] = [
  { id: 'logo', type: 'image', x: 1.5, y: 1.5, w: 13, h: 14 },
  T('cli', 16, 1.5, 54, 5, '{{CLIENTE}}', { fontSize: 11, bold: true }),
  T('proj', 16, 6.6, 54, 3.4, '{{PROJETO_NOME}} · Lote {{LOTE}}'),
  T('mov', 16, 10.2, 54, 3.4, '{{MOVEL}} · {{AMBIENTE}}'),
  { id: 'bar', type: 'barcode', x: 71, y: 1.5, w: 27.5, h: 12, value: '{{PECA_ID}}', showValue: true },
  { id: 'sep', type: 'rectFill', x: 1.5, y: 16.2, w: 97, h: 0.4 },
  T('nome', 1.5, 17.4, 70, 5, '{{PECA_CODIGO}} - {{PECA_NOME}}', { fontSize: 11, bold: true }),
  T('med', 1.5, 22.8, 70, 7.5, '{{COMPRIMENTO}} × {{LARGURA}}', { fontSize: 20, bold: true }),
  T('mat', 1.5, 30.6, 70, 3.6, '{{ESPESSURA}} mm · {{MATERIAL}}', { fontSize: 7.5 }),
  T('mod', 1.5, 34.4, 70, 3.4, 'Módulo {{MODULO}} · chapa {{CHAPA}} de {{TOTAL_CHAPAS}} · {{COPIA}}  {{VIRADA}}'),
  T('obs', 1.5, 38.4, 70, 3.6, '{{OBS}}', { fontSize: 7, bold: true }),
  { id: 'thumb', type: 'pieceThumb', x: 73, y: 17, w: 25.5, h: 18 },
  T('idx', 73, 36, 25.5, 7, '{{INDICE}}', { fontSize: 16, bold: true, align: 'center' }),
  T('rod', 0, 44, 100, 6, 'PARACATU MADEIRAS PRODUCTION', { fontSize: 8, bold: true, invert: true, align: 'center' }),
];

const RETALHO_GRANDE: LabelElement[] = [
  T('tit', 0, 0, 100, 7, 'RETALHO  {{CODIGO}}', { fontSize: 13, bold: true, invert: true, align: 'center' }),
  T('med', 2, 8, 70, 11, '{{COMPRIMENTO}} × {{LARGURA}}', { fontSize: 30, bold: true }),
  T('mat', 2, 19.6, 70, 4.6, '{{MATERIAL}}', { fontSize: 10, bold: true }),
  T('esp', 2, 24.6, 70, 3.6, 'Espessura {{ESPESSURA}} mm · lote {{LOTE}} · chapa {{CHAPA}}', { fontSize: 7.5 }),
  T('loc', 2, 28.4, 70, 3.6, 'Local: {{LOCAL}} · {{DATA}}', { fontSize: 7.5 }),
  { id: 'qr', type: 'qrcode', x: 74, y: 8.5, w: 24, h: 24, value: '{{CODIGO}}' },
  { id: 'bar', type: 'barcode', x: 2, y: 33.5, w: 96, h: 14.5, value: '{{CODIGO}}', showValue: true },
];


/** Modelo pedido pelo Michael (03/12): fitas nos 4 lados, cabeçalho preto, linhas sublinhadas, desenho da peça com medidas e logo. */
const PARACATU: LabelElement[] = [
  T('fs', 4, 0.4, 70, 3, 'Fita superior: {{FITA_SUP}}', { fontSize: 7, bold: true }),
  T('fe', 0.3, 3.5, 3.2, 43, 'Fita esquerda: {{FITA_ESQ}}', { fontSize: 6.5, bold: true, rotation: 90 }),
  T('fd', 96.5, 3.5, 3.2, 43, 'Fita direita: {{FITA_DIR}}', { fontSize: 6.5, bold: true, rotation: 90 }),
  { id: 'fitas', type: 'edges', x: 4, y: 3.8, w: 92, h: 42.4, strokeMm: 0.5 },
  T('cli', 5.2, 5, 62, 4.4, '{{CLIENTE}}', { fontSize: 10.5, bold: true, invert: true }),
  T('proj', 5.2, 9.4, 62, 4.2, '{{PROJETO_NOME}}', { fontSize: 10.5, bold: true, invert: true }),
  { id: 'bar', type: 'barcode', x: 69, y: 5, w: 25.5, h: 8.4, value: '{{PECA_ID}}', showValue: true },
  T('mod', 5.2, 14.2, 60, 3.2, 'Módulo: {{MODULO}} - {{PECA_CODIGO}}', { fontSize: 8, bold: true, underline: true }),
  T('nome', 5.2, 17.4, 60, 3.2, 'Peça nome: {{PECA_NOME}}', { fontSize: 8, bold: true, underline: true }),
  T('cod', 5.2, 20.6, 60, 3.2, 'Cod. peça: {{PECA_ID}}', { fontSize: 8, bold: true, underline: true }),
  T('tam', 23.4, 24, 41.4, 3.2, 'Tamanho: L:{{COMPRIMENTO}} x A:{{LARGURA}}mm', { fontSize: 7, bold: true, underline: true }),
  T('mat', 23.4, 27.2, 41.4, 3.2, 'Material: {{MATERIAL}}', { fontSize: 7, bold: true, underline: true }),
  // QR de 18 mm: o link do projeto 3D tem ~90 caracteres e, menor que isso, não lê em impressora de 203 dpi.
  { id: 'qr', type: 'qrcode', x: 4.6, y: 23.6, w: 18, h: 18, value: '{{QRCODE}}' },
  T('amb-l', 23.4, 31, 20, 2.8, 'Ambiente: {{AMBIENTE}}', { fontSize: 6, align: 'center' }),
  { id: 'amb-box', type: 'rect', x: 23.4, y: 34.2, w: 20, h: 6.4, strokeMm: 0.4 },
  T('amb', 23.7, 34.4, 19.4, 6, '{{AMBIENTE_LETRA}}', { fontSize: 16, bold: true, align: 'center' }),
  T('vir', 44, 30.4, 21, 2.8, '{{VIRADA}}', { fontSize: 6, bold: true, align: 'center' }),
  T('idx-l', 44, 33.4, 21, 3, 'Indice peça:', { fontSize: 8, align: 'center' }),
  T('idx', 44, 36.4, 21, 5.4, '{{INDICE}}', { fontSize: 14, align: 'center' }),
  { id: 'tbox', type: 'rect', x: 65, y: 14.4, w: 30, h: 26.6, strokeMm: 0.5 },
  { id: 'tfitas', type: 'edges', x: 66.6, y: 16, w: 26.8, h: 23.4, strokeMm: 0.5 },
  T('tl', 69, 16.6, 24, 2.8, 'Largura: {{COMPRIMENTO}}', { fontSize: 6.5 }),
  T('ta', 67.6, 19.4, 2.8, 19, 'Altura: {{LARGURA}}', { fontSize: 6.5, rotation: 90 }),
  { id: 'thumb', type: 'pieceThumb', x: 71, y: 19.6, w: 21.6, h: 18.6 },
  T('obs', 5.2, 41.6, 83, 4, 'Obs: {{OBS}}', { fontSize: 8.5, bold: true, invert: true }),
  { id: 'logo', type: 'image', x: 89.6, y: 41.4, w: 5.4, h: 4.6 },
  T('fi', 4, 46.6, 70, 3, 'Fita inferior: {{FITA_INF}}', { fontSize: 7, bold: true }),
];

export const LABEL_PRESETS: LabelPreset[] = [
  { key: 'peca-paracatu', type: 'PECA', name: 'Paracatu (modelo do Michael)', description: 'Fitas escritas nos 4 lados e marcadas na borda, cabeçalho preto, dados sublinhados, desenho da peça com medidas e logo.', elements: PARACATU },
  { key: 'peca-padrao', type: 'PECA', name: 'Completa (padrão)', description: 'Todos os dados da peça, fitas escritas nos lados e miniatura da peça.', elements: DEFAULT_PECA },
  { key: 'peca-leitura', type: 'PECA', name: 'Leitura rápida', description: 'Medida em letras grandes, código de barras largo e índice da chapa em destaque.', elements: LEITURA_RAPIDA },
  { key: 'peca-fitas', type: 'PECA', name: 'Fitas na borda', description: 'A borda da etiqueta mostra os lados com fita: traço grosso = tem fita.', elements: FITAS_NA_BORDA },
  { key: 'peca-montagem', type: 'PECA', name: 'Montagem', description: 'Destaque para cliente, ambiente, móvel e módulo, para separar e montar.', elements: MONTAGEM },
  { key: 'peca-logo', type: 'PECA', name: 'Com logo', description: 'Logo da Paracatu Madeiras, medida grande e faixa com o nome da empresa.', elements: COM_LOGO },
  { key: 'retalho-padrao', type: 'RETALHO', name: 'Retalho completo (padrão)', description: 'Código, material, medida, origem, local e QR.', elements: DEFAULT_RETALHO },
  { key: 'volume-padrao', type: 'VOLUME', name: 'Volume (padrão)', description: 'Cliente, projeto, número do volume grande, conteúdo e código de barras para o carregamento.', elements: DEFAULT_VOLUME },
  { key: 'volume-logo', type: 'VOLUME', name: 'Volume com logo', description: 'O mesmo do padrão, com a logo da Paracatu Madeiras ao lado do código de barras.', elements: VOLUME_LOGO },
  { key: 'modulo-padrao', type: 'MODULO', name: 'Módulo (padrão)', description: 'ID do módulo grande, nome, medidas, projeto e código de barras para bipar na embalagem.', elements: DEFAULT_MODULO },
  { key: 'ferramenta-padrao', type: 'FERRAMENTA', name: 'Ferramenta com logo (padrão)', description: 'Logo, número, nome, onde guardar, código de barras e QR que abre a ferramenta no sistema.', elements: DEFAULT_FERRAMENTA },
  { key: 'ferramenta-grande', type: 'FERRAMENTA', name: 'Ferramenta número grande', description: 'Número enorme para achar de longe no painel, com QR e código de barras.', elements: FERRAMENTA_GRANDE },
  { key: 'retalho-grande', type: 'RETALHO', name: 'Retalho medida grande', description: 'Medida bem grande para achar o retalho de longe na pilha.', elements: RETALHO_GRANDE },
];
