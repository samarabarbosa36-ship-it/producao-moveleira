/**
 * Comissão dos vendedores (pelo recebido) e fluxo de caixa futuro (a receber + contas a pagar).
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PARACATU } from './company';
import { PrismaClient } from '@prisma/client';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_caixa_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

describe('Comissões e fluxo de caixa (banco real)', () => {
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

  const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  it('comissão pelo recebido, % do projeto, fechar e reabrir', async () => {
    const col = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Produção' }).expect(201)).body;
    const ven = await prisma.user.findFirstOrThrow({ where: { email: 'ven@teste' } });
    const pedro = await prisma.teamMember.create({ data: { name: 'Pedro', functions: ['VENDEDOR'], userId: ven.id } });
    const ana = await prisma.teamMember.create({ data: { name: 'Ana', functions: ['VENDEDOR', 'CHEFE'] } });
    const c1 = await prisma.boardCard.create({ data: { columnId: col.id, position: 1, title: 'Cozinha', sellerId: pedro.id, saleValue: 20000 } });
    const c2 = await prisma.boardCard.create({ data: { columnId: col.id, position: 2, title: 'Quarto', sellerId: ana.id, saleValue: 10000 } });
    const now = new Date();
    await prisma.cardPayment.createMany({ data: [
      { cardId: c1.id, description: 'Entrada', amount: 8000, date: now, receivedAt: now },
      { cardId: c1.id, description: 'Parcela 2', amount: 6000, date: now }, // não recebida: sem comissão
      { cardId: c2.id, description: 'Entrada', amount: 5000, date: now, receivedAt: now },
    ] });
    const mes = ym(now);
    await api().patch(`/api/comissoes/vendedor/${pedro.id}`).set(as('ven')).send({ pct: 5 }).expect(403);
    await api().patch(`/api/comissoes/vendedor/${pedro.id}`).set(as('adm')).send({ pct: '60' }).expect(400);
    await api().patch(`/api/comissoes/vendedor/${pedro.id}`).set(as('adm')).send({ pct: '5' }).expect(200);
    await api().patch(`/api/comissoes/vendedor/${ana.id}`).set(as('adm')).send({ pct: 3 }).expect(200);
    let d = (await api().get(`/api/comissoes?mes=${mes}`).set(as('adm')).expect(200)).body;
    expect(d.sellers.map((s: any) => [s.name, s.base, s.amount])).toEqual([['Ana', 5000, 150], ['Pedro', 8000, 400]]);
    // % próprio do projeto.
    await api().patch(`/api/comissoes/cartao/${c1.id}`).set(as('adm')).send({ pct: '2,5' }).expect(200);
    d = (await api().get(`/api/comissoes?mes=${mes}`).set(as('adm')).expect(200)).body;
    expect(d.sellers.find((s: any) => s.name === 'Pedro').amount).toBe(200);
    // Vendedor vê só a própria; projetista (sem valores) não vê.
    const mine = (await api().get(`/api/comissoes?mes=${mes}`).set(as('ven')).expect(200)).body;
    expect(mine.sellers.map((s: any) => s.name)).toEqual(['Pedro']);
    expect(mine.manage).toBe(false);
    await api().get(`/api/comissoes?mes=${mes}`).set(as('proj')).expect(403);
    // Fechar: lança conta a pagar; não fecha duas vezes; reabrir cancela a conta.
    await api().post('/api/comissoes/fechar').set(as('adm')).send({ sellerId: pedro.id, month: mes, dueDate: isoDay(now) }).expect(201);
    await api().post('/api/comissoes/fechar').set(as('adm')).send({ sellerId: pedro.id, month: mes, dueDate: isoDay(now) }).expect(400);
    const pay = await prisma.payable.findFirstOrThrow({ where: { category: 'Comissão' } });
    expect(Number(pay.amount)).toBe(200);
    expect(pay.payee).toBe('Pedro');
    // Mais um recebimento depois do fechamento: aparece a diferença.
    await prisma.cardPayment.updateMany({ where: { description: 'Parcela 2' }, data: { receivedAt: new Date() } });
    d = (await api().get(`/api/comissoes?mes=${mes}`).set(as('adm')).expect(200)).body;
    const p = d.sellers.find((s: any) => s.name === 'Pedro');
    expect(p.closed.amount).toBe(200);
    expect(p.diff).toBe(150);
    const cl = p.closed.id;
    await prisma.payable.update({ where: { id: pay.id }, data: { paidAt: new Date(), paidAmount: 200 } });
    await api().delete(`/api/comissoes/fechamento/${cl}`).set(as('adm')).expect(400); // paga
    await prisma.payable.update({ where: { id: pay.id }, data: { paidAt: null, paidAmount: null } });
    await api().delete(`/api/comissoes/fechamento/${cl}`).set(as('adm')).expect(200);
    expect((await prisma.payable.findUniqueOrThrow({ where: { id: pay.id } })).cancelledAt).not.toBeNull();
  });

  it('fluxo de caixa: saldo, atrasados, entradas e saídas por mês', async () => {
    await api().get('/api/fluxo-caixa').set(as('ven')).expect(403);
    await api().put('/api/fluxo-caixa/saldo').set(as('adm')).send({ value: '10.000,00' }).expect(200);
    const now = new Date();
    const col = await prisma.boardColumn.findFirstOrThrow();
    const card = await prisma.boardCard.create({ data: { columnId: col.id, position: 9, title: 'Sala' } });
    const cancelled = await prisma.boardCard.create({ data: { columnId: col.id, position: 10, title: 'Cancelado', cancelledAt: new Date() } });
    const day = (offset: number) => { const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offset)); return d; };
    const adm = await prisma.user.findFirstOrThrow({ where: { email: 'adm@teste' } });
    await prisma.cardPayment.createMany({ data: [
      { cardId: card.id, description: 'Atrasada', amount: 1000, date: day(-20) },
      { cardId: card.id, description: 'Próxima', amount: 3000, date: day(40) },
      { cardId: cancelled.id, description: 'Não conta', amount: 99999, date: day(5) },
    ] });
    await prisma.payable.createMany({ data: [
      { description: 'Aluguel', category: 'Aluguel', amount: 2000, dueDate: day(-3), createdById: adm.id },
      { description: 'Chapas', category: 'Matéria-prima', amount: 15000, dueDate: day(70), createdById: adm.id },
    ] });
    const f = (await api().get('/api/fluxo-caixa?por=mes').set(as('adm')).expect(200)).body;
    expect(f.opening.value).toBe(10000);
    expect(f.rows).toHaveLength(6);
    expect(f.late.in).toBe(1000);
    // Aluguel e a comissão cancelada: só o aluguel conta nas saídas atrasadas (comissão de 200 foi cancelada).
    expect(f.late.out).toBe(2000);
    expect(f.totals.in).toBe(4000);
    expect(f.totals.out).toBe(17000);
    expect(f.totals.final).toBe(10000 + 4000 - 17000);
    expect(f.firstNegative).not.toBeNull();
    const w = (await api().get('/api/fluxo-caixa?por=semana').set(as('adm')).expect(200)).body;
    expect(w.rows).toHaveLength(12);
  });
});
