/** Ponto e relatório do dia: bater, ajustar, cancelar, somar, e quem pode ver o ponto dos outros. */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { execSync } from 'child_process';
import { join } from 'path';
import request from 'supertest';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_ponto_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => { const u = new URL(SERVER); u.pathname = `/${name}`; return u.toString(); };
process.env.DATABASE_URL = dbUrl(DB_NAME);
process.env.JWT_SECRET = 'segredo-de-teste';
const DAY = '2026-12-21';

describe('Ponto e relatório do dia (banco real)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let adminDb: PrismaClient;
  const tok: Record<string, string> = {};
  const id: Record<string, string> = {};
  const get = (k: string, url: string) => request(app.getHttpServer()).get(`/api/ponto/${url}`).set('Authorization', `Bearer ${tok[k]}`);
  const send = (k: string, url: string, body: object = {}, m: 'post' | 'put' = 'post') => request(app.getHttpServer())[m](`/api/ponto/${url}`).set('Authorization', `Bearer ${tok[k]}`).send(body);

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

  it('bate o ponto com a hora do servidor e não repete no mesmo minuto', async () => {
    const before = Date.now();
    await send('mon', 'bater', { at: '2020-01-01T00:00:00Z', time: '01:00' }).expect(201);
    const p = await prisma.timePunch.findFirstOrThrow({ where: { userId: id.mon } });
    expect(p.at.getTime()).toBeGreaterThanOrEqual(before - 60_000);
    expect(p.manual).toBe(false);
    // O banco recusa a segunda batida válida no mesmo minuto (clique duplo).
    const at = p.at;
    await expect(prisma.timePunch.create({ data: { userId: id.mon, day: p.day, at } })).rejects.toThrow();
  });

  it('7:20, 11:00, 12:30 e 17:38 somam 8h48, em qualquer ordem de lançamento', async () => {
    for (const time of ['12:30', '07:20', '17:38', '11:00']) await send('ven', 'ajuste', { day: DAY, time, reason: 'sistema novo' }).expect(201);
    const d = (await get('ven', `dia?dia=${DAY}`).expect(200)).body;
    expect(d.punches.map((p: any) => p.time)).toEqual(['07:20', '11:00', '12:30', '17:38']);
    expect(d.minutes).toBe(528);
    expect(d.openAt).toBeNull();
    expect(d.punches.every((p: any) => p.manual && p.reason === 'sistema novo')).toBe(true);
  });

  it('batida perto da meia-noite fica no dia de Brasília', async () => {
    await send('mon', 'ajuste', { day: DAY, time: '23:30', reason: 'montagem à noite' }).expect(201);
    expect((await get('mon', `dia?dia=${DAY}`)).body.punches.map((p: any) => p.time)).toEqual(['23:30']);
    expect((await get('mon', 'dia?dia=2026-12-22')).body.punches.some((p: any) => p.time === '23:30')).toBe(false);
  });

  it('recusa ajuste sem motivo, no futuro, repetido ou com data/hora inválida', async () => {
    await send('ven', 'ajuste', { day: DAY, time: '18:00' }).expect(400);
    await send('ven', 'ajuste', { day: '2099-01-01', time: '08:00', reason: 'x' }).expect(400);
    await send('ven', 'ajuste', { day: DAY, time: '07:20', reason: 'x' }).expect(400);
    await send('ven', 'ajuste', { day: '2026-02-31', time: '08:00', reason: 'x' }).expect(400);
    await send('ven', 'ajuste', { day: DAY, time: '25:00', reason: 'x' }).expect(400);
  });

  it('cancelar tira da conta mas não apaga, e só a própria pessoa cancela', async () => {
    const d = (await get('ven', `dia?dia=${DAY}`)).body;
    const last = d.punches[3].id;
    await send('adm', `batidas/${last}/cancelar`, { reason: 'x' }).expect(404);
    await send('ven', `batidas/${last}/cancelar`).expect(400);
    await send('ven', `batidas/${last}/cancelar`, { reason: 'hora errada' }).expect(201);
    const after = (await get('ven', `dia?dia=${DAY}`)).body;
    expect(after.minutes).toBe(220);
    expect(after.openAt).not.toBeNull();
    expect(after.cancelled[0]).toMatchObject({ time: '17:38', cancelReason: 'hora errada' });
    await send('ven', 'ajuste', { day: DAY, time: '17:38', reason: 'certa' }).expect(201);
  });

  it('grava o relatório e sugere o que ficou registrado no nome da pessoa', async () => {
    const company = await prisma.company.findFirstOrThrow();
    const client = await prisma.client.create({ data: { name: 'Cliente Teste', companyId: company.id } });
    await prisma.clientInteraction.createMany({ data: [
      { clientId: client.id, type: 'LIGACAO', text: 'Combinou visita', userId: id.ven, at: new Date(`${DAY}T15:00:00Z`) },
      { clientId: client.id, type: 'LIGACAO', text: 'De outra pessoa', userId: id.adm, at: new Date(`${DAY}T15:00:00Z`) },
    ] });
    await send('ven', 'relatorio', { day: DAY, items: [{ text: ' Medição ', ref: 'Casa 2' }, { text: '', ref: '' }], pending: 'Ligar amanhã' }, 'put').expect(200);
    const d = (await get('ven', `dia?dia=${DAY}`)).body;
    expect(d.report).toMatchObject({ items: [{ text: 'Medição', ref: 'Casa 2' }], pending: 'Ligar amanhã' });
    expect(d.suggestions).toEqual([{ text: 'Ligação: Combinou visita', ref: 'Cliente Teste' }]);
    await send('ven', 'relatorio', { day: '2099-01-01', items: [] }, 'put').expect(400);
  });

  it('só quem tem permissão vê o ponto dos outros', async () => {
    for (const url of ['equipe', `dia?dia=${DAY}&usuario=${id.ven}`, `mes?mes=2026-12&usuario=${id.ven}`]) {
      await get('mon', url).expect(403);
      await get('adm', url).expect(200);
    }
    await get('mon', `dia?usuario=${id.mon}`).expect(200);
    await prisma.user.update({ where: { id: id.mon }, data: { extraPermissions: ['ponto.view'] } });
    const team = (await get('mon', `equipe?dia=${DAY}`).expect(200)).body;
    expect(team.rows.find((r: any) => r.user.id === id.ven)).toMatchObject({ minutes: 528, activities: 1 });
    const month = (await get('mon', `mes?mes=2026-12&usuario=${id.ven}`)).body;
    expect(month).toMatchObject({ minutes: 528, worked: 1 });
  });
});
