export const PICK_STATUS: Record<string, { label: string; cls: string }> = {
  A_SEPARAR: { label: 'A separar', cls: 'warn' },
  SEPARANDO: { label: 'Separando', cls: 'info' },
  SEPARADO: { label: 'Separado, falta entregar', cls: 'info' },
  ENTREGUE: { label: 'Entregue', cls: 'ok' },
  SEM_ITENS: { label: 'Sem itens', cls: '' },
};
export const q = (v: unknown) => Number(v ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
export const day = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '—');
export const when = (v: string) => new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
