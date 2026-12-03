/**
 * Face que vai para cima na CNC (regra do Michael, 03/12): a face A é a principal.
 * Peça com usinagem na face A (ou sem usinagem) fica como está; peça com usinagem só na face B é virada,
 * para a usinagem ficar sempre para cima. A virada é em torno do comprimento (a largura espelha e as fitas
 * de cima e de baixo trocam), então o veio continua na mesma direção.
 */
export function faceUp(machining: unknown): 'A' | 'B' {
  const m = machining && typeof machining === 'object' ? (machining as Record<string, unknown>) : {};
  const n = (f: string) => (Array.isArray(m[f]) ? (m[f] as unknown[]).length : 0);
  return n('A') === 0 && n('B') > 0 ? 'B' : 'A';
}
