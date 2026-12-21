/**
 * Portal do cliente: link sem login, etapas/agenda/fotos, documento para assinar (nome, CPF, desenho, código do PDF)
 * e assistência aberta pelo cliente.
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
const DB_NAME = `producao_e2e_portal_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

describe('Portal do cliente (banco real)', () => {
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
    for (const [k, role] of [['adm', 'ADMIN'], ['proj', 'PROJETISTA'], ['ven', 'VENDEDOR']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash, companyAccess: { create: { companyId: PARACATU } } } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'proj', 'ven']) {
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

  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const PNG = 'data:image/png;base64,' + Buffer.alloc(800, 7).toString('base64');

  it('link, documento assinado, fotos e assistência', async () => {
    const col = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Produção' }).expect(201)).body;
    const card = await prisma.boardCard.create({ data: { columnId: col.id, position: 1, title: 'Cozinha Carla', clientName: 'Carla Souza', phone: '38999991234', saleValue: 20000, soldAt: new Date() } });
    await api().get('/api/portal/p/abc').expect(404);
    let a = (await api().get(`/api/portal/cartao/${card.id}`).set(as('ven')).expect(200)).body;
    expect(a.token).toBeNull();
    a = (await api().post(`/api/portal/cartao/${card.id}/link`).set(as('ven')).expect(201)).body;
    const token = a.token as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);

    // Montagem concluída com foto: aparece; foto de compromisso não concluído não.
    const adm = await prisma.user.findFirstOrThrow({ where: { email: 'adm@teste' } });
    const ev = await prisma.scheduleEvent.create({ data: { kind: 'MONTAGEM', status: 'CONCLUIDO', date: new Date('2026-12-15'), title: 'Montagem', cardId: card.id, files: { create: { fileName: 'f.jpg', mimeType: 'image/jpeg', sizeBytes: 3, content: Buffer.from('abc'), createdById: adm.id } } }, include: { files: true } });
    await prisma.scheduleEvent.create({ data: { kind: 'ENTREGA', status: 'AGENDADO', date: new Date('2099-01-10'), time: '08:00', title: 'Entrega', cardId: card.id, files: { create: { fileName: 'g.jpg', mimeType: 'image/jpeg', sizeBytes: 3, content: Buffer.from('xyz'), createdById: adm.id } } } });
    await prisma.cardPayment.create({ data: { cardId: card.id, description: 'Entrada', amount: 5000, date: new Date('2026-12-01'), receivedAt: new Date() } });

    let p = (await api().get(`/api/portal/p/${token}`).expect(200)).body;
    expect(p.project).toMatchObject({ title: 'Cozinha Carla', clientName: 'Carla Souza' });
    expect(p.photos).toHaveLength(1);
    expect(p.schedule.map((s: any) => s.kind)).toEqual(['Montagem', 'Entrega']);
    expect(p.payments).toBeNull(); // pagamentos desligados por padrão
    expect(p.timeline.length).toBeGreaterThan(0);
    await api().get(`/api/portal/p/${token}/fotos/${ev.files[0].id}`).expect(200);
    // Mostrar pagamentos: só quem vê valores.
    await api().patch(`/api/portal/cartao/${card.id}/opcoes`).set(as('proj')).send({ pagamentos: true }).expect(403);
    await api().patch(`/api/portal/cartao/${card.id}/opcoes`).set(as('ven')).send({ pagamentos: true, fotos: false }).expect(200);
    p = (await api().get(`/api/portal/p/${token}`).expect(200)).body;
    expect(p.payments).toEqual([{ description: 'Entrada', amount: 5000, date: '2026-12-01', paid: true }]);
    expect(p.photos).toHaveLength(0);
    await api().get(`/api/portal/p/${token}/fotos/${ev.files[0].id}`).expect(404);

    // Documento para assinar: só PDF.
    await api().post(`/api/portal/cartao/${card.id}/documentos`).set(as('ven')).field('title', 'Contrato').field('kind', 'CONTRATO').attach('file', Buffer.from('oi'), 'x.pdf').expect(400);
    a = (await api().post(`/api/portal/cartao/${card.id}/documentos`).set(as('ven')).field('title', 'Contrato').field('kind', 'CONTRATO').attach('file', PDF, 'contrato.pdf').expect(201)).body;
    const doc = a.docs[0];
    p = (await api().get(`/api/portal/p/${token}`).expect(200)).body;
    expect(p.documents[0]).toMatchObject({ title: 'Contrato', needsSignature: true, signedAt: null });
    await api().get(`/api/portal/p/${token}/documentos/${doc.id}`).expect(200);
    const sign = (b: any) => api().post(`/api/portal/p/${token}/documentos/${doc.id}/assinar`).set('cf-connecting-ip', '200.1.2.3').send({ name: 'Carla Souza', doc: '529.982.247-25', signature: PNG, accept: true, sha256: doc.sha256, ...b });
    await sign({ accept: false }).expect(400);
    await sign({ doc: '111.111.111-11' }).expect(400);
    await sign({ name: 'Carla' }).expect(400);
    await sign({ sha256: 'x'.repeat(64) }).expect(400);
    await sign({ signature: 'data:image/png;base64,AAAA' }).expect(400);
    await sign({}).expect(201);
    await sign({}).expect(400); // já assinado
    a = (await api().get(`/api/portal/cartao/${card.id}`).set(as('proj')).expect(200)).body;
    expect(a.docs[0]).toMatchObject({ signerName: 'Carla Souza', signerDoc: '529.982.247-25', signerIp: '200.1.2.3' });
    expect(a.docs[0].viewedAt).not.toBeNull();
    await api().get(`/api/portal/cartao/${card.id}/documentos/${doc.id}/assinatura`).set(as('proj')).expect(200);
    await api().delete(`/api/portal/cartao/${card.id}/documentos/${doc.id}`).set(as('ven')).expect(400); // assinado não sai
    const comments = await prisma.boardComment.findMany({ where: { cardId: card.id } });
    expect(comments.some((c) => c.text.includes('assinou "Contrato"'))).toBe(true);

    // Assistência pelo portal, com foto; no máximo 3 por dia.
    await api().post(`/api/portal/p/${token}/assistencia`).field('type', 'POS_VENDA').field('title', 'x').expect(400);
    await api().post(`/api/portal/p/${token}/assistencia`).field('type', 'AJUSTE').field('title', 'Porta torta').attach('files', Buffer.from('%PDF'), { filename: 'a.pdf', contentType: 'application/pdf' }).expect(400);
    const r = (await api().post(`/api/portal/p/${token}/assistencia`).field('type', 'AJUSTE').field('title', 'Porta torta').field('description', 'Cozinha, porta de cima').attach('files', Buffer.from('jpg'), { filename: 'a.jpg', contentType: 'image/jpeg' }).expect(201)).body;
    const sc = await prisma.serviceCase.findFirstOrThrow({ where: { number: r.number }, include: { files: true, notes: true } });
    expect(sc).toMatchObject({ cardId: card.id, type: 'AJUSTE', source: 'Portal do cliente', clientName: 'Carla Souza' });
    expect(sc.files).toHaveLength(1);
    await api().post(`/api/portal/p/${token}/assistencia`).field('type', 'OUTRO').field('title', 'b').expect(201);
    await api().post(`/api/portal/p/${token}/assistencia`).field('type', 'OUTRO').field('title', 'c').expect(201);
    await api().post(`/api/portal/p/${token}/assistencia`).field('type', 'OUTRO').field('title', 'd').expect(400);
    p = (await api().get(`/api/portal/p/${token}`).expect(200)).body;
    expect(p.service.cases).toHaveLength(3);

    // Novo link derruba o antigo; desligar derruba tudo.
    a = (await api().post(`/api/portal/cartao/${card.id}/link`).set(as('ven')).expect(201)).body;
    await api().get(`/api/portal/p/${token}`).expect(404);
    await api().get(`/api/portal/p/${a.token}`).expect(200);
    await api().delete(`/api/portal/cartao/${card.id}/link`).set(as('ven')).expect(200);
    await api().get(`/api/portal/p/${a.token}`).expect(404);
  });
});
