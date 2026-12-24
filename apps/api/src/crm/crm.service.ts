import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { BoardService } from '../board/board.service';
import { BoardCardMatchService } from '../board/card-match.service';
import { norm } from '../board/trello';

/** Etapas do atendimento, na ordem do funil. GANHO e PERDIDO encerram. */
export const STAGES: Record<string, string> = {
  NOVO: 'Novo contato',
  CONTATO: 'Em atendimento',
  VISITA: 'Visita medição agendada',
  PROJETO: 'Projeto de venda',
  PROPOSTA: 'Proposta enviada (em negociação)',
  GANHO: 'Fechado (ganho)',
  PERDIDO: 'Perdido',
};
export const OPEN_STAGES = ['NOVO', 'CONTATO', 'VISITA', 'PROJETO', 'PROPOSTA'];
/** Etapas antigas que foram juntadas com outra (o que chegar com o nome antigo vai para a nova). */
export const OLD_STAGES: Record<string, string> = { NEGOCIACAO: 'PROPOSTA' };
export const SOURCES = ['Instagram', 'Facebook', 'WhatsApp', 'Indicação', 'Arquiteto / designer', 'Loja (visitou)', 'Site / Google', 'Cliente antigo', 'Empresa / licitação', 'Outro'];
export const INTERACTION_TYPES: Record<string, string> = {
  LIGACAO: 'Ligação', WHATSAPP: 'WhatsApp', VISITA: 'Visita', EMAIL: 'E-mail', ANOTACAO: 'Anotação', SISTEMA: 'Sistema',
};
export const LOST_REASONS = ['Preço', 'Prazo', 'Fechou com outro', 'Desistiu / adiou', 'Sem resposta', 'Outro'];

