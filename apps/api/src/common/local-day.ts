/** Dia e hora da fábrica (Brasília), seja qual for o fuso do servidor. */
const TZ = 'America/Sao_Paulo';
/** "2026-12-24" */
export const localDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: TZ });
/** "07:30" */
export const localTime = (d = new Date()) => d.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
/** Soma dias a "2026-12-24". */
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** 0 = domingo ... 6 = sábado */
export const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** Coluna de data do banco (meia-noite UTC) -> "2026-12-24". */
export const dbDay = (d: Date) => d.toISOString().slice(0, 10);
