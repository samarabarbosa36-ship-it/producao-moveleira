import { BoardEventsService } from '../board/board-events.service';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { LotStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';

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
      if (piece.lot.status === 'LIBERADO') {
        await tx.lot.update({ where: { id: piece.lot.id }, data: { status: 'EM_PRODUCAO' } });
        await tx.lotEvent.create({ data: { lotId: piece.lot.id, userId, type: 'status', fromStatus: 'LIBERADO', toStatus: 'EM_PRODUCAO', note: `Primeira peça bipada (${stage})` } });
      }
      return { result: 'ok' as const, scan };
    });
    const progress = await this.lotProgress(piece.lot.id);
    // Última peça do lote bipada no Corte: avisa o quadro (lote de avaria não conta).
    if (out.result === 'ok' && stage === 'Corte' && !piece.lot.sourceLotId) {
      const cut = progress.stages.find((s) => s.stage === 'Corte');
      if (cut && cut.expected > 0 && cut.scanned >= cut.expected) {
        const lot = await this.prisma.lot.findUnique({ where: { id: piece.lot.id }, select: { projectId: true, code: true } });
        if (lot) await this.board.projectEvent(lot.projectId, `Corte do lote ${lot.code} terminado: todas as peças bipadas.`, await this.board.actor(userId), 'CORTE');
      }
    }
    return {
      ...out,
      piece: { ...piece, expected: expectsStage(stage, piece) },
      stage,
      progress: progress.stages.find((s) => s.stage === stage),
    };
  }

  /** Desfaz uma bipagem (bipou errado). Quem bipou desfaz em até 1 hora; gestor (lots.status) a qualquer hora. */
  async undo(id: string, user: { id: string; permissions: string[] }) {
    const s = await this.prisma.pieceScan.findUnique({ where: { id }, include: { piece: { select: { externalId: true } } } });
    if (!s) throw new NotFoundException('Bipagem não encontrada.');
    const own = s.userId === user.id && Date.now() - s.createdAt.getTime() < 3600_000;
    if (!own && !user.permissions.includes('lots.status')) throw new ForbiddenException('Só quem bipou (na mesma hora) ou o gestor pode desfazer.');
    await this.prisma.pieceScan.delete({ where: { id } });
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
