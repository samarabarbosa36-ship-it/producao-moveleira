import { validateMachining } from './machining-edit';
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import { LotStatus, Prisma } from '@prisma/client';
import type { Response } from 'express';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { NO_PROJECT_CODE } from '../imports/imports.service';
import { closeLotOffcuts, describeTaken, missingForLot, offcutsInPlan, releaseFromLot, reserveForLot } from '../offcuts/reservations';
import { deleteLot } from './lot-delete';
import { canTransition, LOT_STATUS_LABELS, LOT_TRANSITIONS } from './lot-status';

@Controller('lots')
export class LotsController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get('statuses')
  statuses() {
    return Object.entries(LOT_STATUS_LABELS).map(([key, label]) => ({
      key, label, next: LOT_TRANSITIONS[key as LotStatus],
    }));
  }

  @Get()
  @RequirePermissions('lots.view')
  async list(
    @Query('status') status?: string,
    @Query('projectId') projectId?: string,
    @Query('q') q?: string,
    @Query('tipo') tipo?: string,
  ) {
    const where: Prisma.LotWhereInput = {
      status: status && status in LOT_STATUS_LABELS ? (status as LotStatus) : undefined,
      projectId: projectId || undefined,
      // tipo=avaria: só lotes de reposição (criados na tela Avarias); tipo=normal: só lotes vindos do CSV.
      sourceLotId: tipo === 'avaria' ? { not: null } : tipo === 'normal' ? null : undefined,
      // tipo=manual: lotes criados em "Criar lote manual" (peças digitadas).
      origin: tipo === 'manual' ? 'MANUAL' : undefined,
      OR: q
        ? [
            { code: { contains: q, mode: 'insensitive' } },
            { name: { contains: q, mode: 'insensitive' } },
            { client: { contains: q, mode: 'insensitive' } },
            { project: { code: { contains: q, mode: 'insensitive' } } },
            { project: { name: { contains: q, mode: 'insensitive' } } },
          ]
        : undefined,
    };
    const lots = await this.prisma.lot.findMany({
      where,
      include: {
        project: { select: { id: true, code: true, name: true } },
        import: { select: { createdBy: { select: { name: true } }, file: { select: { fileName: true } } } },
        sourceLot: { select: { id: true, code: true } },
        projects: { select: { project: { select: { id: true, code: true, name: true, client: true } } } },
        cutPlans: { where: { status: { in: ['RASCUNHO', 'APROVADO'] } }, select: { id: true, status: true, version: true }, orderBy: { version: 'desc' }, take: 1 },
        _count: { select: { pieces: true, reservedOffcuts: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const materials = await this.prisma.piece.groupBy({
      by: ['lotId', 'materialRaw'],
      where: { lotId: { in: lots.map((l) => l.id) } },
      _count: true,
    });
    return lots.map((l) => ({
      ...l,
      materials: materials.filter((m) => m.lotId === l.id).map((m) => ({ name: m.materialRaw, pieces: m._count })),
    }));
  }

  @Get(':id')
  @RequirePermissions('lots.view')
  async get(@Param('id') id: string) {
    const lot = await this.prisma.lot.findUnique({
      where: { id },
      include: {
        project: true,
        projects: { include: { project: { select: { id: true, code: true, name: true, client: true } } } },
        import: {
          select: {
            id: true, delimiter: true, encoding: true, createdAt: true, confirmedAt: true, mapping: true,
            createdBy: { select: { name: true } },
            file: { select: { id: true, fileName: true, sizeBytes: true, sha256: true } },
          },
        },
        events: { include: { user: { select: { name: true } } }, orderBy: { at: 'asc' } },
        sourceLot: { select: { id: true, code: true } },
        replacements: { select: { id: true, code: true, status: true }, orderBy: { createdAt: 'asc' } },
        reservedOffcuts: { include: { material: { select: { id: true, code: true, name: true } } }, orderBy: { code: 'asc' } },
        _count: { select: { damages: { where: { status: 'ABERTA' } } } },
      },
    });
    if (!lot) throw new NotFoundException('Lote não encontrado.');
    const pieces = await this.prisma.piece.findMany({
      where: { lotId: id },
      omit: { machining: true },
      include: { material: { select: { id: true, code: true, name: true } }, importRow: { select: { rowNumber: true } } },
      orderBy: { importRow: { rowNumber: 'asc' } },
    });
    // Quantidade de usinagens por peça, contada no banco sem trafegar o JSON completo.
    const counts: { id: string; n: number }[] = await this.prisma.$queryRaw`
      SELECT p.id, COALESCE(SUM(jsonb_array_length(f.value)), 0)::int AS n
      FROM "Piece" p
      LEFT JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(p.machining) = 'object' THEN p.machining ELSE '{}'::jsonb END) f
        ON jsonb_typeof(f.value) = 'array'
      WHERE p."lotId" = ${id}
      GROUP BY p.id`;
    const byId = new Map(counts.map((c) => [c.id, c.n]));
    return {
      ...lot,
      missingOffcuts: await missingForLot(this.prisma, id),
      events: lot.events.map((e) => ({ ...e, id: e.id.toString() })),
      pieces: pieces.map((p) => ({ ...p, machiningCount: byId.get(p.id) ?? 0 })),
    };
  }

  /**
   * Excluir o lote de vez, em qualquer etapa (até com plano aprovado). Só quem tem "lots.delete".
   * Pede o número do lote digitado (confirmação) e o motivo; fica registrado no log de auditoria.
   */
  @Delete(':id')
  @RequirePermissions('lots.delete')
  async remove(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const reason = str(body, 'reason', { max: 500 })?.trim();
    const confirm = str(body, 'confirm', { max: 50 })?.trim();
    if (!reason || reason.length < 3) throw new BadRequestException('Escreva o motivo da exclusão.');
    return this.prisma.$transaction(
      async (tx) => {
        const lot = await tx.lot.findUnique({ where: { id }, select: { code: true, projectId: true, name: true } });
        if (!lot) throw new NotFoundException('Lote não encontrado.');
        if (confirm !== lot.code) throw new BadRequestException(`Para confirmar, digite o número do lote (${lot.code}).`);
        const r = await deleteLot(tx, id, me);
        await this.audit.log({ userId: me.id, action: 'excluir_lote', entity: 'lot', entityId: id, details: { ...r, projectId: lot.projectId, name: lot.name, motivo: reason } }, tx);
        return { ok: true, ...r };
      },
      { isolationLevel: 'Serializable', timeout: 60_000 },
    );
  }

  @Get(':id/pieces/:pieceId')
  @RequirePermissions('lots.view')
  async piece(@Param('id') id: string, @Param('pieceId') pieceId: string) {
    const p = await this.prisma.piece.findFirst({
      where: { id: pieceId, lotId: id },
      include: { material: true, importRow: { select: { rowNumber: true, original: true, overrides: true } } },
    });
    if (!p) throw new NotFoundException('Peça não encontrada.');
    return { ...p, ...(await this.edgeInfo(id, p.importRow.original)) };
  }

  /** Fitas que o lote usa (para escolher) e as fitas como vieram do Speedy (para desfazer uma alteração). */
  private async edgeInfo(lotId: string, original: unknown) {
    const rows = await this.prisma.piece.findMany({ where: { lotId }, select: { edgeTop: true, edgeLeft: true, edgeRight: true, edgeBottom: true } });
    const count = new Map<string, number>();
    for (const r of rows) for (const v of [r.edgeTop, r.edgeLeft, r.edgeRight, r.edgeBottom]) if (v?.trim()) count.set(v.trim(), (count.get(v.trim()) ?? 0) + 1);
    const o = original && typeof original === 'object' ? (original as Record<string, string>) : {};
    const get = (k: string) => (o[k] ?? '').trim() || null;
    return {
      edgeOptions: [...count.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v),
      speedyEdges: { edgeTop: get('Top'), edgeLeft: get('Left'), edgeRight: get('Right'), edgeBottom: get('Bottom') },
    };
  }

  /**
   * Alterar as fitas de uma peça. Lados no padrão do Speedy (peça em pé): edgeLeft/edgeRight = lados do
   * comprimento, edgeTop/edgeBottom = lados da largura. Vazio = sem fita. Fica no log de auditoria.
   */
  @Post(':id/pieces/:pieceId/edges')
  @RequirePermissions('cutplans.manage')
  async setEdges(@Param('id') id: string, @Param('pieceId') pieceId: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const p = await this.prisma.piece.findFirst({ where: { id: pieceId, lotId: id }, include: { lot: { select: { status: true } } } });
    if (!p) throw new NotFoundException('Peça não encontrada.');
    if (p.lot.status === 'FINALIZADO' || p.lot.status === 'CANCELADO') throw new BadRequestException('O lote já foi encerrado; as fitas não podem mais ser alteradas.');
    const keys = ['edgeTop', 'edgeLeft', 'edgeRight', 'edgeBottom'] as const;
    const data: Partial<Record<(typeof keys)[number], string | null>> = {};
    for (const k of keys) {
      if (body?.[k] === undefined) continue;
      data[k] = str(body, k, { max: 100 })?.trim() || null;
    }
    const changes = Object.fromEntries(keys.filter((k) => k in data && data[k] !== p[k]).map((k) => [k, { de: p[k], para: data[k] }]));
    if (!Object.keys(changes).length) return { ok: true, changed: 0 };
    await this.prisma.piece.update({ where: { id: pieceId }, data });
    await this.audit.log({ userId: me.id, action: 'alterar_fitas', entity: 'piece', entityId: pieceId, details: { peca: p.externalId, ...changes } });
    return { ok: true, changed: Object.keys(changes).length };
  }

  /**
   * Alterar as usinagens de uma peça (adicionar, tirar, mudar furos e rasgos; tirar contornos). O G-code usa
   * na hora a usinagem nova. A anterior fica no log de auditoria e a original no CSV importado.
   */
  @Post(':id/pieces/:pieceId/machining')
  @RequirePermissions('cutplans.manage')
  async setMachining(@Param('id') id: string, @Param('pieceId') pieceId: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const p = await this.prisma.piece.findFirst({ where: { id: pieceId, lotId: id }, include: { lot: { select: { status: true } } } });
    if (!p) throw new NotFoundException('Peça não encontrada.');
    if (p.lot.status === 'FINALIZADO' || p.lot.status === 'CANCELADO') throw new BadRequestException('O lote já foi encerrado; as usinagens não podem mais ser alteradas.');
    const machining = validateMachining(body?.machining);
    const count = (m: unknown) => Object.values((m as Record<string, unknown>) ?? {}).reduce((a: number, v) => a + (Array.isArray(v) ? v.length : 0), 0);
    await this.prisma.piece.update({ where: { id: pieceId }, data: { machining: machining as Prisma.InputJsonValue } });
    await this.audit.log({ userId: me.id, action: 'alterar_usinagens', entity: 'piece', entityId: pieceId, details: { peca: p.externalId, antes: p.machining, quantidadeAntes: count(p.machining), quantidadeDepois: count(machining), nota: str(body, 'note', { max: 300 }) } });
    return { ok: true, operations: count(machining) };
  }

  /** Baixa o arquivo CSV original, exatamente como foi importado. */
  @Get(':id/original')
  @RequirePermissions('lots.view')
  async original(@Param('id') id: string, @Res() res: Response) {
    const lot = await this.prisma.lot.findUnique({ where: { id }, include: { import: { include: { file: true } } } });
    if (!lot) throw new NotFoundException('Lote não encontrado.');
    const f = lot.import.file;
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
    res.setHeader('X-Content-SHA256', f.sha256);
    res.send(Buffer.from(f.content));
  }

  /** Liga o lote a um ou mais projetos (o primeiro é o principal) ou a nenhum. */
  @Post(':id/projects')
  @RequirePermissions('lots.status')
  async setProjects(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const lot = await this.prisma.lot.findUnique({ where: { id }, include: { project: { select: { code: true } }, projects: { select: { projectId: true } } } });
    if (!lot) throw new NotFoundException('Lote não encontrado.');
    const raw: unknown = body?.projectIds;
    if (!Array.isArray(raw) || raw.some((x) => typeof x !== 'string')) throw new BadRequestException('Informe a lista de projetos.');
    const ids = [...new Set(raw as string[])];
    if (ids.length > 50) throw new BadRequestException('No máximo 50 projetos por lote.');
    const found = await this.prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, cancelledAt: true } });
    if (found.length !== ids.length) throw new BadRequestException('Projeto não encontrado.');
    const already = new Set(lot.projects.map((p) => p.projectId));
    if (found.some((p) => p.cancelledAt && !already.has(p.id))) throw new BadRequestException('Projeto cancelado não pode receber lote.');
    if (found.some((p) => p.code === NO_PROJECT_CODE)) throw new BadRequestException('Escolha projetos reais ou deixe a lista vazia.');
    return this.prisma.$transaction(async (tx) => {
      let main = ids[0];
      if (!main) {
        const none = await tx.project.upsert({ where: { code: NO_PROJECT_CODE }, update: {}, create: { code: NO_PROJECT_CODE, name: 'Sem projeto', notes: 'Lotes criados sem projeto.' } });
        main = none.id;
      }
      const final = ids.length ? ids : [main];
      await tx.lotProject.deleteMany({ where: { lotId: id, projectId: { notIn: final } } });
      await tx.lotProject.createMany({ data: final.map((projectId) => ({ lotId: id, projectId })), skipDuplicates: true });
      await tx.lot.update({ where: { id }, data: { projectId: main } });
      await this.audit.log({ userId: me.id, action: 'projetos_do_lote', entity: 'lot', entityId: id, details: { antes: lot.projects.map((p) => p.projectId), depois: final } }, tx);
      return { ok: true, projectId: main, projectIds: final };
    });
  }

  /** Nome, previsão de entrega e observações do lote. */
  @Patch(':id/dados')
  @RequirePermissions('cutplans.manage')
  async setInfo(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    if (!(await this.prisma.lot.findUnique({ where: { id } }))) throw new NotFoundException('Lote não encontrado.');
    const data: Prisma.LotUpdateInput = {};
    if ('name' in (body ?? {})) data.name = str(body, 'name', { max: 120 }) || null;
    if ('notes' in (body ?? {})) data.notes = str(body, 'notes', { max: 2000 }) || null;
    if ('dueDate' in (body ?? {})) {
      const d = body.dueDate;
      if (d && !(typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d))) throw new BadRequestException('Data de entrega inválida.');
      data.dueDate = d ? new Date(`${d.slice(0, 10)}T12:00:00`) : null;
    }
    const lot = await this.prisma.lot.update({ where: { id }, data });
    await this.audit.log({ userId: me.id, action: 'alterar_dados', entity: 'lot', entityId: id, details: data as Record<string, unknown> });
    return lot;
  }

  /**
   * Retalhos escolhidos para o lote (Michael 18/12): o plano de corte encaixa peças neles primeiro; o que não
   * couber vai para chapa inteira (ou outros retalhos, se marcado). Troca a lista inteira.
   */
  @Put(':id/retalhos')
  @RequirePermissions('cutplans.manage')
  async setOffcuts(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const ids: string[] = Array.isArray(body?.offcutIds) ? [...new Set<string>(body.offcutIds.filter((x: unknown) => typeof x === 'string'))].slice(0, 200) : [];
    return this.prisma.$transaction(async (tx) => {
      const lot = await tx.lot.findUnique({ where: { id } });
      if (!lot) throw new NotFoundException('Lote não encontrado.');
      await reserveForLot(tx, lot, ids, me, { auto: false, strict: true, note: 'Escolhido para o lote' });
      // Desmarcado: se o plano de agora ainda usa, continua guardado até gerar outro plano; senão fica livre.
      const inPlan = [...(await offcutsInPlan(tx, id))];
      await tx.offcut.updateMany({ where: { reservedLotId: id, id: { in: inPlan, notIn: ids } }, data: { reservedAuto: true } });
      await releaseFromLot(tx, lot, me, 'Tirado da escolha do lote', { id: { notIn: [...ids, ...inPlan] } });
      await this.audit.log({ userId: me.id, action: 'retalhos_do_lote', entity: 'lot', entityId: id, details: { retalhos: ids.length } }, tx);
      return { ok: true, count: ids.length };
    });
  }

  @Post(':id/status')
  @RequirePermissions('lots.status')
  async changeStatus(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const to = body?.status as LotStatus;
    if (!(to in LOT_STATUS_LABELS)) throw new BadRequestException('Status inválido.');
    const note = str(body, 'note', { max: 1000 });
    if ((to === 'CANCELADO' || to === 'COM_PENDENCIAS') && !note) {
      throw new BadRequestException('Informe a justificativa.');
    }
    if (to === 'LIBERADO' && !me.permissions.includes('lots.release')) {
      throw new ForbiddenException('Você não tem permissão para liberar lotes para produção.');
    }
    return this.prisma.$transaction(async (tx) => {
      const lot = await tx.lot.findUnique({ where: { id } });
      if (!lot) throw new NotFoundException('Lote não encontrado.');
      if ((to === 'AGUARDANDO_LIBERACAO' || to === 'LIBERADO') && !(await tx.cutPlan.findFirst({ where: { lotId: id, status: 'APROVADO' } }))) {
        throw new BadRequestException('O lote precisa de um plano de corte aprovado antes de seguir para liberação.');
      }
      if (!canTransition(lot.status, to)) {
        throw new BadRequestException(
          `Não é possível passar de "${LOT_STATUS_LABELS[lot.status]}" para "${LOT_STATUS_LABELS[to]}".`,
        );
      }
      if (to === 'LIBERADO') {
        const missing = await missingForLot(tx, id);
        if (missing.length) {
          throw new BadRequestException(`O plano usa retalho que não está mais guardado para este lote: ${await describeTaken(tx, missing.map((o) => o.id))}. Gere o plano de corte de novo.`);
        }
      }
      // Atualização condicional: se outro usuário mudou o status ao mesmo tempo, nada é gravado.
      const r = await tx.lot.updateMany({ where: { id, status: lot.status }, data: { status: to } });
      if (r.count !== 1) throw new BadRequestException('O lote foi alterado por outro usuário. Recarregue a página.');
      await tx.lotEvent.create({ data: { lotId: id, userId: me.id, type: 'status', fromStatus: lot.status, toStatus: to, note } });
      // Lote cancelado ou terminado devolve os retalhos reservados que não foram usados.
      if (to === 'CANCELADO' || to === 'FINALIZADO') await closeLotOffcuts(tx, lot, to, me);
      await this.audit.log({ userId: me.id, action: 'status', entity: 'lot', entityId: id, details: { de: lot.status, para: to, note } }, tx);
      return { ok: true, status: to };
    });
  }
}
