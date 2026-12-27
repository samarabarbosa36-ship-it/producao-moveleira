import { addDays, weekday } from '../common/local-day';

/**
 * Até que dia o projeto precisa sair da etapa: a entrega menos os dias marcados na coluna ("Prazos das etapas").
 * Caindo no fim de semana, vale a sexta-feira antes. A mesma conta existe em apps/web/src/board/stageDate.ts.
 */
export function stageDate(due: string | null, daysBefore: number | null): string | null {
  if (!due || daysBefore == null) return null;
  const d = addDays(due, -daysBefore);
  const w = weekday(d);
  return w === 6 ? addDays(d, -1) : w === 0 ? addDays(d, -2) : d;
}
