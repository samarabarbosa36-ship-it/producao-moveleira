/**
 * Compras: sugestão (falta de projetos aprovados e mínimo), pedido, recebimento com entrada no estoque e baixa no projeto.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

describe('Compras e fornecedores (banco real)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let adminDb: PrismaClient;
  const tok: Record<string, string> = {};

  beforeAll(async () => {
    adminDb = new PrismaClient({ datasources: { db: { url: dbUrl('postgres') } } });
    await adminDb.$executeRawUnsafe(`CREATE DATABASE "${DB_NAME}"`);
    execSync('npx prisma migrate deploy', { cwd: join(__dirname, '..'), env: { ...process.env, DATABASE_URL: TEST_DB }, stdio: 'ignore' });
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB } } });
    const hash = await bcrypt.hash('senha-forte-1', 4);
    for (const [k, role] of [['adm', 'ADMIN'], ['alm', 'ALMOXARIFE'], ['ven', 'VENDEDOR']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'alm', 'ven']) {
      tok[k] = (await request(app.getHttpServer()).post('/api/auth/login').send({ email: `${k}@teste`, password: 'senha-forte-1' }).expect(200)).body.token;
    }
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await adminDb?.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
    await adminDb?.$disconnect();
  });

  const api = () => request(app.getHttpServer());
  const as = (k: string) => ({ Authorization: `Bearer ${tok[k]}` });

  it('sugere, faz o pedido, recebe em partes e dá baixa no projeto que esperava', async () => {
    const adm = await prisma.user.findFirstOrThrow({ where: { email: 'adm@teste' } });
    const corr = await prisma.product.create({ data: { code: 'CORR45', name: 'Corrediça 45 cm', kind: 'COMPRADO', unit: 'un', stock: 0 } });
    const cola = await prisma.product.create({ data: { code: 'COLA', name: 'Cola PVA', kind: 'COMPRADO', unit: 'un', stock: 2, reorderPoint: 5, cost: 30 } });
    await prisma.stockMovement.create({ data: { productId: cola.id, type: 'ENTRADA', quantity: 2, stockAfter: 2, reservedAfter: 0, supplier: 'Casa da Cola', userId: adm.id } });
    const proj = await prisma.project.create({ data: { code: '225', name: 'Cozinha' } });
    const item = { productId: corr.id, reference: 'CORR45', description: 'Corrediça 45 cm', unit: 'un', operation: 'x', quantity: 10, unitCost: null, availableAtRequest: 0, taken: 0, missing: 10 };
    const appr = await prisma.projectApproval.create({ data: { projectId: proj.id, status: 'APROVADO', items: [item], requestedById: adm.id, decidedAt: new Date() } });

    const s = (await api().get('/api/compras/sugestao').set(as('alm')).expect(200)).body;
    const sc = s.items.find((i: { code: string }) => i.code === 'CORR45');
    expect(sc.forProjects).toBe(10);
    expect(sc.projects).toEqual(['225']);
    const sl = s.items.find((i: { code: string }) => i.code === 'COLA');
    expect(sl.forMin).toBe(3);
    expect(sl.supplier.name).toBe('Casa da Cola');

    // Fornecedores: nome que veio das entradas do estoque vira cadastro.
    const names = (await api().get('/api/compras/fornecedores/do-estoque').set(as('alm')).expect(200)).body;
    expect(names.map((n: { name: string }) => n.name)).toEqual(['Casa da Cola']);
    await api().post('/api/compras/fornecedores/do-estoque').set(as('alm')).send({ names: ['Casa da Cola'] }).expect(201);
    await api().post('/api/compras/fornecedores').set(as('alm')).send({ name: 'casa da cola' }).expect(400);
    const sup = (await api().post('/api/compras/fornecedores').set(as('alm')).send({ name: 'Ferragens Minas', phone: '(38) 99999-1234' }).expect(201)).body;
    expect(sup.phone).toBe('5538999991234');

    const o = (await api().post('/api/compras/pedidos').set(as('alm')).send({ supplierId: sup.id, items: [{ productId: corr.id, quantity: 10, unitCost: '12,50' }] }).expect(201)).body;
    expect(o.status).toBe('RASCUNHO');
    expect(o.total).toBe(125);
    expect(o.items[0].projects).toEqual(['225']);
    // O que já está pedido sai da sugestão.
    const s2 = (await api().get('/api/compras/sugestao').set(as('alm')).expect(200)).body;
    expect(s2.items.find((i: { code: string }) => i.code === 'CORR45').suggested).toBe(0);

    await api().post(`/api/compras/pedidos/${o.id}/enviar`).set(as('alm')).expect(201);
    await api().patch(`/api/compras/pedidos/${o.id}`).set(as('alm')).send({ items: [] }).expect(400);
    const txt = (await api().get(`/api/compras/pedidos/${o.id}/texto`).set(as('alm')).expect(200)).body;
    expect(txt.phone).toBe('5538999991234');
    expect(txt.text).toContain('10 un — CORR45 Corrediça 45 cm');

    // Chegaram 6 de 10: entra no estoque e o projeto 225 leva as 6.
    const r = (await api().post(`/api/compras/pedidos/${o.id}/receber`).set(as('alm')).send({ document: '1234', items: [{ itemId: o.items[0].id, quantity: 6 }] }).expect(201)).body;
    expect(r.status).toBe('PARCIAL');
    expect(r.takenProjects).toEqual(['225']);
    const a = await prisma.projectApproval.findUniqueOrThrow({ where: { id: appr.id } });
    expect((a.items as any)[0].missing).toBe(4);
    const mv = await prisma.stockMovement.findFirstOrThrow({ where: { productId: corr.id, type: 'ENTRADA' } });
    expect(mv.document).toBe('Pedido de compra 1 · NF 1234');
    expect(mv.supplier).toBe('Ferragens Minas');
    await api().post(`/api/compras/pedidos/${o.id}/cancelar`).set(as('alm')).send({ reason: 'x' }).expect(400);

    const r2 = (await api().post(`/api/compras/pedidos/${o.id}/receber`).set(as('alm')).send({ items: [{ itemId: o.items[0].id, quantity: 4 }], takeProjects: false }).expect(201)).body;
    expect(r2.status).toBe('RECEBIDO');
    expect(r2.takenProjects).toEqual([]);
    expect(Number((await prisma.product.findUniqueOrThrow({ where: { id: corr.id } })).stock)).toBe(4);

    // Vendedor não mexe em compras.
    await api().get('/api/compras/sugestao').set(as('ven')).expect(403);
  });
});
