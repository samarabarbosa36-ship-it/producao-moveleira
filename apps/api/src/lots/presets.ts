import { BadRequestException } from '@nestjs/common';

/**
 * Usinagem padrão de dobradiça (porta com 2, 3 ou 4 dobradiças).
 * Medidas em mm; a usinagem gerada vai no mesmo formato do Speedy/Dinabox (cm), como as importadas:
 * furo F1 (face A) ou F2 (face B), x ao longo da LARGURA, y ao longo do COMPRIMENTO.
 * Nenhuma medida tem valor padrão: quem configura preenche com as medidas reais da empresa.
 */
export interface HingeParams {
  hinges: number;
  /** Face do furo: A (de cima na máquina) ou B (de baixo). */
  face: 'A' | 'B' | null;
  /** Borda onde ficam as dobradiças: x0 / xW = lados do comprimento; y0 / yL = lados da largura. */
  edge: 'x0' | 'xW' | 'y0' | 'yL' | null;
  cupDiameter: number | null;
  cupDepth: number | null;
  /** Da borda até o centro do furo da caneca. */
  edgeDistance: number | null;
  /** distribuir = primeira e última a "endDistance" das pontas, as outras divididas por igual; medidas = posições digitadas. */
  positionMode: 'distribuir' | 'medidas';
  endDistance: number | null;
  /** Posições (mm a partir da ponta 0 da borda), uma por dobradiça, no modo "medidas". */
  positions: number[];
  /** Furos de fixação ao lado da caneca (opcional). */
  screwHoles: boolean;
  screwDiameter: number | null;
  screwDepth: number | null;
  /** Distância entre os dois furos de fixação (centrados na caneca, ao longo da borda). */
  screwSpacing: number | null;
  /** Do centro da caneca até a linha dos furos de fixação, para dentro da porta. */
  screwOffset: number | null;
  /** Ferramenta da CNC (id do cadastro em Máquina e ferramentas); vazio = o G-code escolhe a broca do diâmetro. */
  tool: string | null;
  screwTool: string | null;
}

export const HINGE_FIELDS: Record<string, string> = {
  face: 'face (A ou B)',
  edge: 'borda das dobradiças',
  cupDiameter: 'diâmetro da caneca',
  cupDepth: 'profundidade da caneca',
  edgeDistance: 'distância da borda',
  endDistance: 'distância das pontas',
  positions: 'posição de cada dobradiça',
  screwDiameter: 'diâmetro dos furos de fixação',
  screwDepth: 'profundidade dos furos de fixação',
  screwSpacing: 'distância entre os furos de fixação',
  screwOffset: 'recuo dos furos de fixação',
};

const numOrNull = (v: unknown, what: string, min = 0) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > 5000) throw new BadRequestException(`Valor inválido em ${what}.`);
  return Math.round(n * 100) / 100;
};
const toolId = (v: unknown) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || !/^[0-9a-f-]{36}$/i.test(v)) throw new BadRequestException('Ferramenta inválida.');
  return v;
};

/** Confere e limpa o que veio da tela (aceita medidas vazias: a biblioteca pode ficar incompleta). */
export function cleanHingeParams(b: any): HingeParams {
  const hinges = Number(b?.hinges);
  if (!Number.isInteger(hinges) || hinges < 1 || hinges > 8) throw new BadRequestException('Quantidade de dobradiças entre 1 e 8.');
  const face = b?.face === 'A' || b?.face === 'B' ? b.face : null;
  const edge = ['x0', 'xW', 'y0', 'yL'].includes(b?.edge) ? b.edge : null;
  const positionMode = b?.positionMode === 'medidas' ? 'medidas' : 'distribuir';
  const positions = Array.isArray(b?.positions) ? b.positions.map((x: unknown, i: number) => numOrNull(x, `posição ${i + 1}`)).filter((x: number | null): x is number => x !== null) : [];
  return {
    hinges, face, edge, positionMode, positions: positions.slice(0, 8),
    cupDiameter: numOrNull(b?.cupDiameter, HINGE_FIELDS.cupDiameter, 0.1),
    cupDepth: numOrNull(b?.cupDepth, HINGE_FIELDS.cupDepth, 0.1),
    edgeDistance: numOrNull(b?.edgeDistance, HINGE_FIELDS.edgeDistance),
    endDistance: numOrNull(b?.endDistance, HINGE_FIELDS.endDistance),
    screwHoles: !!b?.screwHoles,
    screwDiameter: numOrNull(b?.screwDiameter, HINGE_FIELDS.screwDiameter, 0.1),
    screwDepth: numOrNull(b?.screwDepth, HINGE_FIELDS.screwDepth, 0.1),
    screwSpacing: numOrNull(b?.screwSpacing, HINGE_FIELDS.screwSpacing),
    screwOffset: numOrNull(b?.screwOffset, HINGE_FIELDS.screwOffset, -5000),
    tool: toolId(b?.tool),
    screwTool: toolId(b?.screwTool),
  };
}

