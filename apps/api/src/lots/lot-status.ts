import { LotStatus } from '@prisma/client';

export const LOT_STATUS_LABELS: Record<LotStatus, string> = {
  AGUARDANDO_IMPORTACAO: 'Aguardando importação',
  IMPORTADO: 'Importado',
  EM_CONFERENCIA: 'Em conferência',
  AGUARDANDO_PLANO: 'Aguardando plano de corte',
  PLANO_GERADO: 'Plano de corte gerado',
  AGUARDANDO_LIBERACAO: 'Aguardando liberação',
  LIBERADO: 'Liberado para produção',
  EM_PRODUCAO: 'Em produção',
  FINALIZADO: 'Finalizado',
  COM_PENDENCIAS: 'Com pendências',
  CANCELADO: 'Cancelado',
};

/**
 * Transições manuais permitidas. PLANO_GERADO só é alcançado gerando um plano de corte, e
 * AGUARDANDO_LIBERACAO/LIBERADO exigem um plano aprovado (ver CutPlansService e LotsController).
 */
export const LOT_TRANSITIONS: Record<LotStatus, LotStatus[]> = {
  AGUARDANDO_IMPORTACAO: ['IMPORTADO', 'CANCELADO'],
  IMPORTADO: ['EM_CONFERENCIA', 'AGUARDANDO_PLANO', 'COM_PENDENCIAS', 'CANCELADO'],
  EM_CONFERENCIA: ['AGUARDANDO_PLANO', 'COM_PENDENCIAS', 'CANCELADO'],
  AGUARDANDO_PLANO: ['EM_CONFERENCIA', 'COM_PENDENCIAS', 'CANCELADO'],
  PLANO_GERADO: ['AGUARDANDO_LIBERACAO', 'AGUARDANDO_PLANO', 'COM_PENDENCIAS', 'CANCELADO'],
  AGUARDANDO_LIBERACAO: ['LIBERADO', 'PLANO_GERADO', 'COM_PENDENCIAS', 'CANCELADO'],
  LIBERADO: ['EM_PRODUCAO', 'AGUARDANDO_LIBERACAO', 'COM_PENDENCIAS'],
  EM_PRODUCAO: ['FINALIZADO', 'COM_PENDENCIAS'],
  FINALIZADO: [],
  COM_PENDENCIAS: ['EM_CONFERENCIA', 'AGUARDANDO_PLANO', 'EM_PRODUCAO', 'CANCELADO'],
  CANCELADO: [],
};

export function canTransition(from: LotStatus, to: LotStatus): boolean {
  return LOT_TRANSITIONS[from].includes(to);
}
