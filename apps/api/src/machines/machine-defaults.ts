import { ToolType } from '@prisma/client';

/**
 * Configuração inicial da máquina, copiada das telas de configuração da ALCA no Dinabox que o Michael
 * enviou em 2026-12-03, e dos valores de corte informados por ele em 2026-12-02 (chapa 2750 × 1840,
 * refilo 10, sobra mínima 500 × 500; fresa de 6 mm corrigida por ele em 2026-12-03). Criada só quando ainda não existe nenhuma máquina.
 */
export const DEFAULT_MACHINE = {
  name: 'ALCA',
  axisXMm: 1850,
  axisYMm: 2750,
  axisZMm: 200,
  isDefault: true,
  sheetLengthMm: 2750,
  sheetWidthMm: 1840,
  marginMm: 10,
  kerfMm: 6,
  useOffcuts: true,
  minOffcutLengthMm: 500,
  minOffcutWidthMm: 500,
  originCorner: 'INFERIOR_ESQUERDO' as const,
  machining: {
    unidade: 'Milímetros',
    precisao: '0.0',
    sentidoChapa: 'Vertical',
    deslocamentoX: 0,
    deslocamentoY: 0,
    espelharHorizontal: false,
    espelharVertical: false,
    prioridadeRetalhos: 'Menor para o maior',
    usinagemDoisLados: false,
    ladoPadrao: 'Automático',
    ordemUsinagens: 'Altura',
    nomeArquivo: '{{CHAPA_INDICE}} - {{MATERIAL}} {{DZ}}mm - {{CHAPA_DIMENSOES}}.nc',
    origemX: '0',
    origemY: '0',
    origemZ: '{{DZ}}+35',
    sentidoZ: 'Positivo',
    sequencia: 'BROCAS,FUROS,RASGOS,CONTORNOS,CORTES',
  },
};

type T = { name: string; type: ToolType; position: number; diameterMm: number; rpm: number; feed: number; plunge: number; defaultFor?: ToolType };

// Nomes como aparecem no Dinabox ("Ferramenta Person..." = Ferramenta personalizada, nome cortado na tela).
export const DEFAULT_TOOLS: T[] = [
  { name: 'Fresa de Furo', type: 'FURO', position: 1, diameterMm: 6, rpm: 18000, feed: 4000, plunge: 2000, defaultFor: 'FURO' },
  { name: 'Fresa de Rasgo', type: 'RASGO', position: 9, diameterMm: 7, rpm: 20000, feed: 12000, plunge: 3000, defaultFor: 'RASGO' },
  { name: 'Fresa de Corte', type: 'CORTE', position: 1, diameterMm: 6, rpm: 20000, feed: 10000, plunge: 3000, defaultFor: 'CORTE' },
  { name: 'Fresa de Contorno', type: 'CONTORNO', position: 1, diameterMm: 6, rpm: 20000, feed: 10000, plunge: 3000, defaultFor: 'CONTORNO' },
  { name: 'Ferramenta personalizada 3mm', type: 'BROCA', position: 2, diameterMm: 3, rpm: 9000, feed: 3000, plunge: 4000 },
  { name: 'Ferramenta personalizada 32mm', type: 'CONTORNO', position: 3, diameterMm: 32, rpm: 7000, feed: 3000, plunge: 3000 },
  { name: 'Furo canecos', type: 'BROCA', position: 4, diameterMm: 35, rpm: 20000, feed: 1500, plunge: 4000 },
  { name: 'Ferramenta personalizada 10mm', type: 'BROCA', position: 6, diameterMm: 10, rpm: 18000, feed: 2500, plunge: 2500 },
  { name: 'Ferramenta personalizada 5mm', type: 'BROCA', position: 7, diameterMm: 5, rpm: 18000, feed: 2500, plunge: 2500 },
  { name: 'Bit V - 90°', type: 'CONTORNO', position: 8, diameterMm: 50.8, rpm: 18000, feed: 8000, plunge: 2500 },
  { name: 'Ferramenta personalizada 4mm', type: 'CONTORNO', position: 11, diameterMm: 4, rpm: 18000, feed: 8000, plunge: 2500 },
  { name: 'Ferramenta personalizada 8mm', type: 'BROCA', position: 13, diameterMm: 8, rpm: 18000, feed: 2500, plunge: 2500 },
  { name: 'Topo Raso 4mm', type: 'CORTE', position: 11, diameterMm: 4, rpm: 10000, feed: 8000, plunge: 2500 },
  { name: '6mm externo', type: 'CORTE', position: 1, diameterMm: 6, rpm: 20000, feed: 10000, plunge: 3000 },
  { name: '6mm interno', type: 'CORTE', position: 1, diameterMm: 6, rpm: 20000, feed: 10000, plunge: 3000 },
  { name: '6mm centro', type: 'CORTE', position: 1, diameterMm: 6, rpm: 20000, feed: 10000, plunge: 3000 },
  { name: '6mm centro', type: 'CONTORNO', position: 1, diameterMm: 6, rpm: 20000, feed: 10000, plunge: 3000 },
  { name: '6mm externo', type: 'CONTORNO', position: 1, diameterMm: 6, rpm: 20000, feed: 10000, plunge: 3000 },
  { name: '6mm interno', type: 'CONTORNO', position: 1, diameterMm: 6, rpm: 20000, feed: 10000, plunge: 3000 },
];
