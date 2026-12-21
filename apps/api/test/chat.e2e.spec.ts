/**
 * Conversa com o cliente no CRM (estilo WhatsApp, sem serviço pago).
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
const DB_NAME = `producao_e2e_chat_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

describe('Conversa com o cliente (banco real)', () => {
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
    for (const [k, name, role] of [['adm', 'Michael', 'ADMIN'], ['vend', 'Rafael', 'VENDEDOR'], ['proj', 'Samara', 'PROJETISTA']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name, role, passwordHash: hash, companyAccess: { create: { companyId: PARACATU } } } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'vend', 'proj']) {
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

  it('registra mensagens enviadas e recebidas, lista conversas e guarda no histórico', async () => {
    const c = (await api().post('/api/crm/clientes').set(as('vend')).send({ name: 'Joana Lima', phone: '38998760000' }).expect(201)).body;
    expect((await api().get('/api/crm/conversas').set(as('vend')).expect(200)).body).toEqual([]);

    const out = (await api().post(`/api/crm/conversas/${c.id}`).set(as('vend')).send({ direction: 'OUT', text: 'Oi Joana, tudo bem?', via: 'WHATSAPP_LINK' }).expect(201)).body;
    expect(out).toMatchObject({ direction: 'OUT', via: 'WHATSAPP_LINK', authorName: 'Rafael' });
    await api().post(`/api/crm/conversas/${c.id}`).set(as('vend')).send({ direction: 'IN', text: 'Tudo ótimo! Quando fica pronto?' }).expect(201);
    await api().post(`/api/crm/conversas/${c.id}`).set(as('vend')).send({ direction: 'X', text: 'a' }).expect(400);
    await api().post(`/api/crm/conversas/${c.id}`).set(as('vend')).send({ direction: 'IN', text: '   ' }).expect(400);

    const msgs = (await api().get(`/api/crm/conversas/${c.id}`).set(as("vend")).expect(200)).body.messages as any[];
    expect(msgs.map((m) => m.direction)).toEqual(['OUT', 'IN']);
    expect(msgs[1].via).toBe('MANUAL');

    const list = (await api().get('/api/crm/conversas').set(as('vend')).expect(200)).body as any[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ client: { id: c.id, name: 'Joana Lima' }, last: { direction: 'IN' } });
    expect((await api().get('/api/crm/conversas?q=nada').set(as('vend')).expect(200)).body).toEqual([]);

    // Mensagem enviada entra no histórico de contatos do cliente.
    const ints = await prisma.clientInteraction.findMany({ where: { clientId: c.id } });
    expect(ints.some((i) => i.type === 'WHATSAPP' && i.text.includes('Oi Joana'))).toBe(true);

    // Só quem registrou (ou o administrador) apaga.
    const admMsg = (await api().post(`/api/crm/conversas/${c.id}`).set(as('adm')).send({ direction: 'OUT', text: 'Aqui é o Michael' }).expect(201)).body;
    await api().delete(`/api/crm/conversas/${c.id}/${admMsg.id}`).set(as('vend')).expect(400);
    await api().delete(`/api/crm/conversas/${c.id}/${out.id}`).set(as('vend')).expect(200);
    expect((await api().get(`/api/crm/conversas/${c.id}`).set(as("vend")).expect(200)).body.messages).toHaveLength(2);

    // Outra empresa não enxerga o cliente.
    await api().get(`/api/crm/conversas/${c.id}`).set({ ...as('adm'), 'x-empresa': '00000000-0000-4000-8000-0000000000ff' }).expect((r) => expect([400, 403, 404]).toContain(r.status));
  });

  it('respostas rápidas com modelo padrão e edição', async () => {
    const def = (await api().get('/api/crm/conversas/respostas-rapidas').set(as('vend')).expect(200)).body as any[];
    expect(def.length).toBeGreaterThan(0);
    expect(def[0]).toHaveProperty('t');
    await api().put('/api/crm/conversas/respostas-rapidas').set(as('adm')).send({ list: [{ t: 'Bom dia', b: 'Bom dia, {NOME}!' }] }).expect(200);
    expect((await api().get('/api/crm/conversas/respostas-rapidas').set(as('vend')).expect(200)).body).toEqual([{ t: 'Bom dia', b: 'Bom dia, {NOME}!' }]);
    await api().put('/api/crm/conversas/respostas-rapidas').set(as('adm')).send({ list: 'x' }).expect(400);
  });
});
