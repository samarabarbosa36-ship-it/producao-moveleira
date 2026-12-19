import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ProductKind, StockMoveType } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { normName, parseSpeedyStock, sameName, suggestCategory } from './stock-csv';

type Tx = Prisma.TransactionClient;
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const ZERO = D(0);

export type StockStatus = 'NEGATIVO' | 'REPOR' | 'ZERADO' | 'OK';

export interface MoveInput {
  productId: string;
  type: StockMoveType;
  /** ENTRADA/SAIDA/RESERVA/LIBERA_RESERVA: quantidade (> 0). AJUSTE: saldo contado (>= 0). */
  quantity: number;
  unitCost?: number | null;
  document?: string | null;
  supplier?: string | null;
  note?: string | null;
}

const MANUAL_TYPES: StockMoveType[] = ['ENTRADA', 'SAIDA', 'AJUSTE', 'RESERVA', 'LIBERA_RESERVA'];

export function stockStatus(stock: number, reserved: number, reorderPoint: number | null): StockStatus {
  const available = stock - reserved;
  if (available < 0) return 'NEGATIVO';
  if (reorderPoint && reorderPoint > 0 && available <= reorderPoint) return 'REPOR';
  if (stock === 0) return 'ZERADO';
  return 'OK';
}

@Injectable()
export class StockService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private view(p: any) {
    const stock = Number(p.stock);
    const reserved = Number(p.reserved);
    const reorderPoint = p.reorderPoint === null ? null : Number(p.reorderPoint);
    const cost = p.cost === null ? null : Number(p.cost);
    return {
      id: p.id, code: p.code, name: p.name, kind: p.kind, unit: p.unit, location: p.location,
      category: p.category ?? suggestCategory(p.code, p.kind), categorySuggested: !p.category,
      stock, reserved, available: stock - reserved, reorderPoint, cost,
      value: cost !== null && stock > 0 ? stock * cost : 0,
      status: stockStatus(stock, reserved, reorderPoint), active: p.active,
      pricing: (p.pricing ?? null) as { valor?: number | null; margem?: number | null } | null,
      lastMove: p.movements?.[0]?.createdAt ?? null,
    };
  }

  /** Lista completa (o cadastro tem centenas de itens: filtros no navegador) + totais. */
  async list() {
    const rows = await this.prisma.product.findMany({
      where: { active: true },
      include: { movements: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } } },
      orderBy: { code: 'asc' },
    });
    const items = rows.map((p) => this.view(p));
    const count = (s: StockStatus) => items.filter((i) => i.status === s).length;
    return {
      items,
      totals: {
        items: items.length, negative: count('NEGATIVO'), reorder: count('REPOR'), zero: count('ZERADO'),
        value: items.reduce((s, i) => s + i.value, 0), noLocation: items.filter((i) => !i.location && i.stock > 0).length,
      },
    };
  }

  async product(id: string) {
    const p = await this.prisma.product.findUnique({ where: { id }, include: { routes: { orderBy: { sort: 'asc' } } } });
    if (!p) throw new NotFoundException('Produto não encontrado.');
    const movements = await this.movements({ productId: id, limit: 300 });
    return { ...this.view(p), routes: p.routes, movements };
  }

  async movements(q: { productId?: string; limit?: number; type?: string }) {
    const where: Prisma.StockMovementWhereInput = {};
    if (q.productId) where.productId = q.productId;
    if (q.type && (Object.values(StockMoveType) as string[]).includes(q.type)) where.type = q.type as StockMoveType;
    const rows = await this.prisma.stockMovement.findMany({
      where, orderBy: { createdAt: 'desc' }, take: Math.min(Math.max(q.limit ?? 100, 1), 1000),
      include: { user: { select: { name: true } }, product: { select: { code: true, name: true, unit: true } } },
    });
    return rows.map((m) => ({
      id: m.id, type: m.type, quantity: Number(m.quantity), reservedDelta: Number(m.reservedDelta),
      stockAfter: Number(m.stockAfter), reservedAfter: Number(m.reservedAfter), unitCost: m.unitCost === null ? null : Number(m.unitCost),
      document: m.document, supplier: m.supplier, note: m.note, user: m.user.name, createdAt: m.createdAt,
      productId: m.productId, product: m.product,
    }));
  }

  /** Aplica uma movimentação com o produto travado (duas pessoas mexendo no mesmo item não perdem saldo). */
  /** Uma movimentação dentro de uma transação (trava o produto). Usado também pela aprovação de projetos. */
  async apply(tx: Tx, m: MoveInput, userId: string, allowNegative = false) {
    await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${m.productId} FOR UPDATE`;
    const p = await tx.product.findUnique({ where: { id: m.productId } });
    if (!p) throw new NotFoundException('Produto não encontrado.');
    const q = D(m.quantity);
    let dStock = ZERO;
    let dRes = ZERO;
    switch (m.type) {
      case 'ENTRADA': dStock = q; break;
      case 'SAIDA':
        dStock = q.neg();
        if (!allowNegative && p.stock.add(dStock).lt(0)) throw new BadRequestException(`${p.code}: saída de ${q} ${p.unit} maior que o estoque (${p.stock}).`);
        break;
      case 'AJUSTE': dStock = q.sub(p.stock); break;
      case 'RESERVA': dRes = q; break;
      case 'LIBERA_RESERVA':
        if (q.gt(p.reserved)) throw new BadRequestException(`${p.code}: só há ${p.reserved} ${p.unit} reservados.`);
        dRes = q.neg();
        break;
      default: throw new BadRequestException('Tipo de movimentação inválido.');
    }
    const stockAfter = p.stock.add(dStock);
    const reservedAfter = p.reserved.add(dRes);
    const data: Prisma.ProductUpdateInput = { stock: stockAfter, reserved: reservedAfter };
    if (m.type === 'ENTRADA' && m.unitCost !== null && m.unitCost !== undefined) data.cost = D(m.unitCost);
    await tx.product.update({ where: { id: p.id }, data });
    return tx.stockMovement.create({
      data: {
        productId: p.id, type: m.type, quantity: dStock, reservedDelta: dRes, stockAfter, reservedAfter,
        unitCost: m.unitCost ?? null, document: m.document ?? null, supplier: m.supplier ?? null, note: m.note ?? null, userId,
      },
    });
  }

  private check(m: MoveInput) {
    if (!MANUAL_TYPES.includes(m.type)) throw new BadRequestException('Tipo de movimentação inválido.');
    if (!Number.isFinite(m.quantity)) throw new BadRequestException('Quantidade inválida.');
    if (m.type === 'AJUSTE' ? m.quantity < 0 : m.quantity <= 0) {
      throw new BadRequestException(m.type === 'AJUSTE' ? 'O saldo contado não pode ser negativo.' : 'A quantidade deve ser maior que zero.');
    }
    if (m.type === 'SAIDA' && !m.note) throw new BadRequestException('Informe o motivo da saída.');
    if (m.type === 'AJUSTE' && !m.note) throw new BadRequestException('Informe o motivo do ajuste (ex.: contagem do dia).');
  }

  async move(m: MoveInput, userId: string) {
    this.check(m);
    const mv = await this.prisma.$transaction((tx) => this.apply(tx, m, userId));
    await this.audit.log({ userId, action: `estoque-${m.type.toLowerCase()}`, entity: 'product', entityId: m.productId, details: { quantity: m.quantity, document: m.document, note: m.note } });
    return this.product(mv.productId);
  }

  /** Entrada de uma nota/pedido com vários itens de uma vez. */
  async entryBatch(b: { document: string | null; supplier: string | null; note: string | null; items: { productId: string; quantity: number; unitCost: number | null }[] }, userId: string) {
    if (!b.items.length) throw new BadRequestException('Inclua pelo menos um item.');
    for (const it of b.items) this.check({ ...it, type: 'ENTRADA' });
    const n = await this.prisma.$transaction(async (tx) => {
      for (const it of b.items) await this.apply(tx, { ...it, type: 'ENTRADA', document: b.document, supplier: b.supplier, note: b.note }, userId);
      return b.items.length;
    });
    await this.audit.log({ userId, action: 'estoque-entrada-nota', entity: 'product', details: { document: b.document, supplier: b.supplier, items: n } });
    return { items: n };
  }

  /** Contagem (inventário) de vários itens: cada um passa a ter o saldo contado. */
  async count(b: { note: string; items: { productId: string; counted: number }[] }, userId: string) {
    if (!b.items.length) throw new BadRequestException('Nenhum item contado.');
    for (const it of b.items) this.check({ productId: it.productId, type: 'AJUSTE', quantity: it.counted, note: b.note });
    let changed = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const it of b.items) {
        const p = await tx.product.findUnique({ where: { id: it.productId }, select: { stock: true } });
        if (!p) throw new NotFoundException('Produto não encontrado.');
        if (p.stock.eq(D(it.counted))) continue;
        await this.apply(tx, { productId: it.productId, type: 'AJUSTE', quantity: it.counted, note: b.note }, userId);
        changed++;
      }
    });
    await this.audit.log({ userId, action: 'estoque-contagem', entity: 'product', details: { counted: b.items.length, changed, note: b.note } });
    return { counted: b.items.length, changed };
  }

  async updateProduct(id: string, d: { location?: string | null; reorderPoint?: number | null; category?: string | null; cost?: number | null; pricing?: Prisma.InputJsonObject | null }, userId: string) {
    const data: Prisma.ProductUpdateInput = {};
    if (d.location !== undefined) data.location = d.location ? d.location.toUpperCase() : null;
    if (d.reorderPoint !== undefined) data.reorderPoint = d.reorderPoint === null ? null : D(d.reorderPoint);
    if (d.category !== undefined) data.category = d.category;
    if (d.cost !== undefined) data.cost = d.cost === null ? null : D(d.cost);
    if (d.pricing !== undefined) data.pricing = d.pricing ?? Prisma.JsonNull;
    try {
      await this.prisma.product.update({ where: { id }, data });
    } catch {
      throw new NotFoundException('Produto não encontrado.');
    }
    await this.audit.log({ userId, action: 'estoque-alterar-produto', entity: 'product', entityId: id, details: d });
    return this.product(id);
  }

  /** Preço para orçamento de vários produtos de uma vez (tela Estoque › Preços para orçamento). */
  async setPricing(items: { id: string; pricing: Prisma.InputJsonObject | null }[], userId: string) {
    await this.prisma.$transaction(items.map((x) => this.prisma.product.update({ where: { id: x.id }, data: { pricing: x.pricing ?? Prisma.JsonNull } })));
    await this.audit.log({ userId, action: 'estoque-precos-orcamento', entity: 'product', details: { n: items.length } });
    return { ok: true, n: items.length };
  }

  /** Produto novo cadastrado à mão (acessório ou ferragem que ainda não veio do Speedy). */
  async create(d: { code: string; name: string; category: string | null; unit: string; cost: number | null; pricing: Prisma.InputJsonObject | null }, userId: string) {
    if (await this.prisma.product.findFirst({ where: { code: d.code, active: true }, select: { id: true } })) throw new BadRequestException(`Já existe um produto com a referência ${d.code}.`);
    const p = await this.prisma.product.create({
      data: { code: d.code, name: d.name, kind: 'COMPRADO', category: d.category, unit: d.unit, cost: d.cost == null ? null : D(d.cost), pricing: d.pricing ?? undefined },
    });
    await this.audit.log({ userId, action: 'estoque-novo-produto', entity: 'product', entityId: p.id, details: { code: d.code, name: d.name } });
    return this.product(p.id);
  }

  async categories() {
    const rows = await this.prisma.product.findMany({ where: { active: true }, select: { code: true, kind: true, category: true } });
    return [...new Set(rows.map((p) => p.category ?? suggestCategory(p.code, p.kind)))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }

  /**
   * Saldos dos relatórios do Speedy (Fabricados.csv / Comprados.csv): cada produto passa a ter o estoque e a reserva
   * do arquivo, com uma linha "Saldo do Speedy" no histórico. Produto que não existe no cadastro é criado.
   */
  async importSpeedy(files: { name: string; buffer: Buffer }[], userId: string) {
    if (!files.length) throw new BadRequestException('Envie os arquivos Fabricados.csv e/ou Comprados.csv exportados do Speedy.');
    const parsed = files.map((f) => {
      const n = normName(f.name);
      const kind: ProductKind | null = n.includes('FABRIC') ? 'FABRICADO' : n.includes('COMPRA') ? 'COMPRADO' : null;
      return { name: f.name, kind, rows: parseSpeedyStock(f.buffer) };
    });
    const result = await this.prisma.$transaction(async (tx) => {
      const all = await tx.product.findMany();
      const byCode = new Map<string, typeof all>();
      for (const p of all) {
        const k = p.code.trim().toUpperCase();
        byCode.set(k, [...(byCode.get(k) ?? []), p]);
      }
      const used = new Set<string>();
      const warnings: string[] = [];
      let matched = 0;
      let created = 0;
      let changed = 0;
      for (const f of parsed) {
        for (const r of f.rows) {
          const cands = (byCode.get(r.code.toUpperCase()) ?? []).filter((p) => !used.has(p.id));
          let p = cands.length === 1 ? cands[0] : cands.find((c) => sameName(c.name, r.name));
          if (!p && cands.length > 1 && f.kind) {
            const sameKind = cands.filter((c) => c.kind === f.kind);
            if (sameKind.length === 1) p = sameKind[0];
          }
          if (!p && cands.length > 1) warnings.push(`${f.name} linha ${r.line}: ${r.code} "${r.name}" tem ${cands.length} produtos com a mesma referência e nenhum com esse nome. Criado como produto novo.`);
          if (!p) {
            p = await tx.product.create({
              data: { code: r.code, name: r.name, kind: f.kind ?? 'COMPRADO', unit: r.unit, location: r.location, reorderPoint: r.reorderPoint ?? null, cost: r.cost || null },
            });
            created++;
          } else {
            matched++;
            await tx.product.update({
              where: { id: p.id },
              data: {
                unit: r.unit, location: r.location ?? p.location, reorderPoint: r.reorderPoint ?? p.reorderPoint,
                ...(r.cost ? { cost: D(r.cost) } : {}),
              },
            });
          }
          used.add(p.id);
          const cur = await tx.product.findUniqueOrThrow({ where: { id: p.id } });
          const dStock = D(r.stock).sub(cur.stock);
          const dRes = D(r.reserved).sub(cur.reserved);
          if (dStock.eq(0) && dRes.eq(0)) {
            const hasHistory = await tx.stockMovement.count({ where: { productId: p.id } });
            if (hasHistory || (r.stock === 0 && r.reserved === 0)) continue;
          }
          await tx.product.update({ where: { id: p.id }, data: { stock: D(r.stock), reserved: D(r.reserved) } });
          await tx.stockMovement.create({
            data: {
              productId: p.id, type: 'SALDO_INICIAL', quantity: dStock, reservedDelta: dRes, stockAfter: D(r.stock), reservedAfter: D(r.reserved),
              unitCost: r.cost || null, document: f.name, note: 'Saldo do Speedy', userId,
            },
          });
          changed++;
        }
      }
      return { files: parsed.map((f) => ({ name: f.name, rows: f.rows.length })), matched, created, changed, warnings };
    }, { timeout: 120_000 });
    await this.audit.log({ userId, action: 'estoque-importar-speedy', entity: 'product', details: { ...result, warnings: result.warnings.length } });
    return result;
  }

  /** CSV para abrir no Excel (separador ;, decimal com vírgula, UTF-8 com BOM). */
  async exportCsv() {
    const { items } = await this.list();
    const n = (v: number | null) => (v === null ? '' : String(Math.round(v * 10000) / 10000).replace('.', ','));
    const c = (s: string | null) => (s ?? '').replace(/[;\r\n]/g, ' ');
    const lines = ['REFERENCIA;PRODUTO;GRUPO;TIPO;UNIDADE;ESTOQUE;RESERVADO;DISPONIVEL;MINIMO;CUSTO;LOCAL'];
    for (const i of items) {
      lines.push([c(i.code), c(i.name), c(i.category), i.kind === 'COMPRADO' ? 'Comprado' : 'Fabricado', c(i.unit), n(i.stock), n(i.reserved), n(i.available), n(i.reorderPoint), n(i.cost), c(i.location)].join(';'));
    }
    return '﻿' + lines.join('\r\n') + '\r\n';
  }
}
