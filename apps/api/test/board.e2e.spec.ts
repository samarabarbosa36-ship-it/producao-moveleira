/**
 * Quadro de projetos: escolha de vendedor/projetista, avisos (sino) e WhatsApp para quem acompanha o cartão,
 * valor escondido de quem não é chefe/vendedor, pessoas repetidas juntadas.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_quadro_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

describe('Quadro de projetos (banco real)', () => {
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
      await prisma.user.create({ data: { email: `${k}@teste`, name, role, passwordHash: hash } });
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
  const as = (k: string) => ({ Authorization: `Bearer ${tok[k]}` });

  it('equipe, cartão, avisos e valores', async () => {
    // Pessoa que veio do Trello com sobrenome, antes da lista: a lista não duplica, completa.
    await prisma.teamMember.create({ data: { name: 'Fernando Oliveira', trelloId: 't1' } });
    const bulk = await api().post('/api/board/team/varios').set(as('adm'))
      .send({ text: 'Rafael: vendedor\nSamara: projetista\nFernando: gerente de produção\nMichael: chefe, vendedor' }).expect(201);
    expect(bulk.body).toMatchObject({ created: 3, updated: 1, linked: 3 });
    const team = (await api().get('/api/board/team').set(as('adm')).expect(200)).body as any[];
    const id = (n: string) => team.find((t) => t.name === n)!.id;
    expect(team.find((t) => t.name === 'Fernando Oliveira').functions).toEqual(['GERENTE_PRODUCAO']);
    await api().patch(`/api/board/team/${id('Rafael')}`).set(as('adm')).send({ phone: '(38) 99876-5432' }).expect(200);

    const c1 = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Projeto de venda' }).expect(201)).body;
    const c2 = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Executivo', ownerIds: [id('Samara')] }).expect(201)).body;

    // Cartão com vendedor: o vendedor recebe aviso de que o cartão é dele.
    const card = (await api().post('/api/board/cards').set(as('adm'))
      .send({ columnId: c1.id, title: 'Cozinha Carla', sellerId: id('Rafael'), saleValue: '48.500,00' }).expect(201)).body;
    expect(card.notify.map((p: any) => p.name)).toEqual(['Rafael']);
    expect(card.saleValue).toBe(48500);
    expect(card.checklists).toHaveLength(2);

    // Projetista não vê valor; vendedor vê.
    expect((await api().get(`/api/board/cards/${card.id}`).set(as('proj')).expect(200)).body.saleValue).toBeNull();
    expect((await api().get(`/api/board/cards/${card.id}`).set(as('vend')).expect(200)).body.saleValue).toBe(48500);
    // Projetista mexe no cartão mas não altera o valor.
    await api().patch(`/api/board/cards/${card.id}`).set(as('proj')).send({ saleValue: '1,00', handles: 'Perfil Gola' }).expect(200);
    expect((await api().get(`/api/board/cards/${card.id}`).set(as('adm')).expect(200)).body).toMatchObject({ saleValue: 48500, handles: 'Perfil Gola' });

    // Mover: vendedor e responsável da nova etapa são avisados; o WhatsApp do vendedor vem para o botão.
    const mv = (await api().post(`/api/board/cards/${card.id}/move`).set(as('adm')).send({ columnId: c2.id }).expect(201)).body;
    expect(mv.notify).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Rafael', phone: '5538998765432', role: 'vendedor' }),
      expect.objectContaining({ name: 'Samara', role: 'responsável pela etapa' }),
    ]));
    // Quem fez a ação não recebe aviso de si mesmo.
    await api().post(`/api/board/cards/${card.id}/comments`).set(as('vend')).send({ text: 'Cliente quer puxador preto' }).expect(201);
    const av = (await api().get('/api/board/avisos').set(as('vend')).expect(200)).body;
    expect(av.unread).toBe(2);
    expect(av.items.map((n: any) => n.kind).sort()).toEqual(['atribuido', 'movido']);
    expect((await api().get('/api/board/avisos/contagem').set(as('adm')).expect(200)).body.unread).toBe(0);
    await api().post('/api/board/avisos/lidos').set(as('vend')).send({ cardId: card.id }).expect(201);
    expect((await api().get('/api/board/avisos/contagem').set(as('vend')).expect(200)).body.unread).toBe(0);

    // Juntar pessoa repetida: os cartões passam para quem fica.
    const dup = (await api().post('/api/board/team').set(as('adm')).send({ name: 'Rafa' }).expect(201)).body;
    await api().patch(`/api/board/cards/${card.id}`).set(as('adm')).send({ memberIds: [dup.id] }).expect(200);
    await api().post(`/api/board/team/${dup.id}/juntar`).set(as('adm')).send({ intoId: id('Samara') }).expect(201);
    expect((await api().get(`/api/board/cards/${card.id}`).set(as('adm')).expect(200)).body.memberIds).toEqual([id('Samara')]);

    // Vendedor não configura a equipe.
    await api().post('/api/board/team').set(as('vend')).send({ name: 'X' }).expect(403);
  });
});
