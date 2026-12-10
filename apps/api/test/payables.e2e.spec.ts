/**
 * Contas a pagar: parcelas, repetição mensal, pagar/desfazer, cancelar as próximas e o saldo no relatório.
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

describe('Contas a pagar (banco real)', () => {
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

  it('lança parcelas e repetidas, paga, cancela as próximas e soma no relatório', async () => {
    const now = new Date();
    const mes = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const d1 = `${mes}-01`;
    // 1000 em 3 parcelas: 333,33 + 333,33 + 333,34, um mês depois do outro.
    await api().post('/api/contas-pagar').set(as('adm')).send({ description: 'Chapas', category: 'Chapas e matéria-prima', payee: 'Duratex', amount: '1.000,00', dueDate: d1, installments: 3 }).expect(201);
    const rows = await prisma.payable.findMany({ orderBy: { dueDate: 'asc' } });
    expect(rows.map((r) => Number(r.amount))).toEqual([333.33, 333.33, 333.34]);
    expect(rows[1].dueDate.toISOString().slice(5, 10)).not.toBe(rows[0].dueDate.toISOString().slice(5, 10));
    expect(new Set(rows.map((r) => r.groupId)).size).toBe(1);
    // Aluguel repetido 2 meses, dia 31 cai no último dia do mês.
    await api().post('/api/contas-pagar').set(as('adm')).send({ description: 'Aluguel', category: 'Aluguel', payee: 'Imobiliária', amount: 2500, dueDate: '2027-01-31', installments: 2, mode: 'repetir' }).expect(201);
    const al = await prisma.payable.findMany({ where: { description: 'Aluguel' }, orderBy: { dueDate: 'asc' } });
    expect(al.map((r) => [r.dueDate.toISOString().slice(0, 10), Number(r.amount)])).toEqual([['2027-01-31', 2500], ['2027-02-28', 2500]]);

    const l = (await api().get(`/api/contas-pagar?mes=${mes}`).set(as('adm')).expect(200)).body;
    expect(l.items).toHaveLength(1);
    const first = l.items[0];
    await api().post(`/api/contas-pagar/${first.id}/pagar`).set(as('adm')).send({ paidAt: '2999-01-01' }).expect(400);
    const today = `${mes}-${String(now.getDate()).padStart(2, '0')}`;
    const paid = (await api().post(`/api/contas-pagar/${first.id}/pagar`).set(as('adm')).send({ paidAt: today, paidAmount: '340,00', method: 'PIX' }).expect(201)).body;
    expect(paid.status).toBe('PAGA');
    expect(paid.paidAmount).toBe(340);
    await api().patch(`/api/contas-pagar/${first.id}`).set(as('adm')).send({ amount: 1 }).expect(400);

    // Relatório: saldo = recebido (0) - pago (340).
    const r = (await api().get(`/api/relatorios?mes=${mes}`).set(as('adm')).expect(200)).body;
    expect(r.financeiro.payables.paid).toBe(340);
    expect(r.financeiro.payables.balance).toBe(-340);
    const csv = await api().get(`/api/relatorios/financeiro.csv?mes=${mes}`).set(as('adm')).expect(200);
    expect(csv.text).toContain('SALDO;-340');

    // Cancela a 2ª e as próximas não pagas: a 1ª (paga) fica.
    await api().post(`/api/contas-pagar/${first.id}/cancelar`).set(as('adm')).send({ reason: 'x' }).expect(400);
    const second = rows[1];
    const c = (await api().post(`/api/contas-pagar/${second.id}/cancelar`).set(as('adm')).send({ reason: 'fornecedor deu desconto', next: true }).expect(201)).body;
    expect(c.cancelled).toBe(2);

    await api().post(`/api/contas-pagar/${first.id}/desfazer-pagamento`).set(as('adm')).expect(201);
    expect((await prisma.payable.findUniqueOrThrow({ where: { id: first.id } })).paidAt).toBeNull();

    // Só o Administrador vê por padrão; o vendedor não vê a conta nem o saldo no relatório.
    await api().get(`/api/contas-pagar?mes=${mes}`).set(as('ven')).expect(403);
    const rv = (await api().get(`/api/relatorios?mes=${mes}`).set(as('ven')).expect(200)).body;
    expect(rv.financeiro.payables).toBeNull();
    expect((await api().get('/api/contas-pagar/categorias').set(as('adm')).expect(200)).body).toContain('Aluguel');
  });
});
