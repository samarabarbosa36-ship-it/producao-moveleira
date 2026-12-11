/**
 * Desenho de usinagem estilo Aspire: prévia dos percursos, modelos e desenho salvo na peça.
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

describe('Desenho de usinagem (banco real)', () => {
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

  it('prévia, modelos (criar, ajustar, excluir) e permissão', async () => {
    const m = (await api().get('/api/machines/default').set(as('adm')).expect(200)).body;
    const t16 = await prisma.tool.create({ data: { machineId: m.id, name: 'Fresa 8x32', type: 'CORTE', position: 16, diameterMm: 8, rpm: 18000, feed: 6000 } });
    const design = {
      vectors: [{ id: 'a', kind: 'rect', x: 335, y: 30, w: 40, h: 1110, r: 5 }],
      toolpaths: [{ id: 'p', name: 'Cava', type: 'bolso', vectors: ['a'], tool: t16.id, depth: 9.8, stepover: 40 }],
    };
    const pv = (await api().post('/api/cam/preview').set(as('adm')).send({ design, thicknessMm: 15 }).expect(201)).body;
    expect(pv[0]).toMatchObject({ id: 'p', tool: { number: 16 }, z: [5.2] });
    expect(pv[0].paths.length).toBeGreaterThan(2);

    await api().post('/api/cam/templates').set(as('ven')).send({ name: 'X', design, refWidthMm: 400, refLengthMm: 1170 }).expect(403);
    const tpl = (await api().post('/api/cam/templates').set(as('adm')).send({ name: 'Cava direita', design, refWidthMm: 400, refLengthMm: 1170, anchorX: 'direita', anchorY: 'esticar' }).expect(201)).body;
    await api().post('/api/cam/templates').set(as('adm')).send({ name: 'Cava direita', design, refWidthMm: 400, refLengthMm: 1170 }).expect(400);
    const fit = (await api().post(`/api/cam/templates/${tpl.id}/fit`).set(as('adm')).send({ widthMm: 500, lengthMm: 2000, mirror: true }).expect(201)).body;
    expect(fit.vectors[0]).toMatchObject({ kind: 'rect', x: 25, w: 40, y: 30, h: 1940 });
    expect(fit.vectors[0].id).not.toBe('a');
    expect(fit.toolpaths[0].vectors).toEqual([fit.vectors[0].id]);
    expect((await api().get('/api/cam/templates').set(as('alm')).expect(200)).body).toHaveLength(1);
    await api().delete(`/api/cam/templates/${tpl.id}`).set(as('adm')).expect(200);
    expect((await api().get('/api/cam/templates').set(as('adm')).expect(200)).body).toHaveLength(0);
  });

  it('recusa desenho inválido', async () => {
    const bad = { vectors: [{ id: 'a', kind: 'estrela' }], toolpaths: [] };
    const r = await api().post('/api/cam/preview').set(as('adm')).send({ design: bad, thicknessMm: 15 }).expect(400);
    expect(r.body.message).toMatch(/tipo inválido/);
  });
});
