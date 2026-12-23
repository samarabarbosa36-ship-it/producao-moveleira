import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;
type Who = { id: string; name: string };
type LotRef = { id: string; code: string };
export type OffcutEventType = 'CADASTRO' | 'RESERVA' | 'LIBERACAO' | 'USO' | 'DEVOLUCAO' | 'DESCARTE' | 'ALTERACAO';

/**
 * Vida do retalho (Michael 23/12: "o mais automático possível"):
 *  gerar plano  -> os retalhos do plano ficam RESERVADO para o lote (reservedAuto) e ninguém mais usa;
 *  aprovar      -> continuam RESERVADO até a chapa ser cortada; os reservados que sobraram ficam livres;
 *  cortar chapa -> USADO, com o nome de quem marcou;
 *  cancelar, excluir ou refazer o plano -> os que não foram cortados voltam a DISPONIVEL.
 */
export const FREE = { status: 'DISPONIVEL', reservedLotId: null } satisfies Prisma.OffcutWhereInput;
export const UNRESERVED = { reservedLotId: null, reservedAuto: false, reservedAt: null, reservedFor: null } as const;

/** Um retalho do plano foi pego por outro lote entre calcular e gravar. */
export class OffcutTaken extends BadRequestException {}

export const cutNote = (lotCode: string, version: number, index: number) => `Lote ${lotCode}, plano v${version}, chapa ${index}`;

export async function logOffcuts(tx: Tx, ids: string[], type: OffcutEventType, userName: string, d: { person?: string | null; lotCode?: string | null; note?: string | null } = {}) {
  if (ids.length) await tx.offcutEvent.createMany({ data: ids.map((offcutId) => ({ offcutId, type, userName, ...d })) });
}

/** "R-000012 (reservado para o lote 90)", para as mensagens de erro. */
export async function describeTaken(tx: Tx, ids: string[]) {
  const list = await tx.offcut.findMany({ where: { id: { in: ids } }, include: { reservedLot: { select: { code: true } } }, orderBy: { code: 'asc' } });
  return list.map((o) => {
    const why = o.reservedLot ? `reservado para o lote ${o.reservedLot.code}`
      : o.status === 'RESERVADO' ? `reservado${o.reservedFor ? ` para ${o.reservedFor}` : ''}`
        : o.status === 'USADO' ? `usado${o.usedBy ? ` por ${o.usedBy}` : ''}${o.usedNote ? `: ${o.usedNote}` : ''}`
          : o.status === 'DESCARTADO' ? 'descartado' : 'livre';
    return `${o.code} (${why})`;
  }).join(', ');
}

/**
 * Reserva retalhos para o lote. Os que já são do lote continuam. A condição vai no próprio UPDATE: se dois lotes
 * disputarem o mesmo retalho, só um leva. strict: se faltar algum, desfaz tudo e diz com quem está.
 */
export async function reserveForLot(tx: Tx, lot: LotRef, ids: string[], me: Who, o: { auto: boolean; strict: boolean; note: string }) {
  const want = [...new Set(ids)];
  if (!want.length) return 0;
  const got: string[] = [];
  for (const id of want) {
    const r = await tx.offcut.updateMany({
      where: { id, ...FREE },
      data: { status: 'RESERVADO', reservedLotId: lot.id, reservedAuto: o.auto, reservedAt: new Date(), reservedFor: null, takenFromLotId: null },
    });
    if (r.count) got.push(id);
  }
  // Escolhido à mão depois de já estar no plano: passa a valer como escolha (o próximo plano usa primeiro).
  if (!o.auto) await tx.offcut.updateMany({ where: { id: { in: want }, reservedLotId: lot.id }, data: { reservedAuto: false } });
  if (o.strict) {
    const mine = new Set((await tx.offcut.findMany({ where: { id: { in: want }, reservedLotId: lot.id, status: 'RESERVADO' }, select: { id: true } })).map((x) => x.id));
    const lost = want.filter((id) => !mine.has(id));
    if (lost.length) throw new OffcutTaken(`Retalho indisponível: ${await describeTaken(tx, lost)}.`);
  }
  await logOffcuts(tx, got, 'RESERVA', me.name, { lotCode: lot.code, note: o.note });
  return got.length;
}

/** Solta retalhos reservados do lote (todos, ou só os do filtro). */
export async function releaseFromLot(tx: Tx, lot: LotRef, me: Who, note: string, where: Prisma.OffcutWhereInput = {}) {
  const list = await tx.offcut.findMany({ where: { AND: [where, { reservedLotId: lot.id }] }, select: { id: true } });
  const ids = list.map((x) => x.id);
  if (!ids.length) return ids;
  await tx.offcut.updateMany({ where: { id: { in: ids }, status: { in: ['RESERVADO', 'DISPONIVEL'] } }, data: { ...UNRESERVED, status: 'DISPONIVEL' } });
  await tx.offcut.updateMany({ where: { id: { in: ids }, reservedLotId: lot.id }, data: UNRESERVED });
  await logOffcuts(tx, ids, 'LIBERACAO', me.name, { lotCode: lot.code, note });
  return ids;
}

