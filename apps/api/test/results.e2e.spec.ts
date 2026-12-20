/**
 * Custo real × orçado: venda do cartão, custo previsto da aprovação, material baixado do estoque (com o custo do dia),
 * o que ainda falta chegar, custos lançados à mão e margem.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PARACATU } from './company';
import { PrismaClient } from '@prisma/client';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_result_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

const PEDIDO = readFileSync(join(__dirname, 'fixtures/dinabox/pedido-0717815036.json'));
const CADASTRO = {
  formato: 'speedy-cadastro-v1',
  operacoes: [{ name: 'Corte', sequence: 10 }, { name: 'Almoxarifado', sequence: null }, { name: 'Chapas e Fitas de borda', sequence: null }],
  produtos: [
    { cod: 6, code: 'PC_GEN', name: 'PEÇA GENÉRICA', kind: 'F', family: 'Geral', unit: 'un', location: null, stock: 0, reserved: 0, reorder_point: 0 },
    { cod: 32, code: 'CH15_BRANCO TX', name: 'CHAPA 15MM BRANCO TX', kind: 'C', family: 'MDF', unit: 'm2', location: null, stock: 10, reserved: 0, reorder_point: 0 },
    { cod: 38, code: 'PAR40X45', name: 'PARAFUSO 4.0 X 45 MM', kind: 'C', family: 'Geral', unit: 'un', location: 'G3', stock: 3852, reserved: 0, reorder_point: 1000 },
  ],
  roteiros: [
    { product_cod: 6, name: 'Peça genérica', operation: 'Corte', packaging: 1, notes: null },
    { product_cod: 32, name: 'Chapa 15mm Branco TX', operation: 'Chapas e Fitas de borda', packaging: 0, notes: null },
    { product_cod: 38, name: 'Parafuso 4.0 x 45 mm%', operation: 'Almoxarifado', packaging: 1, notes: null },
  ],
  regras: [
    { sort: 129, criterio: 'A descrição começa com...', value: 'Parafuso 4.0 x 45', condicao2: null, block: false, new_reference: 'PAR40x45', new_kind: 'COMPRADO' },
  ],
};

describe('Custo real × orçado (banco real)', () => {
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
    for (const [k, role] of [['adm', 'ADMIN'], ['proj', 'PROJETISTA'], ['ven', 'VENDEDOR']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash, companyAccess: { create: { companyId: PARACATU } } } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'proj', 'ven']) {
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
  const as = (k: string) => ({ Authorization: `Bearer ${tok[k]}`, 'x-empresa': PARACATU });

  it('mostra venda, previsto, material baixado, falta chegar, outros custos e margem', async () => {
    await api().post('/api/catalog/import-speedy').set(as('adm')).attach('file', Buffer.from(JSON.stringify(CADASTRO)), 'cadastro-speedy.json').expect(201);
    await prisma.product.updateMany({ where: { code: 'PAR40X45' }, data: { cost: 0.1 } });
    await prisma.product.updateMany({ where: { code: 'CH15_BRANCO TX' }, data: { cost: 50 } });
    const projectId = (await api().post('/api/dinabox/projects/file').set(as('proj')).attach('file', PEDIDO, 'pedido.json').expect(201)).body.projectId;
    const a = (await api().post('/api/approvals').set(as('proj')).send({ projectId, price: 5000 }).expect(201)).body;
    const ch = a.items.find((i: any) => /^CH15/i.test(i.reference));
    const planned = Math.round((60 * 0.1 + ch.quantity * 50) * 100) / 100;
    expect(Number(a.materialCost)).toBeCloseTo(planned, 2);
    // Custo da chapa sobe antes da aprovação: a baixa grava o custo do dia.
    await prisma.product.updateMany({ where: { code: 'CH15_BRANCO TX' }, data: { cost: 60 } });
    await api().post(`/api/approvals/${a.id}/approve`).set(as('adm')).send({}).expect(201);

    const col = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Produção' }).expect(201)).body;
    const card = await prisma.boardCard.create({ data: { columnId: col.id, position: 1, title: 'Cozinha Carla', clientName: 'Carla', dinaboxCode: '0717815036', saleValue: 20000, soldAt: new Date() } });
    await prisma.boardCard.create({ data: { columnId: col.id, position: 2, title: 'Sem venda', clientName: 'X' } });

    // Só quem tem a permissão (Administrador por padrão) vê.
    await api().get('/api/resultados').set(as('ven')).expect(403);
    const list = (await api().get('/api/resultados').set(as('adm')).expect(200)).body;
    expect(list.rows).toHaveLength(1);
    const r = list.rows[0];
    const material = Math.round((60 * 0.1 + 10 * 60) * 100) / 100; // 60 parafusos + 10 chapas que havia
    expect(r).toMatchObject({ number: card.number, sale: 20000, planned, factoryPrice: 5000, material, damage: 0, other: 0 });
    expect(r.pending).toBeCloseTo((ch.quantity - 10) * 50, 2);
    expect(r.margin).toBeCloseTo(20000 - material, 2);
    expect(r.warnings.join(' ')).toContain('falta material');

    // Custos lançados à mão: vendedor não lança; admin lança e exclui.
    await api().post(`/api/resultados/${card.id}/custos`).set(as('ven')).send({ date: '2026-12-20', category: 'Frete', description: 'Entrega', amount: '150' }).expect(403);
    await api().post(`/api/resultados/${card.id}/custos`).set(as('adm')).send({ date: '2026-12-20', category: 'Frete', description: 'Entrega', amount: '0' }).expect(400);
    const c1 = (await api().post(`/api/resultados/${card.id}/custos`).set(as('adm')).send({ date: '2026-12-20', category: 'Frete', description: 'Entrega', amount: '1.250,50' }).expect(201)).body;
    await api().post(`/api/resultados/${card.id}/custos`).set(as('adm')).send({ date: '2026-12-21', category: 'Mão de obra', description: 'Montador', amount: 800 }).expect(201);
    let d = (await api().get(`/api/resultados/${card.id}`).set(as('adm')).expect(200)).body;
    expect(d.other).toBe(2050.5);
    expect(d.real).toBeCloseTo(material + 2050.5, 2);
    expect(d.materials).toHaveLength(2);
    expect(d.materials.find((m: any) => m.product.startsWith('CH15'))).toMatchObject({ quantity: 10, unitCost: 60, value: 600 });
    expect(d.pendingItems).toHaveLength(1);
    await api().delete(`/api/resultados/${card.id}/custos/${c1.id}`).set(as('adm')).expect(200);
    d = (await api().get(`/api/resultados/${card.id}`).set(as('adm')).expect(200)).body;
    expect(d.other).toBe(800);

    // Chegou a chapa: baixa do que faltava entra no custo real; estorno devolve.
    await prisma.product.updateMany({ where: { code: 'CH15_BRANCO TX' }, data: { stock: 1000 } });
    await api().post(`/api/approvals/${a.id}/take-missing`).set(as('adm')).expect(201);
    d = (await api().get(`/api/resultados/${card.id}`).set(as('adm')).expect(200)).body;
    expect(d.pending).toBe(0);
    expect(d.material).toBeCloseTo(60 * 0.1 + ch.quantity * 60, 1);
    await api().post(`/api/approvals/${a.id}/reverse`).set(as('adm')).send({ note: 'teste' }).expect(201);
    d = (await api().get(`/api/resultados/${card.id}`).set(as('adm')).expect(200)).body;
    expect(Math.abs(d.material)).toBeLessThan(0.05);
    expect(d.planned).toBeNull();

    // Filtros.
    expect((await api().get('/api/resultados?status=concluidos').set(as('adm')).expect(200)).body.rows).toHaveLength(0);
    expect((await api().get('/api/resultados?busca=carla').set(as('adm')).expect(200)).body.rows).toHaveLength(1);
    await api().get('/api/resultados?mes=2026-13').set(as('adm')).expect(400);
  });
});
