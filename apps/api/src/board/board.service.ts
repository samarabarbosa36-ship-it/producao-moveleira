import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CardPriority, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { keepUpload, removeStored } from '../common/file-storage';
import { AuditService } from '../common/audit.service';
import { BoardStageApprovalService } from './stage-approval.service';
import { DELETED_TRELLO_KEY } from './card-delete.service';
import { BoardCardMatchService } from './card-match.service';
import { BoardLabelService } from './label.service';
import { BoardFinanceService } from './finance.service';
import { BoardTimelineService } from './timeline.service';
import { ProgressService } from '../projects/progress.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { AUTO_STAGES, BoardEventsService } from './board-events.service';
import {
  dinaboxFromText, doneMonthFor, isDoneList, isTemplateDesc, niceTitle, norm, parseTrello, splitListName, TrelloBoard,
  valueFromText, saleDateFromText, trelloCreated, trelloSnap, labelsToPriority,
} from './trello';

/** Funções da equipe (uma pessoa pode ter várias). */
export const FUNCTIONS: Record<string, string> = {
  CHEFE: 'Chefe',
  VENDEDOR: 'Vendedor',
  PROJETISTA: 'Projetista',
  GERENTE_PRODUCAO: 'Gerente de produção',
  CHEFE_PRODUCAO: 'Chefe de produção',
  CNC: 'Máquina CNC',
  LAMINACAO: 'Máquina de laminação',
  ALMOXARIFADO: 'Almoxarifado',
  MARKETING: 'Marketing',
  MONTADOR: 'Montador',
  ELETRICISTA: 'Eletricista',
  PINTOR: 'Pintor',
};

/** Reconhece as funções escritas em texto livre ("chefe, chefe de produção e vendedor"). */
export function functionsFromText(text: string): string[] {
  let t = ` ${norm(text)} `;
  const out = new Set<string>();
  const take = (re: RegExp, key: string) => {
    if (re.test(t)) {
      out.add(key);
      t = t.replace(re, ' ');
    }
  };
  take(/chefe de producao/g, 'CHEFE_PRODUCAO');
  take(/gerente de producao/g, 'GERENTE_PRODUCAO');
  take(/gestora? (da )?(maquina )?(cnc)/g, 'CNC');
  take(/\bcnc\b/g, 'CNC');
  take(/(gestora? (da )?)?(maquina (de )?)?laminacao/g, 'LAMINACAO');
  take(/(gestora? (do )?)?almoxarifado|almoxarife/g, 'ALMOXARIFADO');
  take(/\bchef[ea]s?\b/g, 'CHEFE');
  take(/\bvendedor(a|es)?\b/g, 'VENDEDOR');
  take(/\bprojetistas?\b/g, 'PROJETISTA');
  take(/\bmarketing\b/g, 'MARKETING');
  take(/\bmontador(a|es)?\b/g, 'MONTADOR');
  take(/\beletricista\b/g, 'ELETRICISTA');
  take(/\bpintor(a)?\b/g, 'PINTOR');
  return [...out];
}

/** Checklists que todo cartão novo recebe (os mesmos do Trello). */
export const DEFAULT_CHECKLISTS: [string, string[]][] = [
  ['Checklist venda', ['Pedido no sistema', 'Projeto com todas as informações do modelo', 'OS com lista de materiais']],
  ['Checklist produção', [
    'Checagem de estoque', 'Pedido de materiais efetuado', 'Visita técnica com marceneiro local da obra', 'Materiais disponíveis para produção',
    'Corte de chapas', 'Pré-montagem', 'Acabamento', 'Inspeção', 'Entrega', 'Montagem', 'Visita pós-venda',
  ]],
];

/** Campos que uma coluna pode exigir para o cartão entrar nela. */
export const REQUIRED_FIELDS: Record<string, string> = {
  clientName: 'Cliente',
  phone: 'Telefone',
  city: 'Cidade',
  environments: 'Ambientes',
  sellerId: 'Vendedor',
  designerId: 'Projetista',
  materials: 'Material e cores',
  handles: 'Puxadores',
  dueDate: 'Data de entrega',
  saleValue: 'Valor do contrato',
  paymentTerms: 'Forma de pagamento',
  dinaboxCode: 'Projeto no Dinabox',
};

/** O que falta no cartão para entrar na coluna. */
export function missingFields(card: Record<string, any>, required: string[]) {
  return required.filter((k) => {
    const v = card[k];
    return v == null || v === '' || (Array.isArray(v) && v.length === 0);
  });
}

const PRIORITIES = Object.keys(CardPriority) as CardPriority[];
const person = { select: { id: true, name: true } } as const;
const cardSummary = {
  id: true, number: true, columnId: true, position: true, title: true, clientName: true, city: true, environments: true,
  sellerId: true, designerId: true, memberIds: true, materials: true, handles: true, dinaboxCode: true, saleValue: true,
  dueDate: true, priority: true, labels: true, completedAt: true, enteredAt: true, cancelledAt: true, archived: true, updatedAt: true,
  sourceCardId: true, queueDoneAt: true, soldAt: true, stageApprovedColumnId: true, stageApprovedAt: true, stageApprovedBy: true, queueSubmittedAt: true, queueSubmittedBy: true,
  seller: person, designer: person,
  checklists: { select: { items: { select: { done: true } } } },
  _count: { select: { comments: true, attachments: true } },
} satisfies Prisma.BoardCardSelect;

type Summary = Prisma.BoardCardGetPayload<{ select: typeof cardSummary }>;

function shapeSummary(c: Summary, values: boolean) {
  const items = c.checklists.flatMap((l) => l.items);
  const { checklists, saleValue, soldAt, ...rest } = c;
  return { ...rest, sold: !!soldAt || saleValue != null, saleValue: values && saleValue != null ? Number(saleValue) : null, checkDone: items.filter((i) => i.done).length, checkTotal: items.length };
}

/** Quantos dias o cartão concluído continua aparecendo na coluna de concluídos do quadro. */
const DONE_DAYS_ON_BOARD = 30;

/** Campos que todo cartão novo feito por uma pessoa precisa ter (nome que aparece no aviso). */
export const NEW_CARD_REQUIRED: [string, string][] = [
  ['clientName', 'Cliente'], ['environments', 'Ambiente'], ['sellerId', 'Vendedor'], ['dueDate', 'Data de entrega'],
  ['files', 'Pelo menos um anexo'], ['priority', 'Prioridade'], ['designerId', 'Projetista'],
];

/** Recusa o cartão novo se faltar algum obrigatório. A resposta traz a lista "missing" para o aviso grande na tela. */
export function assertNewCard(body: any, files: number) {
  const empty = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.filter((x) => String(x ?? '').trim()).length);
  const missing = NEW_CARD_REQUIRED.filter(([k]) => (k === 'files' ? files < 1 : k === 'priority' ? !PRIORITIES.includes(body?.priority) : empty(body?.[k]))).map(([, label]) => label);
  if (missing.length) throw new BadRequestException({ statusCode: 400, error: 'Campos obrigatórios', message: `O cartão não foi criado. Falta preencher: ${missing.join(', ')}.`, missing });
}

/** "48.500,00", "48500" ou número -> Decimal; vazio -> null. */
export function moneyOf(v: unknown, label = 'Valor'): Prisma.Decimal | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[R$\s]/g, '').replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) throw new BadRequestException(`${label}: valor inválido.`);
  return new Prisma.Decimal(n.toFixed(2));
}

