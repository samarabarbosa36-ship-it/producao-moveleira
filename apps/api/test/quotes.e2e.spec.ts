/**
 * Orçamentos: cliente do CRM/projeto do quadro, itens, enviar (atendimento vai para Proposta), aprovar (valor no cartão), Dinabox como referência.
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
const DB_NAME = `producao_e2e_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

describe('Orçamentos (banco real)', () => {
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
    for (const [k, role] of [['adm', 'ADMIN'], ['alm', 'ALMOXARIFE'], ['ven', 'VENDEDOR']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash, companyAccess: { create: { companyId: PARACATU } } } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'alm', 'ven']) {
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

  it('monta, envia, aprova e leva o valor ao projeto e ao CRM', async () => {
    const adm = await prisma.user.findFirstOrThrow({ where: { email: 'adm@teste' } });
    const seller = await prisma.teamMember.create({ data: { name: 'Ana Maria' } });
    const client = await prisma.client.create({ data: { companyId: '00000000-0000-4000-8000-000000000001', name: 'Carla Souza', phone: '5538999990001', city: 'Paracatu', sellerId: seller.id } });
    const deal = await prisma.deal.create({ data: { clientId: client.id, title: 'Cozinha', stage: 'PROJETO' } });
    const col = await prisma.boardColumn.create({ data: { name: 'Projeto de venda', position: 1 } });
    const card = await prisma.boardCard.create({ data: { title: 'Cozinha Carla', columnId: col.id, position: 1, clientId: client.id, dealId: deal.id, dinaboxCode: '0717815036' } });

    await api().put('/api/orcamentos/config').set(as('adm')).send({ defaults: { validityDays: 10, paymentTerms: 'Entrada + 5x' } }).expect(200);
    const q = (await api().post('/api/orcamentos').set(as('ven')).send({ cardId: card.id, items: [] }).expect(201)).body;
    expect(q.clientName).toBe('Carla Souza'); // veio do cliente do CRM ligado ao cartão
    expect(q.seller.name).toBe('Ana Maria');
    expect(q.deal.id).toBe(deal.id);
    expect(q.dinaboxCodes).toEqual(['0717815036']);
    expect(q.paymentTerms).toBe('Entrada + 5x');

    await api().post(`/api/orcamentos/${q.id}/enviar`).set(as('ven')).expect(400); // sem itens
    const u = (await api().patch(`/api/orcamentos/${q.id}`).set(as('ven')).send({
      discount: '500,00', items: [{ title: 'Cozinha', description: 'MDF Branco TX', quantity: 1, unitPrice: '18.500,00' }, { title: 'Painel TV', quantity: 2, unitPrice: 1250.5 }],
    }).expect(200)).body;
    expect(u.subtotal).toBe(21001);
    expect(u.total).toBe(20501);
    await api().patch(`/api/orcamentos/${q.id}`).set(as('ven')).send({ discount: 999999 }).expect(400);

    const s = (await api().post(`/api/orcamentos/${q.id}/enviar`).set(as('ven')).expect(201)).body;
    expect(s.status).toBe('ENVIADO');
    const d1 = await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(d1.stage).toBe('PROPOSTA');
    expect(Number(d1.value)).toBe(20501);

    await api().post(`/api/orcamentos/${q.id}/decidir`).set(as('ven')).send({ approved: false }).expect(400); // recusa pede motivo
    const a = (await api().post(`/api/orcamentos/${q.id}/decidir`).set(as('ven')).send({ approved: true, note: 'fechou' }).expect(201)).body;
    expect(a.status).toBe('APROVADO');
    const c2 = await prisma.boardCard.findUniqueOrThrow({ where: { id: card.id } });
    expect(Number(c2.saleValue)).toBe(20501);
    expect(c2.paymentTerms).toBe('Entrada + 5x');
    expect(await prisma.boardComment.count({ where: { cardId: card.id, type: 'orcamento' } })).toBe(2);
    expect(await prisma.clientInteraction.count({ where: { clientId: client.id } })).toBe(2);
    await api().patch(`/api/orcamentos/${q.id}`).set(as('ven')).send({ discount: 0 }).expect(400); // decidido não muda

    const cp = (await api().post(`/api/orcamentos/${q.id}/copiar`).set(as('ven')).expect(201)).body;
    expect(cp.status).toBe('RASCUNHO');
    expect(cp.items).toHaveLength(2);
    expect(cp.number).toBe(q.number + 1);

    // Dinabox: só projeto já buscado; preço vem das tabelas do próprio projeto.
    await api().get('/api/orcamentos/dinabox/999').set(as('ven')).expect(404);
    const proj = await prisma.project.create({ data: { code: 'D1', name: 'Quarto' } });
    const raw = { project_id: 'D1', project_description: 'GUARDA ROUPA', woodwork: [{ name: 'Torre', ref: 'M1', qt: 2, width: 800, height: 2000, thickness: 550,
      parts: [{ material_name: 'Branco TX', thickness: 15, count: 3, sale_price: 10 }], inputs: [{ name: 'Dobradiça', qt: 4, sale_price: 5 }] }] };
    await prisma.dinaboxImport.create({ data: { projectId: proj.id, dinaboxId: 'D1', source: 'api', raw, createdById: adm.id } });
    const dn = (await api().get('/api/orcamentos/dinabox/D1').set(as('ven')).expect(200)).body;
    expect(dn.title).toBe('GUARDA ROUPA');
    expect(dn.description).toContain('2× Torre (M1): 800 × 2000 × 550 mm');
    expect(dn.description).toContain('Materiais: Branco TX 15 mm.');
    expect(dn.reference).toEqual({ parts: 60, hardware: 40, total: 100 });

    // Almoxarife não vê orçamentos (valores).
    await api().get('/api/orcamentos').set(as('alm')).expect(403);
  });

  it('guarda o visual da empresa e recusa cor, letra ou imagem inválida', async () => {
    const put = (look: unknown) => api().put('/api/orcamentos/opcoes').set(as('ven')).send({ options: { ext: ['Branco TX'], look } });
    const look = { id: 'arquivo', hdr: '#ffffff', bar: '#222a35', sec: '#222a35', tot: '#548235', date: '#ffffff', line: '#000000', font: 'inter', title: 'inter', caps: false, center: false, banner: 'data:image/png;base64,iVBORw0KGgo=' };
    await put(look).expect(200);
    expect((await api().get('/api/orcamentos/config').set(as('ven')).expect(200)).body.options.look).toEqual(look);
    await put({ ...look, bar: 'red;background:url(x)' }).expect(400);
    await put({ ...look, font: 'outra' }).expect(400);
    await put({ ...look, banner: 'https://site/x.png' }).expect(400);
    await put({ ...look, footer: 'data:image/svg+xml;base64,AAAA' }).expect(400);
    expect((await api().get('/api/orcamentos/config').set(as('ven')).expect(200)).body.options.look).toEqual(look);
  });
});
