/**
 * Pós-venda e assistência: chamado pelo cartão, fotos, visita na agenda, peça para a fábrica, pós-venda a fazer.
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
const DB_NAME = `producao_e2e_assist_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

describe('Assistência (banco real)', () => {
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

  it('chamado pelo cartão, foto, visita na agenda, peça de reposição e pós-venda', async () => {
    await api().post('/api/board/team/varios').set(as('adm')).send({ text: 'Rafael: vendedor\nRian: montador' }).expect(201);
    await api().post('/api/board/team/ligar-logins').set(as('adm')).send({}).expect(201);
    const team = (await api().get('/api/board/team').set(as('adm')).expect(200)).body as any[];
    const id = (n: string) => team.find((t) => t.name === n).id;
    const col = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Concluído', done: true }).expect(201)).body;
    const cli = (await api().post('/api/crm/clientes').set(as('vend')).send({ name: 'Carla Souza', phone: '38998761111', city: 'Paracatu', address: 'Rua A, 10' }).expect(201)).body;
    const card = (await newCard(app.getHttpServer(), as('vend'), prisma, { columnId: col.id, title: 'Cozinha Carla', dinaboxCode: 'P100' }).expect(201)).body;
    await prisma.boardCard.update({ where: { id: card.id }, data: { clientId: cli.id, completedAt: new Date(Date.now() - 40 * 86400000) } });

    // Projeto com uma peça (para pedir reposição).
    const proj = await prisma.project.create({ data: { code: 'P100', name: 'Cozinha Carla' } });
    const file = await prisma.importFile.create({ data: { fileName: 'l.csv', sizeBytes: 1, sha256: 'x', content: new Uint8Array([1]) } });
    const imp = await prisma.import.create({ data: { fileId: file.id, delimiter: ';', encoding: 'utf-8', headers: ['a'], mapping: {}, createdById: (await prisma.user.findFirstOrThrow({ where: { email: 'adm@teste' } })).id, status: 'CONFIRMED' } });
    const lot = await prisma.lot.create({ data: { code: '77', projectId: proj.id, importId: imp.id, status: 'FINALIZADO' } });
    const row = await prisma.importRow.create({ data: { importId: imp.id, rowNumber: 2, original: { a: '1' } } });
    const piece = await prisma.piece.create({ data: { lotId: lot.id, importRowId: row.id, externalId: '500123', name: 'Porta aéreo', lengthMm: 700, widthMm: 400, thicknessMm: 18, quantity: 1, materialRaw: 'MDF Branco', moduleCode: 'M3' } });

    // Pós-venda a fazer: cartão concluído há 40 dias, sem visita.
    const todo = (await api().get('/api/assistencia/pos-venda').set(as('vend')).expect(200)).body;
    expect(todo.map((c: any) => [c.number, c.days])).toEqual([[card.number, 40]]);

    // Projetista só vê; vendedor abre.
    await api().post('/api/assistencia').set(as('proj')).send({ type: 'AJUSTE', cardId: card.id, title: 'x' }).expect(403);
    await api().post('/api/assistencia').set(as('vend')).send({ type: 'AJUSTE', cardId: card.id }).expect(400);
    const sc = (await api().post('/api/assistencia').set(as('vend'))
      .send({ type: 'PECA_DANIFICADA', cardId: card.id, title: 'Porta do aéreo riscada', description: 'Cliente mandou foto', warranty: true, source: 'WhatsApp', responsibleId: id('Rian') }).expect(201)).body;
    expect(sc).toMatchObject({ status: 'ABERTO', clientName: 'Carla Souza', phone: '5538998761111', address: 'Rua A, 10', clientId: cli.id, projectId: proj.id, warranty: true, responsible: { name: 'Rian' } });
    expect(sc.assembledAt).not.toBeNull();
    expect((await api().get('/api/assistencia/contagem').set(as('proj')).expect(200)).body).toEqual({ open: 1 });

    // Montador (só vê) manda foto e comenta.
    const withFile = (await api().post(`/api/assistencia/${sc.id}/arquivos`).set(as('mont')).attach('files', Buffer.from([0xff, 0xd8, 0xff]), { filename: 'porta.jpg', contentType: 'image/jpeg' }).expect(201)).body;
    expect(withFile.files.map((f: any) => [f.fileName, f.kind])).toEqual([['porta.jpg', 'FOTO']]);
    const f = await api().get(`/api/assistencia/${sc.id}/arquivos/${withFile.files[0].id}`).set(as('mont')).expect(200);
    expect(f.headers['content-type']).toBe('image/jpeg');
    await api().post(`/api/assistencia/${sc.id}/comentarios`).set(as('mont')).send({ text: 'Risco na lateral' }).expect(201);
    await api().post(`/api/assistencia/${sc.id}/situacao`).set(as('mont')).send({ status: 'RESOLVIDO', note: 'x' }).expect(403);

    // Peça para a fábrica: vira avaria aberta; chamado aguardando peça.
    const ps = (await api().get(`/api/assistencia/${sc.id}/pecas?q=porta`).set(as('vend')).expect(200)).body;
    expect(ps.map((p: any) => p.externalId)).toEqual(['500123']);
    const asked = (await api().post(`/api/assistencia/${sc.id}/pecas`).set(as('vend')).send({ pieceId: piece.id, reason: 'Riscada' }).expect(201)).body;
    expect(asked.status).toBe('AGUARDANDO_PECA');
    expect(asked.damages).toHaveLength(1);
    expect((await prisma.damage.findFirstOrThrow({ where: { pieceId: piece.id } }))).toMatchObject({ status: 'ABERTA', reason: `Assistência #${sc.number}: Riscada`, serviceCaseId: sc.id });
    await api().post(`/api/assistencia/${sc.id}/pecas`).set(as('vend')).send({ pieceId: piece.id }).expect(400);

    // Visita na agenda herda cliente/endereço do chamado; concluir resolve o chamado.
    const ev = (await api().post('/api/agenda').set(as('vend')).send({ kind: 'ASSISTENCIA', date: '2026-12-20', serviceCaseId: sc.id, memberIds: [id('Rian')] }).expect(201)).body;
    expect(ev).toMatchObject({ title: `Assistência #${sc.number}: Porta do aéreo riscada`, cardId: card.id, address: 'Rua A, 10', serviceCase: { id: sc.id } });
    expect((await prisma.serviceCase.findUniqueOrThrow({ where: { id: sc.id } })).status).toBe('AGUARDANDO_PECA'); // continua esperando a peça
    await api().post(`/api/agenda/${ev.id}/situacao`).set(as('mont')).send({ status: 'CONCLUIDO', note: 'Porta trocada' }).expect(201);
    const done = (await api().get(`/api/assistencia/${sc.id}`).set(as('vend')).expect(200)).body;
    expect(done).toMatchObject({ status: 'RESOLVIDO', resolution: 'Porta trocada' });
    expect(done.notes.map((n: any) => n.text)).toEqual(expect.arrayContaining(['Risco na lateral', 'Resolvido na visita de dom 20/12: Porta trocada']));
    expect((await prisma.boardComment.findMany({ where: { cardId: card.id } })).map((c) => c.text)).toEqual(expect.arrayContaining([
      `Assistência #${sc.number} aberta (peça danificada): Porta do aéreo riscada`,
      `Assistência #${sc.number} resolvida na visita: Porta trocada`,
    ]));

    // Visita pós-venda tira o cartão da lista.
    const pv = (await api().post('/api/assistencia').set(as('vend')).send({ type: 'POS_VENDA', cardId: card.id }).expect(201)).body;
    expect(pv.title).toBe('Visita pós-venda - Carla Souza');
    expect((await api().get('/api/assistencia/pos-venda').set(as('vend')).expect(200)).body).toHaveLength(0);
    // Resolver exige o que foi feito.
    await api().post(`/api/assistencia/${pv.id}/situacao`).set(as('vend')).send({ status: 'RESOLVIDO' }).expect(400);
    await api().post(`/api/assistencia/${pv.id}/situacao`).set(as('vend')).send({ status: 'RESOLVIDO', note: 'Cliente satisfeito' }).expect(201);
    const l = (await api().get('/api/assistencia?status=todos&q=carla').set(as('vend')).expect(200)).body;
    expect(l.rows).toHaveLength(2);
    expect(l.counts).toEqual({ RESOLVIDO: 2 });
    expect((await api().get(`/api/assistencia/cliente/${cli.id}`).set(as('vend')).expect(200)).body).toHaveLength(2);
  });
});
