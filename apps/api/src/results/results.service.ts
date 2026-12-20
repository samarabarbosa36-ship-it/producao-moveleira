import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
const DEFAULT_SHEET_M2 = (2750 * 1840) / 1e6;

export const COST_CATEGORIES = ['Mão de obra', 'Montagem terceirizada', 'Frete', 'Comissão', 'Material extra', 'Outros'];

type ApprovalItem = { productId: string; reference?: string; description?: string; unit?: string; quantity: number; unitCost: number | null; taken: number; missing: number };

/** Preço de 1 m² da chapa pelo cadastro do material: custo da chapa ÷ área da chapa; sem custo, o "Preço para orçamento". */
function m2Cost(m: { costPerSheet: Prisma.Decimal | null; pricing: Prisma.JsonValue; sheetFormats: { lengthMm: Prisma.Decimal; widthMm: Prisma.Decimal }[] } | null) {
  if (!m) return null;
  const f = m.sheetFormats[0];
  const area = f ? (Number(f.lengthMm) * Number(f.widthMm)) / 1e6 : DEFAULT_SHEET_M2;
  if (m.costPerSheet != null && Number(m.costPerSheet) > 0) return Number(m.costPerSheet) / area;
  const p = (m.pricing ?? {}) as { modo?: string; valor?: number };
  const v = Number(p.valor);
  if (!Number.isFinite(v) || v <= 0) return null;
  return p.modo === 'chapa' ? v / area : v;
}

/**
 * Custo real × orçado de cada projeto vendido (cartão do quadro com valor de venda).
 * - Venda: valor do contrato no cartão.
 * - Custo previsto: custo dos itens da aprovação do projeto (lista do Dinabox × custo do estoque no dia do pedido).
 * - Material real: tudo que saiu do estoque com o documento "Projeto <código>" (aprovação e chegada de compras),
 *   pelo custo gravado na baixa (antigos sem custo usam o custo atual do produto); estornos voltam.
 * - Avarias: peças avariadas nos lotes do projeto × área × custo do m² do material.
 * - Outros: custos lançados à mão no projeto (mão de obra, frete, terceirizado...).
 * Nada é inventado: o que não tem custo cadastrado aparece como "sem custo" para a pessoa conferir.
 */
