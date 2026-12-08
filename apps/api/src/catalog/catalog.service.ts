import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { CatalogProduct, Rule } from '../dinabox/explode';
import { parseSpeedyCatalog } from './speedy-catalog';

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** Cadastro no formato usado pelo cálculo dos itens do projeto. */
  async forExplode(): Promise<{ products: CatalogProduct[]; rules: Rule[]; operationOrder: string[] }> {
    const [products, rules, ops] = await Promise.all([
      this.prisma.product.findMany({ where: { active: true }, include: { routes: { orderBy: { sort: 'asc' } } }, orderBy: [{ speedyCod: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.importRule.findMany({ where: { active: true }, orderBy: { sort: 'asc' } }),
      this.prisma.operation.findMany({ where: { active: true }, orderBy: [{ sequence: 'asc' }, { name: 'asc' }] }),
    ]);
    return {
      products: products.map((p) => ({
        id: p.id, code: p.code, name: p.name, kind: p.kind, unit: p.unit, location: p.location,
        stock: Number(p.stock), reserved: Number(p.reserved),
        routes: p.routes.map((r) => ({ name: r.name, operation: r.operation, packaging: r.packaging, packWhenPremounted: r.packWhenPremounted, notes: r.notes })),
      })),
      rules: rules.map((r) => ({ ...r })),
      operationOrder: ops.map((o) => o.name),
    };
  }

  /** Importa (ou atualiza) o cadastro a partir do cadastro-speedy.json. Reimportar não duplica: usa o código do Speedy. */
  async importSpeedy(json: unknown, userId: string) {
    const cat = parseSpeedyCatalog(json);
    const result = await this.prisma.$transaction(async (tx) => {
      for (const o of cat.operations) {
        await tx.operation.upsert({ where: { name: o.name }, create: o, update: { sequence: o.sequence, sector: o.sector } });
      }
      let created = 0;
      let updated = 0;
      for (const p of cat.products) {
        const { routes, ...data } = p;
        const existing = await tx.product.findUnique({ where: { speedyCod: p.speedyCod }, include: { _count: { select: { movements: true } } } });
        // Depois que o estoque começa a ser movimentado aqui, o saldo é nosso: reimportar o cadastro não mexe nele.
        const { stock, reserved, location, reorderPoint, ...info } = data;
        const saved = existing
          ? await tx.product.update({ where: { id: existing.id }, data: existing._count.movements ? info : data })
          : await tx.product.create({ data });
        if (!existing && (stock || reserved)) {
          await tx.stockMovement.create({
            data: { productId: saved.id, type: 'SALDO_INICIAL', quantity: stock, reservedDelta: reserved, stockAfter: stock, reservedAfter: reserved, document: 'cadastro-speedy.json', note: 'Saldo do Speedy', userId },
          });
        }
        existing ? updated++ : created++;
        await tx.productRoute.deleteMany({ where: { productId: saved.id } });
        if (routes.length) await tx.productRoute.createMany({ data: routes.map((r) => ({ ...r, productId: saved.id })) });
      }
      for (const r of cat.rules) {
        const active = !cat.inactiveRules.includes(r.speedyCd);
        await tx.importRule.upsert({ where: { speedyCd: r.speedyCd }, create: { ...r, active }, update: { ...r, active } });
      }
      return { operations: cat.operations.length, productsCreated: created, productsUpdated: updated, rules: cat.rules.length, inactiveRules: cat.inactiveRules };
    }, { timeout: 120_000 });
    await this.audit.log({ userId, action: 'importar-cadastro-speedy', entity: 'product', details: result });
    return { ...result, unknownCriteria: cat.unknownCriteria };
  }

  async listProducts(q: { q?: string; kind?: string; operation?: string }) {
    const where: any = {};
    if (q.q) where.OR = ['code', 'name', 'location'].map((f) => ({ [f]: { contains: q.q, mode: 'insensitive' } }));
    if (q.kind === 'FABRICADO' || q.kind === 'COMPRADO') where.kind = q.kind;
    if (q.operation) where.routes = { some: { operation: q.operation } };
    const rows = await this.prisma.product.findMany({ where, include: { routes: { orderBy: { sort: 'asc' } } }, orderBy: { code: 'asc' } });
    const counts = new Map<string, number>();
    for (const p of await this.prisma.product.findMany({ select: { code: true } })) {
      const k = p.code.toUpperCase();
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return rows.map((p) => ({ ...p, duplicated: (counts.get(p.code.toUpperCase()) ?? 0) > 1 }));
  }
}
