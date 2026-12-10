/**
 * Painel da fábrica na TV: números de hoje, andamento dos lotes, agenda do dia e o link com chave (sem login).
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

describe('Painel da TV (banco real)', () => {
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

  it('mostra o andamento dos lotes e abre pelo link da TV só com chave válida', async () => {
    const adm = await prisma.user.findFirstOrThrow({ where: { email: 'adm@teste' } });
    const proj = await prisma.project.create({ data: { code: 'TV1', name: 'Cozinha', client: 'Maria' } });
    const file = await prisma.importFile.create({ data: { fileName: 't.csv', sizeBytes: 1, sha256: 't', content: new Uint8Array([1]) } });
    const imp = await prisma.import.create({ data: { fileId: file.id, delimiter: ';', encoding: 'utf-8', headers: ['a'], mapping: {}, createdById: adm.id, status: 'CONFIRMED' } });
    const lot = await prisma.lot.create({ data: { code: '700', projectId: proj.id, importId: imp.id, status: 'EM_PRODUCAO' } });
    const pieces = [];
    for (let i = 0; i < 3; i++) {
      const row = await prisma.importRow.create({ data: { importId: imp.id, rowNumber: i + 2, original: { a: String(i) } } });
      pieces.push(await prisma.piece.create({ data: {
        lotId: lot.id, importRowId: row.id, externalId: `70000${i}`, name: `Peça ${i}`, lengthMm: 700, widthMm: 500, thicknessMm: 15, quantity: 1, materialRaw: 'MDF',
        edgeTop: i === 0 ? 'Fita branca' : null,
      } }));
    }
    await prisma.pieceScan.create({ data: { pieceId: pieces[0].id, lotId: lot.id, stage: 'Corte', userId: adm.id } });
    await prisma.pieceScan.create({ data: { pieceId: pieces[1].id, lotId: lot.id, stage: 'Corte', userId: adm.id } });
    await prisma.pieceScan.create({ data: { pieceId: pieces[0].id, lotId: lot.id, stage: 'Fitagem', userId: adm.id } });
    const mat = await prisma.material.create({ data: { code: 'TV-MDF', name: 'MDF', thicknessMm: 15 } });
    const plan = await prisma.cutPlan.create({ data: { lotId: lot.id, version: 1, status: 'APROVADO', params: {}, unplaced: [], createdById: adm.id } });
    for (const [i, cut] of [[1, true], [2, false]] as const) {
      await prisma.cutPlanSheet.create({ data: { planId: plan.id, index: i, materialId: mat.id, lengthMm: 2750, widthMm: 1840, marginMm: 10, kerfMm: 6, usedAreaMm2: 1, offcuts: [], cutAt: cut ? new Date() : null } });
    }
    await prisma.damage.create({ data: { lotId: lot.id, pieceId: pieces[2].id, reason: 'Lascou', reportedById: adm.id } });
    const d = new Date();
    const today = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    await prisma.scheduleEvent.create({ data: { kind: 'MONTAGEM', date: today, time: '08:00', title: 'Montagem Maria', clientName: 'Maria', city: 'Paracatu' } });
    await prisma.scheduleEvent.create({ data: { kind: 'ENTREGA', date: today, title: 'Cancelada', status: 'CANCELADO' } });

    const r = (await api().get('/api/tv').set(as('alm')).expect(200)).body;
    expect(r.today.sheetsCut).toBe(1);
    expect(r.today.scans).toEqual({ Corte: 2, Duplagem: 0, Fitagem: 1 });
    expect(r.lots).toHaveLength(1);
    const l = r.lots[0];
    expect(l).toMatchObject({ code: '700', client: 'Maria', pieces: 3, sheets: { total: 2, cut: 1 } });
    // Duplagem não aparece (nenhuma peça passa por ela); Fitagem só conta a peça com fita.
    expect(l.stages).toEqual([{ stage: 'Corte', expected: 3, done: 2 }, { stage: 'Fitagem', expected: 1, done: 1 }]);
    expect(r.damages.open).toBe(1);
    expect(r.agenda.map((e: any) => e.kind)).toEqual(['Montagem']);
    expect(r.week).toHaveLength(7);
    expect(r.week[6].sheets).toBe(1);
    // Sem valores no painel.
    expect(JSON.stringify(r)).not.toMatch(/saleValue|paidValue|amount/);

    // Link da TV: sem chave ou chave errada não abre; só o administrador gera.
    await api().get('/api/tv/painel').expect(401);
    await api().post('/api/tv/chave').set(as('alm')).expect(403);
    const { key } = (await api().post('/api/tv/chave').set(as('adm')).expect(201)).body;
    expect((await api().get('/api/tv/chave').set(as('adm')).expect(200)).body.active).toBe(true);
    await api().get('/api/tv/painel').set('x-tv-key', 'errada').expect(401);
    expect((await api().get('/api/tv/painel').set('x-tv-key', key).expect(200)).body.lots).toHaveLength(1);
    await api().get(`/api/tv/painel?chave=${key}`).expect(200);
    // Gerar outro derruba o anterior; desligar derruba tudo.
    const k2 = (await api().post('/api/tv/chave').set(as('adm')).expect(201)).body.key;
    await api().get('/api/tv/painel').set('x-tv-key', key).expect(401);
    await api().get('/api/tv/painel').set('x-tv-key', k2).expect(200);
    await api().delete('/api/tv/chave').set(as('adm')).expect(200);
    await api().get('/api/tv/painel').set('x-tv-key', k2).expect(401);
  });
});