/** Retalhos que o plano vigente (rascunho ou aprovado) do lote ainda vai cortar. */
export async function offcutsInPlan(tx: Tx, lotId: string) {
  const sheets = await tx.cutPlanSheet.findMany({
    where: { offcutId: { not: null }, cutAt: null, plan: { lotId, status: { in: ['RASCUNHO', 'APROVADO'] } } }, select: { offcutId: true },
  });
  return new Set(sheets.map((s) => s.offcutId!));
}

/**
 * Plano aprovado que deixa de valer (plano refeito ou lote cancelado) antes de cortar:
 *  - retalho do estoque que ele tinha dado como usado (planos aprovados antes de 23/12) volta;
 *  - sobra que ele tinha lançado de chapa não cortada é apagada, porque nunca existiu.
 */
export async function undoApprovedPlans(tx: Tx, lot: LotRef, me: Who, why: string) {
  const plans = await tx.cutPlan.findMany({
    where: { lotId: lot.id, status: 'APROVADO' },
    select: { id: true, version: true, sheets: { where: { cutAt: null }, select: { index: true, offcutId: true } } },
  });
  for (const p of plans) {
    for (const s of p.sheets) if (s.offcutId) await giveBack(tx, s.offcutId, cutNote(lot.code, p.version, s.index), lot, me, why);
    await tx.offcut.deleteMany({
      where: { sourcePlanId: p.id, sourceSheet: { in: p.sheets.map((s) => s.index) }, ...FREE, usedInSheets: { none: {} } },
    });
  }
}

async function giveBack(tx: Tx, id: string, note: string, lot: LotRef, me: Who, why: string) {
  const r = await tx.offcut.updateMany({ where: { id, status: 'USADO', usedNote: note }, data: { ...UNRESERVED, status: 'DISPONIVEL', usedNote: null, usedBy: null, usedAt: null } });
  if (r.count) await logOffcuts(tx, [id], 'DEVOLUCAO', me.name, { lotCode: lot.code, note: why });
}

const sheetSelect = {
  id: true, index: true, offcutId: true, cutAt: true, plan: { select: { version: true, lot: { select: { id: true, code: true } } } },
} satisfies Prisma.CutPlanSheetSelect;

/** Chapa cortada: o retalho dela sai do estoque sozinho, com o nome de quem cortou. */
export async function offcutCut(tx: Tx, sheetId: string, me: Who) {
  const s = await tx.cutPlanSheet.findUnique({ where: { id: sheetId }, select: sheetSelect });
  if (!s?.offcutId) return;
  const { lot, version } = s.plan;
  const note = cutNote(lot.code, version, s.index);
  const r = await tx.offcut.updateMany({
    where: { id: s.offcutId, OR: [FREE, { reservedLotId: lot.id }], status: { in: ['DISPONIVEL', 'RESERVADO'] } },
    data: { ...UNRESERVED, status: 'USADO', usedBy: me.name, usedAt: new Date(), usedNote: note, takenFromLotId: null },
  });
  if (r.count) await logOffcuts(tx, [s.offcutId], 'USO', me.name, { person: me.name, lotCode: lot.code, note: `Cortado: ${note}` });
}

/** Desmarcou a chapa: o retalho volta a ficar reservado para o lote. */
export async function offcutUncut(tx: Tx, sheetId: string, me: Who) {
  const s = await tx.cutPlanSheet.findUnique({ where: { id: sheetId }, select: sheetSelect });
  if (!s?.offcutId) return;
  const { lot, version } = s.plan;
  const r = await tx.offcut.updateMany({
    where: { id: s.offcutId, status: 'USADO', usedNote: cutNote(lot.code, version, s.index) },
    data: { status: 'RESERVADO', reservedLotId: lot.id, reservedAuto: true, reservedAt: new Date(), usedBy: null, usedAt: null, usedNote: null },
  });
  if (r.count) await logOffcuts(tx, [s.offcutId], 'RESERVA', me.name, { lotCode: lot.code, note: `Corte da chapa ${s.index} desmarcado` });
}

/** Lote cancelado: nada dele será cortado. Lote finalizado: o que estava no plano foi cortado; o resto fica livre. */
export async function closeLotOffcuts(tx: Tx, lot: LotRef, to: 'CANCELADO' | 'FINALIZADO', me: Who) {
  if (to === 'CANCELADO') await undoApprovedPlans(tx, lot, me, 'Lote cancelado');
  else {
    const sheets = await tx.cutPlanSheet.findMany({ where: { offcutId: { not: null }, plan: { lotId: lot.id, status: 'APROVADO' }, offcut: { reservedLotId: lot.id } }, select: { id: true } });
    for (const s of sheets) await offcutCut(tx, s.id, me);
  }
  await releaseFromLot(tx, lot, me, to === 'CANCELADO' ? 'Lote cancelado' : 'Lote finalizado sem usar');
  await tx.offcut.updateMany({ where: { takenFromLotId: lot.id }, data: { takenFromLotId: null } });
}

/** Retalhos que o plano ia usar e alguém usou ou liberou: o plano precisa ser refeito. */
export function missingForLot(tx: Tx, lotId: string) {
  return tx.offcut.findMany({ where: { takenFromLotId: lotId }, select: { id: true, code: true, status: true, usedBy: true, usedAt: true, usedNote: true }, orderBy: { code: 'asc' } });
}
