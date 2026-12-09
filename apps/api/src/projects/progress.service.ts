import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { PackingService } from '../packing/packing.service';
import { expectsStage, STAGES } from '../production/scans.service';

/**
 * Acompanhamento do projeto de ponta a ponta (como a OP do Speedy, por etapa): Dinabox → aprovação → lote →
 * plano de corte → Corte / Duplagem / Fitagem (bipagens) → embalagem → carregamento.
 */
export interface Step {
  key: string;
  label: string;
  /** done = concluída; doing = em andamento; todo = não começou; skip = não se aplica. */
  state: 'done' | 'doing' | 'todo' | 'skip';
  done: number;
  total: number;
  detail: string;
  at?: Date | null;
}

const pct = (d: number, t: number) => (t ? Math.round((d / t) * 100) : 0);
const stateOf = (d: number, t: number): Step['state'] => (!t ? 'skip' : d >= t ? 'done' : d > 0 ? 'doing' : 'todo');
const ACTIVE = ['LIBERADO', 'EM_PRODUCAO', 'COM_PENDENCIAS', 'FINALIZADO'];

@Injectable()
export class ProgressService {
  constructor(private readonly prisma: PrismaService, private readonly packing: PackingService) {}

  /** Projetos em andamento: aprovados, com lote ou com volume ainda não carregado. */
  async list() {
    const projects = await this.prisma.project.findMany({
      where: {
        cancelledAt: null,
        OR: [
          { approvals: { some: { status: { in: ['PENDENTE', 'APROVADO'] } } } },
          { lots: { some: { status: { notIn: ['CANCELADO'] } } } },
          { volumes: { some: {} } },
        ],
      },
      select: { id: true },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    const out = [];
    for (const p of projects) out.push(await this.progress(p.id));
    // Entrega mais próxima primeiro; sem data no fim.
    return out.sort((a, b) => (a.delivery ? a.delivery.getTime() : Infinity) - (b.delivery ? b.delivery.getTime() : Infinity));
  }

  async progress(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true, code: true, name: true, client: true, createdAt: true } });
    if (!project) throw new NotFoundException('Projeto não encontrado.');
    const [imp, approval, lots, volumes, view] = await Promise.all([
      this.prisma.dinaboxImport.findFirst({ where: { projectId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, version: true, raw: true } }),
      this.prisma.projectApproval.findFirst({
        where: { projectId }, orderBy: { requestedAt: 'desc' },
        select: { id: true, status: true, deliveryDate: true, requestedAt: true, decidedAt: true, items: true, decidedBy: { select: { name: true } } },
      }),
      this.prisma.lot.findMany({
        where: { projectId, status: { not: 'CANCELADO' } },
        select: {
          id: true, code: true, status: true, sourceLotId: true, createdAt: true,
          cutPlans: { where: { status: 'APROVADO' }, select: { id: true, approvedAt: true, _count: { select: { sheets: true } } } },
          damages: { where: { status: 'ABERTA' }, select: { id: true } },
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.packVolume.findMany({ where: { projectId }, select: { status: true, closedAt: true, shippedAt: true } }),
      this.packing.projectView(projectId).catch(() => null),
    ]);
    const prodLots = lots.filter((l) => !l.sourceLotId);
    const pid = String((imp?.raw as any)?.project_id ?? '');
    const pieceWhere: Prisma.PieceWhereInput = {
      lot: { status: { not: 'CANCELADO' }, sourceLotId: null },
      OR: [{ lot: { projectId } }, ...(pid ? [{ qrcode: { contains: `qrcode=${pid}-` } }] : [])],
    };
    const pieces = await this.prisma.piece.findMany({
      where: pieceWhere,
      select: { id: true, edgeTop: true, edgeLeft: true, edgeRight: true, edgeBottom: true, notes: true, lot: { select: { status: true } } },
    });
    const scans = pieces.length
      ? await this.prisma.pieceScan.findMany({ where: { pieceId: { in: pieces.map((p) => p.id) } }, select: { pieceId: true, stage: true, createdAt: true } })
      : [];
    const by = new Map<string, Set<string>>();
    const last = new Map<string, Date>();
    for (const s of scans) {
      by.set(s.stage, (by.get(s.stage) ?? new Set()).add(s.pieceId));
      if (!last.has(s.stage) || last.get(s.stage)! < s.createdAt) last.set(s.stage, s.createdAt);
    }

    const steps: Step[] = [];
    steps.push({
      key: 'dinabox', label: 'Projeto (Dinabox)', state: imp ? 'done' : 'skip', done: imp ? 1 : 0, total: imp ? 1 : 0,
      detail: imp ? `versão ${imp.version ?? '-'}` : 'sem Dinabox (lote do CSV do Speedy)', at: imp?.createdAt ?? null,
    });
    const items = (approval?.items as any[] | undefined) ?? [];
    const missing = items.filter((i) => Number(i.missing) > 1e-9).length;
    steps.push({
      key: 'aprovacao', label: 'Aprovação dos chefes',
      state: !approval ? (imp ? 'todo' : 'skip') : approval.status === 'APROVADO' ? 'done' : approval.status === 'PENDENTE' ? 'doing' : 'todo',
      done: approval?.status === 'APROVADO' ? 1 : 0, total: approval || imp ? 1 : 0,
      detail: !approval ? 'não enviado' : approval.status === 'APROVADO'
        ? `aprovado${approval.decidedBy ? ` por ${approval.decidedBy.name}` : ''}${missing ? ` · ${missing} item(ns) em falta no estoque` : ''}`
        : approval.status === 'PENDENTE' ? 'aguardando os chefes' : approval.status.toLowerCase(),
      at: approval?.decidedAt ?? approval?.requestedAt ?? null,
    });
    steps.push({
      key: 'lote', label: 'Lote', state: prodLots.length ? 'done' : approval?.status === 'APROVADO' ? 'todo' : 'todo',
      done: prodLots.length ? 1 : 0, total: 1,
      detail: prodLots.length ? `lote ${prodLots.map((l) => l.code).join(', ')} · ${pieces.length} peça(s)` : 'ainda sem lote',
      at: prodLots[0]?.createdAt ?? null,
    });
    const planned = prodLots.filter((l) => l.cutPlans.length);
    const released = prodLots.filter((l) => ACTIVE.includes(l.status));
    steps.push({
      key: 'plano', label: 'Plano de corte', state: stateOf(planned.length, prodLots.length) === 'skip' ? 'todo' : stateOf(planned.length, prodLots.length),
      done: planned.length, total: prodLots.length,
      detail: prodLots.length ? `${planned.length} de ${prodLots.length} lote(s) com plano aprovado · ${planned.reduce((a, l) => a + l.cutPlans[0]._count.sheets, 0)} chapa(s) · ${released.length} liberado(s)` : '—',
      at: planned.map((l) => l.cutPlans[0].approvedAt).filter(Boolean).sort().pop() ?? null,
    });
    for (const stage of STAGES) {
      const exp = pieces.filter((p) => expectsStage(stage, p));
      const done = exp.filter((p) => by.get(stage)?.has(p.id)).length;
      steps.push({
        key: stage.toLowerCase(), label: stage, state: exp.length ? stateOf(done, exp.length) : 'skip', done, total: exp.length,
        detail: exp.length ? `${done} de ${exp.length} peça(s) bipada(s)` : stage === 'Duplagem' ? 'nenhuma peça para duplar' : '—',
        at: last.get(stage) ?? null,
      });
    }
    const exp = view?.expected ?? [];
    const toPack = exp.reduce((a, e) => a + (e.kind === 'ITEM' ? 1 : e.quantity), 0);
    const packed = exp.reduce((a, e) => a + (e.kind === 'ITEM' ? (e.packed >= e.quantity - 1e-9 ? 1 : 0) : Math.min(e.packed, e.quantity)), 0);
    const closed = volumes.filter((v) => v.status !== 'ABERTO').length;
    steps.push({
      key: 'embalagem', label: 'Embalagem',
      state: toPack ? stateOf(packed, toPack) : volumes.length ? (closed === volumes.length ? 'done' : 'doing') : 'todo',
      done: toPack ? packed : closed, total: toPack || volumes.length,
      detail: `${volumes.length} volume(s), ${closed} fechado(s)${toPack ? ` · ${packed} de ${toPack} item(ns) embalado(s)` : ''}${view ? ` · ${String(Math.round(view.weightKg * 10) / 10).replace('.', ',')} kg` : ''}`,
      at: volumes.map((v) => v.closedAt).filter(Boolean).sort().pop() ?? null,
    });
    const shipped = volumes.filter((v) => v.status === 'EXPEDIDO').length;
    steps.push({
      key: 'carregamento', label: 'Carregamento', state: volumes.length ? stateOf(shipped, volumes.length) : 'todo',
      done: shipped, total: volumes.length, detail: volumes.length ? `${shipped} de ${volumes.length} volume(s) carregado(s)` : '—',
      at: volumes.map((v) => v.shippedAt).filter(Boolean).sort().pop() ?? null,
    });
    // Agenda: entrega e montagem na casa do cliente (pelo projeto ou pelo cartão do quadro com o mesmo nº do Dinabox).
    const agenda = await this.prisma.scheduleEvent.findMany({
      where: { kind: { in: ['ENTREGA', 'MONTAGEM'] }, status: { not: 'CANCELADO' }, OR: [{ projectId }, { card: { dinaboxCode: project.code } }] },
      orderBy: { date: 'asc' }, select: { kind: true, status: true, date: true, endDate: true, doneAt: true, doneNote: true },
    });
    const mont = agenda.filter((e) => e.kind === 'MONTAGEM');
    const ent = agenda.filter((e) => e.kind === 'ENTREGA');
    const fin = (l: typeof agenda) => l.length > 0 && l.every((e) => e.status === 'CONCLUIDO' || e.status === 'PENDENCIA');
    const dm = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const next = agenda.find((e) => e.status === 'AGENDADO' || e.status === 'EM_ANDAMENTO');
    const pend = agenda.filter((e) => e.status === 'PENDENCIA').length;
    steps.push({
      key: 'montagem', label: 'Entrega e montagem',
      state: !agenda.length ? 'todo' : fin(mont.length ? mont : ent) && !mont.some((e) => e.status === 'PENDENCIA') && mont.length ? 'done' : 'doing',
      done: agenda.filter((e) => e.status === 'CONCLUIDO').length, total: agenda.length,
      detail: !agenda.length ? 'Ainda não agendada'
        : [
          ent.length ? `entrega ${fin(ent) ? 'feita' : dm(ent[0].date)}` : null,
          mont.length ? `montagem ${fin(mont) ? 'feita' : dm(mont.find((e) => e.status !== 'CONCLUIDO' && e.status !== 'PENDENCIA')?.date ?? mont[0].date)}` : null,
          pend ? `${pend} com pendência` : null,
          next?.status === 'EM_ANDAMENTO' ? 'em andamento agora' : null,
        ].filter(Boolean).join(' · '),
      at: agenda.map((e) => e.doneAt).filter(Boolean).sort().pop() ?? null,
    });

    const relevant = steps.filter((s) => s.state !== 'skip');
    // Etapa atual = a mais adiantada em andamento; se nenhuma, a primeira que falta depois da última concluída.
    const doing = [...relevant].reverse().find((s) => s.state === 'doing');
    const lastDone = relevant.map((s) => s.state).lastIndexOf('done');
    const current = doing ?? relevant.slice(lastDone + 1).find((s) => s.state !== 'done') ?? relevant.find((s) => s.state !== 'done') ?? null;
    const delivery = approval?.deliveryDate ?? null;
    const daysLeft = delivery ? Math.ceil((new Date(delivery).setHours(23, 59, 59) - Date.now()) / 86400000) : null;
    // % geral: média das etapas que se aplicam (as de peças pesam pelo andamento).
    const overall = relevant.length ? Math.round(relevant.reduce((a, s) => a + (s.state === 'done' ? 100 : pct(s.done, s.total)), 0) / relevant.length) : 0;
    return {
      project,
      steps,
      current: current ? current.label : 'Concluído',
      overall,
      delivery,
      daysLeft,
      late: daysLeft !== null && daysLeft < 0 && current !== null,
      openDamages: lots.reduce((a, l) => a + l.damages.length, 0),
      replacementLots: lots.filter((l) => l.sourceLotId).map((l) => ({ id: l.id, code: l.code, status: l.status })),
      lots: prodLots.map((l) => ({ id: l.id, code: l.code, status: l.status })),
    };
  }
}
