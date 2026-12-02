import { BadRequestException } from '@nestjs/common';

/** Validação simples de corpo de requisição, com mensagens em português. */
export function str(body: any, key: string, opts: { required?: boolean; max?: number } = {}): string | null {
  const v = body?.[key];
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
    if (opts.required) throw new BadRequestException(`Campo "${key}" é obrigatório.`);
    return null;
  }
  if (typeof v !== 'string') throw new BadRequestException(`Campo "${key}" deve ser texto.`);
  const s = v.trim();
  if (opts.max && s.length > opts.max) throw new BadRequestException(`Campo "${key}" excede ${opts.max} caracteres.`);
  return s;
}

export function num(body: any, key: string, opts: { required?: boolean; min?: number; int?: boolean } = {}): number | null {
  const v = body?.[key];
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw new BadRequestException(`Campo "${key}" é obrigatório.`);
    return null;
  }
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n)) throw new BadRequestException(`Campo "${key}" deve ser numérico.`);
  if (opts.int && !Number.isInteger(n)) throw new BadRequestException(`Campo "${key}" deve ser inteiro.`);
  if (opts.min !== undefined && n < opts.min) throw new BadRequestException(`Campo "${key}" deve ser no mínimo ${opts.min}.`);
  return n;
}

export function bool(body: any, key: string): boolean | null {
  const v = body?.[key];
  if (v === undefined || v === null) return null;
  if (typeof v !== 'boolean') throw new BadRequestException(`Campo "${key}" deve ser verdadeiro/falso.`);
  return v;
}
