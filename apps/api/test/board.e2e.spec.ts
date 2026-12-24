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
import { newCard } from './new-card';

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
    const card = (await newCard(app.getHttpServer(), as('adm'), prisma, { columnId: c1.id, title: 'Cozinha Carla', sellerId: id('Rafael'), saleValue: '48.500,00' }).expect(201)).body;
    expect(card.notify.map((p: any) => p.name)).toEqual(['Rafael', 'Projetista Teste']);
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
  it('campos obrigatórios, aprovação pelo cartão e cartão andando sozinho', async () => {
    const neg = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Pronto a negociar' }).expect(201)).body;
    const med = (await api().post('/api/board/columns').set(as('adm'))
      .send({ name: 'Aguarda medida fina', required: ['dinaboxCode', 'saleValue'], maxDays: 5 }).expect(201)).body;
    expect(med).toMatchObject({ required: ['dinaboxCode', 'saleValue'], maxDays: 5 });
    const apr = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Aguardando aprovação', autoStages: ['APROVACAO'] }).expect(201)).body;
    const fila = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Fila de corte', autoStages: ['APROVADO', 'APROVACAO'] }).expect(201)).body;
    // Cada evento fica numa coluna só: APROVACAO saiu de "Aguardando aprovação".
    const b = (await api().get('/api/board').set(as('adm')).expect(200)).body;
    expect(b.columns.find((c: any) => c.id === apr.id).autoStages).toEqual([]);
    await api().patch(`/api/board/columns/${apr.id}`).set(as('adm')).send({ autoStages: ['APROVACAO'] }).expect(200);
    await api().patch(`/api/board/columns/${fila.id}`).set(as('adm')).send({ autoStages: ['APROVADO'] }).expect(200);
    expect(b.autoStages.APROVADO).toBeTruthy();
    // Fila separada no mesmo evento: não tira o APROVADO da fila de corte.
    const caderno = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Caderno de montagem', queue: true, autoStages: ['APROVADO'], done: true }).expect(201)).body;
    expect(caderno).toMatchObject({ queue: true, done: false, autoStages: ['APROVADO'] });
    expect((await prisma.boardColumn.findUniqueOrThrow({ where: { id: fila.id } })).autoStages).toEqual(['APROVADO']);

    const card = (await newCard(app.getHttpServer(), as('vend'), prisma, { columnId: neg.id, title: 'Closet Bruna' }).expect(201)).body;
    const err = await api().post(`/api/board/cards/${card.id}/move`).set(as('vend')).send({ columnId: med.id }).expect(400);
    expect(err.body.message).toContain('Projeto no Dinabox, Valor do contrato');

    const proj = await prisma.project.create({ data: { code: '0717815036', name: 'Closet Bruna' } });
    const adm = await prisma.user.findUniqueOrThrow({ where: { email: 'adm@teste' } });
    await prisma.dinaboxImport.create({ data: { projectId: proj.id, dinaboxId: '0717815036', source: 'arquivo', raw: { woodwork: [] }, createdById: adm.id } });
    await api().patch(`/api/board/cards/${card.id}`).set(as('vend')).send({ dinaboxCode: '0717815036', saleValue: '30.000,00', dueDate: '2027-01-20' }).expect(200);
    await api().post(`/api/board/cards/${card.id}/move`).set(as('vend')).send({ columnId: med.id }).expect(201);

    // Prévia do projeto no cartão: módulos e materiais do último arquivo do Dinabox.
    await prisma.dinaboxImport.create({ data: { projectId: proj.id, dinaboxId: '0717815036', source: 'arquivo', createdById: adm.id, raw: {
      project_id: '0717815036', project_author: '123',
      woodwork: [{ mid: 'M1', ref: '1', name: 'Armário', qt: 1, width: 800, height: 2100, thickness: 550, thumbnail: 'https://x/sem_imagem.png',
        parts: [{ id: '99', count: 2, material_name: 'Branco TX', thickness: 15, material_thumbnail: 'https://x/branco.jpg' }] }],
    } } });
    const prev = (await api().get(`/api/board/cards/${card.id}/dinabox`).set(as('vend')).expect(200)).body;
    expect(prev).toMatchObject({ found: true, pieces: 2 });
    expect(prev.modules[0]).toMatchObject({ name: 'Armário', widthMm: 800, pieces: 2, thumbnail: null });
    expect(prev.modules[0].viewerUrl).toContain('qrcode=0717815036-M1-99-123');
    expect(prev.materials[0]).toMatchObject({ name: 'Branco TX 15mm', pieces: 2 });

    // Vendedor manda para aprovação pelo cartão; os chefes vêm para o botão do WhatsApp e o cartão vai para a coluna.
    const sent = (await api().post(`/api/board/cards/${card.id}/aprovacao`).set(as('vend')).send({}).expect(201)).body;
    expect(sent.notify.map((p: any) => p.name)).toEqual(['Michael']);
    let full = (await api().get(`/api/board/cards/${card.id}`).set(as('vend')).expect(200)).body;
    expect(full.column.id).toBe(apr.id);
    expect(full.approval).toMatchObject({ status: 'PENDENTE', price: 30000 });
    await api().post(`/api/board/cards/${card.id}/aprovacao`).set(as('vend')).send({}).expect(400);

    // Chefe aprova na tela de aprovação: o cartão anda para a fila de corte.
    await api().post(`/api/approvals/${full.approval.id}/approve`).set(as('adm')).send({}).expect(201);
    full = (await api().get(`/api/board/cards/${card.id}`).set(as('vend')).expect(200)).body;
    expect(full.column.id).toBe(fila.id);
    expect(full.approval.status).toBe('APROVADO');
    expect(full.comments.some((c: any) => c.type === 'movido' && c.authorName === 'Sistema')).toBe(true);
    // Projetista não vê o valor da aprovação.
    expect((await api().get(`/api/board/cards/${card.id}`).set(as('proj')).expect(200)).body.approval.price).toBeNull();

    // Aprovado: o caderno de montagem ganhou uma cópia; o cartão do projeto seguiu para a fila de corte.
    const copies = await prisma.boardCard.findMany({ where: { sourceCardId: card.id } });
    expect(copies).toHaveLength(1);
    const copy = copies[0];
    expect(copy).toMatchObject({ columnId: caderno.id, title: 'Closet Bruna', dinaboxCode: '0717815036', saleValue: null, queueDoneAt: null });
    full = (await api().get(`/api/board/cards/${card.id}`).set(as('vend')).expect(200)).body;
    expect(full.queueCopies).toMatchObject([{ id: copy.id, column: { name: 'Caderno de montagem' }, queueDoneAt: null }]);
    // A cópia não anda para os lados e nenhum cartão entra arrastado na fila.
    expect((await api().post(`/api/board/cards/${copy.id}/move`).set(as('proj')).send({ columnId: fila.id }).expect(400)).body.message).toContain('não anda');
    await api().post(`/api/board/cards/${card.id}/move`).set(as('vend')).send({ columnId: caderno.id }).expect(400);
    // O projetista marca pronto: sai da coluna e vai para a pastinha "Prontos"; o cartão do projeto fica sabendo.
    const done = (await api().post(`/api/board/cards/${copy.id}/pronto`).set(as('proj')).send({}).expect(201)).body;
    expect(done.queueDoneAt).toBeTruthy();
    let board = (await api().get('/api/board').set(as('proj')).expect(200)).body;
    expect(board.cards.some((c: any) => c.id === copy.id)).toBe(false);
    expect(board.queueDone[caderno.id]).toBe(1);
    const ready = (await api().get(`/api/board/columns/${caderno.id}/prontos?q=bruna`).set(as('proj')).expect(200)).body;
    expect(ready).toMatchObject([{ id: copy.id, sourceCard: { column: { name: 'Fila de corte' } } }]);
    expect((await api().get(`/api/board/columns/${caderno.id}/prontos?q=outro`).set(as('proj')).expect(200)).body).toEqual([]);
    expect((await prisma.boardComment.findMany({ where: { cardId: card.id, text: { contains: '"Caderno de montagem" pronto' } } }))).toHaveLength(1);
    // Voltar para a fila e aprovar de novo não cria outra cópia.
    await api().post(`/api/board/cards/${copy.id}/pronto`).set(as('proj')).send({ done: false }).expect(201);
    board = (await api().get('/api/board').set(as('proj')).expect(200)).body;
    expect(board.cards.some((c: any) => c.id === copy.id)).toBe(true);
    await api().post(`/api/board/cards/${card.id}/fila`).set(as('vend')).send({ columnId: caderno.id }).expect(201);
    expect(await prisma.boardCard.count({ where: { sourceCardId: card.id } })).toBe(1);
    // Cópia não conta no painel de vendas nem como cartão do projeto.
    expect((await api().get('/api/board/projeto/' + proj.id + '/cartoes').set(as('vend')).expect(200)).body.map((c: any) => c.id)).toEqual([card.id]);
    // Cartão antigo (aprovado antes da fila existir) vai para a fila à mão.
    const old = (await newCard(app.getHttpServer(), as('vend'), prisma, { columnId: fila.id, title: 'Cozinha antiga' }).expect(201)).body;
    const withQueue = (await api().post(`/api/board/cards/${old.id}/fila`).set(as('vend')).send({ columnId: caderno.id }).expect(201)).body;
    expect(withQueue.queueCopies).toHaveLength(1);
    await api().post(`/api/board/cards/${old.id}/fila`).set(as('vend')).send({ columnId: fila.id }).expect(400);
  });
  it('painel de vendas: venda fechada, negociação e a receber', async () => {
    const ini = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Proposta' }).expect(201)).body;
    const perd = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Declinados', lost: true }).expect(201)).body;
    const venda = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Negociado', sale: true }).expect(201)).body;
    const prod = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Produção' }).expect(201)).body;
    const team = (await api().get('/api/board/team').set(as('adm')).expect(200)).body as any[];
    const rafael = team.find((t) => t.name === 'Rafael').id;
    const mk = async (title: string, columnId: string, saleValue: string) =>
      (await newCard(app.getHttpServer(), as('vend'), prisma, { columnId, title, sellerId: rafael, saleValue }).expect(201)).body;
    const a = await mk('Cozinha Ana', ini.id, '20.000,00');
    await mk('Sala perdida', perd.id, '5.000,00');
    const c = await mk('Quarto Caio', ini.id, '10.000,00');
    // Andar para a coluna de venda (ou depois dela) fecha a venda.
    await api().post(`/api/board/cards/${c.id}/move`).set(as('vend')).send({ columnId: prod.id }).expect(201);
    // Financeiro: sem pagamento lançado, o projeto vendido fica com o alerta.
    let card = (await api().get(`/api/board/cards/${c.id}`).set(as('vend')).expect(200)).body;
    expect(card.financeMissing).toEqual(['pagamentos']);
    expect(card.finance).toMatchObject({ payments: [], total: 0 });
    await api().post(`/api/board/cards/${c.id}/pagamentos`).set(as('vend')).send({ description: '', amount: '10', date: '2026-12-10' }).expect(400);
    await api().post(`/api/board/cards/${c.id}/pagamentos`).set(as('vend')).send({ description: 'Entrada', amount: '0', date: '2026-12-10' }).expect(400);
    await api().post(`/api/board/cards/${c.id}/pagamentos`).set(as('vend')).send({ description: 'Entrada', amount: '10', date: '10/12/2026' }).expect(400);
    await api().post(`/api/board/cards/${c.id}/pagamentos`).set(as('proj')).send({ description: 'Entrada', amount: '10', date: '2026-12-10' }).expect(403);
    // Lançar não é receber: o pagamento fica "a receber" até alguém marcar.
    await api().post(`/api/board/cards/${c.id}/pagamentos`).set(as('vend')).send({ description: 'Saldo final', amount: '2.000,00', date: '2027-01-30' }).expect(201);
    let fin = (await api().post(`/api/board/cards/${c.id}/pagamentos`).set(as('vend')).send({ description: 'Entrada', amount: '4.000,00', date: '2026-12-10' }).expect(201)).body;
    expect(fin).toMatchObject({ total: 6000, received: 0, pending: 6000 });
    fin = (await api().post(`/api/board/cards/${c.id}/pagamentos`).set(as('vend')).send({ description: '2ª parcela', amount: '4000', date: '2026-12-20' }).expect(201)).body;
    expect(fin.payments.map((x: any) => x.description)).toEqual(['Entrada', '2ª parcela', 'Saldo final']); // por data
    const entrada = fin.payments[0];
    fin = (await api().patch(`/api/board/cards/${c.id}/pagamentos/${entrada.id}`).set(as('vend')).send({ received: true }).expect(200)).body;
    expect(fin).toMatchObject({ total: 10000, received: 4000, pending: 6000 });
    // Editar e excluir ficam no histórico do cartão.
    const saldo = fin.payments[2];
    fin = (await api().patch(`/api/board/cards/${c.id}/pagamentos/${saldo.id}`).set(as('vend')).send({ amount: '2.500,00' }).expect(200)).body;
    fin = (await api().delete(`/api/board/cards/${c.id}/pagamentos/${saldo.id}`).set(as('vend')).expect(200)).body;
    expect(fin.total).toBe(8000);
    const hist = (await prisma.boardComment.findMany({ where: { cardId: c.id, type: 'financeiro' }, orderBy: { createdAt: 'asc' } })).map((x) => x.text);
    expect(hist).toEqual(expect.arrayContaining([expect.stringContaining('marcado como RECEBIDO'), expect.stringContaining('R$ 2.000,00 → R$ 2.500,00'), expect.stringContaining('Pagamento excluído: Saldo final')]));
    card = (await api().get(`/api/board/cards/${c.id}`).set(as('vend')).expect(200)).body;
    expect(card.financeMissing).toBeNull();
    expect(card.paidValue).toBe(4000);
    // Projetista não vê valores nem pagamentos.
    expect((await api().get(`/api/board/cards/${c.id}`).set(as('proj')).expect(200)).body.finance).toBeNull();
    await api().get(`/api/board/cards/${c.id}/pagamentos`).set(as('proj')).expect(403);
    const mes = new Date().toISOString().slice(0, 7);
    const s = (await api().get(`/api/board/vendas?mes=${mes}`).set(as('vend')).expect(200)).body;
    expect(s.saleColumn.id).toBe(venda.id);
    expect(s.sold.map((r: any) => r.title)).toEqual(['Quarto Caio']);
    expect(s.totals.soldTotal).toBe(10000);
    expect(s.negotiating.map((r: any) => r.id)).toContain(a.id);
    expect(s.negotiating.some((r: any) => r.title === 'Sala perdida')).toBe(false);
    expect(s.receivable).toEqual([expect.objectContaining({ title: 'Quarto Caio', saleValue: 10000, paidValue: 4000 })]);
    expect(s.totals.receivable).toBe(6000);
    expect(s.sellers.find((x: any) => x.name === 'Rafael')).toMatchObject({ soldCount: 1, soldTotal: 10000, receivable: 6000 });
    expect(s.months).toHaveLength(12);
    // Só uma coluna de venda.
    await api().patch(`/api/board/columns/${prod.id}`).set(as('adm')).send({ sale: true }).expect(200);
    const b = (await api().get('/api/board').set(as('adm')).expect(200)).body;
    expect(b.columns.filter((k: any) => k.sale).map((k: any) => k.id)).toEqual([prod.id]);
    // Projetista não vê o painel.
    await api().get('/api/board/vendas').set(as('proj')).expect(403);
  });
  it('anexos do Trello: chave/token colados no sistema, baixa os arquivos', async () => {
    const http = await import('http');
    const KEY = 'a'.repeat(32);
    const TOKEN = 'T'.repeat(64);
    const seen: string[] = [];
    const srv = http.createServer((req, res) => {
      seen.push(String(req.headers.authorization));
      if (req.headers.authorization !== `OAuth oauth_consumer_key="${KEY}", oauth_token="${TOKEN}"`) { res.statusCode = 401; return res.end('no'); }
      if (req.url!.startsWith('/1/members/me')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ fullName: 'Michael Trello' })); }
      if (req.url!.endsWith('/download/projeto.pdf')) { res.setHeader('Content-Type', 'application/pdf'); return res.end(Buffer.from('%PDF-1.4 teste')); }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    process.env.TRELLO_API_URL = `http://127.0.0.1:${(srv.address() as any).port}`;
    try {
      const col = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Anexos' }).expect(201)).body;
      const card = (await newCard(app.getHttpServer(), as('adm'), prisma, { columnId: col.id, title: 'Cartão do Trello' }).expect(201)).body;
      const base = 'https://trello.com/1/cards/678e404a831d3ffa8044b3ac/attachments/';
      await prisma.boardAttachment.createMany({ data: [
        { cardId: card.id, fileName: 'projeto.pdf', url: `${base}68dacead05305c138751be40/download/projeto.pdf` },
        { cardId: card.id, fileName: 'sumiu.pdf', url: `${base}68dacead05305c138751be41/download/sumiu.pdf` },
        { cardId: card.id, fileName: 'Drive', url: 'https://drive.google.com/x' },
      ] });
      await api().post('/api/board/trello/anexos/baixar').set(as('adm')).send({}).expect(400);
      await api().put('/api/board/trello/acesso').set(as('adm')).send({ apiKey: KEY, token: 'X'.repeat(64) }).expect(400);
      const st = (await api().put('/api/board/trello/acesso').set(as('adm')).send({ apiKey: KEY, token: TOKEN }).expect(200)).body;
      expect(st).toMatchObject({ configured: true, memberName: 'Michael Trello', pending: 2 });
      expect(JSON.stringify(st)).not.toContain(TOKEN);
      const r = (await api().post('/api/board/trello/anexos/baixar').set(as('adm')).send({ limit: 10 }).expect(201)).body;
      expect(r).toMatchObject({ downloaded: 1, pending: 0, failed: 1, done: 1 });
      expect(r.errors[0]).toMatchObject({ fileName: 'sumiu.pdf', error: 'o arquivo não existe mais no Trello' });
      const full = (await api().get(`/api/board/cards/${card.id}`).set(as('adm')).expect(200)).body;
      const pdf = full.attachments.find((a: any) => a.fileName === 'projeto.pdf');
      expect(pdf).toMatchObject({ url: null, mimeType: 'application/pdf' });
      const file = await api().get(`/api/board/attachments/${pdf.id}`).set(as('adm')).expect(200);
      expect(Buffer.from(file.body).toString()).toContain('%PDF-1.4');
      expect(full.attachments.find((a: any) => a.fileName === 'Drive').url).toBe('https://drive.google.com/x');
      // Vendedor não mexe no acesso do Trello.
      await api().get('/api/board/trello/anexos').set(as('vend')).expect(403);
    } finally {
      srv.close();
      delete process.env.TRELLO_API_URL;
    }
  });
  it('sincroniza com o Trello: novidades de lá entram, o que foi feito aqui não é desfeito', async () => {
    const http = await import('http');
    const id = (n: number) => n.toString(16).padStart(24, '0');
    const KEY = 'b'.repeat(32);
    const TOKEN = 'S'.repeat(64);
    const board: any = {
      id: id(1), name: 'Móveis planejados',
      lists: [{ id: id(10), name: 'Projeto de venda', closed: false, pos: 1 }, { id: id(11), name: 'Executivo (Samara)', closed: false, pos: 2 }, { id: id(12), name: 'Montagem', closed: false, pos: 3 }],
      cards: [
        { id: id(100), name: 'Cozinha Trello', desc: '', closed: false, idList: id(10), pos: 1, due: null, idMembers: [], idLabels: [], idChecklists: [], attachments: [], shortUrl: 'https://trello.com/c/x' },
        { id: id(101), name: 'Sala Trello', desc: '', closed: false, idList: id(10), pos: 2, due: null, idMembers: [], idLabels: [], idChecklists: [], attachments: [] },
      ],
      labels: [{ id: id(20), name: 'URGENTE', color: 'red' }],
      members: [],
      checklists: [{ id: id(30), idCard: id(100), name: 'Checklist VENDA', pos: 1, checkItems: [{ id: id(31), name: 'Contrato assinado', state: 'incomplete', pos: 1 }] }],
      actions: [],
    };
    const srv = http.createServer((req, res) => {
      if (req.headers.authorization !== `OAuth oauth_consumer_key="${KEY}", oauth_token="${TOKEN}"`) { res.statusCode = 401; return res.end(); }
      res.setHeader('Content-Type', 'application/json');
      const u = req.url!;
      if (u.startsWith('/1/members/me/boards')) return res.end(JSON.stringify([{ id: board.id, name: board.name, url: 'https://trello.com/b/x', closed: false }]));
      if (u.startsWith('/1/members/me')) return res.end(JSON.stringify({ fullName: 'Michael' }));
      if (u.startsWith(`/1/boards/${board.id}?fields=name&lists`)) return res.end(JSON.stringify(board));
      if (u.startsWith(`/1/boards/${board.id}`)) return res.end(JSON.stringify({ id: board.id, name: board.name }));
      res.statusCode = 404; res.end('{}');
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    process.env.TRELLO_API_URL = `http://127.0.0.1:${(srv.address() as any).port}`;
    try {
      await api().put('/api/board/trello/acesso').set(as('adm')).send({ apiKey: KEY, token: TOKEN }).expect(200);
      expect((await api().get('/api/board/trello/quadros').set(as('adm')).expect(200)).body[0].name).toBe('Móveis planejados');
      const st = (await api().patch('/api/board/trello/sincronizar').set(as('adm')).send({ boardId: board.id, enabled: true, minutes: 5 }).expect(200)).body;
      expect(st.sync).toMatchObject({ boardName: 'Móveis planejados', enabled: true, minutes: 5 });

      let r = (await api().post('/api/board/trello/sincronizar').set(as('adm')).expect(201)).body;
      expect(r).toMatchObject({ cards: 2, columns: 4, moved: 0 });
      const card = async (t: string) => prisma.boardCard.findUniqueOrThrow({ where: { trelloId: t }, include: { column: true, comments: true, checklists: { include: { items: true } } } });
      const sala = await card(id(101));
      // Alguém move a "Sala" pelo sistema; no Trello ela continua parada: a sincronização não desfaz.
      const exec = await prisma.boardColumn.findUniqueOrThrow({ where: { trelloId: id(11) } });
      await api().post(`/api/board/cards/${sala.id}/move`).set(as('adm')).send({ columnId: exec.id }).expect(201);

      // No Trello: a Cozinha vai para Montagem, ganha prazo, etiqueta URGENTE, comentário e o item do checklist é marcado.
      const coz = board.cards[0];
      coz.idList = id(12); coz.due = '2027-02-10T15:00:00.000Z'; coz.idLabels = [id(20)]; coz.name = 'Cozinha Trello (final)';
      board.checklists[0].checkItems[0].state = 'complete';
      board.actions.push({ id: id(40), type: 'commentCard', date: '2026-12-09T10:00:00.000Z', data: { card: { id: coz.id }, text: 'Cliente aprovou' }, memberCreator: { fullName: 'Pablo' } });
      coz.attachments.push({ name: 'contrato.pdf', url: `https://trello.com/1/cards/${coz.id}/attachments/${id(50)}/download/contrato.pdf` });
      board.cards.push({ id: id(102), name: 'Closet novo', desc: '', closed: false, idList: id(10), pos: 3, due: null, idMembers: [], idLabels: [], idChecklists: [], attachments: [] });

      r = (await api().post('/api/board/trello/sincronizar').set(as('adm')).expect(201)).body;
      expect(r).toMatchObject({ cards: 1, moved: 1, updated: 1, comments: 1, attachments: 1, checks: 1 });
      const c2 = await card(id(100));
      expect(c2.column.trelloId).toBe(id(12));
      expect(c2).toMatchObject({ title: 'Cozinha Trello (final)', priority: 'URGENTE' });
      expect(c2.dueDate!.toISOString().slice(0, 10)).toBe('2027-02-10');
      expect(c2.comments.some((x) => x.text === 'Cliente aprovou' && x.authorName === 'Pablo')).toBe(true);
      expect(c2.checklists.find((x) => x.name === 'Checklist VENDA')!.items.find((x) => x.text === 'Contrato assinado')!.done).toBe(true);
      expect((await card(id(101))).columnId).toBe(exec.id);

      // De novo, sem mudança no Trello: nada duplica.
      r = (await api().post('/api/board/trello/sincronizar').set(as('adm')).expect(201)).body;
      expect(r).toMatchObject({ cards: 0, moved: 0, updated: 0, comments: 0, attachments: 0, checks: 0 });

      // Cartão excluído no sistema não volta na próxima sincronização.
      const closet = await card(id(102));
      await api().delete(`/api/board/cards/${closet.id}`).set(as('adm')).send({ reason: 'repetido', password: 'senha-forte-1' }).expect(200);
      r = (await api().post('/api/board/trello/sincronizar').set(as('adm')).expect(201)).body;
      expect(r.cards).toBe(0);
      expect(await prisma.boardCard.count({ where: { trelloId: id(102) } })).toBe(0);
    } finally {
      srv.close();
      delete process.env.TRELLO_API_URL;
    }
  });
  it('arquiva sozinho 30 dias depois de concluído, sem apagar nada', async () => {
    const { BoardArchiveService } = await import('../src/board/archive.service');
    const arch = app.get(BoardArchiveService);
    const work = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Montagem' }).expect(201)).body;
    const done = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Concluído', done: true }).expect(201)).body;
    const mk = async (title: string) => (await newCard(app.getHttpServer(), as('vend'), prisma, { columnId: work.id, title, clientName: `Cliente ${title}` }).expect(201)).body;
    const old = await mk('Closet Antigo');
    const recent = await mk('Cozinha Recente');
    const back = await mk('Sala Voltou');
    for (const c of [old, recent, back]) await api().post(`/api/board/cards/${c.id}/move`).set(as('vend')).send({ columnId: done.id }).expect(201);
    const daysAgo = (n: number) => new Date(Date.now() - n * 86400000);
    await prisma.boardCard.update({ where: { id: old.id }, data: { completedAt: daysAgo(31) } });
    await prisma.boardCard.update({ where: { id: recent.id }, data: { completedAt: daysAgo(29) } });
    await prisma.boardCard.update({ where: { id: back.id }, data: { completedAt: daysAgo(40) } });
    // Saiu dos concluídos antes de arquivar: a contagem para.
    await api().post(`/api/board/cards/${back.id}/move`).set(as('vend')).send({ columnId: work.id }).expect(201);
    await prisma.cardPayment.create({ data: { cardId: old.id, description: 'Entrada', amount: 100, date: new Date('2026-11-01') } });

    expect(await arch.run()).toBe(1);
    expect(await arch.run()).toBe(0); // uma vez só
    const o = await prisma.boardCard.findUniqueOrThrow({ where: { id: old.id }, include: { payments: true } });
    expect(o).toMatchObject({ archived: true, columnId: done.id });
    expect(o.archivedAt).not.toBeNull();
    expect(o.payments).toHaveLength(1);
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: recent.id } })).archived).toBe(false);
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: back.id } })).archived).toBe(false);
    const b = (await api().get('/api/board').set(as('adm')).expect(200)).body;
    expect(b.cards.map((c: any) => c.id)).not.toContain(old.id);

    // Área de arquivados: busca por nome, cliente, número e data.
    const find = async (qs: string) => (await api().get(`/api/board/arquivados?${qs}`).set(as('proj')).expect(200)).body;
    expect((await find('q=antigo')).rows.map((r: any) => r.id)).toEqual([old.id]);
    expect((await find('q=cliente%20closet')).rows.map((r: any) => r.id)).toEqual([old.id]);
    expect((await find(`q=%23${old.number}`)).rows.map((r: any) => r.id)).toEqual([old.id]);
    expect((await find('q=cozinha')).total).toBe(0);
    const d = daysAgo(31).toISOString().slice(0, 10);
    expect((await find(`de=${d}&ate=${d}`)).rows.map((r: any) => r.id)).toContain(old.id);
    expect((await find(`q=antigo`)).rows[0]._count).toMatchObject({ payments: 1 });

    // Restaurar: volta ao quadro e a contagem recomeça (não é arquivado de novo na hora).
    await api().patch(`/api/board/cards/${old.id}`).set(as('vend')).send({ archived: false }).expect(200);
    expect(await arch.run()).toBe(0);
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: old.id } })).archived).toBe(false);
  });

  it('meu perfil: cada um troca nome, WhatsApp e senha', async () => {
    await api().patch('/api/auth/perfil').set(as('proj')).send({ currentPassword: 'errada', newPassword: 'nova-senha-123' }).expect(400);
    await api().patch('/api/auth/perfil').set(as('proj')).send({ currentPassword: 'senha-forte-1', newPassword: 'curta' }).expect(400);
    const p = (await api().patch('/api/auth/perfil').set(as('proj')).send({ name: 'Samara B.', phone: '(38) 99111-2222' }).expect(200)).body;
    expect(p).toMatchObject({ name: 'Samara B.', phone: '5538991112222' });
    expect(p.passwordHash).toBeUndefined();
    await api().patch('/api/auth/perfil').set(as('proj')).send({ currentPassword: 'senha-forte-1', newPassword: 'nova-senha-123' }).expect(200);
    await api().post('/api/auth/login').send({ email: 'proj@teste', password: 'senha-forte-1' }).expect(401);
    await api().post('/api/auth/login').send({ email: 'proj@teste', password: 'nova-senha-123' }).expect(200);
  });

  it('cartão novo sem os obrigatórios não é criado e diz o que falta', async () => {
    const col = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Obrigatórios' }).expect(201)).body;
    const r = await api().post('/api/board/cards').set(as('vend')).send({ columnId: col.id, title: 'Só o nome' }).expect(400);
    expect(r.body.missing).toEqual(['Cliente', 'Ambiente', 'Vendedor', 'Data de entrega', 'Pelo menos um anexo', 'Prioridade', 'Projetista']);
    expect(r.body.message).toContain('O cartão não foi criado');
    expect(await prisma.boardCard.count({ where: { columnId: col.id } })).toBe(0);
    // Tudo preenchido mas sem anexo: ainda não.
    const t = await prisma.teamMember.findMany({ take: 2 });
    const r2 = await api().post('/api/board/cards').set(as('vend')).field('dados', JSON.stringify({
      columnId: col.id, title: 'Cozinha', clientName: 'Ana', environments: ['Cozinha'], sellerId: t[0].id, designerId: t[1].id, dueDate: '2027-01-10', priority: 'ALTA',
    })).expect(400);
    expect(r2.body.missing).toEqual(['Pelo menos um anexo']);
  });

  it('botão APROVAR: senha só do administrador, cartão só anda para frente depois de aprovado', async () => {
    const a = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Aprovar A', approval: true }).expect(201)).body;
    const b = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Aprovar B', approval: true }).expect(201)).body;
    const c = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Aprovar C' }).expect(201)).body;
    const d = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Aprovar D (GCODE)' }).expect(201)).body;
    const card = await prisma.boardCard.create({ data: { columnId: b.id, position: 1, title: 'Sala Ana' } });
    const move = (k: string, columnId: string) => api().post(`/api/board/cards/${card.id}/move`).set(as(k)).send({ columnId });
    // Sem senha criada: anda livre (como antes).
    await move('vend', a.id).expect(201);
    await move('vend', b.id).expect(201);
    expect((await api().get('/api/board').set(as('vend')).expect(200)).body.approveRule).toBe(false);
    // Só o administrador cria a senha.
    await api().put('/api/board/senha-aprovacao').set(as('vend')).send({ password: 'abc123' }).expect(403);
    await api().put('/api/board/senha-aprovacao').set(as('adm')).send({ password: '12' }).expect(400);
    expect((await api().put('/api/board/senha-aprovacao').set(as('adm')).send({ password: 'abc123' }).expect(200)).body.active).toBe(true);
    // Ligado: sem aprovar não avança; para trás nunca.
    expect((await move('vend', c.id).expect(400)).body.message).toContain('APROVAR');
    expect((await move('vend', a.id).expect(400)).body.message).toContain('só anda para frente');
    await api().post(`/api/board/cards/${card.id}/aprovar`).set(as('vend')).send({ password: 'errada' }).expect(403);
    const ok = (await api().post(`/api/board/cards/${card.id}/aprovar`).set(as('vend')).send({ password: 'abc123' }).expect(201)).body;
    expect(ok.stageApprovedColumnId).toBe(b.id);
    expect(ok.stageApprovedBy).toBe('Rafael');
    await move('vend', a.id).expect(400);
    await move('vend', c.id).expect(201);
    // Na etapa nova a aprovação recomeça.
    const now = await prisma.boardCard.findUniqueOrThrow({ where: { id: card.id } });
    expect(now.stageApprovedColumnId).toBeNull();
    // C não precisa de aprovação: anda direto para a direita, e aprovar ali não faz sentido.
    await api().post(`/api/board/cards/${card.id}/aprovar`).set(as('vend')).send({ password: 'abc123' }).expect(400);
    await move('vend', d.id).expect(201);
    await move('vend', c.id).expect(400);
    // Nem o administrador volta.
    await move('adm', b.id).expect(400);
    // Desligar: volta ao normal.
    await api().delete('/api/board/senha-aprovacao').set(as('adm')).expect(200);
    await move('vend', a.id).expect(201);
  });

  it('fila do caderno: cópia igual ao entrar na Fila de corte, João conclui, Samara aprova, Prontos arquiva em 30 dias', async () => {
    const corte = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Fila de corte X' }).expect(201)).body;
    const antes = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'GCODE X' }).expect(201)).body;
    const projUser = await prisma.user.findUniqueOrThrow({ where: { email: 'proj@teste' } });
    const samara = (await prisma.teamMember.findFirst({ where: { userId: projUser.id } }))
      ?? (await prisma.teamMember.create({ data: { name: 'Samara Teste', userId: projUser.id, phone: '38999990000' } }));
    const cad = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Caderno X', queue: true, queueFromColumnId: corte.id, reviewerIds: [samara.id] }).expect(201)).body;
    expect(cad.queueFromColumnId).toBe(corte.id);
    const card = await prisma.boardCard.create({
      data: { columnId: antes.id, position: 1, title: 'Cozinha Caderno', checklists: { create: { name: 'Lista', position: 1, items: { create: { text: 'item', position: 1, done: true } } } },
        attachments: { create: { fileName: 'a.pdf', url: 'https://exemplo/a.pdf' } } },
    });
    await api().post(`/api/board/cards/${card.id}/move`).set(as('vend')).send({ columnId: corte.id }).expect(201);
    const copy = await prisma.boardCard.findFirstOrThrow({ where: { sourceCardId: card.id, columnId: cad.id }, include: { checklists: { include: { items: true } }, attachments: true } });
    expect(copy.checklists[0].items[0]).toMatchObject({ text: 'item', done: true });
    expect(copy.attachments[0].fileName).toBe('a.pdf');
    // Sem aprovação não dá "Pronto" direto; João conclui, só Samara (ou admin) aprova.
    await api().post(`/api/board/cards/${copy.id}/pronto`).set(as('vend')).send({ done: true }).expect(400);
    const sub = (await api().post(`/api/board/cards/${copy.id}/concluir`).set(as('vend')).expect(201)).body;
    expect(sub.reviewers[0].phone).toBe(samara.phone);
    expect(sub.waText).toContain('aprove');
    await api().post(`/api/board/cards/${copy.id}/aprovar-fila`).set(as('vend')).send({ ok: true }).expect(400);
    await api().post(`/api/board/cards/${copy.id}/aprovar-fila`).set(as('proj')).send({ ok: false }).expect(201);
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: copy.id } })).queueSubmittedAt).toBeNull();
    await api().post(`/api/board/cards/${copy.id}/concluir`).set(as('vend')).expect(201);
    await api().post(`/api/board/cards/${copy.id}/aprovar-fila`).set(as('proj')).send({ ok: true }).expect(201);
    expect((await api().get(`/api/board/columns/${cad.id}/prontos`).set(as('vend')).expect(200)).body.map((c: any) => c.id)).toContain(copy.id);
    // 30 dias na pastinha Prontos: arquivado.
    await prisma.boardCard.update({ where: { id: copy.id }, data: { queueDoneAt: new Date(Date.now() - 31 * 86400000) } });
    const { BoardArchiveService } = await import('../src/board/archive.service');
    await app.get(BoardArchiveService).run();
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: copy.id } })).archived).toBe(true);
    // Cartão do projeto que estava no Caderno (de antes): não sai arrastado; o sistema o leva adiante e deixa a cópia.
    const velho = await prisma.boardCard.create({ data: { columnId: cad.id, position: 5, title: 'Antigo no caderno' } });
    await api().post(`/api/board/cards/${velho.id}/move`).set(as('vend')).send({ columnId: antes.id }).expect(400);
    const { BoardEventsService } = await import('../src/board/board-events.service');
    expect(await app.get(BoardEventsService).releaseOriginals()).toBe(1);
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: velho.id } })).columnId).not.toBe(cad.id);
    expect(await prisma.boardCard.count({ where: { sourceCardId: velho.id, columnId: cad.id } })).toBe(1);
  });

  it('excluir cartão: só com a senha de login de um administrador; o resto continua', async () => {
    await prisma.user.update({ where: { email: 'adm@teste' }, data: { passwordHash: await bcrypt.hash('senha-do-chefe', 4) } });
    const prov = await prisma.user.create({ data: { email: 'adm2@teste', name: 'Novo', role: 'ADMIN', mustChangePassword: true, passwordHash: await bcrypt.hash('provisoria-1', 4) } });
    const op = await prisma.user.create({ data: { email: 'mont@teste', name: 'Mont', role: 'MONTADOR', passwordHash: await bcrypt.hash('senha-forte-1', 4) } });
    tok.mont = (await api().post('/api/auth/login').send({ email: 'mont@teste', password: 'senha-forte-1' }).expect(200)).body.token;
    const col = await prisma.boardColumn.findFirstOrThrow({ where: { queue: false, archived: false } });
    const card = await prisma.boardCard.create({
      data: {
        columnId: col.id, position: 1, title: 'Cartão errado', dinaboxCode: '999',
        comments: { create: { type: 'comentario', text: 'oi' } },
        payments: { create: { description: 'Entrada', amount: 100, date: new Date(), receivedAt: new Date() } },
      },
    });
    const copy = await prisma.boardCard.create({ data: { columnId: col.id, position: 2, title: 'Cópia', sourceCardId: card.id } });
    await prisma.project.create({ data: { code: '999', name: 'Fica' } });
    const url = `/api/board/cards/${card.id}`;
    await api().get(`${url}/exclusao`).set(as('mont')).expect(403);
    await api().delete(url).set(as('mont')).send({ reason: 'teste', password: 'senha-do-chefe' }).expect(403);
    expect((await api().get(`${url}/exclusao`).set(as('vend')).expect(200)).body).toMatchObject({ comments: 1, payments: 1, received: 1, copies: 1 });

    const del = (k: string, body: any) => api().delete(url).set(as(k)).send(body);
    await del('vend', { password: 'senha-do-chefe' }).expect(400); // sem motivo
    await del('vend', { reason: 'repetido' }).expect(400); // sem senha
    await del('vend', { reason: 'repetido', password: 'senha-forte-1' }).expect(403); // a própria senha não serve
    await del('vend', { reason: 'repetido', password: 'provisoria-1' }).expect(403); // senha provisória não serve
    expect(await prisma.boardCard.count({ where: { id: card.id } })).toBe(1);
    // Cinco erros travam por 15 minutos, mesmo com a senha certa depois.
    for (let i = 0; i < 5; i++) await del('proj', { reason: 'repetido', password: 'errada' }).expect(403);
    await del('proj', { reason: 'repetido', password: 'senha-do-chefe' }).expect(429);

    await del('vend', { reason: 'repetido', password: 'senha-do-chefe' }).expect(200);
    expect(await prisma.boardCard.count({ where: { id: { in: [card.id, copy.id] } } })).toBe(0);
    expect(await prisma.project.count({ where: { code: '999' } })).toBe(1);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'excluir-cartao', entityId: card.id } });
    expect(log.details).toMatchObject({ motivo: 'repetido', liberadoPor: 'Michael' });
    expect(JSON.stringify(log.details)).not.toContain('senha-do-chefe');
    await prisma.user.deleteMany({ where: { id: { in: [prov.id] } } });
    await prisma.user.update({ where: { id: op.id }, data: { active: false } });
  });

  it('etiquetas: só o administrador cria, muda e apaga; mudar vale em todos os cartões', async () => {
    const card = (await newCard(app.getHttpServer(), as('adm'), prisma, { columnId: (await prisma.boardColumn.findFirstOrThrow({ where: { queue: false } })).id, title: 'Etiqueta Teste' }).expect(201)).body;
    const url = '/api/board/etiquetas';
    const mark = (labels: string[]) => api().patch(`/api/board/cards/${card.id}`).set(as('vend')).send({ labels });
    await api().post(url).set(as('vend')).send({ name: 'VIP', color: '#dc2626' }).expect(403);
    await mark(['VIP']).expect(400);
    await api().post(url).set(as('adm')).send({ name: '  Cliente   VIP ', color: '#DC2626' }).expect(201);
    await api().post(url).set(as('adm')).send({ name: 'cliente vip', color: '#dc2626' }).expect(409);
    await api().post(url).set(as('adm')).send({ name: 'Aguardando cancelamento', color: '#dc2626' }).expect(400);
    await api().post(url).set(as('adm')).send({ name: 'Sem cor', color: 'red' }).expect(400);
    expect((await mark(['CLIENTE VIP']).expect(200)).body.labels).toEqual(['Cliente VIP']);

    // Etiqueta que veio do Trello aparece na lista mesmo sem cor e pode ganhar uma.
    await prisma.boardCard.update({ where: { id: card.id }, data: { labels: ['Cliente VIP', 'Do Trello'] } });
    const list = (await api().get(url).set(as('vend')).expect(200)).body;
    expect(list).toEqual(expect.arrayContaining([{ name: 'Cliente VIP', color: '#dc2626', uses: 1 }, { name: 'Do Trello', color: null, uses: 1 }]));
    await api().put(url).set(as('vend')).send({ name: 'Do Trello', newName: 'X', color: '#16a34a' }).expect(403);
    await api().put(url).set(as('adm')).send({ name: 'Do Trello', newName: 'cliente vip', color: '#16a34a' }).expect(409);
    await api().put(url).set(as('adm')).send({ name: 'Do Trello', newName: 'Obra atrasada', color: '#16a34a' }).expect(200);
    const board = (await api().get('/api/board').set(as('vend')).expect(200)).body;
    expect(board.cards.find((c: any) => c.id === card.id).labels).toEqual(['Cliente VIP', 'Obra atrasada']);
    expect(board.labelColors).toMatchObject({ 'Cliente VIP': '#dc2626', 'Obra atrasada': '#16a34a' });

    await api().delete(url).set(as('vend')).send({ name: 'Cliente VIP' }).expect(403);
    await api().delete(url).set(as('adm')).send({ name: 'Cliente VIP' }).expect(200);
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: card.id } })).labels).toEqual(['Obra atrasada']);
    await api().delete(url).set(as('adm')).send({ name: 'Cliente VIP' }).expect(404);
  });
});
