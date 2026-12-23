export const OFFCUT_STATUS: Record<string, [string, string]> = {
  DISPONIVEL: ['Livre', 'ok'],
  RESERVADO: ['Reservado', 'warn'],
  USADO: ['Usado', ''],
  DESCARTADO: ['Descartado', 'err'],
};

const day = (d: string) => new Date(d).toLocaleDateString('pt-BR');

/** Para quem está reservado, ou quem usou e para quê, em uma linha. */
export function situationDetail(o: any): string {
  if (o.status === 'RESERVADO') {
    if (!o.reservedLot) return o.reservedFor ?? '';
    const sheet = o.sheet && !o.sheet.cut ? `, chapa ${o.sheet.index}${o.sheet.planStatus === 'APROVADO' ? '' : ' (plano não aprovado)'}` : '';
    return `Lote ${o.reservedLot.code}${sheet}`;
  }
  if (o.status === 'USADO' || o.status === 'DESCARTADO') {
    return [o.usedBy && `por ${o.usedBy}`, o.usedAt && `em ${day(o.usedAt)}`, o.usedNote].filter(Boolean).join(' · ');
  }
  return '';
}
export const situationText = (o: any) => [OFFCUT_STATUS[o.status][0], situationDetail(o)].filter(Boolean).join(': ');
