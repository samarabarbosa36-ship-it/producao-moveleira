/**
 * Chamados para projetistas: campos obrigatórios, anexos (foto/áudio), permissões e status.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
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
const FILES = mkdtempSync(join(tmpdir(), 'arquivos-'));
process.env.FILES_DIR = FILES;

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
    rmSync(FILES, { recursive: true, force: true });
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

  it('vídeo grande vai para a pasta de arquivos, toca em pedaços e abre por link temporário', async () => {
    const video = Buffer.alloc(3 * 1024 * 1024, 7);
    video.write('inicio', 0);
    await api().post(`/api/tickets/${ticketId}/attachments`).set(auth('op'))
      .attach('files', video, { filename: 'obra cozinha.mp4', contentType: 'video/mp4' }).expect(201);
    const t = (await api().get(`/api/tickets/${ticketId}`).set(auth('op')).expect(200)).body;
    const a = t.attachments.find((x: any) => x.fileName === 'obra cozinha.mp4');
    expect(a.sizeBytes).toBe(video.length);
    const row = await prisma.ticketAttachment.findUnique({ where: { id: a.id } });
    expect(row!.content).toBeNull();
    expect(row!.storagePath).toMatch(/^\d{4}\/\d{2}\/[\w-]+\.mp4$/);
    expect(existsSync(join(FILES, row!.storagePath!))).toBe(true);
    expect(readdirSync(join(FILES, 'tmp'))).toEqual([]);

    const url = `/api/tickets/${ticketId}/attachments/${a.id}`;
    const part = await api().get(url).set(auth('op')).set('Range', 'bytes=0-5').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(206);
    expect(part.headers['content-type']).toBe('video/mp4');
    expect(part.headers['content-disposition']).toContain('inline');
    expect(part.body.toString()).toBe('inicio');

    // Link temporário: só GET, só aquele endereço, não serve como login.
    const link = (await api().post('/api/auth/link-arquivo').set(auth('op')).send({ path: url }).expect(200)).body.url as string;
    expect(link.startsWith(`${url}?ft=`)).toBe(true);
    await api().head(link).expect(200);
    const ft = decodeURIComponent(link.split('ft=')[1]);
    await api().get(`/api/tickets/${ticketId}?ft=${encodeURIComponent(ft)}`).expect(401);
    await api().get(`/api/tickets/${ticketId}`).set('Authorization', `Bearer ${ft}`).expect(401);
    await api().post('/api/auth/link-arquivo').send({ path: url }).expect(401);
    await api().post('/api/auth/link-arquivo').set(auth('op')).send({ path: '/outra/coisa' }).expect(400);
    const dl = await api().get(`${link}&baixar=1`).expect(200);
    expect(dl.headers['content-disposition']).toContain('attachment');

    await api().delete(url).set(auth('op')).expect(200);
    expect(existsSync(join(FILES, row!.storagePath!))).toBe(false);
  });

  it('envio recusado não deixa arquivo perdido', async () => {
    await api().post('/api/tickets').set(auth('op')).field('clientName', 'X')
      .attach('files', PNG, { filename: 'foto.png', contentType: 'image/png' }).expect(400);
    await new Promise((r) => setTimeout(r, 200));
    expect(readdirSync(join(FILES, 'tmp'))).toEqual([]);
  });

  it('arquivo grande em pedaços (acesso pela internet): monta o arquivo e anexa normal', async () => {
    const video = Buffer.alloc(5 * 1024 * 1024 + 123, 3);
    video.write('pedacos', 0);
    const start = await api().post('/api/uploads').set(auth('op')).send({ name: 'medição sala.mp4', mime: 'video/mp4', size: video.length }).expect(200);
    const id = start.body.id;
    const half = 3 * 1024 * 1024;
    // Outro usuário não pode mandar pedaço no envio dos outros.
    await api().put(`/api/uploads/${id}?offset=0`).set(auth('alm')).set('Content-Type', 'application/octet-stream').send(video.subarray(0, 10)).expect(403);
    // Pedaço fora de ordem é recusado.
    await api().put(`/api/uploads/${id}?offset=${half}`).set(auth('op')).set('Content-Type', 'application/octet-stream').send(video.subarray(half)).expect(400);
    await api().put(`/api/uploads/${id}?offset=0`).set(auth('op')).set('Content-Type', 'application/octet-stream').send(video.subarray(0, half)).expect(200);
    // Repetir o mesmo pedaço (internet caiu) não estraga nada.
    await api().put(`/api/uploads/${id}?offset=0`).set(auth('op')).set('Content-Type', 'application/octet-stream').send(video.subarray(0, half)).expect(200);
    // Bilhete antes de terminar: recusa.
    await api().post(`/api/tickets/${ticketId}/attachments`).set(auth('op'))
      .attach('files', Buffer.from(JSON.stringify({ id })), { filename: '__pm_envio_em_pedacos__.json', contentType: 'application/json' }).expect(400);
    const fim = await api().put(`/api/uploads/${id}?offset=${half}`).set(auth('op')).set('Content-Type', 'application/octet-stream').send(video.subarray(half)).expect(200);
    expect(fim.body).toEqual({ received: video.length, size: video.length });
    // Bilhete de outro usuário: recusa.
    await api().post(`/api/tickets/${ticketId}/attachments`).set(auth('alm'))
      .attach('files', Buffer.from(JSON.stringify({ id })), { filename: '__pm_envio_em_pedacos__.json', contentType: 'application/json' }).expect(400);
    await api().post(`/api/tickets/${ticketId}/attachments`).set(auth('op'))
      .attach('files', Buffer.from(JSON.stringify({ id })), { filename: '__pm_envio_em_pedacos__.json', contentType: 'application/json' }).expect(201);
    const t = (await api().get(`/api/tickets/${ticketId}`).set(auth('op')).expect(200)).body;
    const a = t.attachments.find((x: any) => x.fileName === 'medição sala.mp4');
    expect(a).toBeTruthy();
    expect(a.sizeBytes).toBe(video.length);
    expect(a.mimeType).toBe('video/mp4');
    const row = await prisma.ticketAttachment.findUnique({ where: { id: a.id } });
    const saved = readFileSync(join(FILES, row!.storagePath!));
    expect(saved.equals(video)).toBe(true);
    expect(readdirSync(join(FILES, 'tmp'))).toEqual([]);
    // Bilhete usado uma vez não serve de novo.
    await api().post(`/api/tickets/${ticketId}/attachments`).set(auth('op'))
      .attach('files', Buffer.from(JSON.stringify({ id })), { filename: '__pm_envio_em_pedacos__.json', contentType: 'application/json' }).expect(400);
  });

  it('bloqueia o login depois de muitas senhas erradas', async () => {
    for (let i = 0; i < 8; i++) await api().post('/api/auth/login').send({ email: 'alm@teste', password: 'errada' }).expect(401);
    const r = await api().post('/api/auth/login').send({ email: 'alm@teste', password: 'senha-forte-1' }).expect(429);
    expect(r.body.message).toContain('15 minutos');
    // Outro e-mail continua entrando.
    await api().post('/api/auth/login').send({ email: 'op@teste', password: 'senha-forte-1' }).expect(200);
  });
});
