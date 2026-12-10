/**
 * Celular do montador: perfil Montador, fotos do compromisso e volumes do projeto.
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

describe('Celular do montador (banco real)', () => {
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
    for (const [k, role] of [['adm', 'ADMIN'], ['mon', 'MONTADOR'], ['ven', 'VENDEDOR']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'mon', 'ven']) {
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

  it('montador vê só a agenda dele, manda fotos e confere os volumes', async () => {
    const adm = await prisma.user.findFirstOrThrow({ where: { email: 'adm@teste' } });
    const mon = await prisma.user.findFirstOrThrow({ where: { email: 'mon@teste' } });
    const rian = await prisma.teamMember.create({ data: { name: 'Rian', functions: ['MONTADOR'], userId: mon.id } });
    const paulo = await prisma.teamMember.create({ data: { name: 'Paulo', functions: ['MONTADOR'] } });
    const proj = await prisma.project.create({ data: { code: 'CEL1', name: 'Cozinha' } });
    await prisma.packVolume.create({ data: { projectId: proj.id, number: 1, code: 'V000001', status: 'EXPEDIDO', description: 'Portas', createdById: adm.id } });
    await prisma.packVolume.create({ data: { projectId: proj.id, number: 2, code: 'V000002', status: 'FECHADO', createdById: adm.id } });
    const d = new Date();
    const today = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const ev = await prisma.scheduleEvent.create({ data: { kind: 'MONTAGEM', date: today, title: 'Montagem Cozinha', clientName: 'Carla', memberIds: [rian.id], projectId: proj.id } });
    const other = await prisma.scheduleEvent.create({ data: { kind: 'ENTREGA', date: today, title: 'Outra', memberIds: [paulo.id] } });

    // Perfil Montador: agenda sim; lotes, quadro e CRM não.
    const me = (await api().get('/api/auth/me').set(as('mon')).expect(200)).body;
    expect(me.role).toBe('MONTADOR');
    expect(me.permissions.sort()).toEqual(['agenda.view', 'service.view']);
    await api().get('/api/lots').set(as('mon')).expect(403);
    await api().get('/api/board').set(as('mon')).expect(403);
    const mine = (await api().get('/api/agenda/minha').set(as('mon')).expect(200)).body;
    expect(mine.rows.map((r: any) => r.id)).toEqual([ev.id]);

    // Fotos: só no compromisso dele (ou quem organiza a agenda).
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const r = (await api().post(`/api/agenda/${ev.id}/fotos`).set(as('mon')).attach('files', jpg, { filename: 'antes.jpg', contentType: 'image/jpeg' }).expect(201)).body;
    expect(r.files).toHaveLength(1);
    expect(r.files[0]).toMatchObject({ fileName: 'antes.jpg', mimeType: 'image/jpeg', createdBy: { name: 'mon' } });
    expect(r.files[0].content).toBeUndefined();
    await api().post(`/api/agenda/${other.id}/fotos`).set(as('mon')).attach('files', jpg, { filename: 'x.jpg', contentType: 'image/jpeg' }).expect(403);
    await api().post(`/api/agenda/${other.id}/fotos`).set(as('ven')).attach('files', jpg, { filename: 'x.jpg', contentType: 'image/jpeg' }).expect(201);
    const got = await api().get(`/api/agenda/${ev.id}/fotos/${r.files[0].id}`).set(as('mon')).expect(200);
    expect(got.headers['content-type']).toBe('image/jpeg');
    expect(Buffer.compare(got.body, jpg)).toBe(0);
    // Apaga só a própria foto.
    const vfoto = (await prisma.scheduleFile.findFirstOrThrow({ where: { eventId: other.id } })).id;
    await api().delete(`/api/agenda/${other.id}/fotos/${vfoto}`).set(as('mon')).expect(403);
    await api().delete(`/api/agenda/${ev.id}/fotos/${r.files[0].id}`).set(as('mon')).expect(200);
    expect(await prisma.scheduleFile.count({ where: { eventId: ev.id } })).toBe(0);

    // Volumes do projeto para conferir.
    const vols = (await api().get(`/api/agenda/${ev.id}/volumes`).set(as('mon')).expect(200)).body;
    expect(vols.map((v: any) => [v.code, v.status])).toEqual([['V000001', 'EXPEDIDO'], ['V000002', 'FECHADO']]);
    expect((await api().get(`/api/agenda/${other.id}/volumes`).set(as('mon')).expect(200)).body).toEqual([]);

    // Começa e conclui o dele; o do outro não.
    await api().post(`/api/agenda/${ev.id}/situacao`).set(as('mon')).send({ status: 'EM_ANDAMENTO' }).expect(201);
    await api().post(`/api/agenda/${other.id}/situacao`).set(as('mon')).send({ status: 'EM_ANDAMENTO' }).expect(403);
    const done = (await api().post(`/api/agenda/${ev.id}/situacao`).set(as('mon')).send({ status: 'CONCLUIDO', note: 'Cliente aprovou' }).expect(201)).body;
    expect(done.status).toBe('CONCLUIDO');
  });
});
