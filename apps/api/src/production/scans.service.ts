import { BoardEventsService } from '../board/board-events.service';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { LotStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { offcutCut, offcutUncut } from '../offcuts/reservations';

/**
 * Etapas da peça na fábrica (Michael, 08/12): Corte (operador da CNC) → Duplagem (se tiver, antes da fita) → Fitagem
 * (coladeira). Todas as peças passam pelo Corte; pela Fitagem, as que têm fita em algum lado; pela Duplagem, as que têm
 * "duplagem" ou "engross..." na observação (Michael, 08/12: o Dinabox manda "encaminha para duplagem ou engrossamento"
 * nas informações da peça; no CSV do Speedy sai "Enc. p/ duplagem." na Observacao).
 */
export const STAGES = ['Corte', 'Duplagem', 'Fitagem'] as const;
export type Stage = (typeof STAGES)[number];

/** Lote em que dá para bipar. Liberado passa a Em produção na primeira bipagem. */
const SCANNABLE: LotStatus[] = ['LIBERADO', 'EM_PRODUCAO', 'COM_PENDENCIAS'];

type StagePiece = { edgeTop: string | null; edgeLeft: string | null; edgeRight: string | null; edgeBottom: string | null; notes: string | null };

const hasEdge = (p: StagePiece) =>
  [p.edgeTop, p.edgeLeft, p.edgeRight, p.edgeBottom].some((e) => !!e && e.trim() !== '' && e.trim() !== '0');

/** "Enc. p/ duplagem.", "encaminha para duplagem", "engrossamento", "Engrosso"... (sem acento, maiúscula ou minúscula). */
export const goesToDoubling = (notes: string | null | undefined) =>
  /duplag|engross/.test((notes ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());

export function expectsStage(stage: string, p: StagePiece) {
  if (stage === 'Corte') return true;
  if (stage === 'Fitagem') return hasEdge(p);
  if (stage === 'Duplagem') return goesToDoubling(p.notes);
  return false;
}

const pieceSelect = {
  id: true, externalId: true, name: true, lengthMm: true, widthMm: true, thicknessMm: true, moduleCode: true, furnitureName: true,
  edgeTop: true, edgeLeft: true, edgeRight: true, edgeBottom: true, notes: true, materialRaw: true,
  lot: { select: { id: true, code: true, status: true, sourceLotId: true, project: { select: { code: true, name: true, client: true } } } },
} satisfies Prisma.PieceSelect;

@Injectable()
export class ScansService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly board: BoardEventsService) {}

  private userOf(tx: Prisma.TransactionClient, id: string) {
    return tx.user.findUniqueOrThrow({ where: { id }, select: { id: true, name: true } });
  }

  private checkStage(stage: string): Stage {
    if (!STAGES.includes(stage as Stage)) throw new BadRequestException('Etapa inválida.');
    return stage as Stage;
  }

  /**
   * Bipa a peça (código de barras da etiqueta = ID da peça, "Nome do Ficheiro"). Se o mesmo código existir em mais de
   * um lote em produção (ex.: lote de reposição de avaria), usa o lote informado ou pede para escolher.
   */
  async scan(code: string, stageIn: string, userId: string, lotId?: string | null) {
    const stage = this.checkStage(stageIn);
    const c = code.trim();
    if (!c) throw new BadRequestException('Código vazio.');
    const all = await this.prisma.piece.findMany({ where: { externalId: c }, select: pieceSelect });
    if (!all.length) throw new NotFoundException(`Peça ${c} não encontrada em nenhum lote.`);
    let cands = all.filter((p) => SCANNABLE.includes(p.lot.status));
    if (lotId) cands = cands.filter((p) => p.lot.id === lotId);
    if (!cands.length) {
      const st = [...new Set(all.map((p) => `lote ${p.lot.code} (${p.lot.status.toLowerCase().replace(/_/g, ' ')})`))].join(', ');
      throw new BadRequestException(`Peça ${c} não está em lote liberado para produção: ${st}.`);
    }
    if (cands.length > 1) {
      return { result: 'choose' as const, options: cands.map((p) => ({ lotId: p.lot.id, lotCode: p.lot.code, replacement: !!p.lot.sourceLotId })) };
    }
    const piece = cands[0];
    const out = await this.prisma.$transaction(async (tx) => {
      const prev = await tx.pieceScan.findUnique({ where: { pieceId_stage: { pieceId: piece.id, stage } }, include: { user: { select: { name: true } } } });
      if (prev) return { result: 'repeated' as const, scan: prev };
      const scan = await tx.pieceScan.create({ data: { pieceId: piece.id, lotId: piece.lot.id, stage, userId }, include: { user: { select: { name: true } } } });
      if (stage === 'Corte') await this.offcutsAllCut(tx, piece.id, { id: userId, name: scan.user.name });
      if (piece.lot.status === 'LIBERADO') {
        await tx.lot.update({ where: { id: piece.lot.id }, data: { status: 'EM_PRODUCAO' } });
        await tx.lotEvent.create({ data: { lotId: piece.lot.id, userId, type: 'status', fromStatus: 'LIBERADO', toStatus: 'EM_PRODUCAO', note: `Primeira peça bipada (${stage})` } });
      }
      return { result: 'ok' as const, scan };
    });
    const progress = await this.lotProgress(piece.lot.id);
    if (out.result === 'ok' && stage === 'Corte') await this.cutFinished(piece.lot.id, !!piece.lot.sourceLotId, progress, userId);
    return {
      ...out,
      piece: { ...piece, expected: expectsStage(stage, piece) },
      stage,
      progress: progress.stages.find((s) => s.stage === stage),
    };
  }

  /** Quem bipa peça por peça: quando a última peça de um retalho é cortada, o retalho sai do estoque. */
  private async offcutsAllCut(tx: Prisma.TransactionClient, pieceId: string, me: { id: string; name: string }) {
    const sheets = await tx.cutPlanSheet.findMany({
      where: { offcutId: { not: null }, cutAt: null, plan: { status: 'APROVADO' }, placements: { some: { pieceId } } }, select: { id: true, placements: { select: { pieceId: true } } },
    });
    for (const s of sheets) {
      const ids = [...new Set(s.placements.map((p) => p.pieceId))];
      if ((await tx.pieceScan.count({ where: { stage: 'Corte', pieceId: { in: ids } } })) === ids.length) await offcutCut(tx, s.id, me);
    }
  }

  /** Última peça do lote cortada: avisa o quadro (lote de avaria não conta). */
  private async cutFinished(lotId: string, replacement: boolean, progress: Awaited<ReturnType<ScansService['lotProgress']>>, userId: string) {
    if (replacement) return;
    const cut = progress.stages.find((s) => s.stage === 'Corte');
    if (cut && cut.expected > 0 && cut.scanned >= cut.expected) {
      const lot = await this.prisma.lot.findUnique({ where: { id: lotId }, select: { projectId: true, code: true } });
      if (lot) await this.board.projectEvent(lot.projectId, `Corte do lote ${lot.code} terminado: todas as peças cortadas.`, await this.board.actor(userId), 'CORTE');
    }
  }

  // ---------- Corte por chapa (Michael 09/12: o pessoal da CNC marca a chapa cortada em vez de bipar peça por peça) ----------

  /** Lotes liberados/em produção com o plano aprovado: chapas para marcar como cortadas, com o desenho das peças. */
  async cutSheets(lotId?: string) {
    const plans = await this.prisma.cutPlan.findMany({
      where: { status: 'APROVADO', lot: { status: { in: SCANNABLE }, ...(lotId ? { id: lotId } : {}) } },
      orderBy: { lot: { code: 'asc' } },
      select: {
        id: true, version: true,
        lot: { select: { id: true, code: true, status: true, sourceLotId: true, project: { select: { code: true, name: true, client: true } } } },
        sheets: {
          orderBy: { index: 'asc' },
          select: {
            id: true, index: true, lengthMm: true, widthMm: true, cutAt: true, glossyUp: true, offcut: { select: { code: true, location: true, takenFromLotId: true, status: true, usedBy: true, usedNote: true } },
            cutBy: { select: { name: true } }, material: { select: { name: true, code: true, glossySide: true } },
            placements: { select: { xMm: true, yMm: true, lengthMm: true, widthMm: true, piece: { select: { externalId: true, name: true } } } },
          },
        },
      },
    });
    return plans.map((p) => ({
      planId: p.id, version: p.version, lot: p.lot,
      cut: p.sheets.filter((s) => s.cutAt).length,
      sheets: p.sheets.map((s) => ({
        id: s.id, index: s.index, lengthMm: Number(s.lengthMm), widthMm: Number(s.widthMm), cutAt: s.cutAt, cutBy: s.cutBy?.name ?? null,
        offcut: !!s.offcut, offcutCode: s.offcut?.code ?? null, offcutLocation: s.offcut?.location ?? null,
        offcutMissing: s.offcut && s.offcut.takenFromLotId === p.lot.id ? { status: s.offcut.status, usedBy: s.offcut.usedBy, usedNote: s.offcut.usedNote } : null,
        material: s.material, glossyUp: s.material.glossySide ? s.glossyUp : undefined, pieces: s.placements.length,
        placements: s.placements.map((x) => ({ x: Number(x.xMm), y: Number(x.yMm), l: Number(x.lengthMm), w: Number(x.widthMm), code: x.piece.externalId, name: x.piece.name })),
      })),
    }));
  }

  /**
   * Marca a chapa como cortada: todas as peças dela ganham o Corte (como se tivessem sido bipadas).
   * Desmarcar tira o Corte dessas peças: quem marcou desfaz em até 1 hora; o gestor (lots.status) a qualquer hora.
   */
  async markSheet(sheetId: string, done: boolean, user: { id: string; permissions: string[] }) {
    const sheet = await this.prisma.cutPlanSheet.findUnique({
      where: { id: sheetId },
      include: { plan: { select: { status: true, lot: { select: { id: true, code: true, status: true, sourceLotId: true } } } }, placements: { select: { pieceId: true } } },
    });
    if (!sheet) throw new NotFoundException('Chapa não encontrada.');
    const lot = sheet.plan.lot;
    if (sheet.plan.status !== 'APROVADO') throw new BadRequestException('Este plano não é o aprovado do lote.');
    if (!SCANNABLE.includes(lot.status)) throw new BadRequestException(`O lote ${lot.code} não está liberado para produção.`);
    const pieceIds = [...new Set(sheet.placements.map((p) => p.pieceId))];
    if (done) {
      if (sheet.cutAt) return this.cutSheets(lot.id).then((r) => r[0]);
      await this.prisma.$transaction(async (tx) => {
        await tx.cutPlanSheet.update({ where: { id: sheetId }, data: { cutAt: new Date(), cutById: user.id } });
        await offcutCut(tx, sheetId, await this.userOf(tx, user.id));
        await tx.pieceScan.createMany({ data: pieceIds.map((pieceId) => ({ pieceId, lotId: lot.id, stage: 'Corte', userId: user.id })), skipDuplicates: true });
        if (lot.status === 'LIBERADO') {
          await tx.lot.update({ where: { id: lot.id }, data: { status: 'EM_PRODUCAO' } });
          await tx.lotEvent.create({ data: { lotId: lot.id, userId: user.id, type: 'status', fromStatus: 'LIBERADO', toStatus: 'EM_PRODUCAO', note: `Primeira chapa cortada (chapa ${sheet.index})` } });
        }
      });
      await this.audit.log({ userId: user.id, action: 'chapa-cortada', entity: 'lot', entityId: lot.id, details: { chapa: sheet.index, pecas: pieceIds.length } });
      await this.cutFinished(lot.id, !!lot.sourceLotId, await this.lotProgress(lot.id), user.id);
    } else {
      if (!sheet.cutAt) return this.cutSheets(lot.id).then((r) => r[0]);
      const own = sheet.cutById === user.id && Date.now() - sheet.cutAt.getTime() < 3600_000;
      if (!own && !user.permissions.includes('lots.status')) throw new ForbiddenException('Só quem marcou (na mesma hora) ou o gestor pode desmarcar a chapa.');
      // Peça com quantidade > 1 pode estar em outra chapa já cortada: essa continua com o Corte.
      const elsewhere = await this.prisma.cutPlanPlacement.findMany({
        where: { pieceId: { in: pieceIds }, sheet: { planId: sheet.planId, id: { not: sheetId }, cutAt: { not: null } } }, select: { pieceId: true },
      });
      const keep = new Set(elsewhere.map((e) => e.pieceId));
      await this.prisma.$transaction(async (tx) => {
        await tx.cutPlanSheet.update({ where: { id: sheetId }, data: { cutAt: null, cutById: null } });
        await offcutUncut(tx, sheetId, await this.userOf(tx, user.id));
        await tx.pieceScan.deleteMany({ where: { pieceId: { in: pieceIds.filter((id) => !keep.has(id)) }, stage: 'Corte' } });
      });
      await this.audit.log({ userId: user.id, action: 'chapa-desmarcada', entity: 'lot', entityId: lot.id, details: { chapa: sheet.index, pecas: pieceIds.length } });
    }
    return (await this.cutSheets(lot.id))[0];
  }

  /** Desfaz uma bipagem (bipou errado). Quem bipou desfaz em até 1 hora; gestor (lots.status) a qualquer hora. */
  async undo(id: string, user: { id: string; permissions: string[] }) {
    const s = await this.prisma.pieceScan.findUnique({ where: { id }, include: { piece: { select: { externalId: true } } } });
    if (!s) throw new NotFoundException('Bipagem não encontrada.');
    const own = s.userId === user.id && Date.now() - s.createdAt.getTime() < 3600_000;
    if (!own && !user.permissions.includes('lots.status')) throw new ForbiddenException('Só quem bipou (na mesma hora) ou o gestor pode desfazer.');
    await this.prisma.$transaction(async (tx) => {
      await tx.pieceScan.delete({ where: { id } });
      if (s.stage !== 'Corte') return;
      const sheets = await tx.cutPlanSheet.findMany({ where: { offcutId: { not: null }, cutAt: null, plan: { status: 'APROVADO' }, placements: { some: { pieceId: s.pieceId } } }, select: { id: true } });
      if (sheets.length) {
        const me = await this.userOf(tx, user.id);
        for (const x of sheets) await offcutUncut(tx, x.id, me);
      }
    });
    await this.audit.log({ userId: user.id, action: 'desfazer-bipagem', entity: 'lot', entityId: s.lotId, details: { peca: s.piece.externalId, etapa: s.stage, bipadoEm: s.createdAt } });
    return { ok: true };
  }

  /** Andamento do lote por etapa: esperadas (pela regra), bipadas, e as que faltam. */
  async lotProgress(lotId: string) {
    const lot = await this.prisma.lot.findUnique({ where: { id: lotId }, select: { id: true, code: true, status: true } });
    if (!lot) throw new NotFoundException('Lote não encontrado.');
    const pieces = await this.prisma.piece.findMany({ where: { lotId }, select: { id: true, edgeTop: true, edgeLeft: true, edgeRight: true, edgeBottom: true, notes: true } });
    const scans = await this.prisma.pieceScan.findMany({ where: { lotId }, select: { pieceId: true, stage: true } });
    const by = new Map<string, Set<string>>();
    for (const s of scans) by.set(s.stage, (by.get(s.stage) ?? new Set()).add(s.pieceId));
    return {
      lot,
      total: pieces.length,
      stages: STAGES.map((stage) => {
        const done = by.get(stage) ?? new Set<string>();
        const expected = pieces.filter((p) => expectsStage(stage, p));
        return {
          stage,
          expected: expected.length,
          scanned: done.size,
          doneExpected: expected.filter((p) => done.has(p.id)).length,
          // Lote sem peça para duplar (ex.: arquivo antigo): a Duplagem só conta o que foi bipado.
          optional: stage === 'Duplagem' && !expected.length,
        };
      }),
    };
  }

  /** Últimas bipagens (tela do operador), opcionalmente de uma etapa. */
  async recent(stage?: string, limit = 30) {
    return this.prisma.pieceScan.findMany({
      where: stage ? { stage: this.checkStage(stage) } : {},
      orderBy: { createdAt: 'desc' }, take: Math.min(Math.max(limit, 1), 200),
      include: { user: { select: { name: true } }, piece: { select: { externalId: true, name: true, lengthMm: true, widthMm: true } }, lot: { select: { id: true, code: true } } },
    });
  }

  /** Peças do lote com as etapas bipadas (lista "o que falta"). */
  async lotPieces(lotId: string, stage: string) {
    const st = this.checkStage(stage);
    const pieces = await this.prisma.piece.findMany({
      where: { lotId }, orderBy: { externalId: 'asc' },
      select: { id: true, externalId: true, name: true, lengthMm: true, widthMm: true, moduleCode: true, materialRaw: true, edgeTop: true, edgeLeft: true, edgeRight: true, edgeBottom: true, notes: true, scans: { where: { stage: st }, select: { id: true, createdAt: true, user: { select: { name: true } } } } },
    });
    return pieces.map(({ scans, edgeTop, edgeLeft, edgeRight, edgeBottom, ...p }) => ({
      ...p, expected: expectsStage(st, { edgeTop, edgeLeft, edgeRight, edgeBottom, notes: p.notes }), scan: scans[0] ?? null,
    }));
  }
}
