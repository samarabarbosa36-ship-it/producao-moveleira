import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { releaseFromLot } from '../offcuts/reservations';

/**
 * Exclui um lote de vez (Michael 21/12: "botão de excluir lote, mesmo com o plano de corte aprovado", só com permissão).
 * Apaga peças, planos de corte, bipagens, avarias, "usinar do outro lado", itens embalados e a importação do arquivo,
 * para o mesmo CSV poder ser importado de novo. Retalhos:
 *  - retalho do estoque usado como chapa numa chapa ainda NÃO cortada volta a ficar disponível;
 *  - sobra que o plano criou numa chapa ainda NÃO cortada (e que ninguém usou) é apagada, porque não existe de verdade;
 *  - o que já foi cortado continua (o retalho existe fisicamente), só perde a ligação com o plano.
 * Lotes de reposição criados a partir deste lote travam a exclusão (exclua-os antes).
 */
export async function deleteLot(tx: Prisma.TransactionClient, lotId: string, me: { id: string; name: string }) {
  const lot = await tx.lot.findUnique({
    where: { id: lotId },
    select: { id: true, code: true, status: true, importId: true, import: { select: { fileId: true } }, replacements: { select: { code: true } } },
  });
  if (!lot) throw new NotFoundException('Lote não encontrado.');
  if (lot.replacements.length) {
    throw new BadRequestException(
      `Este lote tem lote(s) de reposição de avaria (${lot.replacements.map((r) => r.code).join(', ')}). Exclua esses lotes primeiro.`,
    );
  }

  const plans = await tx.cutPlan.findMany({ where: { lotId }, select: { id: true } });
  const planIds = plans.map((p) => p.id);
  const sheets = await tx.cutPlanSheet.findMany({ where: { planId: { in: planIds } }, select: { planId: true, index: true, offcutId: true, cutAt: true } });
  const cut = new Set(sheets.filter((s) => s.cutAt).map((s) => `${s.planId}:${s.index}`));

  // Retalhos do estoque usados como chapa e ainda não cortados: voltam ao estoque.
  const back = sheets.filter((s) => s.offcutId && !s.cutAt).map((s) => s.offcutId!);
  // (reservados para o lote; ou USADO, nos planos aprovados antes de 23/12). Os só escolhidos também ficam livres.
  const freed = await releaseFromLot(tx, lot, me, 'Lote excluído');
  const returned = freed.filter((id) => back.includes(id)).length + (back.length
    ? (await tx.offcut.updateMany({
      where: { id: { in: back }, status: 'USADO', takenFromLotId: null, usedNote: { startsWith: `Lote ${lot.code}, plano v` } },
      data: { status: 'DISPONIVEL', usedNote: null, usedBy: null, usedAt: null },
    })).count
    : 0);
  await tx.offcut.updateMany({ where: { takenFromLotId: lotId }, data: { takenFromLotId: null } });

  // Sobras criadas pelos planos do lote.
  const created = await tx.offcut.findMany({
    where: { sourcePlanId: { in: planIds } },
    select: { id: true, status: true, sourcePlanId: true, sourceSheet: true, _count: { select: { usedInSheets: true } } },
  });
  const drop = created.filter((o) => o.status === 'DISPONIVEL' && !o._count.usedInSheets && !cut.has(`${o.sourcePlanId}:${o.sourceSheet}`)).map((o) => o.id);
  const keep = created.filter((o) => !drop.includes(o.id)).map((o) => o.id);
  if (drop.length) await tx.offcut.deleteMany({ where: { id: { in: drop } } });
  if (keep.length) await tx.offcut.updateMany({ where: { id: { in: keep } }, data: { sourcePlanId: null } });

  // Avarias que já tinham ido para um lote de reposição deste lote voltam a ficar abertas (não acontece no caso comum).
  await tx.damage.updateMany({ where: { replacementLotId: lotId }, data: { replacementLotId: null, status: 'ABERTA' } });

  const pieceIds = (await tx.piece.findMany({ where: { lotId }, select: { id: true } })).map((p) => p.id);
  const packed = pieceIds.length ? (await tx.packItem.deleteMany({ where: { pieceId: { in: pieceIds } } })).count : 0;
  const scans = (await tx.pieceScan.deleteMany({ where: { lotId } })).count;
  await tx.damage.deleteMany({ where: { OR: [{ lotId }, { pieceId: { in: pieceIds } }] } });
  await tx.secondSide.deleteMany({ where: { lotId } });
  await tx.cutPlan.deleteMany({ where: { id: { in: planIds } } }); // chapas e posições vão junto (cascade)
  await tx.lotEvent.deleteMany({ where: { lotId } });
  await tx.piece.deleteMany({ where: { lotId } });
  await tx.lot.delete({ where: { id: lotId } }); // projetos do lote e retalhos reservados se soltam sozinhos
  await tx.import.delete({ where: { id: lot.importId } }); // linhas do arquivo vão junto
  if (lot.import.fileId) {
    const other = await tx.import.count({ where: { fileId: lot.import.fileId } });
    if (!other) await tx.importFile.delete({ where: { id: lot.import.fileId } });
  }

  return {
    code: lot.code,
    status: lot.status,
    pieces: pieceIds.length,
    plans: planIds.length,
    scans,
    packed,
    offcutsReturned: returned,
    offcutsRemoved: drop.length,
    offcutsKept: keep.length,
  };
}
