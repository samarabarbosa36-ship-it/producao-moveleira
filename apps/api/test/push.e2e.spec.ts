/**
 * Notificações no celular (Web Push): cadastro do aparelho, avisos do quadro, chamados e aparelho desinstalado.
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
const DB_NAME = `producao_e2e_push_${process.pid}_${Date.now()}`;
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

describe('Notificações no celular (banco real)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let adminDb: PrismaClient;
  const tok: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const sent: { endpoint: string; payload: any }[] = [];
  let gone = new Set<string>();

  beforeAll(async () => {
    adminDb = new PrismaClient({ datasources: { db: { url: dbUrl('postgres') } } });
    await adminDb.$executeRawUnsafe(`CREATE DATABASE "${DB_NAME}"`);
    execSync('npx prisma migrate deploy', { cwd: join(__dirname, '..'), env: { ...process.env, DATABASE_URL: TEST_DB }, stdio: 'ignore' });
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB } } });
    const hash = await bcrypt.hash('senha-forte-1', 4);
    for (const [k, role, name] of [['proj', 'PROJETISTA', 'Samara'], ['vend', 'VENDEDOR', 'Rafael']] as const) {
      const u = await prisma.user.create({ data: { email: `${k}@teste`, name, role, passwordHash: hash } });
      ids[k] = u.id;
    }
    const { AppModule } = await import('../src/app.module');
    const { PushService } = await import('../src/common/push.service');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    // Não sai para a internet: guarda o que seria enviado.
    app.get(PushService).sender = async (sub: any, payload: string) => {
      if (gone.has(sub.endpoint)) throw Object.assign(new Error('Gone'), { statusCode: 410 });
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    };
    for (const k of ['proj', 'vend']) {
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
  const flush = () => new Promise((r) => setTimeout(r, 300));
  const sub = (n: string) => ({ endpoint: `https://push.exemplo.com/${n}`, keys: { p256dh: 'BChave' + n, auth: 'aut' + n }, device: 'Chrome no Android' });

  it('cria a chave sozinha e cadastra o aparelho (o mesmo aparelho troca de dono ao trocar de login)', async () => {
    const k1 = (await api().get('/api/push/chave').set(auth('proj')).expect(200)).body;
    expect(k1.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    expect(k1.devices).toBe(0);
    const k2 = (await api().get('/api/push/chave').set(auth('vend')).expect(200)).body;
    expect(k2.publicKey).toBe(k1.publicKey);
    await api().post('/api/push/assinar').set(auth('proj')).send({ endpoint: 'http://inseguro', keys: { p256dh: 'a', auth: 'b' } }).expect(400);
    await api().post('/api/push/assinar').set(auth('proj')).send(sub('cel-samara')).expect(200);
    await api().post('/api/push/assinar').set(auth('vend')).send(sub('pc-compartilhado')).expect(200);
    await api().post('/api/push/assinar').set(auth('proj')).send(sub('pc-compartilhado')).expect(200);
    expect((await api().get('/api/push/chave').set(auth('proj')).expect(200)).body.devices).toBe(2);
    expect((await api().get('/api/push/chave').set(auth('vend')).expect(200)).body.devices).toBe(0);
    await api().post('/api/push/assinar').set(auth('vend')).send(sub('cel-rafael')).expect(200);
  });

  it('notificação de teste chega só nos aparelhos de quem pediu', async () => {
    sent.length = 0;
    const r = await api().post('/api/push/teste').set(auth('vend')).expect(200);
    expect(r.body.sent).toBe(1);
    expect(sent.map((s) => s.endpoint)).toEqual(['https://push.exemplo.com/cel-rafael']);
    expect(sent[0].payload.body).toContain('Rafael');
  });

  it('aviso do quadro vira notificação para quem acompanha o cartão (menos quem fez)', async () => {
    const samara = await prisma.teamMember.create({ data: { name: 'Samara', userId: ids.proj } });
    const rafael = await prisma.teamMember.create({ data: { name: 'Rafael', userId: ids.vend } });
    const col = await prisma.boardColumn.create({ data: { name: 'Projeto de venda', position: 1 } });
    const card = await prisma.boardCard.create({ data: { columnId: col.id, position: 1, title: 'Cozinha Ana', sellerId: rafael.id, designerId: samara.id } });
    const { BoardEventsService } = await import('../src/board/board-events.service');
    sent.length = 0;
    await app.get(BoardEventsService).notify(card.id, 'comentario', 'Rafael comentou em "Cozinha Ana": cliente aprovou', { id: ids.vend, name: 'Rafael' });
    await flush();
    expect(sent.map((s) => s.endpoint).sort()).toEqual(['https://push.exemplo.com/cel-samara', 'https://push.exemplo.com/pc-compartilhado']);
    expect(sent[0].payload).toMatchObject({ title: '💬 Novo comentário', url: `/quadro?cartao=${card.id}`, tag: `cartao-${card.id}` });
  });

  it('chamado novo avisa o projetista; aparelho desinstalado (410) sai da lista', async () => {
    gone = new Set(['https://push.exemplo.com/pc-compartilhado']);
    sent.length = 0;
    const t = (await api().post('/api/tickets').set(auth('vend'))
      .field('clientName', 'Ana').field('projectName', 'Cozinha').field('material', 'MDF').field('thicknessMm', '15').field('assigneeId', ids.proj).expect(201)).body;
    await flush();
    expect(sent.map((s) => s.endpoint)).toEqual(['https://push.exemplo.com/cel-samara']);
    expect(sent[0].payload.title).toContain(`nº ${t.number}`);
    expect(sent[0].payload.url).toBe(`/chamados/${t.id}`);
    expect(await prisma.pushSubscription.count({ where: { endpoint: 'https://push.exemplo.com/pc-compartilhado' } })).toBe(0);

    // Projetista responde: quem pediu recebe.
    sent.length = 0;
    await api().post(`/api/tickets/${t.id}/comments`).set(auth('proj')).send({ text: 'Faço hoje à tarde' }).expect(201);
    await flush();
    expect(sent.map((s) => s.endpoint)).toEqual(['https://push.exemplo.com/cel-rafael']);
    expect(sent[0].payload.body).toBe('Samara: Faço hoje à tarde');
  });

  it('desativar no aparelho para de mandar', async () => {
    await api().delete('/api/push/assinar').set(auth('vend')).send({ endpoint: 'https://push.exemplo.com/cel-rafael' }).expect(200);
    sent.length = 0;
    expect((await api().post('/api/push/teste').set(auth('vend')).expect(200)).body.sent).toBe(0);
  });
});
