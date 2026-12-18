/**
 * Agenda de entregas e montagens: agendar pelo cartão, conflito de equipe, montador conclui, cartão anda sozinho.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { PARACATU } from './company';
import { newCard } from './new-card';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_agenda_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

describe('Agenda (banco real)', () => {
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
    for (const [k, name, role] of [['adm', 'Michael', 'ADMIN'], ['vend', 'Rafael', 'VENDEDOR'], ['mont', 'Rian', 'OPERADOR_CNC'], ['proj', 'Samara', 'PROJETISTA']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name, role, passwordHash: hash, companyAccess: { create: { companyId: PARACATU } } } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'vend', 'mont', 'proj']) {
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

  it('agenda pelo cartão, conflito, montador conclui e o cartão vai para a coluna certa', async () => {
    await api().post('/api/board/team/varios').set(as('adm')).send({ text: 'Rafael: vendedor\nRian: montador\nPaulo: montador\nSamara: projetista' }).expect(201);
    await api().post('/api/board/team/ligar-logins').set(as('adm')).send({}).expect(201);
    const team = (await api().get('/api/board/team').set(as('adm')).expect(200)).body as any[];
    const id = (n: string) => team.find((t) => t.name === n).id;
    const emb = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Embalagem', autoStages: ['EMBALAGEM'] }).expect(201)).body;
    const ent = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Montagem', autoStages: ['ENTREGUE'] }).expect(201)).body;
    const fim = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Concluído', done: true, autoStages: ['MONTADO'] }).expect(201)).body;

    // Cliente do CRM com endereço; cartão ligado a ele.
    const cli = (await api().post('/api/crm/clientes').set(as('vend')).send({ name: 'Carla Souza', phone: '38998761111', city: 'Paracatu', address: 'Rua A, 10' }).expect(201)).body;
    const card = (await newCard(app.getHttpServer(), as('vend'), prisma, { columnId: emb.id, title: 'Cozinha Carla', clientName: 'Carla Souza', sellerId: id('Rafael') }).expect(201)).body;
    await prisma.boardCard.update({ where: { id: card.id }, data: { clientId: cli.id } });

    // Aparece em "para agendar".
    const para = (await api().get('/api/agenda/para-agendar').set(as('vend')).expect(200)).body;
    expect(para.rows.map((r: any) => r.id)).toEqual([card.id]);

    // Projetista só vê; não agenda.
    await api().post('/api/agenda').set(as('proj')).send({ kind: 'ENTREGA', date: '2026-12-14', cardId: card.id }).expect(403);
    await api().post('/api/agenda').set(as('vend')).send({ kind: 'MONTAGEM', cardId: card.id }).expect(400);
    const e1 = (await api().post('/api/agenda').set(as('vend')).send({ kind: 'ENTREGA', date: '2026-12-14', time: '8h', cardId: card.id, memberIds: [id('Paulo')] }).expect(201)).body;
    expect(e1).toMatchObject({ title: 'Cozinha Carla', clientName: 'Carla Souza', phone: '5538998761111', address: 'Rua A, 10', city: 'Paracatu', time: '08:00', status: 'AGENDADO' });
    const m1 = (await api().post('/api/agenda').set(as('vend'))
      .send({ kind: 'MONTAGEM', date: '2026-12-15', endDate: '2026-12-16', cardId: card.id, memberIds: [id('Rian'), id('Paulo')] }).expect(201)).body;
    expect(m1.members.map((m: any) => m.name).sort()).toEqual(['Paulo', 'Rian']);
    // Com montagem marcada, sai do "para agendar".
    expect((await api().get('/api/agenda/para-agendar').set(as('vend')).expect(200)).body.rows).toHaveLength(0);

    // Paulo marcado em outro lugar no dia 16: conflito nos dois.
    const outro = (await api().post('/api/agenda').set(as('adm')).send({ kind: 'ASSISTENCIA', date: '2026-12-16', title: 'Trocar dobradiça - Sr. João', memberIds: [id('Paulo')] }).expect(201)).body;
    expect(outro.conflicts.map((c: any) => [c.number, c.member])).toEqual([[m1.number, 'Paulo']]);
    const semana = (await api().get('/api/agenda?de=2026-12-14&ate=2026-12-20').set(as('mont')).expect(200)).body as any[];
    expect(semana.map((e) => e.kind)).toEqual(['ENTREGA', 'MONTAGEM', 'ASSISTENCIA']);
    expect(semana[1].conflicts).toHaveLength(1);
    // Montagem de dois dias aparece também quando a semana começa no meio dela.
    expect((await api().get('/api/agenda?de=2026-12-16&ate=2026-12-16&pessoa=' + id('Rian')).set(as('mont')).expect(200)).body.map((e: any) => e.id)).toEqual([m1.id]);
    // Remarcar a assistência resolve o conflito e fica no histórico.
    const moved = (await api().patch(`/api/agenda/${outro.id}`).set(as('adm')).send({ date: '2026-12-18' }).expect(200)).body;
    expect(moved.conflicts).toHaveLength(0);

    // Minha agenda do montador (login ligado ao Rian).
    const mine = (await api().get('/api/agenda/minha').set(as('mont')).expect(200)).body;
    expect(mine.rows.map((r: any) => r.id)).toEqual([m1.id]);
    // Montador não conclui o que não é dele, nem cancela.
    await api().post(`/api/agenda/${e1.id}/situacao`).set(as('mont')).send({ status: 'CONCLUIDO' }).expect(403);
    await api().post(`/api/agenda/${m1.id}/situacao`).set(as('mont')).send({ status: 'CANCELADO' }).expect(403);
    await api().patch(`/api/agenda/${m1.id}`).set(as('mont')).send({ date: '2026-12-20' }).expect(403);

    // Entrega feita: cartão vai para "Montagem".
    await api().post(`/api/agenda/${e1.id}/situacao`).set(as('vend')).send({ status: 'CONCLUIDO' }).expect(201);
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: card.id } })).columnId).toBe(ent.id);
    // Montagem com pendência: pede o que ficou, e o cartão não fecha.
    await api().post(`/api/agenda/${m1.id}/situacao`).set(as('mont')).send({ status: 'EM_ANDAMENTO' }).expect(201);
    await api().post(`/api/agenda/${m1.id}/situacao`).set(as('mont')).send({ status: 'PENDENCIA' }).expect(400);
    const pend = (await api().post(`/api/agenda/${m1.id}/situacao`).set(as('mont')).send({ status: 'PENDENCIA', note: 'Falta 1 porta do aéreo (avariada)' }).expect(201)).body;
    expect(pend).toMatchObject({ status: 'PENDENCIA', doneNote: 'Falta 1 porta do aéreo (avariada)' });
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: card.id } })).columnId).toBe(ent.id);
    // Volta para levar a porta: assistência concluída não fecha o cartão; a montagem reaberta e concluída fecha.
    await api().post(`/api/agenda/${m1.id}/situacao`).set(as('mont')).send({ status: 'AGENDADO' }).expect(403);
    await api().post(`/api/agenda/${m1.id}/situacao`).set(as('vend')).send({ status: 'AGENDADO' }).expect(201);
    await api().post(`/api/agenda/${m1.id}/situacao`).set(as('mont')).send({ status: 'CONCLUIDO', note: 'Porta instalada' }).expect(201);
    const done = await prisma.boardCard.findUniqueOrThrow({ where: { id: card.id } });
    expect(done.columnId).toBe(fim.id);
    expect(done.completedAt).not.toBeNull();
    // Não apaga concluído.
    await api().delete(`/api/agenda/${m1.id}`).set(as('vend')).expect(400);

    // Histórico do cartão, do cliente e avisos.
    const hist = (await prisma.boardComment.findMany({ where: { cardId: card.id }, orderBy: { createdAt: 'asc' } })).map((c) => c.text);
    expect(hist).toEqual(expect.arrayContaining([
      'Entrega agendada para seg 14/12 08:00 (Paulo).',
      expect.stringMatching(/^Montagem agendada para ter 15\/12 a qua 16\/12 \((Rian, Paulo|Paulo, Rian)\)\.$/),
      'Montagem concluída com pendência: Falta 1 porta do aéreo (avariada)',
      'Montagem concluída. Porta instalada',
    ]));
    const inter = await prisma.clientInteraction.findMany({ where: { clientId: cli.id } });
    expect(inter.length).toBeGreaterThanOrEqual(4);
    expect((await api().get(`/api/agenda/cartao/${card.id}`).set(as('vend')).expect(200)).body).toHaveLength(2);
    // Contador de hoje não quebra sem compromisso.
    expect((await api().get('/api/agenda/minha/hoje').set(as('mont')).expect(200)).body).toEqual({ count: 0 });
  });
});
