export const TK_STATUS: Record<string, [string, string]> = {
  ABERTO: ['Aberto', 'warn'],
  EM_ANDAMENTO: ['Em andamento', 'info'],
  CONCLUIDO: ['Concluído', 'ok'],
  CANCELADO: ['Cancelado', ''],
};

export function TicketStatus({ status }: { status: string }) {
  const [l, c] = TK_STATUS[status] ?? [status, ''];
  return <span className={`badge ${c}`}>{l}</span>;
}

export function Urgent({ priority }: { priority: string }) {
  return priority === 'URGENTE' ? <span className="badge err">Urgente</span> : null;
}

export const fmtDay = (s?: string | null) => (s ? new Date(s).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '');
export const tkNum = (n: number) => `#${String(n).padStart(4, '0')}`;
