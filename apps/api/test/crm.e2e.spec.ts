/**
 * CRM: clientes, atendimentos (funil), histórico de contatos, retornos e ligação com o quadro de projetos.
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
const DB_NAME = `producao_e2e_crm_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

describe('CRM (banco real)', () => {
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

  it('cliente, atendimento, retorno, virar projeto e venda fechada pelo quadro', async () => {
    await api().post('/api/board/team/varios').set(as('adm')).send({ text: 'Rafael: vendedor\nSamara: projetista\nMichael: chefe, vendedor' }).expect(201);
    const team = (await api().get('/api/board/team').set(as('adm')).expect(200)).body as any[];
    const rafael = team.find((t) => t.name === 'Rafael').id;
    const ini = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Projeto de venda' }).expect(201)).body;
    const venda = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Negociado', sale: true }).expect(201)).body;
    const perd = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Declinados', lost: true }).expect(201)).body;

    // Contato chega: cliente novo junto com o atendimento; o vendedor logado fica de vendedor.
    const d = (await api().post('/api/crm/atendimentos').set(as('vend'))
      .send({ client: { name: 'Carla Souza', phone: '(38) 99876-1111', city: 'Paracatu' }, title: 'Cozinha e closet', value: '45.000,00', source: 'Instagram', nextAt: new Date(Date.now() - 3600_000).toISOString(), nextText: 'Ligar para marcar visita' }).expect(201)).body;
    expect(d).toMatchObject({ stage: 'NOVO', value: 45000, sellerId: rafael, client: { name: 'Carla Souza', phone: '5538998761111', source: 'Instagram' } });
    // Telefone repetido não cria outro cliente.
    const dup = await api().post('/api/crm/clientes').set(as('vend')).send({ name: 'Carla S.', phone: '38998761111' }).expect(400);
    expect(dup.body.message).toContain('Carla Souza');
    // Retorno atrasado aparece para o vendedor.
    expect((await api().get('/api/crm/retornos/contagem').set(as('vend')).expect(200)).body.due).toBe(1);
    expect((await api().get('/api/crm/retornos').set(as('vend')).expect(200)).body.rows.map((r: any) => r.id)).toEqual([d.id]);
    // Registra a ligação e já marca o próximo retorno.
    await api().post(`/api/crm/clientes/${d.clientId}/contatos`).set(as('vend'))
      .send({ type: 'LIGACAO', text: 'Visita marcada sexta', dealId: d.id, nextAt: '2099-01-01', nextText: 'Visita' }).expect(201);
    expect((await api().get('/api/crm/retornos/contagem').set(as('vend')).expect(200)).body.due).toBe(0);
    await api().patch(`/api/crm/atendimentos/${d.id}`).set(as('vend')).send({ stage: 'VISITA' }).expect(200);
    // Funil novo: "Negociação" foi juntada com "Proposta enviada (em negociação)".
    const meta = (await api().get('/api/crm/meta').set(as('vend')).expect(200)).body;
    expect(meta.openStages).toEqual(['NOVO', 'CONTATO', 'VISITA', 'PROJETO', 'PROPOSTA']);
    expect(meta.stages).toMatchObject({ CONTATO: 'Em atendimento', VISITA: 'Visita medição agendada', PROJETO: 'Projeto de venda', PROPOSTA: 'Proposta enviada (em negociação)' });
    expect(meta.stages.NEGOCIACAO).toBeUndefined();
    expect((await api().patch(`/api/crm/atendimentos/${d.id}`).set(as('vend')).send({ stage: 'NEGOCIACAO' }).expect(200)).body.stage).toBe('PROPOSTA');
    await api().patch(`/api/crm/atendimentos/${d.id}`).set(as('vend')).send({ stage: 'VISITA' }).expect(200);
    // Perder sem motivo não pode.
    await api().patch(`/api/crm/atendimentos/${d.id}`).set(as('vend')).send({ stage: 'PERDIDO' }).expect(400);

    // Vira projeto: cartão no quadro com cliente, vendedor e valor.
    const p = (await api().post(`/api/crm/atendimentos/${d.id}/projeto`).set(as('vend')).send({}).expect(201)).body;
    expect(p.stage).toBe('PROJETO');
    const card = await prisma.boardCard.findUniqueOrThrow({ where: { dealId: d.id } });
    expect(card).toMatchObject({ columnId: ini.id, clientId: d.clientId, sellerId: rafael, clientName: 'Carla Souza' });
    expect(Number(card.saleValue)).toBe(45000);
    await api().post(`/api/crm/atendimentos/${d.id}/projeto`).set(as('vend')).send({}).expect(400);
    // O cartão chega na coluna de venda fechada: atendimento ganho.
    await api().post(`/api/board/cards/${card.id}/move`).set(as('vend')).send({ columnId: venda.id }).expect(201);
    const c = (await api().get(`/api/crm/clientes/${d.clientId}`).set(as('vend')).expect(200)).body;
    expect(c.deals[0].stage).toBe('GANHO');
    expect(c.cards).toHaveLength(1);
    expect(c.totalBought).toBe(45000);
    expect(c.interactions.map((i: any) => i.type)).toEqual(expect.arrayContaining(['LIGACAO', 'SISTEMA']));
    // Projetista não vê o valor; e não mexe no CRM.
    await api().get('/api/crm/clientes').set(as('proj')).expect(403);

    // Outro atendimento perdido pelo quadro (coluna de perdidos).
    const d2 = (await api().post('/api/crm/atendimentos').set(as('vend')).send({ clientId: d.clientId, title: 'Painel da sala' }).expect(201)).body;
    await api().post(`/api/crm/atendimentos/${d2.id}/projeto`).set(as('vend')).send({}).expect(201);
    const card2 = await prisma.boardCard.findUniqueOrThrow({ where: { dealId: d2.id } });
    await api().post(`/api/board/cards/${card2.id}/move`).set(as('vend')).send({ columnId: perd.id }).expect(201);
    const fun = (await api().get('/api/crm/atendimentos').set(as('vend')).expect(200)).body;
    expect(fun.deals.find((x: any) => x.id === d2.id)).toMatchObject({ stage: 'PERDIDO' });
    expect(fun.conversion).toMatchObject({ won: 1, lost: 1, rate: 50 });

    // Clientes a partir dos cartões antigos do quadro (junta pelo telefone).
    await prisma.boardCard.create({ data: { columnId: ini.id, position: 1, title: 'Antigo', clientName: 'Carla', phone: '5538998761111' } });
    await prisma.boardCard.create({ data: { columnId: ini.id, position: 2, title: 'Antigo 2', clientName: 'João Lima' } });
    const r = (await api().post('/api/crm/clientes/do-quadro').set(as('vend')).expect(201)).body;
    expect(r).toMatchObject({ created: 1, linked: 2 });
    const list = (await api().get('/api/crm/clientes?q=9876').set(as('vend')).expect(200)).body;
    expect(list.rows.map((x: any) => x.name)).toEqual(['Carla Souza']);
  });

  it('CRM separado por empresa: cada uma com seus clientes e só entra quem tem acesso', async () => {
    await api().post('/api/empresas').set(as('vend')).send({ name: 'MD Ambientes' }).expect(403);
    const md = (await api().post('/api/empresas').set(as('adm')).send({ name: 'MD Ambientes' }).expect(201)).body;
    await api().post('/api/empresas').set(as('adm')).send({ name: 'MD Ambientes' }).expect(400);
    const inMd = (k: string) => ({ ...as(k), 'x-empresa': md.id });
    // Rafael só tem acesso à Paracatu.
    expect((await api().get('/api/empresas/minhas').set(as('vend')).expect(200)).body.map((c: any) => c.name)).toEqual(['Paracatu Madeiras']);
    expect((await api().get('/api/crm/clientes').set(inMd('vend')).expect(403)).body.message).toContain('MD Ambientes');
    await api().get('/api/crm/clientes').set({ Authorization: as('vend').Authorization }).expect(400);
    // Admin entra em todas; cliente criado na MD não aparece na Paracatu (nem o mesmo telefone conta como repetido).
    const before = (await api().get('/api/crm/clientes').set(as('adm')).expect(200)).body.total;
    const c = (await api().post('/api/crm/clientes').set(inMd('adm')).send({ name: 'Cliente da MD', phone: '38999990001' }).expect(201)).body;
    expect((await api().get('/api/crm/clientes').set(inMd('adm')).expect(200)).body.rows.map((r: any) => r.name)).toEqual(['Cliente da MD']);
    expect((await api().get('/api/crm/clientes').set(as('adm')).expect(200)).body.total).toBe(before);
    await api().get(`/api/crm/clientes/${c.id}`).set(as('adm')).expect(404);
    // Dando acesso ao Rafael, ele passa a ver a MD.
    const users = await prisma.user.findMany({ where: { email: { in: ['vend@teste', 'adm@teste'] } } });
    await api().put(`/api/empresas/${md.id}/acessos`).set(as('adm')).send({ userIds: users.map((u) => u.id) }).expect(200);
    expect((await api().get('/api/crm/clientes').set(inMd('vend')).expect(200)).body.rows).toHaveLength(1);
    const all = (await api().get('/api/empresas').set(as('adm')).expect(200)).body;
    expect(all.find((x: any) => x.id === md.id)).toMatchObject({ _count: { clients: 1 } });
    // Empresa desativada some da lista e não abre.
    await api().patch(`/api/empresas/${md.id}`).set(as('adm')).send({ active: false }).expect(200);
    await api().get('/api/crm/clientes').set(inMd('adm')).expect(400);
    // Orçamento: cabeçalho próprio da empresa.
    await api().patch(`/api/empresas/${md.id}`).set(as('adm')).send({ active: true }).expect(200);
    expect((await api().get('/api/orcamentos/config').set(inMd('adm')).expect(200)).body.company.name).toBe('MD Ambientes');
  });
});
