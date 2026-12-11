import { BadRequestException } from '@nestjs/common';
import { CAVA_SIDES } from '../cutting/cava';
import { validateCam } from '../cutting/cam';

/**
 * Usinagens editadas à mão (plano de corte / peça). Mesmo formato do Speedy/Dinabox, em cm:
 * faces A (de cima) e B: furo F1/F2, rasgo R1/R2, contorno C1/C2; bordas C e D: furo F3/F4.
 * O tipo segue a face (A → F1/R1/C1, B → F2/R2/C2, C → F3, D → F4), como em todos os CSVs reais.
 */
export const FACE_TYPES: Record<string, string[]> = { A: ['F1', 'R1', 'C1'], B: ['F2', 'R2', 'C2'], C: ['F3'], D: ['F4'], E: [], F: [] };

const num = (v: unknown, what: string, min = -1e6) => {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n < min) throw new BadRequestException(`Valor inválido em ${what}.`);
  return Math.round(n * 10000) / 10000;
};

export function validateMachining(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('Usinagem inválida.');
  const src = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  let total = 0;
  for (const face of ['A', 'B', 'C', 'D', 'E', 'F']) {
    const list = src[face];
    if (list === null || list === undefined || (Array.isArray(list) && !list.length)) { out[face] = null; continue; }
    if (!Array.isArray(list)) throw new BadRequestException(`Face ${face} inválida.`);
    out[face] = list.map((op: any, i: number) => {
      const where = `face ${face}, item ${i + 1}`;
      if (!op || typeof op !== 'object') throw new BadRequestException(`Usinagem inválida (${where}).`);
      const t = String(op.t ?? '');
      if (!FACE_TYPES[face].includes(t)) throw new BadRequestException(`Tipo ${t || '(vazio)'} não existe na face ${face}.`);
      const extra: Record<string, unknown> = { r1: typeof op.r1 === 'string' ? op.r1 : '', r2: typeof op.r2 === 'string' ? op.r2 : '' };
      // Ferramenta escolhida à mão (id do cadastro em Máquina e ferramentas); sem ela, o G-code escolhe sozinho.
      if (op.tool !== undefined && op.tool !== null && op.tool !== '') {
        if (typeof op.tool !== 'string' || !/^[0-9a-f-]{36}$/i.test(op.tool)) throw new BadRequestException(`Ferramenta inválida (${where}).`);
        extra.tool = op.tool;
      }
      if (t.startsWith('F')) {
        return { t, x: num(op.x, where), y: num(op.y, where), z: num(op.z, where, 0.001), d: num(op.d, where, 0.001), ...extra, ...(op.origin !== undefined ? { origin: op.origin } : {}) };
      }
      if (t.startsWith('R')) {
        return { t, x1: num(op.x1, where), x2: num(op.x2, where), y: num(op.y, where), z: num(op.z, where, 0.001), d: num(op.d, where, 0.001), ...extra };
      }
      // Contorno: mantido como veio (só dá para tirar), mas confere o básico.
      if (!Array.isArray(op.steps)) throw new BadRequestException(`Contorno sem pontos (${where}).`);
      const { tool: _old, ...rest } = op;
      return { ...rest, ...(extra.tool ? { tool: extra.tool } : {}) };
    });
    total += (out[face] as unknown[]).length;
  }
  if (total > 2000) throw new BadRequestException('Usinagens demais na peça.');
  out.invert = !!src.invert;
  // Puxador cava (mm): lado, distância de cada ponta (0 = rente) e comprimento opcional. Ver cutting/cava.ts.
  if (Array.isArray(src.cavas) && src.cavas.length) {
    if (src.cavas.length > 4) throw new BadRequestException('No máximo 4 cavas por peça.');
    out.cavas = src.cavas.map((c: any, i: number) => {
      const where = `cava ${i + 1}`;
      if (!c || !CAVA_SIDES.includes(c.side)) throw new BadRequestException(`Lado inválido na ${where}.`);
      const hasLen = c.length !== undefined && c.length !== null && c.length !== '';
      const length = hasLen ? num(c.length, where, 0) : undefined;
      if (length !== undefined && length <= 0) throw new BadRequestException(`Comprimento inválido na ${where}.`);
      return { side: c.side, start: num(c.start, where, 0), end: num(c.end ?? 0, where, 0), ...(length !== undefined ? { length } : {}) };
    });
  }
  // Desenho de usinagem (estilo Aspire). Ver cutting/cam.ts.
  if (src.cam && typeof src.cam === 'object') {
    try {
      const cam = validateCam(src.cam);
      if (cam.vectors.length || cam.toolpaths.length) out.cam = cam;
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
  return out;
}
