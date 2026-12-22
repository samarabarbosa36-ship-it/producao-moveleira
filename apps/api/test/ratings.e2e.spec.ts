/** Avaliação diária do sistema: aparece uma vez por dia por pessoa, responde, corrige e só quem pode lê. */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { execSync } from 'child_process';
import { join } from 'path';
import request from 'supertest';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_aval_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => { const u = new URL(SERVER); u.pathname = `/${name}`; return u.toString(); };
process.env.DATABASE_URL = dbUrl(DB_NAME);
process.env.JWT_SECRET = 'segredo-de-teste';

describe('Avaliação diária do sistema (banco real)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let adminDb: PrismaClient;
  const tok: Record<string, string> = {};
  const id: Record<string, string> = {};
  const call = (k: string, m: 'get' | 'post' | 'put', url = '', body?: object) => request(app.getHttpServer())[m](`/api/avaliacoes${url}`).set('Authorization', `Bearer ${tok[k]}`).send(body);

  beforeAll(async () => {
    adminDb = new PrismaClient({ datasources: { db: { url: dbUrl('postgres') } } });
    await adminDb.$executeRawUnsafe(`CREATE DATABASE "${DB_NAME}"`);
    execSync('npx prisma migrate deploy', { cwd: join(__dirname, '..'), env: process.env, stdio: 'ignore' });
    prisma = new PrismaClient();
    const passwordHash = await bcrypt.hash('senha-forte-1', 4);
    for (const [k, role] of [['adm', 'ADMIN'], ['ven', 'VENDEDOR'], ['mon', 'MONTADOR']] as const) id[k] = (await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash } })).id;
    const { AppModule } = await import('../src/app.module');
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of Object.keys(id)) tok[k] = (await request(app.getHttpServer()).post('/api/auth/login').send({ email: `${k}@teste`, password: 'senha-forte-1' }).expect(200)).body.token;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await adminDb.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
    await adminDb.$disconnect();
  });

  it('aparece uma vez só no dia, mesmo com duas abas abrindo juntas, e cada pessoa tem a sua', async () => {
    const both = await Promise.all([call('ven', 'post', '/abrir'), call('ven', 'post', '/abrir')]);
    expect(both.map((r) => r.body.show).sort()).toEqual([false, true]);
    expect((await call('ven', 'post', '/abrir').expect(201)).body.show).toBe(false);
    expect((await call('mon', 'post', '/abrir').expect(201)).body.show).toBe(true);
  });

  it('volta a aparecer no dia seguinte', async () => {
    const r = await prisma.systemRating.findFirstOrThrow({ where: { userId: id.mon } });
    await prisma.systemRating.update({ where: { id: r.id }, data: { day: new Date(r.day.getTime() - 86_400_000) } });
    expect((await call('mon', 'post', '/abrir')).body.show).toBe(true);
  });

  it('exige de 1 a 5 estrelas', async () => {
    for (const stars of [undefined, 0, 6, 3.5, '5']) await call('ven', 'put', '/hoje', { stars, idea: 'x' }).expect(400);
  });

  it('responde, corrige no mesmo dia sem duplicar, e só quem tem permissão lê', async () => {
    await call('ven', 'put', '/hoje', { stars: 2, problem: 'demorou para abrir' }).expect(200);
    await call('ven', 'put', '/hoje', { stars: 4, idea: '  botão maior  ' }).expect(200);
    expect((await call('ven', 'get', '/hoje').expect(200)).body).toMatchObject({ stars: 4, idea: 'botão maior', problem: null });
    await call('adm', 'put', '/hoje', { stars: 5 }).expect(200);
    await call('ven', 'get').expect(403);
    const m = (await call('adm', 'get').expect(200)).body;
    // O montador viu e não respondeu: não entra na média.
    expect(m.rows.map((r: any) => r.user.name).sort()).toEqual(['adm', 'ven']);
    expect(m.average).toBe(4.5);
    expect(m.counts).toEqual([{ stars: 5, count: 1 }, { stars: 4, count: 1 }, { stars: 3, count: 0 }, { stars: 2, count: 0 }, { stars: 1, count: 0 }]);
    await call('adm', 'get', '?mes=2026-13').expect(400);
  });
});
