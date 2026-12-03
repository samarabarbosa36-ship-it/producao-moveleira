import { fmtDate } from './api';

/** Fases principais do lote, na ordem da produção. */
export const PHASES: [string, string][] = [
  ['IMPORTADO', 'Importado'],
  ['EM_CONFERENCIA', 'Conferência'],
  ['AGUARDANDO_PLANO', 'Aguardando plano'],
  ['PLANO_GERADO', 'Plano gerado'],
  ['AGUARDANDO_LIBERACAO', 'Plano aprovado'],
  ['LIBERADO', 'Liberado'],
  ['EM_PRODUCAO', 'Em produção'],
  ['FINALIZADO', 'Finalizado'],
];
const ORDER = PHASES.map(([k]) => k);

/** Fase em que o lote está na linha (com pendência ou cancelado, a última fase principal alcançada). */
export function phaseIndex(status: string, events: { toStatus?: string | null }[] = []): number {
  const i = ORDER.indexOf(status);
  if (i >= 0) return i;
  for (let k = events.length - 1; k >= 0; k--) {
    const j = ORDER.indexOf(events[k].toStatus ?? '');
    if (j >= 0) return j;
  }
  return 0;
}

type Ev = { at: string; toStatus?: string | null; user?: { name: string } | null; note?: string | null };

/** Linha de produção contínua: fases feitas, fase atual e próximas. */
export default function ProductionLine({ status, events, createdAt, mini }: { status: string; events: Ev[]; createdAt?: string; mini?: boolean }) {
  const cur = phaseIndex(status, events);
  const blocked = status === 'COM_PENDENCIAS';
  const cancelled = status === 'CANCELADO';
  // Quando cada fase foi alcançada (a última vez).
  const reached = new Map<string, Ev>();
  for (const e of events) if (e.toStatus) reached.set(e.toStatus, e);

  if (mini) {
    return (
      <div className={`pline-mini${blocked ? ' blocked' : ''}${cancelled ? ' cancelled' : ''}`} title={PHASES[cur][1]}>
        {PHASES.map(([k], i) => <span key={k} className={i < cur ? 'done' : i === cur ? 'cur' : ''} />)}
      </div>
    );
  }
  return (
    <div className={`pline${blocked ? ' blocked' : ''}${cancelled ? ' cancelled' : ''}`}>
      {PHASES.map(([k, label], i) => {
        const e = reached.get(k);
        const state = i < cur ? 'done' : i === cur ? 'cur' : 'next';
        const when = e?.at ?? (k === 'IMPORTADO' ? createdAt : undefined);
        return (
          <div key={k} className={`pstep ${state}`}>
            <div className="pdot">{state === 'done' ? '✓' : i + 1}</div>
            <div className="plabel">{label}</div>
            {state !== 'next' && when && (
              <div className="pmeta">{fmtDate(when)}{e?.user?.name ? <><br />{e.user.name}</> : null}</div>
            )}
            {state === 'cur' && blocked && <div className="pflag">Com pendências</div>}
            {state === 'cur' && cancelled && <div className="pflag">Cancelado</div>}
          </div>
        );
      })}
    </div>
  );
}
