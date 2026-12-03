/**
 * Chamados para projetistas: campos obrigatórios, anexos (foto/áudio), permissões e status.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_chamados_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

// PNG de 1x1 pixel.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('Chamados (banco real)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let adminDb: PrismaClient;
  const tok: Record<string, string> = {};
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    adminDb = new PrismaClient({ datasources: { db: { url: dbUrl('postgres') } } });
    await adminDb.$executeRawUnsafe(`CREATE DATABASE "${DB_NAME}"`);
    execSync('npx prisma migrate deploy', { cwd: join(__dirname, '..'), env: { ...process.env, DATABASE_URL: TEST_DB }, stdio: 'ignore' });
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB } } });
    const hash = await bcrypt.hash('senha-forte-1', 4);
    for (const [k, role, name] of [['proj', 'PROJETISTA', 'Michael'], ['op', 'OPERADOR_CNC', 'Operador'], ['alm', 'ALMOXARIFE', 'Almoxarife']] as const) {
      const u = await prisma.user.create({ data: { email: `${k}@teste`, name, role, passwordHash: hash } });
      ids[k] = u.id;
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['proj', 'op', 'alm']) {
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
  const auth = (k: string) => ({ Authorization: `Bearer ${tok[k]}` });

  it('lista só projetistas como responsáveis', async () => {
    const r = await api().get('/api/tickets/assignees').set(auth('op')).expect(200);
    expect(r.body.map((u: any) => u.name)).toEqual(['Michael']);
  });

  it('exige cliente, projeto, material e espessura', async () => {
    const base = { clientName: 'João', projectName: 'Painel sala', material: 'MDF Branco', thicknessMm: '15', assigneeId: ids.proj };
    for (const k of ['clientName', 'projectName', 'material', 'thicknessMm']) {
      const r = await api().post('/api/tickets').set(auth('op')).send({ ...base, [k]: '' }).expect(400);
      expect(r.body.message).toContain(k);
    }
    await api().post('/api/tickets').set(auth('op')).send({ ...base, assigneeId: ids.alm }).expect(400);
  });

  let ticketId: string;
  it('abre chamado com foto e áudio e mostra no contador do projetista', async () => {
    const r = await api().post('/api/tickets').set(auth('op'))
      .field('clientName', 'João Silva').field('projectName', 'Cabeceira orgânica').field('material', 'MDF Freijó')
      .field('thicknessMm', '18,5').field('assigneeId', ids.proj).field('description', 'Ondas na borda de cima').field('priority', 'URGENTE')
      .attach('files', PNG, { filename: 'foto.png', contentType: 'image/png' })
      .attach('files', Buffer.from('audio-falso'), { filename: 'audio.webm', contentType: 'audio/webm;codecs=opus' })
      .expect(201);
    ticketId = r.body.id;
    expect(r.body.number).toBeGreaterThan(0);
    const t = (await api().get(`/api/tickets/${ticketId}`).set(auth('proj')).expect(200)).body;
    expect(t.thicknessMm).toBe('18.5');
    expect(t.attachments.map((a: any) => [a.kind, a.mimeType])).toEqual([['FOTO', 'image/png'], ['AUDIO', 'audio/webm']]);
    const img = await api().get(`/api/tickets/${ticketId}/attachments/${t.attachments[0].id}`).set(auth('proj')).expect(200);
    expect(Buffer.compare(img.body, PNG)).toBe(0);
    expect((await api().get('/api/tickets/summary').set(auth('proj')).expect(200)).body).toEqual({ assignedOpen: 1, assignedNew: 1 });
    expect((await api().get('/api/tickets?who=para-mim&status=ativos').set(auth('proj')).expect(200)).body).toHaveLength(1);
  });

  it('só o projetista muda o status; quem pediu pode cancelar enquanto aberto', async () => {
    await api().patch(`/api/tickets/${ticketId}`).set(auth('alm')).send({ status: 'CONCLUIDO' }).expect(403);
    await api().patch(`/api/tickets/${ticketId}`).set(auth('proj')).send({ status: 'EM_ANDAMENTO' }).expect(200);
    await api().patch(`/api/tickets/${ticketId}`).set(auth('op')).send({ status: 'CANCELADO' }).expect(403);
    await api().post(`/api/tickets/${ticketId}/comments`).set(auth('op')).send({ text: 'Pode ser 2 unidades?' }).expect(201);
    await api().patch(`/api/tickets/${ticketId}`).set(auth('proj')).send({ status: 'CONCLUIDO', comment: 'Arquivo na pasta da CNC.' }).expect(200);
    const t = (await api().get(`/api/tickets/${ticketId}`).set(auth('op')).expect(200)).body;
    expect(t.status).toBe('CONCLUIDO');
    expect(t.startedAt).toBeTruthy();
    expect(t.finishedAt).toBeTruthy();
    expect(t.comments.map((c: any) => c.type)).toEqual(['status', 'comentario', 'status']);
    expect((await api().get('/api/tickets/summary').set(auth('proj')).expect(200)).body.assignedOpen).toBe(0);
  });

  it('não deixa outro usuário apagar anexo alheio', async () => {
    const t = (await api().get(`/api/tickets/${ticketId}`).set(auth('op')).expect(200)).body;
    await api().delete(`/api/tickets/${ticketId}/attachments/${t.attachments[0].id}`).set(auth('alm')).expect(403);
    await api().delete(`/api/tickets/${ticketId}/attachments/${t.attachments[0].id}`).set(auth('op')).expect(200);
  });
});
