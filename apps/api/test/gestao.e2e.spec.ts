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

  it('relatórios do mês: vendas, financeiro, produção e avarias, com planilha e permissões', async () => {
    const now = new Date();
    const mes = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const day = (n: number) => new Date(Date.UTC(now.getFullYear(), now.getMonth(), n));
    const fechado = await prisma.boardColumn.findFirstOrThrow({ where: { sale: true } });
    const card = await prisma.boardCard.create({ data: { title: 'Cozinha Ana', clientName: 'Ana', columnId: fechado.id, position: 9, saleValue: 5000, soldAt: new Date() } });
    const adm = await prisma.user.findFirstOrThrow({ where: { email: 'adm@teste' } });
    await prisma.cardPayment.create({ data: { cardId: card.id, description: 'Entrada', amount: 2000, date: day(1), receivedAt: new Date(), createdById: adm.id } });
    await prisma.cardPayment.create({ data: { cardId: card.id, description: '2ª parcela', amount: 1000, date: day(28), createdById: adm.id } });

    const proj = await prisma.project.create({ data: { code: 'REL1', name: 'Cozinha Ana' } });
    const file = await prisma.importFile.create({ data: { fileName: 'r.csv', sizeBytes: 1, sha256: 'r', content: new Uint8Array([1]) } });
    const imp = await prisma.import.create({ data: { fileId: file.id, delimiter: ';', encoding: 'utf-8', headers: ['a'], mapping: {}, createdById: adm.id, status: 'CONFIRMED' } });
    const lot = await prisma.lot.create({ data: { code: '501', projectId: proj.id, importId: imp.id, status: 'FINALIZADO', client: 'Ana' } });
    await prisma.lotEvent.create({ data: { lotId: lot.id, type: 'status', fromStatus: 'EM_PRODUCAO', toStatus: 'FINALIZADO' } });
    const row = await prisma.importRow.create({ data: { importId: imp.id, rowNumber: 2, original: { a: '1' } } });
    const piece = await prisma.piece.create({ data: { lotId: lot.id, importRowId: row.id, externalId: '500900', name: 'Lateral', lengthMm: 700, widthMm: 500, thicknessMm: 15, quantity: 2, materialRaw: 'MDF Branco' } });
    await prisma.pieceScan.create({ data: { pieceId: piece.id, lotId: lot.id, stage: 'Corte', userId: adm.id } });
    await prisma.damage.create({ data: { lotId: lot.id, pieceId: piece.id, quantity: 1, reason: 'Lascou / quebrou', reportedById: adm.id } });
    const mat = await prisma.material.create({ data: { code: 'REL-MDF', name: 'MDF Branco', thicknessMm: 15 } });
    const plan = await prisma.cutPlan.create({ data: { lotId: lot.id, version: 1, params: {}, unplaced: [], createdById: adm.id } });
    await prisma.cutPlanSheet.create({ data: { planId: plan.id, index: 1, materialId: mat.id, lengthMm: 2750, widthMm: 1840, marginMm: 10, kerfMm: 6, usedAreaMm2: 4048000, offcuts: [], cutAt: new Date(), cutById: adm.id } });

    const r = (await api().get(`/api/relatorios?mes=${mes}`).set(as('adm')).expect(200)).body;
    expect(r.sections).toEqual(['vendas', 'financeiro', 'producao', 'avarias']);
    expect(r.vendas.sold.some((c: { title: string }) => c.title === 'Cozinha Ana')).toBe(true);
    expect(r.financeiro.totals.expected).toBe(3000);
    expect(r.financeiro.totals.received).toBe(2000);
    expect(r.financeiro.totals.toReceive + r.financeiro.totals.overdue).toBe(1000);
    const ana = r.financeiro.unscheduled.find((c: { title: string }) => c.title === 'Cozinha Ana');
    expect(ana.missing).toBe(2000); // 5000 de contrato, 3000 lançados
    expect(r.producao.totals.sheets).toBe(1);
    expect(r.producao.totals.usePct).toBe(80);
    expect(r.producao.stages.find((s: { stage: string }) => s.stage === 'Corte').pieces).toBe(2);
    expect(r.producao.totals.lotsFinished).toBe(1);
    expect(r.avarias.totals.pieces).toBe(1);
    expect(r.avarias.byReason[0].label).toBe('Lascou / quebrou');

    const csv = await api().get(`/api/relatorios/financeiro.csv?mes=${mes}`).set(as('adm')).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Entrada;2000;Recebido');

    // Operador vê só a fábrica; vendedor só vendas e financeiro.
    const op = (await api().get(`/api/relatorios?mes=${mes}`).set(as('op')).expect(200)).body;
    expect(op.sections).toEqual(['producao', 'avarias']);
    expect(op.financeiro).toBeUndefined();
    await api().get(`/api/relatorios/vendas.csv?mes=${mes}`).set(as('op')).expect(403);
    const ven = (await api().get(`/api/relatorios?mes=${mes}`).set(as('ven')).expect(200)).body;
    expect(ven.sections).toEqual(['vendas', 'financeiro']);
    await api().get('/api/relatorios?mes=2026-13').set(as('adm')).expect(400);
  });
});
