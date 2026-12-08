/**
 * Estoque: saldos dos relatórios do Speedy (Fabricados.csv / Comprados.csv reais), entrada de nota, saída, contagem,
 * reserva e histórico. O cadastro importado antes não pode ser sobrescrito depois que o estoque é movimentado aqui.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_estoque_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

const FAB = readFileSync(join(__dirname, 'fixtures/estoque/Fabricados.csv'));
const COMP = readFileSync(join(__dirname, 'fixtures/estoque/Comprados.csv'));

// Dois produtos do cadastro do Speedy com a mesma referência (como no Speedy real).
const CADASTRO = {
  formato: 'speedy-cadastro-v1',
  operacoes: [{ name: 'Almoxarifado', sequence: null }],
  produtos: [
    { cod: 210, code: 'DOB_DIV_RETA_AMORT', name: 'DOBRADIÇA RETA COM AMORTECEDOR 25', kind: 'C', family: 'Geral', unit: 'un', location: 'H6', stock: 1, reserved: 0, reorder_point: 0 },
    { cod: 255, code: 'DOB_DIV_RETA_AMORT', name: 'DOBRADIÇA RETA COM AMORTECEDOR FGVTN 35', kind: 'C', family: 'Geral', unit: 'un', location: null, stock: 2, reserved: 0, reorder_point: 0 },
    { cod: 38, code: 'PAR40X45', name: 'PARAFUSO 4.0 X 45 MM', kind: 'C', family: 'Geral', unit: 'un', location: 'G3', stock: 10, reserved: 0, reorder_point: 1000 },
  ],
  roteiros: [],
  regras: [],
};

describe('Estoque (banco real)', () => {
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
    for (const [k, role] of [['adm', 'ADMIN'], ['alm', 'ALMOXARIFE'], ['op', 'OPERADOR_CNC']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'alm', 'op']) {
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
  const item = async (code: string, name?: RegExp) => {
    const r = (await api().get('/api/stock').set(as('alm')).expect(200)).body;
    return r.items.find((i: any) => i.code === code && (!name || name.test(i.name)));
  };

  it('importa os saldos do Speedy (Fabricados + Comprados) achando o produto pela referência e nome', async () => {
    await api().post('/api/catalog/import-speedy').set(as('alm')).attach('file', Buffer.from(JSON.stringify(CADASTRO)), 'cadastro-speedy.json').expect(201);
    await api().post('/api/stock/import-speedy').set(as('op')).attach('files', COMP, 'Comprados.csv').expect(403);
    await api().post('/api/stock/import-speedy').set(as('alm')).attach('files', Buffer.from('a;b\n1;2'), 'x.csv').expect(400);
    const r = (await api().post('/api/stock/import-speedy').set(as('alm'))
      .attach('files', FAB, 'Fabricados.csv').attach('files', COMP, 'Comprados.csv').expect(201)).body;
    expect(r.files).toEqual([{ name: 'Fabricados.csv', rows: 102 }, { name: 'Comprados.csv', rows: 240 }]);
    expect(r.matched).toBe(3);
    expect(r.created).toBe(342 - 3);
    expect(await prisma.product.count()).toBe(342);

    // Mesma referência, produtos diferentes: cada um com o seu saldo.
    expect((await item('DOB_DIV_RETA_AMORT', /AMORTECEDOR 25$/)).stock).toBe(500);
    expect((await item('DOB_DIV_RETA_AMORT', /FGVTN 35/))).toMatchObject({ stock: 31, reserved: 10, available: 21 });
    expect(await prisma.product.count({ where: { code: 'DOB_DIV_RETA_AMORT' } })).toBe(4);
    // Decimal com vírgula, local e mínimo.
    expect(await item('CH15_Freij�')).toBeUndefined();
    const freijo = (await api().get('/api/stock').set(as('alm'))).body.items.find((i: any) => i.code.startsWith('CH15_Freij') && i.kind === 'FABRICADO');
    expect(freijo).toMatchObject({ code: 'CH15_Freijó', stock: 0, reserved: 97.48, available: -97.48, status: 'NEGATIVO', category: 'Chapas' });
    expect(await item('PAR40X45')).toMatchObject({ stock: 3852, reserved: 60, reorderPoint: 1000, location: 'G3', category: 'Parafusos e fixação', status: 'OK' });
    expect(await item('BUCHA')).toMatchObject({ stock: 110, reserved: 50, available: 60, reorderPoint: 50, status: 'OK' });
    expect(await item('FT22X1.0_PEROBA DO BRASIL')).toMatchObject({ stock: 1050, location: 'D1', category: 'Fitas de borda' });

    // Reimportar não cria linhas novas no histórico.
    const before = await prisma.stockMovement.count();
    const again = (await api().post('/api/stock/import-speedy').set(as('alm')).attach('files', FAB, 'Fabricados.csv').attach('files', COMP, 'Comprados.csv').expect(201)).body;
    expect(again).toMatchObject({ matched: 342, created: 0, changed: 0 });
    expect(await prisma.stockMovement.count()).toBe(before);
  });

  it('entrada de nota, saída, contagem e reserva com histórico', async () => {
    const par = await item('PAR40X45');
    const bucha = await item('BUCHA');
    await api().post('/api/stock/entry').set(as('op')).send({ items: [] }).expect(403);
    await api().post('/api/stock/entry').set(as('alm')).send({
      document: 'NF 1234', supplier: 'Fornecedor X',
      items: [{ productId: par.id, quantity: 1000, unitCost: 0.12 }, { productId: bucha.id, quantity: '40,5' }],
    }).expect(201);
    expect(await item('PAR40X45')).toMatchObject({ stock: 4852, cost: 0.12 });
    expect((await item('BUCHA')).stock).toBe(150.5);

    // Saída maior que o estoque e saída sem motivo são recusadas.
    await api().post('/api/stock/movements').set(as('alm')).send({ productId: par.id, type: 'SAIDA', quantity: 99999, note: 'x' }).expect(400);
    await api().post('/api/stock/movements').set(as('alm')).send({ productId: par.id, type: 'SAIDA', quantity: 52 }).expect(400);
    await api().post('/api/stock/movements').set(as('alm')).send({ productId: par.id, type: 'SAIDA', quantity: 52, note: 'montagem na obra' }).expect(201);
    // Contagem: passa a ser o contado; item sem diferença não gera linha.
    const c = (await api().post('/api/stock/count').set(as('alm')).send({ note: 'Contagem G3', items: [{ productId: par.id, counted: 4790 }, { productId: bucha.id, counted: 150.5 }] }).expect(201)).body;
    expect(c).toEqual({ counted: 2, changed: 1 });
    const res = (await api().post('/api/stock/movements').set(as('alm')).send({ productId: par.id, type: 'RESERVA', quantity: 4000, document: '0717815036' }).expect(201)).body;
    expect(res).toMatchObject({ stock: 4790, reserved: 4060, available: 730, status: 'REPOR' });
    await api().post('/api/stock/movements').set(as('alm')).send({ productId: par.id, type: 'LIBERA_RESERVA', quantity: 99999 }).expect(400);

    const hist = res.movements.map((m: any) => [m.type, m.quantity, m.reservedDelta, m.stockAfter]);
    expect(hist.slice(0, 5)).toEqual([
      ['RESERVA', 0, 4000, 4790], ['AJUSTE', -10, 0, 4790], ['SAIDA', -52, 0, 4800], ['ENTRADA', 1000, 0, 4852], ['SALDO_INICIAL', 3842, 60, 3852],
    ]);
    expect(res.movements[3]).toMatchObject({ document: 'NF 1234', supplier: 'Fornecedor X', unitCost: 0.12, user: 'alm' });
  });

  it('reimportar o cadastro não mexe no saldo de quem já tem movimentação', async () => {
    await api().post('/api/catalog/import-speedy').set(as('alm')).attach('file', Buffer.from(JSON.stringify(CADASTRO)), 'cadastro-speedy.json').expect(201);
    expect(await item('PAR40X45')).toMatchObject({ stock: 4790, reserved: 4060, location: 'G3' });
  });

  it('local, mínimo e grupo editáveis; planilha para o Excel', async () => {
    const p = await item('BUCHA');
    await api().patch(`/api/stock/${p.id}`).set(as('op')).send({ location: 'x' }).expect(403);
    const r = (await api().patch(`/api/stock/${p.id}`).set(as('alm')).send({ location: 'g4b', reorderPoint: 200, category: 'Buchas' }).expect(200)).body;
    expect(r).toMatchObject({ location: 'G4B', reorderPoint: 200, category: 'Buchas', categorySuggested: false, status: 'REPOR' });
    const csv = (await api().get('/api/stock/export.csv').set(as('alm')).expect(200)).text;
    expect(csv.split('\r\n')[0]).toBe('﻿REFERENCIA;PRODUTO;GRUPO;TIPO;UNIDADE;ESTOQUE;RESERVADO;DISPONIVEL;MINIMO;CUSTO;LOCAL');
    expect(csv).toContain('BUCHA;BUCHA 8;Buchas;Comprado;un;150,5;50;100,5;200;;G4B');
  });
});