/** O que ainda falta preencher para poder aplicar (vazio = pronta). */
export function missingHingeFields(p: HingeParams): string[] {
  const miss: string[] = [];
  for (const k of ['face', 'edge', 'cupDiameter', 'cupDepth', 'edgeDistance'] as const) if (p[k] === null) miss.push(HINGE_FIELDS[k]);
  if (p.positionMode === 'distribuir' && p.endDistance === null) miss.push(HINGE_FIELDS.endDistance);
  if (p.positionMode === 'medidas' && p.positions.length !== p.hinges) miss.push(`${HINGE_FIELDS.positions} (${p.hinges})`);
  if (p.screwHoles) for (const k of ['screwDiameter', 'screwDepth', 'screwSpacing', 'screwOffset'] as const) if (p[k] === null) miss.push(HINGE_FIELDS[k]);
  return miss;
}

const cm = (mm: number) => Math.round(mm * 1000) / 10000;

/**
 * Gera os furos para uma peça de comprimento L e largura W (mm) e espessura T.
 * Erro claro quando a medida não cabe na peça (furo fora, caneca mais funda que a peça).
 */
export function hingeOps(p: HingeParams, L: number, W: number, T: number): { face: 'A' | 'B'; ops: Record<string, unknown>[] } {
  const miss = missingHingeFields(p);
  if (miss.length) throw new BadRequestException(`Usinagem padrão incompleta. Falta: ${miss.join(', ')}. Preencha em Lotes › Usinagens padrão.`);
  const face = p.face!;
  const t = face === 'A' ? 'F1' : 'F2';
  const along = p.edge === 'x0' || p.edge === 'xW' ? L : W; // comprimento da borda
  const across = p.edge === 'x0' || p.edge === 'xW' ? W : L;
  if (p.cupDepth! >= T) throw new BadRequestException(`A caneca (${p.cupDepth} mm de fundo) atravessaria a peça de ${T} mm.`);
  if (p.screwHoles && p.screwDepth! >= T) throw new BadRequestException(`Os furos de fixação (${p.screwDepth} mm) atravessariam a peça de ${T} mm.`);
  let pos: number[];
  if (p.positionMode === 'medidas') pos = [...p.positions];
  else if (p.hinges === 1) pos = [along / 2];
  else {
    const a = p.endDistance!;
    if (2 * a >= along) throw new BadRequestException(`A peça tem ${along} mm na borda das dobradiças: não cabem ${p.hinges} dobradiças a ${a} mm das pontas.`);
    pos = Array.from({ length: p.hinges }, (_, i) => a + (i * (along - 2 * a)) / (p.hinges - 1));
  }
  // Ponto na borda: s = ao longo da borda, e = distância para dentro a partir da borda.
  const pt = (s: number, e: number): [number, number] => {
    switch (p.edge) {
      case 'x0': return [e, s];
      case 'xW': return [W - e, s];
      case 'y0': return [s, e];
      default: return [s, L - e];
    }
  };
  const ops: Record<string, unknown>[] = [];
  const add = (x: number, y: number, d: number, z: number, tool: string | null, what: string) => {
    if (x - d / 2 < -0.01 || y - d / 2 < -0.01 || x + d / 2 > W + 0.01 || y + d / 2 > L + 0.01) {
      throw new BadRequestException(`${what} cai fora da peça (${L} x ${W} mm). Confira as medidas da usinagem padrão.`);
    }
    ops.push({ t, x: cm(x), y: cm(y), z: cm(z), d: cm(d), r1: '', r2: '', origin: 'padrao', ...(tool ? { tool } : {}) });
  };
  pos.forEach((s, i) => {
    if (p.edgeDistance! + p.cupDiameter! / 2 > across) throw new BadRequestException('A caneca não cabe na largura da peça.');
    const [x, y] = pt(s, p.edgeDistance!);
    add(x, y, p.cupDiameter!, p.cupDepth!, p.tool, `Caneca da dobradiça ${i + 1}`);
    if (p.screwHoles) {
      const e = p.edgeDistance! + p.screwOffset!;
      for (const k of [-1, 1]) {
        const [sx, sy] = pt(s + (k * p.screwSpacing!) / 2, e);
        add(sx, sy, p.screwDiameter!, p.screwDepth!, p.screwTool, `Furo de fixação da dobradiça ${i + 1}`);
      }
    }
  });
  return { face, ops };
}

/** Junta os furos na usinagem da peça (mantém o que já tinha). */
export function mergeOps(machining: unknown, face: 'A' | 'B', ops: Record<string, unknown>[]) {
  const base: Record<string, unknown> =
    machining && typeof machining === 'object' && !Array.isArray(machining) ? { ...(machining as Record<string, unknown>) } : {};
  for (const f of ['A', 'B', 'C', 'D', 'E', 'F']) if (!(f in base)) base[f] = null;
  const cur = Array.isArray(base[face]) ? (base[face] as unknown[]) : [];
  base[face] = [...cur, ...ops];
  if (!('invert' in base)) base.invert = false;
  return base;
}