@Injectable()
export class ResultsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private cardWhere(q: { mes?: string; status?: string; busca?: string }): Prisma.BoardCardWhereInput {
    const where: Prisma.BoardCardWhereInput = { sourceCardId: null, OR: [{ soldAt: { not: null } }, { saleValue: { gt: 0 } }] };
    const and: Prisma.BoardCardWhereInput[] = [];
    if (q.mes && q.mes !== 'todos') {
      const [y, m] = q.mes.split('-').map(Number);
      if (!/^\d{4}-\d{2}$/.test(q.mes) || m < 1 || m > 12) throw new BadRequestException('Mês inválido (AAAA-MM).');
      and.push({ soldAt: { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) } });
    }
    if (q.status === 'andamento') and.push({ completedAt: null, cancelledAt: null });
    else if (q.status === 'concluidos') and.push({ completedAt: { not: null }, cancelledAt: null });
    else if (q.status === 'cancelados') and.push({ cancelledAt: { not: null } });
    else and.push({ cancelledAt: null });
    const b = q.busca?.trim();
    if (b) {
      const n = Number(b.replace('#', ''));
      and.push({ OR: [
        { title: { contains: b, mode: 'insensitive' } }, { clientName: { contains: b, mode: 'insensitive' } }, { dinaboxCode: { contains: b } },
        ...(Number.isInteger(n) && n > 0 ? [{ number: n }] : []),
      ] });
    }
    if (and.length) where.AND = and;
    return where;
  }

  /** Junta tudo que custa de uma lista de cartões (consultas em lote, não uma por cartão). */
  private async compute(cards: { id: string; dinaboxCode: string | null; saleValue: Prisma.Decimal | null }[], detail = false) {
    const codes = [...new Set(cards.map((c) => c.dinaboxCode).filter((c): c is string => !!c))];
    const projects = codes.length ? await this.prisma.project.findMany({ where: { code: { in: codes } }, select: { id: true, code: true, name: true } }) : [];
    const projByCode = new Map(projects.map((p) => [p.code, p]));
    const pids = projects.map((p) => p.id);

    // Aprovação que vale: a última aprovada de cada projeto.
    const approvals = pids.length
      ? await this.prisma.projectApproval.findMany({ where: { projectId: { in: pids }, status: 'APROVADO' }, orderBy: { decidedAt: 'desc' }, select: { projectId: true, materialCost: true, price: true, items: true, decidedAt: true } })
      : [];
    const apByProj = new Map<string, (typeof approvals)[number]>();
    for (const a of approvals) if (!apByProj.has(a.projectId)) apByProj.set(a.projectId, a);

    // Baixas do estoque com o documento do projeto.
    const docs = codes.map((c) => `Projeto ${c}`);
    const moves = docs.length
      ? await this.prisma.stockMovement.findMany({
          where: { document: { in: docs }, type: { in: ['SAIDA', 'ENTRADA'] } },
          orderBy: { createdAt: 'asc' },
          select: { document: true, type: true, quantity: true, unitCost: true, createdAt: true, note: true, product: { select: { id: true, code: true, name: true, unit: true, cost: true } } },
        })
      : [];

    // Lotes do projeto (principal ou junto com outros) e as avarias deles.
    const lots = pids.length
      ? await this.prisma.lot.findMany({ where: { OR: [{ projectId: { in: pids } }, { projects: { some: { projectId: { in: pids } } } }] }, select: { id: true, code: true, projectId: true, projects: { select: { projectId: true } } } })
      : [];
    const lotsByProj = new Map<string, string[]>();
    for (const l of lots) {
      for (const pid of new Set([l.projectId, ...l.projects.map((x) => x.projectId)])) {
        if (!pids.includes(pid)) continue;
        lotsByProj.set(pid, [...(lotsByProj.get(pid) ?? []), l.id]);
      }
    }
    const lotCode = new Map(lots.map((l) => [l.id, l.code]));
    const damages = lots.length
      ? await this.prisma.damage.findMany({
          where: { lotId: { in: lots.map((l) => l.id) } },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true, lotId: true, quantity: true, reason: true, createdAt: true,
            piece: { select: { externalId: true, name: true, lengthMm: true, widthMm: true, materialRaw: true, material: { select: { costPerSheet: true, pricing: true, sheetFormats: { where: { active: true }, select: { lengthMm: true, widthMm: true }, take: 1 } } } } },
          },
        })
      : [];

    const others = await this.prisma.projectCost.findMany({ where: { cardId: { in: cards.map((c) => c.id) } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });

    return cards.map((c) => {
      const p = c.dinaboxCode ? projByCode.get(c.dinaboxCode) ?? null : null;
      const sale = num(c.saleValue);
      const ap = p ? apByProj.get(p.id) : undefined;
      const apItems = ((ap?.items ?? []) as unknown as ApprovalItem[]) ?? [];
      const planned = ap ? num(ap.materialCost) : null;
      const pendingValue = r2(apItems.reduce((s, i) => s + Math.max(0, Number(i.missing) || 0) * (i.unitCost ?? 0), 0));

      let material = 0;
      let noCost = 0;
      const mv = p ? moves.filter((m) => m.document === `Projeto ${p.code}`) : [];
      const matLines = mv.map((m) => {
        const cost = m.unitCost != null ? Number(m.unitCost) : m.product.cost != null ? Number(m.product.cost) : null;
        const qty = -Number(m.quantity); // saída conta positivo; estorno (entrada) desconta
        const value = cost == null ? 0 : qty * cost;
        if (cost == null) noCost++;
        material += value;
        return { date: m.createdAt, type: m.type, product: m.product.code, name: m.product.name, unit: m.product.unit, quantity: r2(qty * 10000) / 10000, unitCost: cost, value: r2(value), note: m.note };
      });

      let damage = 0;
      let damageNoCost = 0;
      const lids = new Set(p ? lotsByProj.get(p.id) ?? [] : []);
      const dmg = damages.filter((d) => lids.has(d.lotId)).map((d) => {
        const area = (Number(d.piece.lengthMm) * Number(d.piece.widthMm)) / 1e6;
        const pm2 = m2Cost(d.piece.material);
        const value = pm2 == null ? 0 : area * d.quantity * pm2;
        if (pm2 == null) damageNoCost++;
        damage += value;
        return { date: d.createdAt, lot: lotCode.get(d.lotId) ?? '', piece: d.piece.externalId, description: d.piece.name, material: d.piece.materialRaw, quantity: d.quantity, areaM2: r2(area * d.quantity * 1000) / 1000, reason: d.reason, value: r2(value) };
      });

      const oth = others.filter((o) => o.cardId === c.id);
      const other = oth.reduce((s, o) => s + num(o.amount), 0);
      const real = material + damage + other;
      const margin = sale - real;
      const plannedMargin = planned == null ? null : sale - planned;

      const summary = {
        project: p ? { id: p.id, code: p.code, name: p.name } : null,
        sale: r2(sale),
        factoryPrice: ap?.price != null ? r2(num(ap.price)) : null,
        planned: planned == null ? null : r2(planned),
        material: r2(material),
        damage: r2(damage),
        other: r2(other),
        real: r2(real),
        pending: pendingValue,
        margin: r2(margin),
        // Sem nenhum custo ainda, margem de 100% engana: fica vazia até entrar o primeiro custo.
        marginPct: sale > 0 && real > 0 ? r2((margin / sale) * 100) : null,
        plannedMargin: plannedMargin == null ? null : r2(plannedMargin),
        plannedMarginPct: plannedMargin != null && sale > 0 ? r2((plannedMargin / sale) * 100) : null,
        diff: planned == null ? null : r2(material + damage - planned),
        warnings: [
          ...(!c.dinaboxCode ? ['Sem projeto do Dinabox no cartão: o material do estoque não tem como ser ligado.'] : !p ? [`Projeto ${c.dinaboxCode} ainda não foi buscado do Dinabox.`] : []),
          ...(p && !ap ? ['Projeto ainda não aprovado: sem custo previsto e sem baixa de material.'] : []),
          ...(noCost ? [`${noCost} baixa(s) de produto sem custo no estoque (contadas como zero).`] : []),
          ...(damageNoCost ? [`${damageNoCost} avaria(s) de material sem custo da chapa (contadas como zero).`] : []),
          ...(pendingValue > 0 ? ['Ainda falta material da aprovação (esperando compra): o custo real vai subir quando chegar.'] : []),
        ],
      };
      if (!detail) return { cardId: c.id, ...summary };
      return {
        cardId: c.id, ...summary,
        materials: matLines,
        pendingItems: apItems.filter((i) => Number(i.missing) > 0).map((i) => ({ product: i.reference ?? '', name: i.description ?? '', unit: i.unit ?? '', quantity: Number(i.missing), unitCost: i.unitCost, value: r2(Number(i.missing) * (i.unitCost ?? 0)) })),
        damages: dmg,
        others: oth.map((o) => ({ id: o.id, date: o.date.toISOString().slice(0, 10), category: o.category, description: o.description, amount: num(o.amount) })),
      };
    });
  }

  async list(q: { mes?: string; status?: string; busca?: string }) {
    const cards = await this.prisma.boardCard.findMany({
      where: this.cardWhere(q),
      orderBy: [{ soldAt: 'desc' }, { number: 'desc' }],
      take: 500,
      select: { id: true, number: true, title: true, clientName: true, dinaboxCode: true, saleValue: true, soldAt: true, completedAt: true, cancelledAt: true, seller: { select: { name: true } } },
    });
    const calc = await this.compute(cards);
    const rows = cards.map((c, i) => ({
      id: c.id, number: c.number, title: c.title, clientName: c.clientName, seller: c.seller?.name ?? null, dinaboxCode: c.dinaboxCode,
      soldAt: c.soldAt, completedAt: c.completedAt, cancelledAt: c.cancelledAt, ...calc[i],
    }));
    // Margem do total só com projetos que já têm algum custo (os sem custo ainda dariam 100% de margem).
    const withSale = rows.filter((r) => r.sale > 0 && r.real > 0);
    const sale = withSale.reduce((s, r) => s + r.sale, 0);
    const real = withSale.reduce((s, r) => s + r.real, 0);
    return {
      rows,
      categories: COST_CATEGORIES,
      totals: {
        projects: rows.length,
        sale: r2(sale),
        real: r2(real),
        material: r2(rows.reduce((s, r) => s + r.material, 0)),
        damage: r2(rows.reduce((s, r) => s + r.damage, 0)),
        other: r2(rows.reduce((s, r) => s + r.other, 0)),
        margin: r2(sale - real),
        marginPct: sale > 0 ? r2(((sale - real) / sale) * 100) : null,
        loss: rows.filter((r) => r.sale > 0 && r.margin < 0).length,
        noSale: rows.filter((r) => r.sale <= 0).length,
        noCost: rows.filter((r) => r.sale > 0 && r.real <= 0).length,
        allSale: r2(rows.reduce((s, r) => s + r.sale, 0)),
      },
    };
  }

  async card(cardId: string) {
    const c = await this.prisma.boardCard.findUnique({
      where: { id: cardId },
      select: { id: true, number: true, title: true, clientName: true, dinaboxCode: true, saleValue: true, soldAt: true, completedAt: true, cancelledAt: true, seller: { select: { name: true } } },
    });
    if (!c) throw new NotFoundException('Projeto não encontrado.');
    const [calc] = await this.compute([c], true);
    return { id: c.id, number: c.number, title: c.title, clientName: c.clientName, seller: c.seller?.name ?? null, dinaboxCode: c.dinaboxCode, soldAt: c.soldAt, completedAt: c.completedAt, cancelledAt: c.cancelledAt, categories: COST_CATEGORIES, ...calc };
  }

  async addCost(cardId: string, b: { date: string; category: string; description: string; amount: number }, userId: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, select: { id: true, number: true } });
    if (!c) throw new NotFoundException('Projeto não encontrado.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date)) throw new BadRequestException('Data inválida.');
    if (!Number.isFinite(b.amount) || b.amount <= 0) throw new BadRequestException('Informe um valor maior que zero.');
    const r = await this.prisma.projectCost.create({ data: { cardId, date: new Date(`${b.date}T00:00:00Z`), category: b.category, description: b.description, amount: r2(b.amount), createdById: userId } });
    await this.audit.log({ userId, action: 'custo-projeto', entity: 'card', entityId: cardId, details: { numero: c.number, categoria: b.category, valor: b.amount } });
    return { id: r.id };
  }

  async removeCost(cardId: string, costId: string, userId: string) {
    const r = await this.prisma.projectCost.findFirst({ where: { id: costId, cardId } });
    if (!r) throw new NotFoundException('Custo não encontrado.');
    await this.prisma.projectCost.delete({ where: { id: costId } });
    await this.audit.log({ userId, action: 'custo-projeto-excluir', entity: 'card', entityId: cardId, details: { categoria: r.category, valor: Number(r.amount), descricao: r.description } });
    return { ok: true };
  }
}
