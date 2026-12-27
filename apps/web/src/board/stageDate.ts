/**
 * Até que dia o projeto precisa sair da etapa: a entrega menos os dias marcados na coluna ("Prazos das etapas").
 * Caindo no fim de semana, vale a sexta-feira antes. A mesma conta existe em apps/api/src/board/stage-date.ts.
 */
export function stageDate(due: string | null, daysBefore: number | null | undefined): string | null {
  if (!due || daysBefore == null) return null;
  const t = Date.parse(`${due.slice(0, 10)}T00:00:00Z`) - daysBefore * 86400000;
  const w = new Date(t).getUTCDay();
  return new Date(t - (w === 6 ? 1 : w === 0 ? 2 : 0) * 86400000).toISOString().slice(0, 10);
}