@Injectable()
export class BoardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly progress: ProgressService,
    private readonly events: BoardEventsService,
    private readonly approvals: ApprovalsService,
    private readonly finance: BoardFinanceService,
    private readonly timeline: BoardTimelineService,
    private readonly stageApproval: BoardStageApprovalService,
    private readonly match: BoardCardMatchService,
    private readonly labels: BoardLabelService,
  ) {}

  private actor(userId: string) {
    return this.events.actor(userId);
  }

  /** Etapa da fábrica de cada projeto ligado a cartão (nº do Dinabox = código do projeto). */
  private async productionByCode(codes: string[]) {
    const out: Record<string, { current: string; overall: number; late: boolean; projectId: string }> = {};
    const uniq = [...new Set(codes.filter(Boolean))];
    if (!uniq.length) return out;
    const projects = await this.prisma.project.findMany({ where: { code: { in: uniq } }, select: { id: true, code: true } });
    for (const p of projects) {
      const pr = await this.progress.progress(p.id).catch(() => null);
      if (pr) out[p.code] = { current: (pr as any).current, overall: (pr as any).overall, late: !!(pr as any).late, projectId: p.id };
    }
    return out;
  }

  // ---------- Quadro ----------

  async board(values: boolean, opts: { archived?: boolean; userId?: string } = {}) {
    const since = new Date(Date.now() - DONE_DAYS_ON_BOARD * 86400000);
    const [columns, cards, team] = await Promise.all([
      this.prisma.boardColumn.findMany({ where: { archived: false }, orderBy: { position: 'asc' } }),
      this.prisma.boardCard.findMany({
        where: {
          archived: opts.archived ? true : false,
          queueDoneAt: null,
          OR: [{ column: { done: false } }, { completedAt: null }, { completedAt: { gte: since } }],
        },
        select: cardSummary,
        orderBy: { position: 'asc' },
      }),
      this.team(),
    ]);
    const defs = await this.labels.list();
    const labels = [...new Set([...defs.map((l) => l.name), ...cards.flatMap((c) => c.labels)])];
    const labelColors = Object.fromEntries(defs.filter((l) => l.color).map((l) => [l.name, l.color]));
    // Filas separadas: quantos já estão prontos (ficam na pastinha "Prontos", fora da coluna).
    const ready = await this.prisma.boardCard.groupBy({ by: ['columnId'], where: { archived: false, queueDoneAt: { not: null } }, _count: true });
    const queueDone = Object.fromEntries(ready.map((r) => [r.columnId, r._count]));
    const doneCols = new Set(columns.filter((c) => c.done).map((c) => c.id));
    const production = await this.productionByCode(cards.filter((c) => !doneCols.has(c.columnId)).map((c) => c.dinaboxCode ?? ''));
    const me = opts.userId ? team.find((t) => t.userId === opts.userId) : null;
    const fin = await this.finance.missingMap(cards);
    // Linha do tempo de cada cartão (bolinhas no quadro e janela rápida).
    const own = cards.filter((c) => !c.sourceCardId);
    const measured = new Set((await this.prisma.boardCard.findMany({
      where: { id: { in: own.map((c) => c.id) }, description: { contains: 'Medição feita por ' } }, select: { id: true },
    })).map((c) => c.id));
    const tl = await this.timeline.build(
      own.map((c) => ({ ...c, description: measured.has(c.id) ? 'Medição feita por ' : null, column: { done: doneCols.has(c.columnId) } })),
      (c) => { const code = cards.find((x) => x.id === c.id)?.dinaboxCode; return code ? production[code] : null; },
    );
    return {
      columns, cards: cards.map((c) => ({ ...shapeSummary(c, values), financeMissing: fin.get(c.id)?.why ?? null, timeline: tl.get(c.id) ?? null })), team, labels, labelColors, functions: FUNCTIONS, canValues: values, doneDays: DONE_DAYS_ON_BOARD,
      production, meMemberId: me?.id ?? null, autoStages: AUTO_STAGES, requiredFields: REQUIRED_FIELDS, queueDone,
      approveRule: await this.stageApproval.active(),
    };
  }

  async card(id: string, values: boolean) {
    const c = await this.prisma.boardCard.findUnique({
      where: { id },
      include: {
        column: { select: { id: true, name: true, done: true, queue: true } },
        seller: person, designer: person,
        checklists: { orderBy: { position: 'asc' }, include: { items: { orderBy: { position: 'asc' } } } },
        comments: { orderBy: { createdAt: 'desc' }, include: { user: person } },
        client: { select: { id: true, number: true, name: true } },
        deal: { select: { id: true, number: true, stage: true } },
        sourceCard: { select: { id: true, number: true, title: true, column: { select: { name: true } } } },
        queueCopies: { select: { id: true, number: true, queueDoneAt: true, archived: true, column: { select: { id: true, name: true } } } },
        attachments: { orderBy: { createdAt: 'desc' }, select: { id: true, fileName: true, mimeType: true, sizeBytes: true, url: true, sourceUrl: true, createdAt: true, createdBy: person } },
      },
    });
    if (!c) throw new NotFoundException('Cartão não encontrado.');
    // Produção: o nº do Dinabox liga o cartão ao projeto e ao acompanhamento das etapas da fábrica.
    let production: unknown = null;
    let approval: unknown = null;
    let projectId: string | null = null;
    if (c.dinaboxCode) {
      const p = await this.prisma.project.findUnique({ where: { code: c.dinaboxCode }, select: { id: true, dinaboxImports: { select: { id: true }, take: 1 } } });
      if (p) {
        projectId = p.id;
        production = await this.progress.progress(p.id).catch(() => null);
        const a = await this.prisma.projectApproval.findFirst({
          where: { projectId: p.id }, orderBy: { requestedAt: 'desc' },
          select: { id: true, status: true, requestedAt: true, decidedAt: true, decisionNote: true, price: true, deliveryDate: true, decidedBy: { select: { name: true } }, requestedBy: { select: { name: true } } },
        });
        approval = a ? { ...a, price: values && a.price != null ? Number(a.price) : null, canSend: !!p.dinaboxImports.length } : { status: null, canSend: !!p.dinaboxImports.length };
      }
    }
    const fin = await this.finance.missingMap([c]);
    const tl = c.sourceCardId ? null : (await this.timeline.build([c], () => production as any)).get(c.id) ?? null;
    return {
      ...c,
      timeline: tl,
      quote: await this.prisma.quote.findMany({ where: { cardId: c.id }, orderBy: { updatedAt: 'desc' }, select: { id: true, number: true, status: true }, take: 20 })
        .then((qs) => ['APROVADO', 'ENVIADO', 'RASCUNHO', 'RECUSADO'].map((st) => qs.find((q) => q.status === st)).find(Boolean) ?? null),
      modules: projectId ? await this.timeline.modules(projectId).catch(() => null) : null,
      projectId,
      approval,
      financeMissing: fin.get(c.id)?.why ?? null,
      finance: values && !c.sourceCardId ? await this.finance.list(c.id) : null,
      saleValue: values && c.saleValue != null ? Number(c.saleValue) : null,
      paidValue: values && c.paidValue != null ? Number(c.paidValue) : null,
      budgetValue: c.budgetValue != null ? Number(c.budgetValue) : null,
      soldAt: values ? c.soldAt : null,
      paymentTerms: values ? c.paymentTerms : null,
      production,
    };
  }

  private async nextPosition(columnId: string, top = false) {
    const agg = await this.prisma.boardCard.aggregate({ where: { columnId }, _max: { position: true }, _min: { position: true } });
    return top ? (agg._min.position ?? 1024) - 1024 : (agg._max.position ?? 0) + 1024;
  }

  private async fields(body: any, values: boolean, partial: boolean) {
    const data: Prisma.BoardCardUncheckedUpdateInput = {};
    const text = (k: string, max: number) => {
      if (!(k in (body ?? {}))) return;
      const v = body[k];
      if (v === null || v === '') return ((data as any)[k] = null);
      if (typeof v !== 'string') throw new BadRequestException(`Campo "${k}" deve ser texto.`);
      if (v.length > max) throw new BadRequestException(`Campo "${k}" excede ${max} caracteres.`);
      (data as any)[k] = v.trim();
    };
    if ('title' in (body ?? {}) || !partial) {
      const t = typeof body?.title === 'string' ? body.title.trim() : '';
      if (!t) throw new BadRequestException('Dê um nome ao cartão (cliente / projeto).');
      if (t.length > 200) throw new BadRequestException('Nome do cartão muito longo.');
      data.title = t;
    }
    text('clientName', 120); text('phone', 40); text('city', 80); text('materials', 2000); text('handles', 1000);
    text('hardware', 2000); text('description', 20000);
    if ('dinaboxCode' in (body ?? {})) {
      const v = body.dinaboxCode == null ? '' : String(body.dinaboxCode).trim();
      if (v && !/^[\w.-]{1,40}$/.test(v)) throw new BadRequestException('Nº do Dinabox inválido.');
      data.dinaboxCode = v || null;
    }
    if ('environments' in (body ?? {})) {
      const list = Array.isArray(body.environments) ? body.environments : [];
      data.environments = list.map((x: unknown) => String(x).trim()).filter(Boolean).slice(0, 40);
    }
    if ('labels' in (body ?? {})) {
      const list = Array.isArray(body.labels) ? body.labels : [];
      data.labels = await this.labels.known(list.map((x: unknown) => String(x).trim().slice(0, 40)).filter(Boolean).slice(0, 20));
    }
    for (const k of ['sellerId', 'designerId'] as const) {
      if (!(k in (body ?? {}))) continue;
      const v = body[k] || null;
      if (v && !(await this.prisma.teamMember.findUnique({ where: { id: v } }))) throw new BadRequestException('Pessoa não encontrada na equipe.');
      (data as any)[k] = v;
    }
    if ('memberIds' in (body ?? {})) {
      const ids: string[] = Array.isArray(body.memberIds) ? body.memberIds.map(String) : [];
      const found = await this.prisma.teamMember.count({ where: { id: { in: ids } } });
      if (found !== new Set(ids).size) throw new BadRequestException('Pessoa não encontrada na equipe.');
      data.memberIds = [...new Set(ids)];
    }
    if ('priority' in (body ?? {})) {
      if (!PRIORITIES.includes(body.priority)) throw new BadRequestException('Prioridade inválida.');
      data.priority = body.priority;
    }
    if ('dueDate' in (body ?? {})) {
      const v = body.dueDate;
      if (v === null || v === '') data.dueDate = null;
      else if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) data.dueDate = new Date(`${v}T00:00:00Z`);
      else throw new BadRequestException('Data de entrega inválida (AAAA-MM-DD).');
    }
    // Quanto o cliente quer investir: todos do quadro veem (o projetista desenha dentro do valor).
    if ('budgetValue' in (body ?? {})) data.budgetValue = moneyOf(body.budgetValue, 'Valor que o cliente quer investir');
    // Valor e pagamento: quem não tem board.values não vê nem altera (os campos são ignorados).
    if (values) {
      if ('saleValue' in (body ?? {})) {
        const v = body.saleValue;
        if (v === null || v === '') data.saleValue = null;
        else {
          const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
          if (!Number.isFinite(n) || n < 0) throw new BadRequestException('Valor inválido.');
          data.saleValue = new Prisma.Decimal(n.toFixed(2));
        }
      }
      if ('soldAt' in (body ?? {})) {
        const v = body.soldAt;
        if (v === null || v === '') data.soldAt = null;
        else if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) data.soldAt = new Date(`${v}T12:00:00Z`);
        else throw new BadRequestException('Data da venda inválida (AAAA-MM-DD).');
      }
      text('paymentTerms', 2000);
    }
    return data;
  }

  async createCard(body: any, values: boolean, userId: string) {
    const columnId = String(body?.columnId ?? '');
    const column = await this.prisma.boardColumn.findUnique({ where: { id: columnId } });
    if (!column || column.archived) throw new BadRequestException('Escolha a coluna do cartão.');
    const data = await this.fields(body, values, false);
    const position = await this.nextPosition(columnId, !!body?.top);
    const card = await this.prisma.boardCard.create({
      data: {
        ...(data as Prisma.BoardCardUncheckedCreateInput),
        columnId,
        position,
        completedAt: column.done ? new Date() : null,
        ...(data.soldAt === undefined && (await this.events.soldNow(null, column)) ? { soldAt: new Date() } : {}),
        checklists: {
          create: DEFAULT_CHECKLISTS.map(([name, items], i) => ({
            name, position: (i + 1) * 1024, items: { create: items.map((text, j) => ({ text, position: (j + 1) * 1024 })) },
          })),
        },
        comments: { create: { userId, type: 'movido', text: `Cartão criado em "${column.name}".` } },
      },
    });
    await this.audit.log({ userId, action: 'criar-cartao', entity: 'board-card', entityId: card.id, details: { titulo: card.title } });
    const actor = await this.actor(userId);
    const assigned = [card.sellerId, card.designerId].filter((x): x is string => !!x);
    const notify = assigned.length ? await this.events.notify(card.id, 'atribuido', `Novo projeto "${card.title}" em "${column.name}" com você.`, actor, assigned) : [];
    return { ...(await this.card(card.id, values)), notify, notifyText: `Novo projeto "${card.title}" em "${column.name}".` };
  }

  async updateCard(id: string, body: any, values: boolean, userId: string) {
    const before = await this.mustCard(id);
    const data = await this.fields(body, values, true);
    if ('archived' in (body ?? {})) {
      data.archived = !!body.archived;
      if (body.archived && !before.archived) data.archivedAt = new Date();
      // Restaurado: sai dos arquivados; se está nos concluídos, a contagem dos 30 dias recomeça.
      if (!body.archived && before.archived) {
        data.archivedAt = null;
        const col = await this.prisma.boardColumn.findUnique({ where: { id: before.columnId }, select: { done: true } });
        if (col?.done) data.completedAt = new Date();
      }
    }
    await this.prisma.boardCard.update({ where: { id }, data });
    // Avisos: quem passou a ser vendedor/projetista, e mudança da data de entrega.
    const actor = await this.actor(userId);
    const msgs: string[] = [];
    const notify = new Map<string, { id: string; name: string; phone: string | null; role: string }>();
    const add = (list: { id: string; name: string; phone: string | null; role: string }[]) => list.forEach((p) => notify.set(p.id, p));
    for (const [k, label] of [['sellerId', 'vendedor'], ['designerId', 'projetista']] as const) {
      const v = (data as any)[k];
      if (v !== undefined && v && v !== before[k]) {
        add(await this.events.notify(id, 'atribuido', `Você agora é o ${label} do cartão "${before.title}".`, actor, [v]));
        msgs.push(`${label} alterado`);
      }
    }
    const due = data.dueDate as Date | null | undefined;
    if (due !== undefined && (due?.getTime() ?? null) !== (before.dueDate?.getTime() ?? null)) {
      const txt = due ? `Entrega de "${before.title}" mudou para ${due.toISOString().slice(0, 10).split('-').reverse().join('/')}.` : `Entrega de "${before.title}" ficou sem data.`;
      await this.prisma.boardComment.create({ data: { cardId: id, userId, type: 'movido', text: txt } });
      add(await this.events.notify(id, 'entrega', txt, actor));
      msgs.push(txt);
    }
    if ('archived' in (body ?? {})) {
      await this.prisma.boardComment.create({ data: { cardId: id, userId, type: 'movido', text: body.archived ? 'Projeto arquivado.' : 'Projeto restaurado dos arquivados.' } });
    }
    return { ...(await this.card(id, values)), notify: [...notify.values()], notifyText: msgs.join(' ') };
  }

  /** Move o cartão para outra coluna (ou outra posição). beforeId = cartão que fica logo abaixo; sem ele vai para o fim. */
  async moveCard(id: string, columnId: string, beforeId: string | null, userId: string) {
    const card = await this.prisma.boardCard.findUnique({ where: { id }, include: { column: true } });
    if (!card) throw new NotFoundException('Cartão não encontrado.');
    const column = await this.prisma.boardColumn.findUnique({ where: { id: columnId } });
    if (!column || column.archived) throw new BadRequestException('Coluna não encontrada.');
    let position: number;
    if (beforeId) {
      const before = await this.prisma.boardCard.findUnique({ where: { id: beforeId } });
      if (!before || before.columnId !== columnId) throw new BadRequestException('Posição inválida.');
      const prev = await this.prisma.boardCard.findFirst({
        where: { columnId, position: { lt: before.position }, id: { not: id } }, orderBy: { position: 'desc' },
      });
      position = prev ? (prev.position + before.position) / 2 : before.position - 1024;
    } else {
      const last = await this.prisma.boardCard.findFirst({ where: { columnId, id: { not: id } }, orderBy: { position: 'desc' } });
      position = (last?.position ?? 0) + 1024;
    }
    const changed = card.columnId !== columnId;
    if (changed && card.sourceCardId) throw new BadRequestException(`Este cartão é da fila "${card.column.name}": ele não anda para outras colunas. Quando terminar, marque como pronto.`);
    if (changed && card.column.queue) throw new BadRequestException(`"${card.column.name}" é uma fila separada: nada sai dela para outras colunas.`);
    if (changed && column.queue) throw new BadRequestException(`"${column.name}" é uma fila separada: o cartão entra nela sozinho (cópia) quando acontece o evento marcado. Abra o cartão e use "Mandar para a fila".`);
    if (changed) await this.stageApproval.checkMove(card, columnId);
    if (changed && column.required.length) {
      const miss = missingFields(card, column.required);
      if (miss.length) {
        throw new BadRequestException(`Para entrar em "${column.name}" o cartão precisa de: ${miss.map((k) => REQUIRED_FIELDS[k] ?? k).join(', ')}. Abra o cartão e preencha.`);
      }
    }
    await this.prisma.boardCard.update({
      where: { id },
      data: {
        columnId, position,
        // Mudou de coluna: a aprovação era da etapa anterior; a nova precisa ser aprovada de novo.
        ...(changed ? { completedAt: column.done ? new Date() : null, enteredAt: new Date(), stageApprovedColumnId: null, stageApprovedAt: null, stageApprovedBy: null } : {}),
        ...(changed && (await this.events.soldNow(card.soldAt, column)) ? { soldAt: new Date() } : {}),
      },
    });
    if (changed) await this.events.syncDeal(id);
    if (changed && !card.cancelledAt) await this.events.copyOnEnter(id, columnId, await this.actor(userId));
    let notify: { id: string; name: string; phone: string | null; role: string }[] = [];
    const notifyText = `"${card.title}" passou de "${card.column.name}" para "${column.name}".`;
    if (changed) {
      await this.prisma.boardComment.create({ data: { cardId: id, userId, type: 'movido', text: `Movido de "${card.column.name}" para "${column.name}".` } });
      notify = await this.events.notify(id, 'movido', notifyText, await this.actor(userId));
      // Responsáveis da nova etapa também ficam sabendo que chegou trabalho para eles.
      const owners = column.ownerIds.filter((o) => !notify.some((n) => n.id === o));
      if (owners.length) {
        const more = await this.events.notify(id, 'movido', `Chegou na sua etapa "${column.name}": "${card.title}".`, await this.actor(userId), owners);
        notify = [...notify, ...more.map((p) => ({ ...p, role: 'responsável pela etapa' }))];
      }
    }
    return { ok: true, position, changed, notify, notifyText };
  }

  private async mustCard(id: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Cartão não encontrado.');
    return c;
  }

  // ---------- Comentários, checklists e anexos ----------

  async comment(cardId: string, text: string, userId: string) {
    await this.mustCard(cardId);
    const card = await this.prisma.boardCard.update({ where: { id: cardId }, data: { updatedAt: new Date() }, select: { title: true } });
    await this.prisma.boardComment.create({ data: { cardId, userId, text } });
    const actor = await this.actor(userId);
    const notifyText = `${actor?.name ?? 'Alguém'} comentou em "${card.title}": ${text.length > 200 ? `${text.slice(0, 200)}…` : text}`;
    const notify = await this.events.notify(cardId, 'comentario', notifyText, actor);
    return { ok: true, notify, notifyText };
  }

  async addChecklist(cardId: string, name: string) {
    await this.mustCard(cardId);
    const last = await this.prisma.boardChecklist.findFirst({ where: { cardId }, orderBy: { position: 'desc' } });
    return this.prisma.boardChecklist.create({ data: { cardId, name, position: (last?.position ?? 0) + 1024 } });
  }

  async renameChecklist(id: string, name: string) {
    return this.prisma.boardChecklist.update({ where: { id }, data: { name } });
  }

  async deleteChecklist(id: string) {
    await this.prisma.boardChecklist.delete({ where: { id } });
    return { ok: true };
  }

  async addItem(checklistId: string, text: string) {
    const last = await this.prisma.boardChecklistItem.findFirst({ where: { checklistId }, orderBy: { position: 'desc' } });
    return this.prisma.boardChecklistItem.create({ data: { checklistId, text, position: (last?.position ?? 0) + 1024 } });
  }

  async updateItem(id: string, body: { text?: string | null; done?: boolean | null }) {
    const data: Prisma.BoardChecklistItemUpdateInput = {};
    if (body.text) data.text = body.text;
    if (typeof body.done === 'boolean') data.done = body.done;
    return this.prisma.boardChecklistItem.update({ where: { id }, data });
  }

  async deleteItem(id: string) {
    await this.prisma.boardChecklistItem.delete({ where: { id } });
    return { ok: true };
  }

  async addFiles(cardId: string, files: { name: string; mime: string; file: Express.Multer.File }[], userId: string, silent = false) {
    await this.mustCard(cardId);
    for (const f of files) {
      const storagePath = await keepUpload(f.file, f.name);
      await this.prisma.boardAttachment.create({
        data: { cardId, fileName: f.name, mimeType: f.mime, sizeBytes: f.file.size, storagePath, createdById: userId },
      });
    }
    if (silent || !files.length) return { ok: true };
    const c = await this.mustCard(cardId);
    await this.events.notify(cardId, 'anexo', `Novo anexo em "${c.title}": ${files.map((f) => f.name).join(', ')}`, await this.actor(userId));
    return { ok: true };
  }

  /** Medição colocada num cartão que já existia: fica no histórico e avisa o projetista e o vendedor. */
  async measured(cardId: string, text: string, userId: string) {
    const c = await this.mustCard(cardId);
    await this.prisma.boardComment.create({ data: { cardId, userId, type: 'movido', text } });
    const notifyText = `${text.replace(/\.$/, '')} no cartão "${c.title}".`;
    return { notify: await this.events.notify(cardId, 'anexo', notifyText, await this.actor(userId)), notifyText };
  }

  async addLink(cardId: string, url: string, name: string | null, userId: string) {
    await this.mustCard(cardId);
    if (!/^https?:\/\//i.test(url)) throw new BadRequestException('O link deve começar com http:// ou https://');
    await this.prisma.boardAttachment.create({ data: { cardId, url, fileName: name || url.slice(0, 200), createdById: userId } });
    const c = await this.mustCard(cardId);
    await this.events.notify(cardId, 'anexo', `Novo link em "${c.title}": ${name || url.slice(0, 80)}`, await this.actor(userId));
    return { ok: true };
  }

  async attachment(id: string) {
    const a = await this.prisma.boardAttachment.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Anexo não encontrado.');
    return a;
  }

  async deleteAttachment(id: string) {
    const a = await this.prisma.boardAttachment.delete({ where: { id }, select: { storagePath: true } });
    // A cópia da fila usa o mesmo arquivo do cartão do projeto: só apaga do disco quando ninguém mais usa.
    if (a.storagePath && !(await this.prisma.boardAttachment.count({ where: { storagePath: a.storagePath } }))) await removeStored(a.storagePath);
    return { ok: true };
  }

  // ---------- Colunas ----------

  async createColumn(body: any) {
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BadRequestException('Dê um nome à coluna.');
    const last = await this.prisma.boardColumn.findFirst({ where: { archived: false }, orderBy: { position: 'desc' } });
    const auto = this.autoStages(body?.autoStages) ?? [];
    const required = this.required(body?.required) ?? [];
    const maxDays = this.maxDays(body?.maxDays) ?? null;
    const ownerIds = await this.owners(body?.ownerIds);
    const queue = body?.queue === true;
    await this.releaseStages(auto, null, queue);
    if (body?.sale === true) await this.prisma.boardColumn.updateMany({ where: { sale: true }, data: { sale: false } });
    return this.prisma.boardColumn.create({
      data: {
        name: name.slice(0, 80), position: (last?.position ?? 0) + 1024, done: !!body?.done, ownerIds, color: body?.color || null, autoStages: auto, required, maxDays,
        sale: !queue && body?.sale === true, lost: !queue && body?.lost === true, queue, approval: !queue && body?.approval === true, phase: this.phase(body?.phase) ?? null,
        queueFromColumnId: queue ? (await this.fromColumn(body?.queueFromColumnId, null)) ?? null : null, reviewerIds: queue ? await this.owners(body?.reviewerIds) : [], ...(queue ? { done: false } : {}),
      },
    });
  }

  /** Cada evento leva para uma coluna só: tira das outras. */
  private async releaseStages(stages: string[], keepId: string | null, queue = false) {
    // Uma fila separada pode receber cópias no mesmo evento que leva o cartão para uma coluna normal.
    if (queue) return;
    for (const st of stages) {
      for (const other of await this.prisma.boardColumn.findMany({ where: { ...(keepId ? { id: { not: keepId } } : {}), queue: false, autoStages: { has: st } } })) {
        await this.prisma.boardColumn.update({ where: { id: other.id }, data: { autoStages: other.autoStages.filter((x) => x !== st) } });
      }
    }
  }

  private autoStages(v: unknown) {
    if (v === undefined) return undefined;
    const list = Array.isArray(v) ? [...new Set(v.map(String))] : [];
    const bad = list.filter((x) => !AUTO_STAGES[x]);
    if (bad.length) throw new BadRequestException(`Automação inválida: ${bad.join(', ')}`);
    return list;
  }

  private required(v: unknown) {
    if (v === undefined) return undefined;
    const list = Array.isArray(v) ? [...new Set(v.map(String))] : [];
    const bad = list.filter((x) => !REQUIRED_FIELDS[x]);
    if (bad.length) throw new BadRequestException(`Campo inválido: ${bad.join(', ')}`);
    return list;
  }

  /** Coluna do fluxo que, ao receber o cartão, cria a cópia nesta fila. */
  private async fromColumn(v: unknown, selfId: string | null) {
    if (v === undefined) return undefined;
    if (!v) return null;
    const c = await this.prisma.boardColumn.findUnique({ where: { id: String(v) } });
    if (!c || c.archived || c.queue || c.id === selfId) throw new BadRequestException('Escolha uma coluna do fluxo (que não seja fila).');
    return c.id;
  }

  /** Nome da fase do quadro (vazio = sem fase). */
  private phase(v: unknown) {
    const t = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
    return t ? t.toUpperCase() : undefined;
  }

  private maxDays(v: unknown) {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 365) throw new BadRequestException('Dias na etapa: de 1 a 365.');
    return n;
  }

  /** Salva de uma vez o prazo de todas as etapas (vazio = sem prazo). Etapa mais à frente não pode ter mais dias que a anterior. */
  async saveStageDays(rows: unknown, userId: string) {
    if (!Array.isArray(rows)) throw new BadRequestException('Envie as etapas.');
    const cols = await this.prisma.boardColumn.findMany({ where: { archived: false }, orderBy: { position: 'asc' }, select: { id: true, name: true, done: true, lost: true, queue: true } });
    const days = new Map<string, number | null>();
    for (const r of rows as any[]) {
      const col = cols.find((c) => c.id === r?.id);
      if (!col || col.done || col.lost || col.queue) throw new BadRequestException('Etapa não encontrada. Atualize a página e tente de novo.');
      const n = r.daysBefore === null || r.daysBefore === '' || r.daysBefore === undefined ? null : Number(r.daysBefore);
      if (n !== null && (!Number.isInteger(n) || n < 0 || n > 365)) throw new BadRequestException(`"${col.name}": use de 0 a 365 dias.`);
      days.set(col.id, n);
    }
    let prev: { name: string; n: number } | null = null;
    for (const c of cols) {
      const n = days.get(c.id);
      if (n == null) continue;
      if (prev && n > prev.n) throw new BadRequestException(`"${c.name}" vem depois de "${prev.name}", então precisa ter ${prev.n} dias ou menos.`);
      prev = { name: c.name, n };
    }
    await this.prisma.$transaction([...days].map(([id, daysBefore]) => this.prisma.boardColumn.update({ where: { id }, data: { daysBefore } })));
    await this.audit.log({ userId, action: 'prazos-das-etapas', entity: 'board-column', details: Object.fromEntries([...days].map(([id, n]) => [cols.find((c) => c.id === id)!.name, n])) });
    return { ok: true };
  }

  private async owners(v: unknown) {
    const ids = Array.isArray(v) ? [...new Set(v.map(String))] : [];
    if (ids.length && (await this.prisma.teamMember.count({ where: { id: { in: ids } } })) !== ids.length) throw new BadRequestException('Pessoa não encontrada na equipe.');
    return ids;
  }

  async updateColumn(id: string, body: any) {
    const data: Prisma.BoardColumnUpdateInput = {};
    if (typeof body?.name === 'string' && body.name.trim()) data.name = body.name.trim().slice(0, 80);
    if ('ownerIds' in (body ?? {})) data.ownerIds = await this.owners(body.ownerIds);
    if (typeof body?.done === 'boolean') data.done = body.done;
    if (typeof body?.lost === 'boolean') data.lost = body.lost;
    if (typeof body?.approval === 'boolean') data.approval = body.approval;
    if ('phase' in (body ?? {})) data.phase = this.phase(body.phase) ?? null;
    if ('queueFromColumnId' in (body ?? {})) data.queueFromColumnId = (await this.fromColumn(body.queueFromColumnId, id)) ?? null;
    if ('reviewerIds' in (body ?? {})) data.reviewerIds = await this.owners(body.reviewerIds);
    if (typeof body?.sale === 'boolean') {
      // Só uma coluna marca a venda.
      if (body.sale) await this.prisma.boardColumn.updateMany({ where: { sale: true, id: { not: id } }, data: { sale: false } });
      data.sale = body.sale;
    }
    if ('color' in (body ?? {})) data.color = body.color || null;
    if (typeof body?.queue === 'boolean') {
      data.queue = body.queue;
      if (body.queue) Object.assign(data, { done: false, sale: false, lost: false, approval: false });
    }
    const auto = this.autoStages(body?.autoStages);
    if (auto !== undefined) {
      const col = await this.prisma.boardColumn.findUnique({ where: { id }, select: { queue: true } });
      await this.releaseStages(auto, id, typeof body?.queue === 'boolean' ? body.queue : !!col?.queue);
      data.autoStages = auto;
    }
    const req = this.required(body?.required);
    if (req !== undefined) data.required = req;
    const md = this.maxDays(body?.maxDays);
    if (md !== undefined) data.maxDays = md;
    if (typeof body?.archived === 'boolean') {
      if (body.archived && (await this.prisma.boardCard.count({ where: { columnId: id, archived: false } }))) {
        throw new BadRequestException('Mova ou arquive os cartões desta coluna antes de tirá-la do quadro.');
      }
      data.archived = body.archived;
    }
    const saved = await this.prisma.boardColumn.update({ where: { id }, data });
    // Fila ligada a uma coluna só tem cópias: tira de lá os cartões do projeto (vão para a próxima coluna).
    if (saved.queue && saved.queueFromColumnId) await this.events.releaseOriginals();
    return saved;
  }

  /** Nova ordem das colunas (lista de ids, da esquerda para a direita). */
  async orderColumns(ids: string[]) {
    await this.prisma.$transaction(ids.map((id, i) => this.prisma.boardColumn.update({ where: { id }, data: { position: (i + 1) * 1024 } })));
    return { ok: true };
  }

  // ---------- Equipe ----------

  team() {
    return this.prisma.teamMember.findMany({
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      select: { id: true, name: true, functions: true, active: true, phone: true, userId: true, user: { select: { id: true, name: true, email: true } } },
    });
  }

  private phone(v: unknown) {
    if (v === undefined) return undefined;
    const d = String(v ?? '').replace(/\D/g, '');
    if (!d) return null;
    const full = d.length <= 11 ? `55${d}` : d;
    if (full.length < 12 || full.length > 13) throw new BadRequestException('WhatsApp inválido: use DDD + número, ex.: 38 99999-9999.');
    return full;
  }

  private async userLink(v: unknown, memberId: string | null) {
    if (v === undefined) return undefined;
    if (!v) return null;
    const id = String(v);
    if (!(await this.prisma.user.findUnique({ where: { id } }))) throw new BadRequestException('Login não encontrado.');
    const other = await this.prisma.teamMember.findFirst({ where: { userId: id, id: memberId ? { not: memberId } : undefined } });
    if (other) throw new BadRequestException(`Este login já está ligado a ${other.name}.`);
    return id;
  }

  /** Liga as pessoas da equipe aos logins do sistema pelo nome (primeiro nome único ou nome igual). */
  async linkUsers() {
    const [team, users] = await Promise.all([this.prisma.teamMember.findMany(), this.prisma.user.findMany({ where: { active: true }, select: { id: true, name: true } })]);
    const taken = new Set(team.map((t) => t.userId).filter(Boolean));
    const first = (s: string) => norm(s).split(/\s+/)[0];
    let linked = 0;
    for (const t of team.filter((x) => !x.userId)) {
      let u = users.find((x) => norm(x.name) === norm(t.name));
      if (!u) {
        const same = users.filter((x) => first(x.name) === first(t.name));
        const sameTeam = team.filter((x) => first(x.name) === first(t.name));
        if (same.length === 1 && sameTeam.length === 1) u = same[0];
      }
      if (u && !taken.has(u.id)) {
        await this.prisma.teamMember.update({ where: { id: t.id }, data: { userId: u.id } });
        taken.add(u.id);
        linked++;
      }
    }
    return { linked };
  }

  /** Junta duas pessoas repetidas (ex.: "Fernando Oliveira" do Trello e "Fernando" da lista): os cartões passam para a que fica. */
  async mergeMembers(fromId: string, intoId: string) {
    if (fromId === intoId) throw new BadRequestException('Escolha outra pessoa.');
    const [from, into] = await Promise.all([this.prisma.teamMember.findUnique({ where: { id: fromId } }), this.prisma.teamMember.findUnique({ where: { id: intoId } })]);
    if (!from || !into) throw new NotFoundException('Pessoa não encontrada.');
    await this.prisma.$transaction(async (tx) => {
      await tx.boardCard.updateMany({ where: { sellerId: fromId }, data: { sellerId: intoId } });
      await tx.boardCard.updateMany({ where: { designerId: fromId }, data: { designerId: intoId } });
      for (const c of await tx.boardCard.findMany({ where: { memberIds: { has: fromId } }, select: { id: true, memberIds: true, sellerId: true, designerId: true } })) {
        const ids = [...new Set(c.memberIds.map((m) => (m === fromId ? intoId : m)))].filter((m) => m !== c.sellerId && m !== c.designerId);
        await tx.boardCard.update({ where: { id: c.id }, data: { memberIds: ids } });
      }
      for (const col of await tx.boardColumn.findMany({ where: { ownerIds: { has: fromId } } })) {
        await tx.boardColumn.update({ where: { id: col.id }, data: { ownerIds: [...new Set(col.ownerIds.map((m) => (m === fromId ? intoId : m)))] } });
      }
      await tx.boardNotification.updateMany({ where: { memberId: fromId }, data: { memberId: intoId } });
      await tx.client.updateMany({ where: { sellerId: fromId }, data: { sellerId: intoId } });
      await tx.deal.updateMany({ where: { sellerId: fromId }, data: { sellerId: intoId } });
      await tx.serviceCase.updateMany({ where: { responsibleId: fromId }, data: { responsibleId: intoId } });
      await tx.shopToolUse.updateMany({ where: { memberId: fromId }, data: { memberId: intoId, personName: into.name } });
      for (const ev of await tx.scheduleEvent.findMany({ where: { memberIds: { has: fromId } }, select: { id: true, memberIds: true } })) {
        await tx.scheduleEvent.update({ where: { id: ev.id }, data: { memberIds: [...new Set(ev.memberIds.map((m) => (m === fromId ? intoId : m)))] } });
      }
      await tx.teamMember.delete({ where: { id: fromId } });
      await tx.teamMember.update({
        where: { id: intoId },
        data: {
          functions: [...new Set([...into.functions, ...from.functions])],
          phone: into.phone ?? from.phone, userId: into.userId ?? from.userId, trelloId: into.trelloId ?? from.trelloId,
        },
      });
    });
    return { ok: true };
  }

  logins() {
    return this.prisma.user.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, email: true, teamMember: { select: { id: true } } } });
  }

  // ---------- Avisos (sino) ----------

  private async meMember(userId: string) {
    return this.prisma.teamMember.findUnique({ where: { userId } });
  }

  async myNotifications(userId: string) {
    const m = await this.meMember(userId);
    if (!m) return { linked: false, unread: 0, items: [] };
    const [items, unread] = await Promise.all([
      this.prisma.boardNotification.findMany({
        where: { memberId: m.id }, orderBy: { createdAt: 'desc' }, take: 60,
        include: { card: { select: { id: true, number: true, title: true, column: { select: { name: true } } } } },
      }),
      this.prisma.boardNotification.count({ where: { memberId: m.id, readAt: null } }),
    ]);
    return { linked: true, unread, items };
  }

  async unreadCount(userId: string) {
    const m = await this.meMember(userId);
    return { unread: m ? await this.prisma.boardNotification.count({ where: { memberId: m.id, readAt: null } }) : 0 };
  }

  async markRead(userId: string, ids: string[] | null, cardId: string | null) {
    const m = await this.meMember(userId);
    if (!m) return { ok: true };
    await this.prisma.boardNotification.updateMany({
      where: { memberId: m.id, readAt: null, ...(ids ? { id: { in: ids } } : {}), ...(cardId ? { cardId } : {}) },
      data: { readAt: new Date() },
    });
    return { ok: true };
  }

  // ---------- Aprovação pelo cartão ----------

  /** Manda o projeto do cartão para a aprovação dos chefes, com o valor e a entrega do cartão. */
  async sendToApproval(cardId: string, note: string | null, userId: string) {
    const c = await this.mustCard(cardId);
    if (!c.dinaboxCode) throw new BadRequestException('Escolha o projeto do Dinabox no cartão antes de mandar para aprovação.');
    const p = await this.prisma.project.findUnique({ where: { code: c.dinaboxCode }, select: { id: true } });
    if (!p) throw new BadRequestException(`O projeto ${c.dinaboxCode} ainda não foi buscado do Dinabox no sistema (Projetos Dinabox › Buscar).`);
    await this.approvals.request(p.id, {
      price: c.saleValue != null ? Number(c.saleValue) : null,
      deliveryDate: c.dueDate ? c.dueDate.toISOString().slice(0, 10) : null,
      note: note ?? `Enviado pelo quadro de projetos (cartão #${c.number}).`,
    }, userId);
    const chiefs = await this.approvals.notifyTargets();
    return {
      ok: true,
      notify: chiefs.filter((u) => u.id !== userId).map((u) => ({ id: u.id, name: u.name, phone: u.phone, role: 'aprova projetos' })),
      notifyText: `Projeto "${c.title}" (Dinabox ${c.dinaboxCode}) aguardando a sua aprovação.`,
    };
  }

  // ---------- Ligação com o Dinabox ----------

  /** Projetos já buscados do Dinabox, para escolher no cartão. */
  async dinaboxProjects() {
    const rows = await this.prisma.project.findMany({
      where: { dinaboxImports: { some: {} } }, orderBy: { updatedAt: 'desc' }, take: 500,
      select: { id: true, code: true, name: true, client: true },
    });
    const cards = await this.prisma.boardCard.findMany({ where: { dinaboxCode: { in: rows.map((r) => r.code) }, sourceCardId: null }, select: { id: true, dinaboxCode: true, title: true } });
    return rows.map((r) => ({ ...r, cards: cards.filter((c) => c.dinaboxCode === r.code).map((c) => ({ id: c.id, title: c.title })) }));
  }

  /**
   * Prévia do projeto do Dinabox no cartão: módulos (nome, medidas, peças, materiais) e o link do visualizador 3D do
   * Dinabox de cada módulo (o mesmo link que vai no CSV do Speedy). O JSON do Dinabox não traz a posição dos módulos
   * no ambiente, então não dá para montar o ambiente inteiro aqui.
   */
  async cardDinabox(cardId: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, select: { dinaboxCode: true } });
    if (!c) throw new NotFoundException('Cartão não encontrado.');
    if (!c.dinaboxCode) return null;
    const p = await this.prisma.project.findUnique({ where: { code: c.dinaboxCode }, select: { id: true, code: true, name: true, client: true } });
    if (!p) return { code: c.dinaboxCode, found: false };
    const imp = await this.prisma.dinaboxImport.findFirst({ where: { projectId: p.id }, orderBy: { createdAt: 'desc' }, select: { raw: true, version: true, createdAt: true } });
    if (!imp) return { code: c.dinaboxCode, found: false, projectId: p.id };
    const raw = imp.raw as any;
    const s = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
    const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const thumb = (u: string) => (/^https:\/\//.test(u) && !/sem_imagem/.test(u) ? u : null);
    const modules = (Array.isArray(raw?.woodwork) ? raw.woodwork : []).map((m: any) => {
      const parts = Array.isArray(m?.parts) ? m.parts : [];
      const first = parts[0];
      return {
        mid: s(m.mid), ref: s(m.ref), name: s(m.name) || 'Módulo', qt: n(m.qt) || 1, note: s(m.note) || null,
        widthMm: n(m.width), heightMm: n(m.height), depthMm: n(m.thickness), preAssembly: !!m.pre_assembly,
        pieces: parts.reduce((t: number, x: any) => t + (n(x.count) || 1), 0),
        materials: [...new Set(parts.map((x: any) => s(x.material_name)).filter(Boolean))],
        thumbnail: thumb(s(m.thumbnail)),
        viewerUrl: first && s(raw.project_id) && s(m.mid)
          ? `${raw.origem === '3d' ? '/m3d' : 'https://www.dinabox.app/apps/3d/module-viewer/'}?qrcode=${s(raw.project_id)}-${s(m.mid)}-${s(first.id)}-${s(raw.project_author)}`
          : null,
      };
    });
    const materials = new Map<string, { name: string; thumbnail: string | null; pieces: number }>();
    for (const m of Array.isArray(raw?.woodwork) ? raw.woodwork : []) {
      for (const x of Array.isArray(m?.parts) ? m.parts : []) {
        const name = s(x.material_name);
        if (!name) continue;
        const k = `${name} ${n(x.thickness)}mm`;
        const cur = materials.get(k) ?? { name: k, thumbnail: thumb(s(x.material_thumbnail)), pieces: 0 };
        cur.pieces += (n(x.count) || 1) * (n(m.qt) || 1);
        materials.set(k, cur);
      }
    }
    return {
      code: p.code, found: true, projectId: p.id, name: s(raw.project_description) || p.name, client: s(raw.project_customer_name) || p.client,
      author: s(raw.project_author_name) || null, version: imp.version, importedAt: imp.createdAt, note: s(raw.project_note) || null,
      modules, materials: [...materials.values()].sort((a, b) => b.pieces - a.pieces),
      pieces: modules.reduce((t: number, m: any) => t + m.pieces * m.qt, 0),
    };
  }

  // ---------- Filas separadas (ex.: Caderno de montagem) ----------

  /** Manda o cartão do projeto para a fila separada à mão (ex.: projeto aprovado antes de a fila existir). */
  async sendToQueue(cardId: string, columnId: string, values: boolean, userId: string) {
    const c = await this.mustCard(cardId);
    if (c.sourceCardId) throw new BadRequestException('Este cartão já é uma cópia de fila.');
    const q = await this.prisma.boardColumn.findUnique({ where: { id: columnId } });
    if (!q || q.archived || !q.queue) throw new BadRequestException('Escolha uma fila separada.');
    const copy = await this.events.copyToQueue(c.id, q.id, await this.actor(userId), 'mandado à mão');
    if (!copy) throw new BadRequestException('Não deu para criar a cópia na fila.');
    return this.card(c.id, values);
  }

  /** Pronto (vai para a pastinha "Prontos" da fila) ou de volta para a fila. Escreve no cartão do projeto também. */
  async setQueueDone(cardId: string, done: boolean, values: boolean, userId: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, include: { column: true } });
    if (!c) throw new NotFoundException('Cartão não encontrado.');
    if (!c.sourceCardId || !c.column.queue) throw new BadRequestException('Só cartões de fila separada ficam prontos assim.');
    if (!!c.queueDoneAt === done) return this.card(c.id, values);
    const actor = await this.actor(userId);
    const text = done ? `"${c.column.name}" pronto.` : `"${c.column.name}" voltou para a fila (não estava pronto).`;
    if (done && c.column.reviewerIds.length) throw new BadRequestException(`Em "${c.column.name}" quem fez clica em Concluído e quem aprova confirma.`);
    if (done) {
      await this.prisma.boardCard.update({ where: { id: c.id }, data: { queueDoneAt: new Date() } });
    } else {
      await this.prisma.boardCard.update({ where: { id: c.id }, data: { queueDoneAt: null, queueSubmittedAt: null, queueSubmittedBy: null, position: await this.nextPosition(c.columnId, true) } });
    }
    await this.prisma.boardComment.create({ data: { cardId: c.id, userId, type: 'movido', text } });
    await this.prisma.boardComment.create({ data: { cardId: c.sourceCardId, userId, type: 'producao', text: `${text} (cartão #${c.number})` } });
    const notify = await this.events.notify(c.sourceCardId, 'producao', `${text.replace(/\.$/, '')}: "${c.title}".`, actor);
    return { ...(await this.card(c.id, values)), notify, notifyText: `${text} "${c.title}".` };
  }

  /** Quem aprova a fila: pessoas da equipe ligadas a um login (nome e WhatsApp, para a mensagem obrigatória). */
  private async reviewers(ids: string[]) {
    return ids.length ? this.prisma.teamMember.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, phone: true, userId: true } }) : [];
  }

  /** Quem fez marca "Concluído": fica aguardando quem aprova (ex.: João conclui o caderno, Samara aprova). */
  async queueSubmit(cardId: string, values: boolean, userId: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, include: { column: true } });
    if (!c) throw new NotFoundException('Cartão não encontrado.');
    if (!c.sourceCardId || !c.column.queue) throw new BadRequestException('Só cartões de fila separada.');
    if (!c.column.reviewerIds.length) throw new BadRequestException('Esta fila não tem quem aprova: use "Pronto".');
    if (c.queueDoneAt) throw new BadRequestException('Já está pronto e aprovado.');
    const actor = await this.actor(userId);
    const revs = await this.reviewers(c.column.reviewerIds);
    const names = revs.map((r) => r.name.split(' ')[0]).join(' ou ');
    if (!c.queueSubmittedAt) {
      await this.prisma.boardCard.update({ where: { id: c.id }, data: { queueSubmittedAt: new Date(), queueSubmittedBy: actor?.name ?? null } });
      const text = `"${c.column.name}" concluído por ${actor?.name ?? 'alguém'}: aguardando a aprovação de ${names}.`;
      await this.prisma.boardComment.create({ data: { cardId: c.id, userId, type: 'movido', text } });
      await this.prisma.boardComment.create({ data: { cardId: c.sourceCardId, userId, type: 'producao', text: `${text} (cartão #${c.number})` } });
      await this.events.notify(c.id, 'producao', `${text} "${c.title}".`, actor, c.column.reviewerIds);
    }
    const waText = `Olá ${names}! O ${c.column.name.toLowerCase()} de "${c.title}" (cartão #${c.number}) está concluído. Preciso que você aprove no sistema para eu poder imprimir.`;
    return { ...(await this.card(c.id, values)), reviewers: revs.map((r) => ({ id: r.id, name: r.name, phone: r.phone })), waText };
  }

  /** Quem aprova confirma (vai para a pastinha "Prontos") ou devolve para quem fez. Administrador também pode. */
  async queueReview(cardId: string, ok: boolean, values: boolean, userId: string, role?: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, include: { column: true } });
    if (!c) throw new NotFoundException('Cartão não encontrado.');
    if (!c.sourceCardId || !c.column.queue || !c.queueSubmittedAt || c.queueDoneAt) throw new BadRequestException('Este cartão não está aguardando aprovação.');
    const revs = await this.reviewers(c.column.reviewerIds);
    if (role !== 'ADMIN' && !revs.some((r) => r.userId === userId)) {
      throw new BadRequestException(`Só ${revs.map((r) => r.name.split(' ')[0]).join(' ou ') || 'quem aprova a fila'} (ou o administrador) pode aprovar.`);
    }
    const actor = await this.actor(userId);
    const text = ok ? `"${c.column.name}" aprovado por ${actor?.name ?? 'alguém'}.` : `"${c.column.name}" devolvido por ${actor?.name ?? 'alguém'}: precisa de ajuste.`;
    await this.prisma.boardCard.update({
      where: { id: c.id },
      data: ok ? { queueDoneAt: new Date() } : { queueSubmittedAt: null, queueSubmittedBy: null, position: await this.nextPosition(c.columnId, true) },
    });
    await this.prisma.boardComment.create({ data: { cardId: c.id, userId, type: 'movido', text } });
    await this.prisma.boardComment.create({ data: { cardId: c.sourceCardId, userId, type: 'producao', text: `${text} (cartão #${c.number})` } });
    const notify = await this.events.notify(c.id, 'producao', `${text} "${c.title}".`, actor, c.column.ownerIds);
    return { ...(await this.card(c.id, values)), notify, notifyText: `${text} "${c.title}".` };
  }

  /** Pastinha "Prontos" da fila: o que já foi feito, mais recente primeiro (busca por título, cliente ou nº). */
  async queueDoneList(columnId: string, q: string) {
    const col = await this.prisma.boardColumn.findUnique({ where: { id: columnId } });
    if (!col?.queue) throw new BadRequestException('Esta coluna não é uma fila separada.');
    const s = q.trim();
    const n = Number(s.replace('#', ''));
    const cards = await this.prisma.boardCard.findMany({
      where: {
        columnId, archived: false, queueDoneAt: { not: null },
        ...(s ? { OR: [{ title: { contains: s, mode: 'insensitive' } }, { clientName: { contains: s, mode: 'insensitive' } }, { dinaboxCode: { contains: s } }, ...(Number.isInteger(n) && n > 0 ? [{ number: n }] : [])] } : {}),
      },
      select: { ...cardSummary, sourceCard: { select: { number: true, column: { select: { name: true } } } } },
      orderBy: { queueDoneAt: 'desc' }, take: 300,
    });
    return cards.map((c) => ({ ...shapeSummary(c, false), sourceCard: c.sourceCard }));
  }

  async cardsForProject(projectId: string) {
    const p = await this.prisma.project.findUnique({ where: { id: projectId }, select: { code: true } });
    if (!p) throw new NotFoundException('Projeto não encontrado.');
    return this.prisma.boardCard.findMany({ where: { dinaboxCode: p.code, sourceCardId: null }, select: { id: true, number: true, title: true, column: { select: { name: true } } } });
  }

  /** Cria o cartão do projeto do Dinabox (na 1ª coluna que não é de concluídos), já ligado pelo nº do Dinabox. */
  async cardFromProject(projectId: string, values: boolean, userId: string) {
    const p = await this.prisma.project.findUnique({ where: { id: projectId }, select: { code: true, name: true, client: true } });
    if (!p) throw new NotFoundException('Projeto não encontrado.');
    const existing = await this.prisma.boardCard.findFirst({ where: { dinaboxCode: p.code, sourceCardId: null } });
    if (existing) return this.card(existing.id, values);
    // O cartão já existe sem o número (veio do CRM ou da medição): só liga.
    const hit = p.client ? (await this.match.open({ name: p.client }, [p.name])).find((c) => c.same && !c.dinaboxCode) : undefined;
    if (hit) return this.updateCard(hit.id, { dinaboxCode: p.code }, values, userId);
    const col = await this.prisma.boardColumn.findFirst({ where: { archived: false, done: false }, orderBy: { position: 'asc' } });
    if (!col) throw new BadRequestException('O quadro ainda não tem colunas.');
    return this.createCard({ columnId: col.id, title: p.client ? `${p.client} - ${p.name}` : p.name, clientName: p.client, dinaboxCode: p.code }, values, userId);
  }

  private cleanFunctions(v: unknown) {
    const list = Array.isArray(v) ? v.map(String) : [];
    const bad = list.filter((f) => !FUNCTIONS[f]);
    if (bad.length) throw new BadRequestException(`Função inválida: ${bad.join(', ')}`);
    return [...new Set(list)];
  }

  async createMember(body: any) {
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BadRequestException('Informe o nome.');
    if (await this.findMember(name)) throw new BadRequestException(`"${name}" já está na equipe.`);
    return this.prisma.teamMember.create({
      data: { name: name.slice(0, 80), functions: this.cleanFunctions(body?.functions), phone: this.phone(body?.phone) ?? null, userId: (await this.userLink(body?.userId, null)) ?? null },
    });
  }

  async updateMember(id: string, body: any) {
    const data: Prisma.TeamMemberUpdateInput = {};
    if (typeof body?.name === 'string' && body.name.trim()) data.name = body.name.trim().slice(0, 80);
    if ('functions' in (body ?? {})) data.functions = this.cleanFunctions(body.functions);
    if (typeof body?.active === 'boolean') data.active = body.active;
    const phone = this.phone(body?.phone);
    if (phone !== undefined) data.phone = phone;
    const userId = await this.userLink(body?.userId, id);
    if (userId !== undefined) data.user = userId ? { connect: { id: userId } } : { disconnect: true };
    return this.prisma.teamMember.update({ where: { id }, data });
  }

  private async findMember(name: string, byFirstName = false) {
    const all = await this.prisma.teamMember.findMany();
    const exact = all.find((m) => norm(m.name) === norm(name));
    if (exact || !byFirstName) return exact ?? null;
    // "Fernando" da lista = "Fernando Oliveira" que veio do Trello, quando só existe um Fernando.
    const first = (s: string) => norm(s).split(/\s+/)[0];
    const words = norm(name).split(/\s+/);
    const same = all.filter((m) => first(m.name) === words[0] && (words.length === 1 || norm(m.name).split(/\s+/).length === 1 || norm(m.name).startsWith(norm(name))));
    return same.length === 1 ? same[0] : null;
  }

  /**
   * Cadastra vários de uma vez, uma pessoa por linha: "Nome: função, função" (ou "Nome - função").
   * Quem já existe tem as funções atualizadas.
   */
  async bulkMembers(text: string) {
    let created = 0, updated = 0;
    const skipped: string[] = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const m = /^(.+?)\s*(?::|\s[-–]\s|\s(?:é|É|sao|são|SAO|SÃO)\s)\s*(.+)$/i.exec(line);
      const name = (m ? m[1] : line).trim();
      const fns = m ? functionsFromText(m[2]) : [];
      if (!name || name.length > 80) {
        skipped.push(line);
        continue;
      }
      const ex = await this.findMember(name, true);
      if (ex) {
        await this.prisma.teamMember.update({ where: { id: ex.id }, data: { functions: [...new Set([...ex.functions, ...fns])], active: true } });
        updated++;
      } else {
        await this.prisma.teamMember.create({ data: { name: niceTitle(name), functions: fns } });
        created++;
      }
    }
    const { linked } = await this.linkUsers();
    return { created, updated, skipped, linked };
  }

  // ---------- Concluídos por mês ----------

  async doneMonths(values: boolean) {
    const rows = await this.prisma.boardCard.findMany({
      where: { completedAt: { not: null } },
      select: { completedAt: true, saleValue: true },
    });
    const map = new Map<string, { month: string; count: number; total: number }>();
    for (const r of rows) {
      const k = r.completedAt!.toISOString().slice(0, 7);
      const e = map.get(k) ?? { month: k, count: 0, total: 0 };
      e.count++;
      e.total += r.saleValue ? Number(r.saleValue) : 0;
      map.set(k, e);
    }
    return [...map.values()].sort((a, b) => b.month.localeCompare(a.month)).map((e) => ({ ...e, total: values ? e.total : null }));
  }

  async doneCards(month: string, values: boolean) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException('Mês inválido (AAAA-MM).');
    const [y, m] = month.split('-').map(Number);
    const cards = await this.prisma.boardCard.findMany({
      where: { completedAt: { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) } },
      select: cardSummary,
      orderBy: { completedAt: 'asc' },
    });
    return cards.map((c) => shapeSummary(c, values));
  }

  // ---------- Importar do Trello ----------

  /**
   * Traz o quadro do Trello. mode "abertos" = colunas e cartões em aberto; "tudo" = também os concluídos das listas arquivadas.
   * Todas as listas de concluídos viram uma coluna só ("Concluído"), com a data de conclusão pelo mês da lista.
   * Pode rodar de novo: o que já veio (mesmo id do Trello) é pulado.
   */
  async importTrello(buf: Buffer, mode: 'abertos' | 'tudo', userId: string) {
    let b: TrelloBoard;
    try {
      b = parseTrello(buf);
    } catch (e: any) {
      throw new BadRequestException(e.message);
    }
    const res = await this.importBoard(b, mode);
    await this.audit.log({ userId, action: 'importar-trello', entity: 'board', details: { quadro: b.name, modo: mode, ...res } });
    return res;
  }

  /** Cria as colunas e os cartões do Trello que ainda não estão no sistema (pelo id do Trello). Usado na importação e na sincronização. */
  async importBoard(b: TrelloBoard, mode: 'abertos' | 'tudo') {
    const res = { columns: 0, cards: 0, skipped: 0, people: 0, comments: 0, attachments: 0, checklists: 0 };

    // Pessoas: membros do Trello ligados pela primeira palavra do nome a quem já está na equipe.
    const team = await this.prisma.teamMember.findMany();
    const first = (s: string) => norm(s).split(/\s+/)[0];
    const memberOf = new Map<string, string>(); // id Trello -> TeamMember.id
    for (const m of b.members) {
      let t = team.find((x) => x.trelloId === m.id) ?? team.find((x) => norm(x.name) === norm(m.fullName));
      if (!t) {
        const same = team.filter((x) => first(x.name) === first(m.fullName));
        if (same.length === 1) t = same[0];
      }
      if (!t) {
        t = await this.prisma.teamMember.create({ data: { name: niceTitle(m.fullName), trelloId: m.id } });
        team.push(t);
        res.people++;
      } else if (!t.trelloId && !team.some((x) => x.trelloId === m.id)) {
        t = await this.prisma.teamMember.update({ where: { id: t.id }, data: { trelloId: m.id } });
      }
      memberOf.set(m.id, t.id);
    }
    const byOwnerName = (s: string) => {
      const same = team.filter((x) => norm(x.name) === norm(s) || first(x.name) === first(s));
      return same.length ? same[0].id : null;
    };

    // Colunas.
    const lists = [...b.lists].sort((a, z) => a.pos - z.pos);
    const columnOf = new Map<string, string>();
    let doneColumn = await this.prisma.boardColumn.findFirst({ where: { done: true, archived: false }, orderBy: { position: 'asc' } });
    let pos = ((await this.prisma.boardColumn.aggregate({ _max: { position: true } }))._max.position ?? 0) + 1024;
    for (const l of lists) {
      if (isDoneList(l.name)) continue;
      if (l.closed) continue;
      const ex = await this.prisma.boardColumn.findUnique({ where: { trelloId: l.id } });
      if (ex) {
        columnOf.set(l.id, ex.id);
        continue;
      }
      const { name, owners } = splitListName(l.name);
      const ownerIds = [...new Set(owners.map(byOwnerName).filter((x): x is string => !!x))];
      const c = await this.prisma.boardColumn.create({ data: { name: niceTitle(name).slice(0, 80), position: pos, ownerIds, trelloId: l.id } });
      pos += 1024;
      columnOf.set(l.id, c.id);
      res.columns++;
    }
    if (!doneColumn) {
      doneColumn = await this.prisma.boardColumn.create({ data: { name: 'Concluído', position: pos, done: true } });
      res.columns++;
    }

    const labelName = new Map(b.labels.map((l) => [l.id, (l.name || '').trim()]));
    const checklistsByCard = new Map<string, TrelloBoard['checklists']>();
    for (const cl of b.checklists) checklistsByCard.set(cl.idCard, [...(checklistsByCard.get(cl.idCard) ?? []), cl]);
    const commentsByCard = new Map<string, TrelloBoard['actions']>();
    for (const a of b.actions) {
      if (a.type !== 'commentCard' || !a.data?.card?.id) continue;
      commentsByCard.set(a.data.card.id, [...(commentsByCard.get(a.data.card.id) ?? []), a]);
    }
    const listById = new Map(b.lists.map((l) => [l.id, l]));

    // Cartão excluído no sistema não volta do Trello.
    const gone = (await this.prisma.appSetting.findUnique({ where: { key: DELETED_TRELLO_KEY } }))?.value;
    const deleted = new Set(Array.isArray(gone) ? (gone as string[]) : []);
    const cards = [...b.cards].sort((a, z) => a.pos - z.pos);
    for (const c of cards) {
      if (c.closed) continue;
      const list = listById.get(c.idList);
      if (!list) continue;
      const done = isDoneList(list.name);
      if (!done && !columnOf.has(list.id)) continue; // lista arquivada que não é de concluídos
      if (done && list.closed && mode !== 'tudo') continue;
      if (deleted.has(c.id) || (await this.prisma.boardCard.findUnique({ where: { trelloId: c.id } }))) {
        res.skipped++;
        continue;
      }
      const columnId = done ? doneColumn.id : columnOf.get(list.id)!;
      const completedAt = done ? doneMonthFor(list.name, c.id) ?? (c.dateLastActivity ? new Date(c.dateLastActivity) : new Date()) : null;

      const { priority, labels } = labelsToPriority(c.idLabels.map((id) => labelName.get(id) ?? '').filter(Boolean));

      // Pessoas do cartão: projetista e vendedor pela função; o resto fica em "pessoas".
      const ids = [...new Set(c.idMembers.map((m) => memberOf.get(m)).filter((x): x is string => !!x))];
      const people = team.filter((t) => ids.includes(t.id));
      let designerId = people.find((p) => p.functions.includes('PROJETISTA'))?.id ?? null;
      const sellerId = people.find((p) => p.functions.includes('VENDEDOR') && p.id !== designerId)?.id ?? null;
      if (!designerId && !done) {
        // Coluna de um projetista ("PROJETO EXECUTIVO (VITTOR)"): ele é o projetista do cartão.
        const { owners } = splitListName(list.name);
        const owner = owners.map(byOwnerName).find((id) => id && team.find((t) => t.id === id)?.functions.includes('PROJETISTA'));
        if (owner) designerId = owner;
      }
      const memberIds = ids.filter((id) => id !== designerId && id !== sellerId);

      const desc = (c.desc ?? '').trim();
      const description = desc && !isTemplateDesc(desc) ? desc.slice(0, 20000) : null;
      const created = await this.prisma.boardCard.create({
        data: {
          columnId,
          position: c.pos,
          title: c.name.trim().slice(0, 200) || 'Sem nome',
          description,
          dinaboxCode: dinaboxFromText(desc) ?? dinaboxFromText(c.name),
          dueDate: c.due ? new Date(`${c.due.slice(0, 10)}T00:00:00Z`) : null,
          saleValue: valueFromText(c.name),
          soldAt: completedAt ? saleDateFromText(c.name) ?? trelloCreated(c.id) ?? completedAt : null,
          priority,
          labels,
          designerId,
          sellerId,
          memberIds,
          completedAt,
          trelloId: c.id,
          trelloUrl: c.shortUrl ?? c.url ?? null,
          trelloListId: c.idList,
          trelloSnap: trelloSnap(c, b.checklists) as unknown as Prisma.InputJsonValue,
        },
      });
      res.cards++;

      for (const [i, cl] of (checklistsByCard.get(c.id) ?? []).sort((a, z) => a.pos - z.pos).entries()) {
        await this.prisma.boardChecklist.create({
          data: {
            cardId: created.id, name: cl.name.trim().slice(0, 120) || 'Checklist', position: (i + 1) * 1024,
            items: { create: [...cl.checkItems].sort((a, z) => a.pos - z.pos).map((it, j) => ({ text: it.name.slice(0, 500), done: it.state === 'complete', position: (j + 1) * 1024 })) },
          },
        });
        res.checklists++;
      }
      for (const a of commentsByCard.get(c.id) ?? []) {
        await this.prisma.boardComment.create({
          data: { cardId: created.id, type: 'trello', authorName: a.memberCreator?.fullName ?? null, text: String(a.data.text ?? '').slice(0, 20000), createdAt: new Date(a.date) },
        });
        res.comments++;
      }
      for (const a of c.attachments ?? []) {
        if (!a.url) continue;
        await this.prisma.boardAttachment.create({
          data: {
            cardId: created.id, fileName: (a.name || a.url).slice(0, 200), url: a.url, mimeType: a.mimeType ?? null, sizeBytes: a.bytes ?? null,
            createdAt: a.date ? new Date(a.date) : undefined,
          },
        });
        res.attachments++;
      }
    }
    await this.fillSoldAt();
    return res;
  }

  /** Cartões já depois da coluna de venda sem data da venda: usa a data escrita no título ou a criação no Trello. */
  async fillSoldAt() {
    let sale = await this.prisma.boardColumn.findFirst({ where: { archived: false, sale: true }, orderBy: { position: 'asc' } });
    if (!sale) {
      const guess = await this.prisma.boardColumn.findFirst({ where: { archived: false, name: { startsWith: 'negociado', mode: 'insensitive' } }, orderBy: { position: 'asc' } });
      if (guess) sale = await this.prisma.boardColumn.update({ where: { id: guess.id }, data: { sale: true } });
    }
    const cards = await this.prisma.boardCard.findMany({
      where: { soldAt: null, sourceCardId: null, column: { lost: false, OR: [{ done: true }, ...(sale ? [{ position: { gte: sale.position } }] : [])] } },
      select: { id: true, title: true, trelloId: true, createdAt: true },
    });
    for (const c of cards) {
      await this.prisma.boardCard.update({ where: { id: c.id }, data: { soldAt: saleDateFromText(c.title) ?? trelloCreated(c.trelloId) ?? c.createdAt } });
    }
    return cards.length;
  }

  /**
   * Completa os cartões com o que está escrito no título (cartões que vieram do Trello): valor, data da venda e vendedor.
   * Só preenche o que está vazio. Projeto dividido em "PARTE 01, PARTE 02..." com o mesmo valor e o mesmo nº de pedido
   * em todas as partes: o valor fica só na primeira, para não somar o mesmo contrato várias vezes.
   */
  async completeFromTitles(userId: string) {
    const res = { values: 0, sellers: 0, soldAt: 0, repeated: 0 };
    const cards = await this.prisma.boardCard.findMany({ where: { archived: false }, select: { id: true, number: true, title: true, saleValue: true, sellerId: true } });
    for (const c of cards) {
      if (c.saleValue != null) continue;
      const v = valueFromText(c.title);
      if (v == null) continue;
      await this.prisma.boardCard.update({ where: { id: c.id }, data: { saleValue: new Prisma.Decimal(v.toFixed(2)) } });
      c.saleValue = new Prisma.Decimal(v.toFixed(2));
      res.values++;
    }
    // Partes do mesmo contrato.
    const groups = new Map<string, typeof cards>();
    for (const c of cards) {
      if (c.saleValue == null || !/parte\s*\d/i.test(c.title) || valueFromText(c.title) !== Number(c.saleValue)) continue;
      const order = /n\s*[º°o]?\s*(\d{5,}(?:-\d+)?)/i.exec(c.title)?.[1];
      if (!order) continue;
      const k = `${order}|${Number(c.saleValue)}`;
      groups.set(k, [...(groups.get(k) ?? []), c]);
    }
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const first = /parte\s*0*(\d+)/i;
      g.sort((a, b) => Number(first.exec(a.title)?.[1] ?? 99) - Number(first.exec(b.title)?.[1] ?? 99) || a.number - b.number);
      for (const c of g.slice(1)) {
        await this.prisma.boardCard.update({ where: { id: c.id }, data: { saleValue: null } });
        await this.prisma.boardComment.create({ data: { cardId: c.id, type: 'producao', authorName: 'Sistema', text: `Valor tirado deste cartão: é o mesmo contrato do cartão #${g[0].number} (mesmo nº de pedido e mesmo valor), que ficou com o valor.` } });
        res.repeated++;
      }
    }
    // Vendedor: o nome de exatamente um vendedor da equipe escrito no título.
    const sellers = (await this.prisma.teamMember.findMany({ where: { active: true, functions: { has: 'VENDEDOR' } } }))
      .map((m) => ({ id: m.id, rx: new RegExp(`(^|[^\\p{L}])${norm(m.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u') }));
    for (const c of cards) {
      if (c.sellerId) continue;
      const t = norm(c.title);
      const hit = sellers.filter((m) => m.rx.test(t));
      if (hit.length !== 1) continue;
      await this.prisma.boardCard.update({ where: { id: c.id }, data: { sellerId: hit[0].id } });
      res.sellers++;
    }
    res.soldAt = await this.fillSoldAt();
    await this.audit.log({ userId, action: 'completar-cartoes', entity: 'board', details: res });
    return res;
  }

  // ---------- Painel de vendas ----------

  /**
   * Vendido no mês (pela data da venda), por vendedor, em negociação (cartões antes da coluna de venda, fora dos perdidos)
   * e a receber (vendidos e ainda não concluídos, com valor maior que o recebido).
   */
  async sales(month: string) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new BadRequestException('Mês inválido (AAAA-MM).');
    const [y, m] = month.split('-').map(Number);
    const from = new Date(Date.UTC(y, m - 1, 1));
    const to = new Date(Date.UTC(y, m, 1));
    const yearAgo = new Date(Date.UTC(y, m - 12, 1));
    const columns = await this.prisma.boardColumn.findMany({ where: { archived: false }, orderBy: { position: 'asc' } });
    const sale = columns.find((c) => c.sale) ?? null;
    const sel = {
      id: true, number: true, title: true, clientName: true, saleValue: true, paidValue: true, soldAt: true, completedAt: true, columnId: true, enteredAt: true, dueDate: true,
      seller: { select: { id: true, name: true } },
    } as const;
    const cards = await this.prisma.boardCard.findMany({
      where: { archived: false, sourceCardId: null, OR: [{ soldAt: { gte: yearAgo, lt: to } }, { completedAt: null }] },
      select: sel,
    });
    const col = new Map(columns.map((c) => [c.id, c]));
    const num = (d: Prisma.Decimal | null) => (d == null ? 0 : Number(d));
    const row = (c: (typeof cards)[number]) => ({
      id: c.id, number: c.number, title: c.title, clientName: c.clientName, seller: c.seller, column: col.get(c.columnId)?.name ?? '',
      saleValue: c.saleValue == null ? null : num(c.saleValue), paidValue: c.paidValue == null ? null : num(c.paidValue),
      soldAt: c.soldAt, enteredAt: c.enteredAt, dueDate: c.dueDate,
    });

    const sold = cards.filter((c) => c.soldAt && c.soldAt >= from && c.soldAt < to);
    const negotiating = cards.filter((c) => {
      const k = col.get(c.columnId);
      return !c.soldAt && !c.completedAt && k && !k.done && !k.lost && (!sale || k.position < sale.position);
    });
    const receivable = cards.filter((c) => c.soldAt && !c.completedAt && num(c.saleValue) > num(c.paidValue));

    type S = { id: string | null; name: string; soldCount: number; soldTotal: number; negCount: number; negTotal: number; receivable: number };
    const bySeller = new Map<string, S>();
    const get = (s: { id: string; name: string } | null) => {
      const k = s?.id ?? '';
      if (!bySeller.has(k)) bySeller.set(k, { id: s?.id ?? null, name: s?.name ?? 'Sem vendedor', soldCount: 0, soldTotal: 0, negCount: 0, negTotal: 0, receivable: 0 });
      return bySeller.get(k)!;
    };
    for (const c of sold) { const e = get(c.seller); e.soldCount++; e.soldTotal += num(c.saleValue); }
    for (const c of negotiating) { const e = get(c.seller); e.negCount++; e.negTotal += num(c.saleValue); }
    for (const c of receivable) get(c.seller).receivable += num(c.saleValue) - num(c.paidValue);

    const months: { month: string; count: number; total: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(Date.UTC(y, m - 1 - i, 1));
      months.push({ month: d.toISOString().slice(0, 7), count: 0, total: 0 });
    }
    for (const c of cards) {
      if (!c.soldAt || c.soldAt < yearAgo || c.soldAt >= to) continue;
      const e = months.find((x) => x.month === c.soldAt!.toISOString().slice(0, 7));
      if (e) { e.count++; e.total += num(c.saleValue); }
    }
    const sum = (l: typeof cards, f: (c: (typeof cards)[number]) => number) => Math.round(l.reduce((s, c) => s + f(c), 0) * 100) / 100;
    return {
      month,
      saleColumn: sale ? { id: sale.id, name: sale.name } : null,
      totals: {
        soldCount: sold.length, soldTotal: sum(sold, (c) => num(c.saleValue)), soldNoValue: sold.filter((c) => c.saleValue == null).length,
        negCount: negotiating.length, negTotal: sum(negotiating, (c) => num(c.saleValue)), negNoValue: negotiating.filter((c) => c.saleValue == null).length,
        receivableCount: receivable.length, receivable: sum(receivable, (c) => num(c.saleValue) - num(c.paidValue)),
      },
      sellers: [...bySeller.values()].map((e) => ({ ...e, soldTotal: Math.round(e.soldTotal * 100) / 100, negTotal: Math.round(e.negTotal * 100) / 100, receivable: Math.round(e.receivable * 100) / 100 })).sort((a, b) => b.soldTotal - a.soldTotal || b.negTotal - a.negTotal),
      months,
      sold: sold.sort((a, b) => +a.soldAt! - +b.soldAt!).map(row),
      negotiating: negotiating.sort((a, b) => num(b.saleValue) - num(a.saleValue)).map(row),
      receivable: receivable.sort((a, b) => num(b.saleValue) - num(b.paidValue) - (num(a.saleValue) - num(a.paidValue))).map(row),
    };
  }
}
