/**
 * Medição: salvar cria o cliente (CRM), o cartão na lista "Projeto de venda" do projetista e anexa as folhas.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PARACATU } from './company';
import { PrismaClient } from '@prisma/client';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_medicao_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';
process.env.FILES_DIR = mkdtempSync(join(tmpdir(), 'medicao-'));

describe('Medição (banco real)', () => {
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
    for (const [k, name, role] of [['adm', 'Michael', 'ADMIN'], ['vend', 'Rafael', 'VENDEDOR'], ['op', 'Arthur', 'OPERADOR_CNC']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name, role, passwordHash: hash, companyAccess: { create: { companyId: PARACATU } } } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'vend', 'op']) {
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

  it('salva a medição na lista do projetista escolhido', async () => {
    await api().post('/api/board/team/varios').set(as('adm')).send({ text: 'Rafael: vendedor\nSamara: projetista\nVittor: projetista' }).expect(201);
    const team = (await api().get('/api/board/team').set(as('adm')).expect(200)).body as any[];
    const id = (n: string) => team.find((t) => t.name === n)!.id;
    await api().post('/api/board/columns').set(as('adm')).send({ name: 'Projeto de venda Samara', ownerIds: [id('Samara')] }).expect(201);
    const vit = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'PROJETO DE VENDA - VITTOR' }).expect(201)).body;

    const opt = (await api().get('/api/medicao/opcoes').set(as('vend')).expect(200)).body;
    expect(opt.designers.map((d: any) => [d.name, d.column])).toEqual([['Samara', 'Projeto de venda Samara'], ['Vittor', 'PROJETO DE VENDA - VITTOR']]);
    expect(opt.meMemberId).toBe(id('Rafael'));

    const dados = (o: object) => JSON.stringify({ clientName: 'Carla Mendes', phone: '(38) 99876-5432', city: 'Paracatu', environments: ['Cozinha', 'Lavanderia'], materials: 'MDF Branco, Freijó', budget: '45.000,00', sellerId: id('Rafael'), designerId: id('Vittor'), dueDate: '2027-02-15', priority: 'ALTA', measures: [{ env: 'Cozinha', label: 'parede pia', mm: 3250 }], ...o });
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    // Sem arquivo, sem materiais ou sem projetista não salva.
    await api().post('/api/medicao').set(as('vend')).field('dados', dados({})).expect(400);
    await api().post('/api/medicao').set(as('vend')).field('dados', dados({ materials: '' })).attach('files', jpg, { filename: 'a.jpg', contentType: 'image/jpeg' }).expect(400);
    await api().post('/api/medicao').set(as('vend')).field('dados', dados({ designerId: '' })).attach('files', jpg, { filename: 'a.jpg', contentType: 'image/jpeg' }).expect(400);
    const sem = await api().post('/api/medicao').set(as('vend')).field('dados', dados({ dueDate: '', priority: '' })).attach('files', jpg, { filename: 'a.jpg', contentType: 'image/jpeg' }).expect(400);
    expect(sem.body.missing).toEqual(['Data de entrega', 'Prioridade']);
    await api().post('/api/medicao').set(as('op')).field('dados', dados({})).attach('files', jpg, { filename: 'a.jpg', contentType: 'image/jpeg' }).expect(403);

    const r = (await api().post('/api/medicao').set(as('vend')).field('dados', dados({}))
      .attach('files', jpg, { filename: 'Cozinha - Croqui 1.jpg', contentType: 'image/jpeg' })
      .attach('files', Buffer.alloc(500, 1), { filename: 'parede.mp4', contentType: 'video/mp4' }).expect(201)).body;
    expect(r).toMatchObject({ title: 'Carla Mendes - Cozinha, Lavanderia', column: 'PROJETO DE VENDA - VITTOR', designer: 'Vittor' });
    const card = await prisma.boardCard.findUnique({ where: { id: r.cardId }, include: { attachments: true, client: true } });
    expect(card!.columnId).toBe(vit.id);
    expect(card!.environments).toEqual(['Cozinha', 'Lavanderia']);
    expect(card!.materials).toBe('MDF Branco, Freijó');
    expect(Number(card!.budgetValue)).toBe(45000);
    expect(card!.sellerId).toBe(id('Rafael'));
    expect(card!.priority).toBe('ALTA');
    expect(card!.dueDate!.toISOString().slice(0, 10)).toBe('2027-02-15');
    expect(card!.description).toContain('Cozinha: parede pia 3250 mm');
    expect(card!.client).toMatchObject({ name: 'Carla Mendes', phone: '5538998765432', city: 'Paracatu', source: 'Medição' });
    expect(card!.attachments.map((a) => a.fileName).sort()).toEqual(['Cozinha - Croqui 1.jpg', 'parede.mp4']);
    expect(card!.attachments.every((a) => a.storagePath && !a.content)).toBe(true);

    // Segunda medição do mesmo cliente não duplica o cadastro e aparece nos documentos dele.
    const r2 = (await api().post('/api/medicao').set(as('vend')).field('dados', dados({ environments: 'Closet', designerId: id('Samara'), newCard: true }))
      .attach('files', jpg, { filename: 'Closet - Foto 1.jpg', contentType: 'image/jpeg' }).expect(201)).body;
    expect(r2.column).toBe('Projeto de venda Samara');
    expect(r2.clientId).toBe(r.clientId);
    const docs = (await api().get('/api/documentos').set(as('adm')).expect(200)).body.items as any[];
    expect(new Set(docs.map((x) => x.clientKey))).toEqual(new Set([`c:${r.clientId}`]));
    expect((await api().get('/api/medicao/clientes?q=carla').set(as('vend')).expect(200)).body).toHaveLength(1);
  });

  it('o mesmo projeto do mesmo cliente não vira dois cartões; os repetidos antigos podem ser juntados', async () => {
    const team = (await api().get('/api/board/team').set(as('adm')).expect(200)).body as any[];
    const id = (n: string) => team.find((t) => t.name === n)!.id;
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const measure = (o: object) => api().post('/api/medicao').set(as('vend'))
      .field('dados', JSON.stringify({ clientName: 'supermercado santana', environments: ['Sala de Descanso'], materials: 'MDF Cinza', sellerId: id('Rafael'), designerId: id('Samara'), dueDate: '2026-12-31', priority: 'ALTA', measures: [{ env: 'Sala de Descanso', label: 'fundo', mm: 4100 }], ...o }))
      .attach('files', jpg, { filename: 'croqui.jpg', contentType: 'image/jpeg' });
    const count = () => prisma.boardCard.count({ where: { title: { contains: 'Santana' } } });

    // Cliente e atendimento feitos no CRM/orçamentos, que viraram cartão.
    const cl = (await api().post('/api/crm/clientes').set(as('vend')).send({ name: 'Supermercado Santana' }).expect(201)).body;
    const deal = await prisma.deal.create({ data: { clientId: cl.id, title: 'Sala de descanso', value: 9000 } });
    const made = (await api().post(`/api/crm/atendimentos/${deal.id}/projeto`).set(as('vend')).send({}).expect(201)).body;
    const first = made.card.id;

    // A tela mostra o cartão; a medição entra nele, mesmo com o nome digitado e sem escolher nada.
    const seen = (await api().get('/api/medicao/cartoes').query({ nome: 'Supermercado Santana', ambientes: 'sala de descanso' }).set(as('vend')).expect(200)).body;
    expect(seen).toEqual([expect.objectContaining({ id: first, same: true })]);
    const r = (await measure({}).expect(201)).body;
    expect(r).toMatchObject({ cardId: first, existing: true });
    // Cartão já existe: não pede de novo entrega, vendedor, projetista nem materiais.
    expect((await measure({ materials: '', sellerId: null, designerId: '', dueDate: '', priority: '' }).expect(201)).body.cardId).toBe(first);
    // Nem pedindo cartão novo: é o mesmo projeto.
    expect((await measure({ newCard: true }).expect(201)).body.cardId).toBe(first);
    expect(await count()).toBe(1);
    const c = await prisma.boardCard.findUniqueOrThrow({ where: { id: first }, include: { attachments: true } });
    expect(c).toMatchObject({ materials: 'MDF Cinza', environments: ['Sala de Descanso'], dealId: deal.id, priority: 'ALTA', clientId: cl.id });
    expect(Number(c.saleValue)).toBe(9000);
    expect(c.description).toContain('fundo 4100 mm');
    expect(c.attachments).toHaveLength(3);

    // Outro ambiente do mesmo cliente: precisa escolher (cartão existente ou projeto novo).
    expect((await measure({ environments: ['Padaria'] }).expect(400)).body.message).toContain('já tem projeto no quadro');
    const other = (await measure({ environments: ['Padaria'], newCard: true }).expect(201)).body;
    expect(other.cardId).not.toBe(first);
    await measure({ environments: ['Padaria'], cardId: '00000000-0000-0000-0000-000000000000' }).expect(400);

    // Atendimento de um projeto que já está no quadro só liga; cartão à mão repetido é recusado.
    const deal2 = await prisma.deal.create({ data: { clientId: cl.id, title: 'Padaria', value: 5000 } });
    expect((await api().post(`/api/crm/atendimentos/${deal2.id}/projeto`).set(as('vend')).send({}).expect(201)).body.card.id).toBe(other.cardId);
    const manual = { title: 'x', clientName: 'SUPERMERCADO SANTANA', environments: ['Padaria'], sellerId: id('Rafael'), designerId: id('Samara'), dueDate: '2026-12-31', priority: 'NORMAL' };
    const rep = await api().post('/api/board/cards').set(as('vend')).field('dados', JSON.stringify(manual)).attach('files', jpg, { filename: 'a.jpg', contentType: 'image/jpeg' }).expect(409);
    expect(rep.body.cardId).toBe(other.cardId);
    expect(await count()).toBe(2);

    // Repetido que já existia: junta no primeiro sem perder nada.
    const col = await prisma.boardColumn.findFirstOrThrow({ where: { name: 'Projeto de venda Samara' } });
    const dup = await prisma.boardCard.create({
      data: {
        columnId: col.id, position: 1, title: 'Supermercado Santana - Sala de descanso', clientName: 'Supermercado Santana', clientId: cl.id, environments: ['Sala de descanso'], materials: 'MDF Cinza, MDF Branco', handles: 'Cava',
        attachments: { create: { fileName: 'z.pdf', url: 'https://x.test/z' } }, comments: { create: { text: 'oi' } }, payments: { create: { description: 'Entrada', amount: 100, date: new Date() } },
        checklists: { create: { name: 'Só do repetido', position: 1, items: { create: { text: 'a', position: 1 } } } },
      },
    });
    const cand = (await api().get(`/api/board/cards/${first}/repetidos`).set(as('vend')).expect(200)).body;
    expect(cand.map((x: any) => [x.id, x.same])).toEqual([[dup.id, true], [other.cardId, false]]);
    await api().post(`/api/board/cards/${first}/juntar`).set(as('op')).send({ otherId: dup.id }).expect(403);
    await api().post(`/api/board/cards/${first}/juntar`).set(as('vend')).send({ otherId: r.clientId }).expect(400);
    await api().post(`/api/board/cards/${first}/juntar`).set(as('vend')).send({ otherId: dup.id }).expect(201);
    expect(await prisma.boardCard.findUnique({ where: { id: dup.id } })).toBeNull();
    const all = await prisma.boardCard.findUniqueOrThrow({ where: { id: first }, include: { attachments: true, comments: true, payments: true, checklists: true } });
    expect(all).toMatchObject({ materials: 'MDF Cinza, MDF Branco', handles: 'Cava', environments: ['Sala de Descanso'], dealId: deal.id });
    expect([all.attachments.length, all.payments.length]).toEqual([4, 1]);
    expect(all.comments.map((x) => x.text)).toContain('oi');
    expect(all.checklists.map((x) => x.name)).toContain('Só do repetido');
  });
});
