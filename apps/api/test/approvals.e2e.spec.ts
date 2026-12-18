/**
 * Aprovação de projetos (fase 3): projeto do Dinabox vai para os chefes; ao aprovar dá baixa no estoque dos itens
 * comprados; o que não houver fica em falta. Estorno devolve ao estoque.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PARACATU } from './company';
import { PrismaClient } from '@prisma/client';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_aprov_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

const PEDIDO = readFileSync(join(__dirname, 'fixtures/dinabox/pedido-0717815036.json'));
const CADASTRO = {
  formato: 'speedy-cadastro-v1',
  operacoes: [{ name: 'Corte', sequence: 10 }, { name: 'Almoxarifado', sequence: null }, { name: 'Chapas e Fitas de borda', sequence: null }],
  produtos: [
    { cod: 6, code: 'PC_GEN', name: 'PEÇA GENÉRICA', kind: 'F', family: 'Geral', unit: 'un', location: null, stock: 0, reserved: 0, reorder_point: 0 },
    { cod: 32, code: 'CH15_BRANCO TX', name: 'CHAPA 15MM BRANCO TX', kind: 'C', family: 'MDF', unit: 'm2', location: null, stock: 10, reserved: 0, reorder_point: 0 },
    { cod: 38, code: 'PAR40X45', name: 'PARAFUSO 4.0 X 45 MM', kind: 'C', family: 'Geral', unit: 'un', location: 'G3', stock: 3852, reserved: 0, reorder_point: 1000 },
  ],
  roteiros: [
    { product_cod: 6, name: 'Peça genérica', operation: 'Corte', packaging: 1, notes: null },
    { product_cod: 32, name: 'Chapa 15mm Branco TX', operation: 'Chapas e Fitas de borda', packaging: 0, notes: null },
    { product_cod: 38, name: 'Parafuso 4.0 x 45 mm%', operation: 'Almoxarifado', packaging: 1, notes: null },
  ],
  regras: [
    { sort: 129, criterio: 'A descrição começa com...', value: 'Parafuso 4.0 x 45', condicao2: null, block: false, new_reference: 'PAR40x45', new_kind: 'COMPRADO' },
  ],
};

describe('Aprovação de projetos (banco real)', () => {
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
    for (const [k, role] of [['adm', 'ADMIN'], ['proj', 'PROJETISTA'], ['ges', 'GESTOR']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash, companyAccess: { create: { companyId: PARACATU } } } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'proj', 'ges']) {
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
  const stockOf = async (code: string) => Number((await prisma.product.findFirst({ where: { code } }))!.stock);
  let projectId = '';
  let approvalId = '';

  it('projetista envia o projeto para aprovação com preço e entrega', async () => {
    await api().post('/api/catalog/import-speedy').set(as('adm')).attach('file', Buffer.from(JSON.stringify(CADASTRO)), 'cadastro-speedy.json').expect(201);
    await prisma.product.updateMany({ where: { code: 'PAR40X45' }, data: { cost: 0.1 } });
    projectId = (await api().post('/api/dinabox/projects/file').set(as('proj')).attach('file', PEDIDO, 'pedido.json').expect(201)).body.projectId;
    await api().post('/api/approvals').set(as('proj')).send({ projectId, deliveryDate: '20/12/2026' }).expect(400);
    const a = (await api().post('/api/approvals').set(as('proj')).send({ projectId, price: 12500.5, deliveryDate: '2026-12-20', note: 'cliente com pressa' }).expect(201)).body;
    approvalId = a.id;
    expect(a.status).toBe('PENDENTE');
    expect(Number(a.price)).toBe(12500.5);
    const par = a.items.find((i: any) => i.reference === 'PAR40x45');
    const ch = a.items.find((i: any) => /^CH15/i.test(i.reference));
    expect(par.quantity).toBe(60);
    expect(ch.quantity).toBeGreaterThan(10);
    expect(Number(a.materialCost)).toBe(6); // 60 × 0,10 (chapa sem custo)
    // Só um pedido aberto por projeto.
    await api().post('/api/approvals').set(as('proj')).send({ projectId }).expect(400);
    // Previsão: parafusos saem inteiros, chapa só 10.
    const prev = (await api().get(`/api/approvals/${approvalId}/preview`).set(as('proj')).expect(200)).body;
    expect(prev.find((p: any) => p.productId === par.productId)).toMatchObject({ take: 60, missing: 0 });
    expect(prev.find((p: any) => p.productId === ch.productId).take).toBe(10);
  });

  it('só os chefes aprovam; ao aprovar sai do estoque o que há e o resto fica em falta', async () => {
    await api().post(`/api/approvals/${approvalId}/approve`).set(as('proj')).send({}).expect(403);
    await api().post(`/api/approvals/${approvalId}/approve`).set(as('ges')).send({}).expect(403);
    const a = (await api().post(`/api/approvals/${approvalId}/approve`).set(as('adm')).send({ note: 'ok' }).expect(201)).body;
    expect(a.status).toBe('APROVADO');
    expect(a.decidedBy.name).toBe('adm');
    expect(await stockOf('PAR40X45')).toBe(3852 - 60);
    expect(await stockOf('CH15_BRANCO TX')).toBe(0);
    const ch = a.items.find((i: any) => /^CH15/i.test(i.reference));
    expect(ch.taken).toBe(10);
    expect(ch.missing).toBeCloseTo(ch.quantity - 10, 4);
    expect(a.missingItems).toBeGreaterThanOrEqual(1);
    const mv = await prisma.stockMovement.findMany({ where: { document: 'Projeto 0717815036' } });
    expect(mv.length).toBe(2);
    // Aprovar de novo não dá baixa outra vez.
    await api().post(`/api/approvals/${approvalId}/approve`).set(as('adm')).send({}).expect(400);
    const list = (await api().get('/api/dinabox/projects').set(as('proj')).expect(200)).body;
    expect(list[0].approval).toMatchObject({ status: 'APROVADO' });
  });

  it('chegou chapa: dá baixa do que faltava', async () => {
    const before = (await api().get(`/api/approvals/${approvalId}`).set(as('adm')).expect(200)).body;
    const ch = before.items.find((i: any) => /^CH15/i.test(i.reference));
    await prisma.product.update({ where: { id: ch.productId }, data: { stock: 1000 } });
    const a = (await api().post(`/api/approvals/${approvalId}/take-missing`).set(as('ges')).expect(201)).body;
    expect(a.changed).toBe(true);
    const ch2 = a.items.find((i: any) => /^CH15/i.test(i.reference));
    expect(ch2.missing).toBe(0);
    expect(await stockOf('CH15_BRANCO TX')).toBeCloseTo(1000 - (ch.quantity - 10), 3);
  });

  it('estorno devolve ao estoque e permite enviar de novo', async () => {
    await api().post(`/api/approvals/${approvalId}/reverse`).set(as('adm')).send({}).expect(400); // sem motivo
    const a = (await api().post(`/api/approvals/${approvalId}/reverse`).set(as('adm')).send({ note: 'cliente desistiu' }).expect(201)).body;
    expect(a.status).toBe('ESTORNADO');
    expect(await stockOf('PAR40X45')).toBe(3852);
    expect(await stockOf('CH15_BRANCO TX')).toBeCloseTo(1010, 3);
    const b = (await api().post('/api/approvals').set(as('proj')).send({ projectId }).expect(201)).body;
    const r = (await api().post(`/api/approvals/${b.id}/reject`).set(as('adm')).send({ note: 'preço errado' }).expect(201)).body;
    expect(r.status).toBe('RECUSADO');
    expect(await stockOf('PAR40X45')).toBe(3852);
    const pend = (await api().get('/api/approvals?status=PENDENTE').set(as('proj')).expect(200)).body;
    expect(pend).toHaveLength(0);
  });

  it('WhatsApp: telefone no usuário e lista de quem pode aprovar', async () => {
    const adm = await prisma.user.findFirst({ where: { email: 'adm@teste' } });
    const ges = await prisma.user.findFirst({ where: { email: 'ges@teste' } });
    await api().patch(`/api/users/${adm!.id}`).set(as('adm')).send({ phone: '123' }).expect(400);
    await api().patch(`/api/users/${adm!.id}`).set(as('adm')).send({ phone: '(38) 99999-1234' }).expect(200);
    expect((await prisma.user.findUnique({ where: { id: adm!.id } }))!.phone).toBe('5538999991234');
    // Gestor ganha a permissão de aprovar, sem telefone.
    await api().patch(`/api/users/${ges!.id}`).set(as('adm')).send({ extraPermissions: ['projects.approve'] }).expect(200);
    const t = (await api().get('/api/approvals/notify-targets').set(as('proj')).expect(200)).body;
    expect(t).toEqual([{ id: adm!.id, name: 'adm', phone: '5538999991234' }, { id: ges!.id, name: 'ges', phone: null }]);
    await api().patch(`/api/users/${adm!.id}`).set(as('adm')).send({ phone: '' }).expect(200);
    expect((await prisma.user.findUnique({ where: { id: adm!.id } }))!.phone).toBeNull();
  });

  it('cancelar projeto: cliente desistiu', async () => {
    const proj = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    // Aprovado de novo (baixa do estoque) e com lote criado do Dinabox.
    const ap = (await api().post('/api/approvals').set(as('proj')).send({ projectId }).expect(201)).body;
    await api().post(`/api/approvals/${ap.id}/approve`).set(as('adm')).send({}).expect(201);
    expect(await stockOf('PAR40X45')).toBe(3852 - 60);
    const imp = (await api().post('/api/dinabox/lot').set(as('proj')).send({ projectIds: [projectId], lotCode: '950' }).expect(201)).body;
    // Lote já criado (como se a importação tivesse sido confirmada).
    await prisma.lot.create({ data: { code: '950', projectId, importId: imp.importId } });
    // Quadro: coluna de perdidos, cartão com o nº do Dinabox, cliente e atendimento no CRM, montagem na agenda.
    const fila = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Fila de corte' }).expect(201)).body;
    const decl = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Declinados', lost: true }).expect(201)).body;
    const d = (await api().post('/api/crm/atendimentos').set(as('adm')).send({ client: { name: 'Carla' }, title: 'Cozinha' }).expect(201)).body;
    await api().post(`/api/crm/atendimentos/${d.id}/projeto`).set(as('adm')).send({}).expect(201);
    const card = await prisma.boardCard.findUniqueOrThrow({ where: { dealId: d.id } });
    await prisma.boardCard.update({ where: { id: card.id }, data: { dinaboxCode: proj.code, columnId: fila.id } });
    await api().post('/api/agenda').set(as('adm')).send({ kind: 'MONTAGEM', date: '2026-12-20', cardId: card.id }).expect(201);

    // Cancelamento em dois passos: alguém pede (com motivo), um chefe aprova. O pedido sozinho não cancela nada.
    const prev = (await api().get(`/api/cancelamento?cartao=${card.id}`).set(as('proj')).expect(200)).body;
    expect(prev).toMatchObject({ cancelled: false, request: null, lostColumn: 'Declinados', project: { id: projectId }, approval: { status: 'APROVADO' }, agenda: 1, deals: 1, piecesScanned: 0 });
    expect(prev.lots.map((l: any) => [l.code, l.cancel])).toEqual([['950', true]]);
    await api().post('/api/cancelamento').set(as('proj')).send({ cardId: card.id }).expect(400); // sem motivo
    // O próprio chefe pede: não pode aprovar o próprio pedido (sem a regra ligada); retira.
    const own = (await api().post('/api/cancelamento').set(as('adm')).send({ cardId: card.id, reason: 'teste' }).expect(201)).body.request;
    const denied = await api().post(`/api/cancelamento/pedidos/${own.id}/aprovar`).set(as('adm')).send({}).expect(403);
    expect(denied.body.message).toContain('não pode aprovar');
    await api().post(`/api/cancelamento/pedidos/${own.id}/retirar`).set(as('adm')).send({}).expect(201);

    const req1 = (await api().post('/api/cancelamento').set(as('proj')).send({ cardId: card.id, reason: 'Cliente pensando em desistir' }).expect(201)).body.request;
    expect(req1).toMatchObject({ status: 'PENDENTE', requestedBy: { name: 'proj' } });
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: card.id } })).labels).toContain('AGUARDANDO CANCELAMENTO');
    expect((await prisma.lot.findFirstOrThrow({ where: { code: '950' } })).status).not.toBe('CANCELADO');
    await api().post('/api/cancelamento').set(as('proj')).send({ cardId: card.id, reason: 'de novo' }).expect(400); // já tem pedido
    await api().post(`/api/cancelamento/pedidos/${req1.id}/aprovar`).set(as('proj')).send({}).expect(403);
    await api().post(`/api/cancelamento/pedidos/${req1.id}/aprovar`).set(as('ges')).send({}).expect(403);
    await api().post(`/api/cancelamento/pedidos/${req1.id}/rejeitar`).set(as('adm')).send({}).expect(400); // sem motivo
    const rej = (await api().post(`/api/cancelamento/pedidos/${req1.id}/rejeitar`).set(as('adm')).send({ note: 'Cliente confirmou' }).expect(201)).body;
    expect(rej.request).toMatchObject({ status: 'REJEITADO', decidedBy: { name: 'adm' }, decisionNote: 'Cliente confirmou' });
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: card.id } })).labels).not.toContain('AGUARDANDO CANCELAMENTO');
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: card.id } })).cancelledAt).toBeNull();

    const req2 = (await api().post('/api/cancelamento').set(as('proj')).send({ cardId: card.id, reason: 'Cliente desistiu da cozinha', returnStock: true }).expect(201)).body.request;
    expect((await api().get('/api/cancelamento/pedidos/contagem').set(as('adm')).expect(200)).body.pending).toBe(1);
    const r = (await api().post(`/api/cancelamento/pedidos/${req2.id}/aprovar`).set(as('adm')).send({}).expect(201)).body;
    expect(r.request).toMatchObject({ status: 'APROVADO', requestedBy: { name: 'proj' }, decidedBy: { name: 'adm' } });
    await api().post(`/api/cancelamento/pedidos/${req2.id}/aprovar`).set(as('adm')).send({}).expect(400); // uma vez só
    expect(r.done).toEqual(expect.arrayContaining(['aprovação desfeita e material devolvido ao estoque', '1 lote(s) cancelado(s): 950', '1 compromisso(s) da agenda cancelado(s)']));
    expect(await stockOf('PAR40X45')).toBe(3852);
    expect((await prisma.lot.findFirstOrThrow({ where: { code: '950' } })).status).toBe('CANCELADO');
    const c2 = await prisma.boardCard.findUniqueOrThrow({ where: { id: card.id } });
    expect(c2).toMatchObject({ columnId: decl.id, cancelReason: 'Cliente desistiu da cozinha' });
    expect(c2.labels).toContain('CANCELADO');
    expect(c2.labels).not.toContain('AGUARDANDO CANCELAMENTO');
    expect((await prisma.deal.findUniqueOrThrow({ where: { id: d.id } }))).toMatchObject({ stage: 'PERDIDO', lostReason: 'Cliente desistiu: Cliente desistiu da cozinha' });
    expect((await prisma.scheduleEvent.findFirstOrThrow({ where: { cardId: card.id } })).status).toBe('CANCELADO');
    // Cancelado não vai para aprovação, não aparece no acompanhamento e não cancela duas vezes.
    await api().post('/api/approvals').set(as('proj')).send({ projectId }).expect(400);
    expect((await api().get('/api/projects/progress').set(as('adm')).expect(200)).body.map((p: any) => p.project.id)).not.toContain(projectId);
    await api().post('/api/cancelamento').set(as('adm')).send({ projectId, reason: 'de novo' }).expect(400);
    const hist = (await api().get('/api/cancelamento/pedidos').set(as('proj')).expect(200)).body;
    expect(hist.rows.map((x: any) => x.status)).toEqual(['APROVADO', 'REJEITADO', 'RETIRADO']);
    expect(hist.rows[0].result).toEqual(expect.arrayContaining(['1 lote(s) cancelado(s): 950']));

    // Reativar: volta a poder pedir aprovação; tira a etiqueta.
    const re = (await api().post('/api/cancelamento/reativar').set(as('adm')).send({ projectId }).expect(201)).body;
    expect(re.cancelled).toBe(false);
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: card.id } })).labels).not.toContain('CANCELADO');
    await api().post('/api/approvals').set(as('proj')).send({ projectId }).expect(201);
  });
});
