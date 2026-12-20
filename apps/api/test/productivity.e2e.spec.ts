/**
 * Produtividade (bipagens por setor/dia/pessoa, tempo entre etapas, chapas) e manutenção preventiva (dias, chapas, peças fitadas).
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
const DB_NAME = `producao_e2e_prod_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

describe('Produtividade e manutenção (banco real)', () => {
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
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash, companyAccess: { create: { companyId: PARACATU } } } });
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
  const as = (k: string) => ({ Authorization: `Bearer ${tok[k]}`, 'x-empresa': PARACATU });

  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let pieces: { id: string; lotId: string }[] = [];

  it('produtividade: setores, pessoas e tempo entre etapas', async () => {
    const materialId = (await api().post('/api/materials').set(as('adm'))
      .send({ code: 'BTX15', name: 'Branco TX 15mm', thicknessMm: 15, grain: 'NONE', sheetFormats: [{ lengthMm: 2750, widthMm: 1840 }], marginMm: 10, kerfMm: 6 }).expect(201)).body.id;
    const r = (await api().post('/api/lotes-manuais').set(as('adm')).send({ code: 'M1', name: 'Teste', pieces: [{ name: 'Lateral', materialId, length: 1000, width: 500, quantity: 4 }] }).expect(201)).body;
    const c = (await api().post(`/api/imports/${r.importId}/confirm`).set(as('adm')).send({ newProject: { code: 'MAN-M1', name: 'Teste' } }).expect(201)).body;
    pieces = await prisma.piece.findMany({ where: { lotId: c.lotId }, select: { id: true, lotId: true } });
    const op = await prisma.user.findFirstOrThrow({ where: { email: 'op@teste' } });
    const ges = await prisma.user.findFirstOrThrow({ where: { email: 'ges@teste' } });
    const now = Date.now();
    const h = (x: number) => new Date(now - x * 3600000);
    // Corte há 30 h, Fitagem 10 h depois (peças 0 e 1); peça 2 só cortada; peça 3 cortada pelo gestor.
    await prisma.pieceScan.createMany({ data: [
      { pieceId: pieces[0].id, lotId: c.lotId, stage: 'Corte', userId: op.id, createdAt: h(30) },
      { pieceId: pieces[1].id, lotId: c.lotId, stage: 'Corte', userId: op.id, createdAt: h(30) },
      { pieceId: pieces[2].id, lotId: c.lotId, stage: 'Corte', userId: op.id, createdAt: h(30) },
      { pieceId: pieces[3].id, lotId: c.lotId, stage: 'Corte', userId: ges.id, createdAt: h(29) },
      { pieceId: pieces[0].id, lotId: c.lotId, stage: 'Fitagem', userId: ges.id, createdAt: h(20) },
      { pieceId: pieces[1].id, lotId: c.lotId, stage: 'Fitagem', userId: ges.id, createdAt: h(18) },
    ] });
    await api().get('/api/produtividade').set(as('ven')).expect(403);
    await api().get('/api/produtividade?de=2026-12-10&ate=2026-12-01').set(as('op')).expect(400);
    const d = (await api().get('/api/produtividade').set(as('op')).expect(200)).body;
    expect(d.byDay).toHaveLength(30);
    expect(d.sectors.find((s: any) => s.stage === 'Corte')).toMatchObject({ pieces: 4, m2: 2 });
    expect(d.sectors.find((s: any) => s.stage === 'Fitagem').pieces).toBe(2);
    expect(d.people.find((p: any) => p.name === 'op').stages).toEqual({ Corte: 3 });
    expect(d.flow).toEqual([{ from: 'Corte', to: 'Fitagem', pieces: 2, medianHours: 11, p90Hours: 12 }]);
  });

  it('manutenção: por dias e por peças fitadas; feita zera o uso', async () => {
    await api().post('/api/manutencao').set(as('op')).send({ equipment: 'Compressor', task: 'Drenar', every: 1, unit: 'DIAS' }).expect(403);
    await api().post('/api/manutencao').set(as('ges')).send({ equipment: 'Compressor', task: 'Drenar', every: 0, unit: 'DIAS' }).expect(400);
    await api().post('/api/manutencao').set(as('ges')).send({ task: 'Sem equipamento', every: 5, unit: 'DIAS' }).expect(400);
    const tenDays = new Date(Date.now() - 10 * 86400000);
    const a = (await api().post('/api/manutencao').set(as('ges')).send({ equipment: 'Compressor', task: 'Drenar a água', every: 7, unit: 'DIAS', lastDoneAt: iso(tenDays) }).expect(201)).body;
    const b = (await api().post('/api/manutencao').set(as('ges')).send({ equipment: 'Coladeira', task: 'Trocar facas', every: 2, unit: 'PECAS_FITAGEM', lastDoneAt: iso(new Date(Date.now() - 5 * 86400000)) }).expect(201)).body;
    let l = (await api().get('/api/manutencao').set(as('op')).expect(200)).body;
    const pa = l.plans.find((p: any) => p.id === a.id);
    const pb = l.plans.find((p: any) => p.id === b.id);
    expect(pa).toMatchObject({ status: 'VENCIDA', unitLabel: 'dias' });
    expect(pa.used).toBeGreaterThanOrEqual(9);
    expect(pb).toMatchObject({ used: 2, status: 'VENCIDA' });
    // Operador marca como feita; volta a ficar em dia.
    await api().post(`/api/manutencao/${a.id}/feita`).set(as('op')).send({ doneAt: '2099-01-01' }).expect(400);
    await api().post(`/api/manutencao/${a.id}/feita`).set(as('op')).send({ note: 'ok', cost: '12,50' }).expect(201);
    l = (await api().get('/api/manutencao').set(as('op')).expect(200)).body;
    const pa2 = l.plans.find((p: any) => p.id === a.id);
    expect(pa2).toMatchObject({ status: 'EM_DIA', used: 0 });
    expect(pa2.logs[0]).toMatchObject({ userName: 'op', note: 'ok', cost: 12.5 });
    // Pausar e excluir.
    await api().patch(`/api/manutencao/${b.id}`).set(as('ges')).send({ equipment: 'Coladeira', task: 'Trocar facas', every: 2, unit: 'PECAS_FITAGEM', active: false }).expect(200);
    l = (await api().get('/api/manutencao').set(as('op')).expect(200)).body;
    expect(l.plans.find((p: any) => p.id === b.id).status).toBe('PAUSADA');
    await api().delete(`/api/manutencao/${b.id}`).set(as('ges')).expect(200);
    expect((await api().get('/api/manutencao').set(as('op')).expect(200)).body.plans).toHaveLength(1);
  });
});
