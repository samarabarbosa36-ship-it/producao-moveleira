/**
 * Face que vai para cima na CNC: a face A é a principal; peça com usinagem só na face B é virada
 * (em torno do comprimento: a largura espelha e as fitas de cima e de baixo trocam). Mesma regra da API.
 */
export function faceUp(machining: unknown): 'A' | 'B' {
  const m = machining && typeof machining === 'object' ? (machining as Record<string, unknown>) : {};
  const n = (f: string) => (Array.isArray(m[f]) ? (m[f] as unknown[]).length : 0);
  return n('A') === 0 && n('B') > 0 ? 'B' : 'A';
}
