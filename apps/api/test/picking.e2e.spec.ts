/**
 * Almoxarifado: separação por projeto aprovado (fila, lista por prateleira, separar/bipar, entrega com quem recebeu).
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
const DB_NAME = `producao_e2e_sep_${process.pid}_${Date.now()}`;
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

describe('Separação do almoxarifado (banco real)', () => {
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
    for (const [k, role] of [['adm', 'ADMIN'], ['proj', 'PROJETISTA'], ['ges', 'GESTOR'], ['alm', 'ALMOXARIFE']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash, companyAccess: { create: { companyId: PARACATU } } } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'proj', 'ges', 'alm']) {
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
  let approvalId = '';

  it('fila mostra o projeto aprovado e a lista vem por prateleira', async () => {
    await api().post('/api/catalog/import-speedy').set(as('adm')).attach('file', Buffer.from(JSON.stringify(CADASTRO)), 'cadastro-speedy.json').expect(201);
    await prisma.product.updateMany({ where: { code: 'CH15_BRANCO TX' }, data: { location: 'A10' } });
    const projectId = (await api().post('/api/dinabox/projects/file').set(as('proj')).attach('file', PEDIDO, 'pedido.json').expect(201)).body.projectId;
    approvalId = (await api().post('/api/approvals').set(as('proj')).send({ projectId, deliveryDate: '2026-12-30' }).expect(201)).body.id;
    // Ainda não aprovado: fora da fila.
    expect((await api().get('/api/separacao').set(as('alm')).expect(200)).body).toHaveLength(0);
    await api().post(`/api/approvals/${approvalId}/approve`).set(as('adm')).send({}).expect(201);
    await api().get('/api/separacao').set({ 'x-empresa': PARACATU }).expect(401);
    const q = (await api().get('/api/separacao').set(as('alm')).expect(200)).body;
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ id: approvalId, status: 'A_SEPARAR', missing: 1, separated: 0 });
    const d = (await api().get(`/api/separacao/${approvalId}`).set(as('alm')).expect(200)).body;
    expect(d.items.map((i: any) => i.location)).toEqual(['A10', 'G3']);
    const ch = d.items[0];
    expect(ch).toMatchObject({ taken: 10, toSeparate: 10 });
    expect(ch.missing).toBeGreaterThan(0);
  });

  it('separa à mão e bipando; não passa do que saiu do estoque', async () => {
    let d = (await api().get(`/api/separacao/${approvalId}`).set(as('alm')).expect(200)).body;
    const ch = d.items.find((i: any) => i.location === 'A10');
    const par = d.items.find((i: any) => i.location === 'G3');
    // Projetista só vê.
    await api().post(`/api/separacao/${approvalId}/separar`).set(as('proj')).send({ items: [{ productId: par.productId, quantity: 1 }] }).expect(403);
    const e = await api().post(`/api/separacao/${approvalId}/separar`).set(as('alm')).send({ items: [{ productId: ch.productId, quantity: 11 }] }).expect(400);
    expect(e.body.message).toContain('em falta');
    d = (await api().post(`/api/separacao/${approvalId}/separar`).set(as('alm')).send({ items: [{ productId: ch.productId, quantity: 10 }] }).expect(201)).body;
    expect(d.status).toBe('SEPARANDO');
    // Bipou o parafuso: 1 un por bipada.
    const b = (await api().post(`/api/separacao/${approvalId}/bipar`).set(as('alm')).send({ code: 'par40x45' }).expect(201)).body;
    expect(b.scanned).toMatchObject({ quantity: 1 });
    expect(b.items.find((i: any) => i.productId === par.productId).separated).toBe(1);
    await api().post(`/api/separacao/${approvalId}/bipar`).set(as('alm')).send({ code: 'XYZ' }).expect(400);
    d = (await api().post(`/api/separacao/${approvalId}/separar`).set(as('alm')).send({ items: [{ productId: par.productId, quantity: 59 }] }).expect(201)).body;
    expect(d.items.find((i: any) => i.productId === par.productId).toSeparate).toBe(0);
    await api().post(`/api/separacao/${approvalId}/bipar`).set(as('alm')).send({ code: 'PAR40X45' }).expect(400);
    // Desfaz 5.
    d = (await api().post(`/api/separacao/${approvalId}/separar`).set(as('alm')).send({ items: [{ productId: par.productId, quantity: -5 }] }).expect(201)).body;
    expect(d.items.find((i: any) => i.productId === par.productId).separated).toBe(55);
    expect(d.history.length).toBe(4);
  });

  it('entrega o separado a quem recebeu e avisa; não desfaz o entregue', async () => {
    await api().post(`/api/separacao/${approvalId}/entregar`).set(as('alm')).send({}).expect(400);
    let d = (await api().post(`/api/separacao/${approvalId}/entregar`).set(as('alm')).send({ receivedBy: 'Rian (montador)', note: 'caixa 1' }).expect(201)).body;
    expect(d.delivery).toMatchObject({ receivedBy: 'Rian (montador)', by: 'alm' });
    expect(d.delivery.items).toHaveLength(2);
    expect(d.items.every((i: any) => i.toDeliver === 0)).toBe(true);
    const par = d.items.find((i: any) => i.location === 'G3');
    await api().post(`/api/separacao/${approvalId}/separar`).set(as('alm')).send({ items: [{ productId: par.productId, quantity: -1 }] }).expect(400);
    await api().post(`/api/separacao/${approvalId}/entregar`).set(as('alm')).send({ receivedBy: 'X' }).expect(400);
    // Falta 5 parafusos separar e a chapa que não chegou: segue na fila.
    let q = (await api().get('/api/separacao').set(as('alm')).expect(200)).body;
    expect(q[0].status).toBe('SEPARANDO');
    d = (await api().post(`/api/separacao/${approvalId}/separar`).set(as('alm')).send({ items: [{ productId: par.productId, quantity: 5 }] }).expect(201)).body;
    d = (await api().post(`/api/separacao/${approvalId}/entregar`).set(as('alm')).send({ receivedBy: 'Rian (montador)' }).expect(201)).body;
    expect(d.deliveries).toHaveLength(2);
    // Chega a chapa (baixa do que faltava): dá para separar e entregar o resto, aí sai da fila.
    const ch = d.items.find((i: any) => i.location === 'A10');
    await prisma.product.update({ where: { id: ch.productId }, data: { stock: 1000 } });
    await api().post(`/api/approvals/${approvalId}/take-missing`).set(as('ges')).expect(201);
    d = (await api().get(`/api/separacao/${approvalId}`).set(as('alm')).expect(200)).body;
    const ch2 = d.items.find((i: any) => i.location === 'A10');
    expect(ch2.toSeparate).toBeCloseTo(ch.quantity - 10, 4);
    await api().post(`/api/separacao/${approvalId}/separar`).set(as('alm')).send({ items: [{ productId: ch2.productId, quantity: ch2.toSeparate }] }).expect(201);
    d = (await api().post(`/api/separacao/${approvalId}/entregar`).set(as('alm')).send({ receivedBy: 'Fernando' }).expect(201)).body;
    expect(d.status).toBe('ENTREGUE');
    expect((await api().get('/api/separacao').set(as('alm')).expect(200)).body).toHaveLength(0);
    q = (await api().get('/api/separacao?todos=1').set(as('alm')).expect(200)).body;
    expect(q[0].status).toBe('ENTREGUE');
    const ev = await prisma.auditLog.findMany({ where: { action: 'entregar-itens' } });
    expect(ev).toHaveLength(3);
  });
});
