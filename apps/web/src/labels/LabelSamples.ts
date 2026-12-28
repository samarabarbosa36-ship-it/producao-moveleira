import type { LabelElement, LabelItem } from './LabelRender';

/** Dados de exemplo só para a pré-visualização dos modelos (não vêm de nenhum lote). */
export const SAMPLE_ITEMS: Record<'PECA' | 'RETALHO' | 'VOLUME' | 'MODULO' | 'FERRAMENTA', LabelItem> = {
  PECA: {
    key: 'exemplo',
    vars: {
      CLIENTE: 'Cliente exemplo', PROJETO_CODIGO: '1234', PROJETO_NOME: 'Cozinha', LOTE: '76', TIPO_LOTE: 'PRODUÇÃO', REPOSICAO: '', LOTE_ORIGEM: '76', MODULO: '12', MOVEL: 'Balcão pia', NUM_MOVEL: '3',
      AMBIENTE: 'Cozinha', AMBIENTE_LETRA: 'A', PECA_ID: '222651', PECA_CODIGO: 'P4', PECA_NOME: 'Lateral direita', COMPRIMENTO: '720', LARGURA: '560', ESPESSURA: '15',
      MATERIAL: 'MDF Branco TX 15mm', MATERIAL_CODIGO: 'MDF-BR-15', OBS: 'Furação para dobradiça', FITA_SUP: 'Branco 22x0,45', FITA_INF: '', FITA_ESQ: 'Branco 22x0,45',
      FITA_DIR: '', FITA_COMP: 'Branco 22x0,45', FITA_LARG: 'Branco 22x0,45', QRCODE: 'https://www.dinabox.app/apps/3d/module-viewer/?qrcode=EXEMPLO-0000000-000000', CHAPA: '3', NUM: '12', INDICE: '3.12', TOTAL_CHAPAS: '8', COPIA: '1/2', PLANO_VERSAO: '1', FACE_CIMA: 'B', VIRADA: 'VIRADA (face B p/ cima)', DATA: new Date().toLocaleDateString('pt-BR'),
    },
    piece: { lengthMm: 720, widthMm: 560, edges: { top: true, bottom: false, left: true, right: false } },
    sheet: { index: 3, placement: 1 },
  },
  VOLUME: {
    key: 'exemplo',
    vars: {
      CLIENTE: 'Cliente exemplo', PROJETO_CODIGO: '1234', PROJETO_NOME: 'Cozinha', VOLUME: '3', TOTAL_VOLUMES: '12', VOLUME_CODIGO: 'V000123',
      DESCRICAO: 'Torres', CONTEUDO: 'M9 Torre; M10 Torre; 4 peças; Parafuso 4.0 x 45 mm ×36', MODULOS: 'M9, M10', QTD_ITENS: '7', PESO: '37,5', DATA: new Date().toLocaleDateString('pt-BR'),
    },
    piece: { lengthMm: 100, widthMm: 50, edges: { top: false, bottom: false, left: false, right: false } },
  },
  MODULO: {
    key: 'exemplo',
    vars: {
      CLIENTE: 'Cliente exemplo', PROJETO_CODIGO: '1234', PROJETO_NOME: 'Cozinha', AMBIENTE: 'Cozinha', MODULO: 'M7', MODULO_NOME: 'Torre',
      LARGURA: '868', ALTURA: '1950', PROFUNDIDADE: '514', MEDIDAS: '868 × 1950 × 514', QTD_PECAS: '43', MODULO_CODIGO: '1234.M7', COPIA: '1/1', DATA: new Date().toLocaleDateString('pt-BR'),
    },
    piece: { lengthMm: 868, widthMm: 1950, edges: { top: false, bottom: false, left: false, right: false } },
  },
  FERRAMENTA: {
    key: 'exemplo',
    vars: {
      NUMERO: '12', CODIGO: 'FER-0012', NOME: 'Parafusadeira Makita 18V', DETALHES: 'DHP482 · série 123456', LOCAL: 'Armário 2, prateleira de cima', OBS: '',
      LINK: 'https://paracatumadeiras.app.br/ferramentas?abrir=12', EMPRESA: 'PARACATU MADEIRAS', DATA: new Date().toLocaleDateString('pt-BR'),
    },
    piece: { lengthMm: 100, widthMm: 50, edges: { top: false, bottom: false, left: false, right: false } },
  },
  RETALHO: {
    key: 'exemplo',
    vars: {
      CODIGO: 'R-000123', MATERIAL: 'MDF Branco TX 15mm', MATERIAL_CODIGO: 'MDF-BR-15', ESPESSURA: '15', COMPRIMENTO: '1200', LARGURA: '640',
      LOTE: '76', CHAPA: '5', LOCAL: 'Prateleira 2', OBS: '', DATA: new Date().toLocaleDateString('pt-BR'),
    },
    piece: { lengthMm: 1200, widthMm: 640, edges: { top: false, bottom: false, left: false, right: false } },
  },
};

export const LOGO_URL = '/logo-etiqueta.png';

/** Põe a logo da empresa nos elementos de imagem "logo" sem imagem (src em URL para a tela, ou data URL para salvar). */
export function withLogo(elements: LabelElement[], src: string): LabelElement[] {
  return elements.map((e) => (e.type === 'image' && !e.src && e.id.startsWith('logo') ? { ...e, src } : e));
}

/** Logo em data URL (o modelo salvo guarda a imagem dentro dele). */
export async function logoDataUrl(): Promise<string> {
  const blob = await (await fetch(LOGO_URL)).blob();
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(new Error('Não foi possível carregar a logo.'));
    r.readAsDataURL(blob);
  });
}