const txt = (v: unknown, max: number) => {
  if (v === undefined) return undefined;
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};
function phone(v: unknown) {
  if (v === undefined) return undefined;
  const d = String(v ?? '').replace(/\D/g, '');
  if (!d) return null;
  const full = d.length <= 11 ? `55${d}` : d;
  if (full.length < 12 || full.length > 13) throw new BadRequestException('Telefone inválido: use DDD + número, ex.: 38 99999-9999.');
  return full;
}
function money(v: unknown) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) throw new BadRequestException('Valor inválido.');
  return new Prisma.Decimal(n.toFixed(2));
}
function date(v: unknown, label: string) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T12:00:00Z`);
  const d = new Date(s);
  if (Number.isNaN(+d)) throw new BadRequestException(`${label} inválida.`);
  return d;
}

/** Nome do cliente no começo do título do cartão: até o primeiro " - ", "(", "/", "→" ou "R$". */
export function nameFromTitle(title: string): string | null {
  title = title.replace(/^\s*MD\s*-\s*/i, '');
  const head = title.split(/\s[-–—]\s|\(|\/|→|\|| R\$|\s-\s*$/)[0]?.replace(/^(parte\s*\d+\s*[-–]?\s*)/i, '').replace(/[\s\-–—:.,;]+$/, '').trim() ?? '';
  if (head.length < 3 || head.length > 60 || !/[a-zà-ú]{2}/i.test(head)) return null;
  // Nome em maiúsculas vira "Nome Sobrenome".
  return head === head.toUpperCase() ? head.toLowerCase().replace(/(^|\s)(\p{L})/gu, (m) => m.toUpperCase()).replace(/\s(De|Da|Do|Dos|Das|E)\s/g, (m) => m.toLowerCase()) : head;
}

const member = { select: { id: true, name: true, phone: true } } as const;

@Injectable()
export class CrmService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly board: BoardService, private readonly match: BoardCardMatchService) {}

  private me(userId: string) {
    return this.prisma.teamMember.findUnique({ where: { userId } });
  }

  async meta(userId: string) {
    const team = await this.prisma.teamMember.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, functions: true } });
    const me = await this.me(userId);
    return { stages: STAGES, openStages: OPEN_STAGES, sources: SOURCES, interactionTypes: INTERACTION_TYPES, lostReasons: LOST_REASONS, team, meMemberId: me?.id ?? null };
  }

  // ---------- Clientes ----------

  private clientData(b: any, create: boolean): Prisma.ClientUncheckedCreateInput | Prisma.ClientUncheckedUpdateInput {
    const d: Record<string, unknown> = {};
    const name = txt(b?.name, 160);
    if (create && !name) throw new BadRequestException('Informe o nome do cliente.');
    if (name) d.name = name;
    if (b?.kind !== undefined) {
      if (!['PF', 'PJ'].includes(b.kind)) throw new BadRequestException('Tipo: PF ou PJ.');
      d.kind = b.kind;
    }
    for (const [k, max] of [['email', 160], ['document', 30], ['city', 80], ['address', 300], ['source', 60], ['notes', 5000]] as const) {
      const v = txt(b?.[k], max);
      if (v !== undefined) d[k] = v;
    }
    for (const k of ['phone', 'phone2'] as const) {
      const v = phone(b?.[k]);
      if (v !== undefined) d[k] = v;
    }
    if (b?.sellerId !== undefined) d.sellerId = b.sellerId || null;
    if (b?.tags !== undefined) {
      if (!Array.isArray(b.tags)) throw new BadRequestException('Etiquetas: lista.');
      d.tags = [...new Set(b.tags.map((t: unknown) => String(t).trim().slice(0, 40)).filter(Boolean))];
    }
    const bd = date(b?.birthday, 'Data de aniversário');
    if (bd !== undefined) d.birthday = bd;
    if (typeof b?.archived === 'boolean') d.archived = b.archived;
    return d as any;
  }

  /** Outro cliente com o mesmo telefone (evita cadastro repetido). */
  private async samePhone(co: string, p: string | null | undefined, exceptId?: string) {
    if (!p) return null;
    return this.prisma.client.findFirst({ where: { companyId: co, OR: [{ phone: p }, { phone2: p }], ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true, name: true, number: true } });
  }

  async clients(co: string, q: { q?: string; sellerId?: string; arquivados?: string; page?: string }) {
    const where: Prisma.ClientWhereInput = { companyId: co, archived: q.arquivados === '1' };
    if (q.sellerId) where.sellerId = q.sellerId === '-' ? null : q.sellerId;
    const s = (q.q ?? '').trim();
    if (s) {
      const digits = s.replace(/\D/g, '');
      where.OR = [
        { name: { contains: s, mode: 'insensitive' } }, { city: { contains: s, mode: 'insensitive' } }, { email: { contains: s, mode: 'insensitive' } },
        ...(digits.length >= 4 ? [{ phone: { contains: digits } }, { phone2: { contains: digits } }, { document: { contains: digits } }] : []),
        ...(/^\d+$/.test(s) && s.length < 7 ? [{ number: Number(s) }] : []),
      ];
    }
    const page = Math.max(1, Number(q.page) || 1);
    const [total, rows] = await Promise.all([
      this.prisma.client.count({ where }),
      this.prisma.client.findMany({
        where, orderBy: { updatedAt: 'desc' }, skip: (page - 1) * 100, take: 100,
        select: {
          id: true, number: true, name: true, kind: true, phone: true, city: true, source: true, tags: true, updatedAt: true,
          seller: member, _count: { select: { cards: true } },
          deals: { where: { stage: { in: OPEN_STAGES } }, select: { id: true, stage: true, nextAt: true } },
          interactions: { orderBy: { at: 'desc' }, take: 1, select: { at: true, type: true } },
        },
      }),
    ]);
    return { total, page, rows };
  }

  async client(co: string, id: string, values: boolean) {
    const c = await this.prisma.client.findFirst({
      where: { id, companyId: co },
      include: {
        seller: member,
        deals: { orderBy: { createdAt: 'desc' }, include: { seller: member, card: { select: { id: true, number: true, title: true, column: { select: { name: true } } } } } },
        interactions: { orderBy: { at: 'desc' }, take: 300, include: { user: { select: { name: true } }, deal: { select: { id: true, number: true, title: true } } } },
        cards: { orderBy: { createdAt: 'desc' }, select: { id: true, number: true, title: true, saleValue: true, soldAt: true, completedAt: true, dinaboxCode: true, column: { select: { name: true, done: true } } } },
      },
    });
    if (!c) throw new NotFoundException('Cliente não encontrado.');
    return {
      ...c,
      deals: c.deals.map((d) => ({ ...d, value: values && d.value != null ? Number(d.value) : null })),
      cards: c.cards.map((k) => ({ ...k, saleValue: values && k.saleValue != null ? Number(k.saleValue) : null })),
      totalBought: values ? c.cards.reduce((s, k) => s + (k.soldAt && k.saleValue ? Number(k.saleValue) : 0), 0) : null,
    };
  }

  async createClient(co: string, b: any, userId: string, values: boolean) {
    const data = this.clientData(b, true) as Prisma.ClientUncheckedCreateInput;
    const dup = await this.samePhone(co, data.phone);
    if (dup && !b?.force) throw new BadRequestException(`Já existe o cliente nº ${dup.number} "${dup.name}" com este telefone.`);
    if (!data.sellerId) data.sellerId = (await this.me(userId))?.id ?? null;
    const c = await this.prisma.client.create({ data: { ...data, companyId: co, createdById: userId } });
    await this.audit.log({ userId, action: 'criar-cliente', entity: 'client', entityId: c.id, details: { nome: c.name } });
    return this.client(co, c.id, values);
  }

  async updateClient(co: string, id: string, b: any, userId: string, values: boolean) {
    await this.mustClient(co, id);
    const data = this.clientData(b, false) as Prisma.ClientUncheckedUpdateInput;
    if (typeof data.phone === 'string') {
      const dup = await this.samePhone(co, data.phone, id);
      if (dup && !b?.force) throw new BadRequestException(`Já existe o cliente nº ${dup.number} "${dup.name}" com este telefone.`);
    }
    await this.prisma.client.update({ where: { id }, data });
    return this.client(co, id, values);
  }

  /** Junta um cliente repetido em outro: atendimentos, contatos e cartões passam para quem fica. */
  async mergeClient(co: string, id: string, intoId: string, userId: string) {
    if (id === intoId) throw new BadRequestException('Escolha outro cliente.');
    const [a, b] = await Promise.all([this.mustClient(co, id), this.mustClient(co, intoId)]);
    await this.prisma.$transaction([
      this.prisma.deal.updateMany({ where: { clientId: id }, data: { clientId: intoId } }),
      this.prisma.clientInteraction.updateMany({ where: { clientId: id }, data: { clientId: intoId } }),
      this.prisma.boardCard.updateMany({ where: { clientId: id }, data: { clientId: intoId } }),
      this.prisma.client.update({
        where: { id: intoId },
        data: {
          phone: b.phone ?? a.phone, phone2: b.phone2 ?? (a.phone !== b.phone ? a.phone : a.phone2), email: b.email ?? a.email, document: b.document ?? a.document,
          city: b.city ?? a.city, address: b.address ?? a.address, source: b.source ?? a.source, sellerId: b.sellerId ?? a.sellerId,
          tags: [...new Set([...b.tags, ...a.tags])], notes: [b.notes, a.notes].filter(Boolean).join('\n\n') || null,
        },
      }),
      this.prisma.client.delete({ where: { id } }),
    ]);
    await this.audit.log({ userId, action: 'juntar-cliente', entity: 'client', entityId: intoId, details: { de: a.name, para: b.name } });
    return { ok: true };
  }

  private async mustClient(co: string, id: string) {
    const c = await this.prisma.client.findFirst({ where: { id, companyId: co } });
    if (!c) throw new NotFoundException('Cliente não encontrado.');
    return c;
  }

  // ---------- Atendimentos (funil) ----------

  async deals(co: string, q: { sellerId?: string; dias?: string }, values: boolean) {
    const days = Math.min(Math.max(Number(q.dias) || 30, 1), 365);
    const since = new Date(Date.now() - days * 86400000);
    const where: Prisma.DealWhereInput = {
      client: { companyId: co },
      OR: [{ stage: { in: OPEN_STAGES } }, { closedAt: { gte: since } }],
      ...(q.sellerId ? { sellerId: q.sellerId === '-' ? null : q.sellerId } : {}),
    };
    const rows = await this.prisma.deal.findMany({
      where, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      include: {
        client: { select: { id: true, number: true, name: true, phone: true, city: true } }, seller: member,
        card: { select: { id: true, number: true, column: { select: { name: true } } } },
        interactions: { orderBy: { at: 'desc' }, take: 1, select: { at: true } },
      },
    });
    // Conversão dos últimos 90 dias.
    const d90 = new Date(Date.now() - 90 * 86400000);
    const closed = await this.prisma.deal.groupBy({ by: ['stage'], where: { client: { companyId: co }, closedAt: { gte: d90 }, stage: { in: ['GANHO', 'PERDIDO'] } }, _count: true });
    const won = closed.find((c) => c.stage === 'GANHO')?._count ?? 0;
    const lost = closed.find((c) => c.stage === 'PERDIDO')?._count ?? 0;
    const reasons = await this.prisma.deal.groupBy({ by: ['lostReason'], where: { client: { companyId: co }, closedAt: { gte: d90 }, stage: 'PERDIDO' }, _count: true });
    return {
      days,
      deals: rows.map((d) => ({ ...d, value: values && d.value != null ? Number(d.value) : null, lastContact: d.interactions[0]?.at ?? null, interactions: undefined })),
      conversion: { won, lost, rate: won + lost ? Math.round((won / (won + lost)) * 100) : null, reasons: reasons.map((r) => ({ reason: r.lostReason ?? 'Sem motivo', count: r._count })) },
    };
  }

  private async log(clientId: string, dealId: string | null, text: string, userId: string | null, type = 'SISTEMA') {
    await this.prisma.clientInteraction.create({ data: { clientId, dealId, type, text, userId } });
  }

  async createDeal(co: string, b: any, userId: string, values: boolean) {
    let clientId = String(b?.clientId ?? '');
    if (!clientId) {
      // Cliente novo junto com o atendimento (o caminho mais comum: chegou um contato).
      if (!b?.client) throw new BadRequestException('Escolha o cliente ou cadastre um novo.');
      clientId = (await this.createClient(co, { ...b.client, sellerId: b.client.sellerId ?? b.sellerId }, userId, values)).id;
    } else await this.mustClient(co, clientId);
    const title = txt(b?.title, 200);
    if (!title) throw new BadRequestException('Diga o que o cliente quer (ex.: cozinha e closet).');
    const wanted = OLD_STAGES[b?.stage] ?? b?.stage;
    const stage = wanted && STAGES[wanted] && OPEN_STAGES.includes(wanted) ? wanted : 'NOVO';
    const me = await this.me(userId);
    const d = await this.prisma.deal.create({
      data: {
        clientId, title, stage, value: values ? money(b?.value) ?? null : null, sellerId: b?.sellerId || me?.id || null, source: txt(b?.source, 60) ?? null,
        nextAt: date(b?.nextAt, 'Data do retorno') ?? null, nextText: txt(b?.nextText, 300) ?? null, createdById: userId, position: Date.now(),
      },
    });
    if (d.source) await this.prisma.client.updateMany({ where: { id: clientId, source: null }, data: { source: d.source } });
    await this.log(clientId, d.id, `Atendimento #${d.number} aberto: ${title}.`, userId);
    await this.audit.log({ userId, action: 'criar-atendimento', entity: 'deal', entityId: d.id, details: { titulo: title } });
    return this.deal(co, d.id, values);
  }

  async deal(co: string, id: string, values: boolean) {
    const d = await this.prisma.deal.findFirst({ where: { id, client: { companyId: co } }, include: { client: true, seller: member, card: { select: { id: true, number: true, title: true, column: { select: { name: true } } } } } });
    if (!d) throw new NotFoundException('Atendimento não encontrado.');
    return { ...d, value: values && d.value != null ? Number(d.value) : null };
  }

  async updateDeal(co: string, id: string, b: any, userId: string, values: boolean) {
    const d = await this.prisma.deal.findFirst({ where: { id, client: { companyId: co } } });
    if (!d) throw new NotFoundException('Atendimento não encontrado.');
    const data: Prisma.DealUncheckedUpdateInput = {};
    const title = txt(b?.title, 200);
    if (title) data.title = title;
    if (values) {
      const v = money(b?.value);
      if (v !== undefined) data.value = v;
    }
    if (b?.sellerId !== undefined) data.sellerId = b.sellerId || null;
    const src = txt(b?.source, 60);
    if (src !== undefined) data.source = src;
    const na = date(b?.nextAt, 'Data do retorno');
    if (na !== undefined) data.nextAt = na;
    const nt = txt(b?.nextText, 300);
    if (nt !== undefined) data.nextText = nt;
    if (typeof b?.position === 'number') data.position = b.position;
    if (b?.stage !== undefined && OLD_STAGES[b.stage]) b = { ...b, stage: OLD_STAGES[b.stage] };
    if (b?.stage !== undefined && b.stage !== d.stage) {
      if (!STAGES[b.stage]) throw new BadRequestException('Etapa inválida.');
      data.stage = b.stage;
      data.stageAt = new Date();
      if (b.stage === 'PERDIDO') {
        const reason = txt(b?.lostReason, 200);
        if (!reason) throw new BadRequestException('Diga o motivo da perda (preço, prazo, fechou com outro...).');
        data.lostReason = reason;
        data.closedAt = new Date();
        data.nextAt = null;
      } else if (b.stage === 'GANHO') {
        data.closedAt = new Date();
        data.lostReason = null;
        data.nextAt = null;
      } else {
        data.closedAt = null;
        data.lostReason = null;
      }
      await this.log(d.clientId, d.id, `Atendimento #${d.number}: ${STAGES[d.stage]} → ${STAGES[b.stage]}${b.stage === 'PERDIDO' ? ` (motivo: ${data.lostReason})` : ''}.`, userId);
    }
    await this.prisma.deal.update({ where: { id }, data });
    return this.deal(co, id, values);
  }

  /** Atendimento vira projeto: cria o cartão no quadro, já com o cliente, vendedor e valor. */
  async toProject(co: string, id: string, b: any, userId: string, values: boolean) {
    const d = await this.prisma.deal.findFirst({ where: { id, client: { companyId: co } }, include: { client: true, card: true } });
    if (!d) throw new NotFoundException('Atendimento não encontrado.');
    if (d.card) throw new BadRequestException(`Este atendimento já é o cartão #${d.card.number} do quadro.`);
    const col = b?.columnId
      ? await this.prisma.boardColumn.findFirst({ where: { id: String(b.columnId), archived: false } })
      : await this.prisma.boardColumn.findFirst({ where: { archived: false, done: false, lost: false }, orderBy: { position: 'asc' } });
    if (!col) throw new BadRequestException('O quadro de projetos ainda não tem colunas.');
    // O projeto já está no quadro (ex.: veio da medição): liga o atendimento a ele em vez de criar outro cartão.
    const hit = (await this.match.open({ clientId: d.clientId, name: d.client.name, companyId: co }, [d.title])).find((c) => c.same);
    if (hit) {
      if (hit.dealId) throw new BadRequestException(`Este projeto já é o cartão #${hit.number} "${hit.title}" do quadro.`);
      const cur = await this.prisma.boardCard.findUniqueOrThrow({ where: { id: hit.id }, select: { sellerId: true, saleValue: true } });
      await this.prisma.boardCard.update({
        where: { id: hit.id },
        data: {
          clientId: d.clientId, dealId: d.id, sellerId: cur.sellerId ?? d.sellerId,
          ...(values && cur.saleValue == null && d.value != null ? { saleValue: d.value } : {}),
          comments: { create: { userId, type: 'movido', text: `Atendimento #${d.number} do CRM ligado a este cartão.` } },
        },
      });
      if (OPEN_STAGES.indexOf(d.stage) < OPEN_STAGES.indexOf('PROJETO')) await this.prisma.deal.update({ where: { id }, data: { stage: 'PROJETO', stageAt: new Date() } });
      await this.log(d.clientId, d.id, `Ligado ao cartão #${hit.number}, que já estava no quadro ("${hit.column.name}").`, userId);
      return { ...(await this.deal(co, id, values)), notify: [], notifyText: '', linked: hit.number };
    }
    const card = await this.board.createCard({
      columnId: col.id, title: `${d.client.name} - ${d.title}`.slice(0, 200), clientName: d.client.name, phone: d.client.phone, city: d.client.city,
      sellerId: d.sellerId, ...(d.value != null ? { saleValue: Number(d.value) } : {})
    }, values, userId);
    await this.prisma.boardCard.update({ where: { id: card.id }, data: { clientId: d.clientId, dealId: d.id } });
    if (OPEN_STAGES.indexOf(d.stage) < OPEN_STAGES.indexOf('PROJETO')) await this.prisma.deal.update({ where: { id }, data: { stage: 'PROJETO', stageAt: new Date() } });
    await this.log(d.clientId, d.id, `Virou o cartão #${card.number} no quadro de projetos ("${col.name}").`, userId);
    return { ...(await this.deal(co, id, values)), notify: card.notify, notifyText: card.notifyText };
  }

  // ---------- Histórico de contatos ----------

  async addInteraction(co: string, clientId: string, b: any, userId: string) {
    await this.mustClient(co, clientId);
    const type = String(b?.type ?? 'ANOTACAO');
    if (!INTERACTION_TYPES[type] || type === 'SISTEMA') throw new BadRequestException('Tipo de contato inválido.');
    const text = txt(b?.text, 5000);
    if (!text) throw new BadRequestException('Escreva o que foi conversado.');
    const dealId = b?.dealId ? String(b.dealId) : null;
    if (dealId && !(await this.prisma.deal.findFirst({ where: { id: dealId, clientId } }))) throw new BadRequestException('Atendimento não é deste cliente.');
    const at = date(b?.at, 'Data do contato') ?? new Date();
    await this.prisma.clientInteraction.create({ data: { clientId, dealId, type, text, userId, at } });
    // Já marca o próximo retorno do atendimento.
    if (dealId && (b?.nextAt !== undefined || b?.nextText !== undefined)) {
      await this.prisma.deal.update({ where: { id: dealId }, data: { nextAt: date(b?.nextAt, 'Data do retorno') ?? null, nextText: txt(b?.nextText, 300) ?? null } });
    }
    await this.prisma.client.update({ where: { id: clientId }, data: { updatedAt: new Date() } });
    return { ok: true };
  }

  async deleteInteraction(co: string, id: string, userId: string) {
    const i = await this.prisma.clientInteraction.findFirst({ where: { id, client: { companyId: co } } });
    if (!i) throw new NotFoundException('Contato não encontrado.');
    if (i.type === 'SISTEMA' || i.userId !== userId) throw new BadRequestException('Só quem registrou pode apagar este contato.');
    await this.prisma.clientInteraction.delete({ where: { id } });
    return { ok: true };
  }

  // ---------- Retornos ----------

  /** Retornos combinados: atrasados, hoje e próximos 7 dias. De quem está logado, ou de todos. */
  async followUps(co: string, userId: string, all: boolean, values: boolean) {
    const me = await this.me(userId);
    const end = new Date(Date.now() + 8 * 86400000);
    const rows = await this.prisma.deal.findMany({
      where: { client: { companyId: co }, stage: { in: OPEN_STAGES }, nextAt: { not: null, lt: end }, ...(all ? {} : { sellerId: me?.id ?? '-' }) },
      orderBy: { nextAt: 'asc' },
      include: { client: { select: { id: true, number: true, name: true, phone: true } }, seller: member },
    });
    return { meMemberId: me?.id ?? null, rows: rows.map((d) => ({ ...d, value: values && d.value != null ? Number(d.value) : null })) };
  }

  async followUpCount(co: string | null, userId: string) {
    const me = await this.me(userId);
    if (!me) return { due: 0 };
    const end = new Date();
    end.setUTCHours(26, 59, 59, 999); // fim do dia em Brasília (UTC-3)
    return { due: await this.prisma.deal.count({ where: { ...(co ? { client: { companyId: co } } : {}), stage: { in: OPEN_STAGES }, sellerId: me.id, nextAt: { lte: end } } }) };
  }

  // ---------- Clientes a partir do quadro ----------

  /** Cria clientes a partir dos cartões do quadro que têm nome do cliente (junta pelo telefone ou pelo nome). */
  async fromBoard(co: string, userId: string, fromTitle = false) {
    const cards = await this.prisma.boardCard.findMany({
      where: { clientId: null, archived: false, sourceCardId: null, ...(fromTitle ? {} : { clientName: { not: null } }) },
      select: { id: true, clientName: true, title: true, phone: true, city: true, sellerId: true },
    });
    // Cartões do Trello sem o campo cliente: o nome costuma ser o começo do título ("VALERIA MARIA VINHAL - LOTE 01 ...").
    for (const k of cards) {
      if (k.clientName?.trim() || !fromTitle) continue;
      const guess = nameFromTitle(k.title);
      if (!guess) continue;
      k.clientName = guess;
      await this.prisma.boardCard.update({ where: { id: k.id }, data: { clientName: guess } });
    }
    const clients = await this.prisma.client.findMany({ where: { companyId: co }, select: { id: true, name: true, phone: true, phone2: true } });
    const byPhone = new Map<string, string>();
    const byName = new Map<string, string>();
    for (const c of clients) {
      if (c.phone) byPhone.set(c.phone, c.id);
      if (c.phone2) byPhone.set(c.phone2, c.id);
      byName.set(norm(c.name), c.id);
    }
    let created = 0;
    let linked = 0;
    for (const k of cards) {
      const name = (k.clientName ?? '').trim();
      if (!name) continue;
      let p: string | null = null;
      try { p = phone(k.phone) ?? null; } catch { p = null; }
      let id = (p && byPhone.get(p)) || byName.get(norm(name));
      if (!id) {
        const c = await this.prisma.client.create({ data: { companyId: co, name, phone: p, city: k.city, sellerId: k.sellerId, createdById: userId } });
        id = c.id;
        created++;
        if (p) byPhone.set(p, id);
        byName.set(norm(name), id);
      }
      await this.prisma.boardCard.update({ where: { id: k.id }, data: { clientId: id } });
      linked++;
    }
    await this.audit.log({ userId, action: 'clientes-do-quadro', entity: 'client', details: { created, linked } });
    return { created, linked, withoutName: await this.prisma.boardCard.count({ where: { clientId: null, archived: false } }) };
  }

  /** Liga um cartão do quadro a um cliente (ou desliga). */
  async linkCard(co: string, cardId: string, clientId: string | null) {
    if (clientId) await this.mustClient(co, clientId);
    await this.prisma.boardCard.update({ where: { id: cardId }, data: { clientId } });
    return { ok: true };
  }
}
