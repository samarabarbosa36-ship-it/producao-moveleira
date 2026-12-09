/**
 * Visão geral do Quadro de Gestão: números contados do banco, e cada bloco só para quem tem a permissão.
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

describe('Visão geral da gestão (banco real)', () => {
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
    for (const [k, role] of [['adm', 'ADMIN'], ['ges', 'GESTOR'], ['op', 'OPERADOR_CNC'], ['ven', 'VENDEDOR']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'ges', 'op', 'ven']) {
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
  let porta3 = '';

  it('conta atrasados, sem financeiro e cancelamentos; esconde valores de quem não vê', async () => {
    const venda = await prisma.boardColumn.create({ data: { name: 'Projeto de venda', position: 1 } });
    const fechado = await prisma.boardColumn.create({ data: { name: 'Executivo', position: 2, sale: true } });
    const perdidos = await prisma.boardColumn.create({ data: { name: 'Declinados', position: 3, lost: true } });
    await prisma.boardColumn.create({ data: { name: 'Concluído', position: 4, done: true } });
    const ontem = new Date(Date.now() - 2 * 86400000);
    await prisma.boardCard.create({ data: { title: 'Atrasado', columnId: venda.id, position: 1, dueDate: ontem } });
    await prisma.boardCard.create({ data: { title: 'Perdido atrasado', columnId: perdidos.id, position: 1, dueDate: ontem } });
    const vendido = await prisma.boardCard.create({ data: { title: 'Vendido sem pagamento', columnId: fechado.id, position: 1, saleValue: 1000, soldAt: new Date() } });
    const adm = await prisma.user.findFirstOrThrow({ where: { email: 'adm@teste' } });
    await prisma.projectCancelRequest.create({ data: { cardId: vendido.id, reason: 'cliente desistiu', requestedById: adm.id } });

    const r = (await api().get('/api/gestao/visao-geral').set(as('adm')).expect(200)).body;
    expect(r.board.open).toBe(2);
    expect(r.board.late).toBe(1); // o perdido não conta
    expect(r.board.financeMissing).toBe(1);
    expect(r.cancel.pending).toBe(1);
    expect(r.sales.soldCount).toBe(1);
    expect(r.board.byColumn.map((c: { name: string; count: number }) => [c.name, c.count])).toEqual([['Projeto de venda', 1], ['Executivo', 1]]);

    const op = (await api().get('/api/gestao/visao-geral').set(as('op')).expect(200)).body;
    expect(op.sales).toBeUndefined();
    expect(op.crm).toBeUndefined();
    expect(op.lots).toBeDefined();
    const ven = (await api().get('/api/gestao/visao-geral').set(as('ven')).expect(200)).body;
    expect(ven.sales).toBeDefined();
    expect(ven.crm).toBeDefined();
  });
});
