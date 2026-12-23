/**
 * Dinabox: cadastro do Speedy, busca do projeto pela API (servidor falso no lugar do Dinabox) ou pelo pedido.json,
 * itens por etapa e lista combinada.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_dinabox_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

const PEDIDO = readFileSync(join(__dirname, 'fixtures/dinabox/pedido-0717815036.json'));

// Pedaço do cadastro do Speedy no formato do cadastro-speedy.json.
const CADASTRO = {
  formato: 'speedy-cadastro-v1',
  operacoes: [{ name: 'Corte', sequence: 10, setor: 'Máquinas' }, { name: 'Almoxarifado', sequence: null }, { name: 'Chapas e Fitas de borda', sequence: null }, { name: 'Pré Montagem', sequence: null }],
  produtos: [
    { cod: 6, code: 'PC_GEN', name: 'PEÇA GENÉRICA', kind: 'F', family: 'Geral', unit: 'un', location: null, stock: 0, reserved: 0, reorder_point: 0 },
    { cod: 7, code: 'PREMONT', name: 'MÓDULO', kind: 'F', family: 'Geral', unit: 'un', location: null, stock: 0, reserved: 0, reorder_point: 0 },
    { cod: 32, code: 'CH15_BRANCO TX', name: 'CHAPA 15MM BRANCO TX', kind: 'C', family: 'MDF', unit: 'm2', location: null, stock: 0, reserved: 22, reorder_point: 0 },
    { cod: 38, code: 'PAR40X45', name: 'PARAFUSO 4.0 X 45 MM', kind: 'C', family: 'Geral', unit: 'un', location: 'G3', stock: 3852, reserved: 0, reorder_point: 1000 },
    { cod: 210, code: 'DOB_DIV_RETA_AMORT', name: 'DOBRADIÇA 25', kind: 'C', family: 'Geral', unit: 'un', location: 'H6', stock: 500, reserved: 0, reorder_point: 0 },
    { cod: 255, code: 'DOB_DIV_RETA_AMORT', name: 'DOBRADIÇA 35', kind: 'C', family: 'Geral', unit: 'un', location: null, stock: 31, reserved: 10, reorder_point: 0 },
  ],
  roteiros: [
    { product_cod: 6, name: 'Peça genérica |S/GRUPO|', operation: 'Corte', packaging: 1, notes: null },
    { product_cod: 7, name: 'Módulo', operation: 'Pré Montagem', packaging: 1, notes: null },
    { product_cod: 32, name: 'Chapa 15mm Branco TX', operation: 'Chapas e Fitas de borda', packaging: 0, notes: null },
    { product_cod: 38, name: 'Parafuso 4.0 x 45 mm%', operation: 'Almoxarifado', packaging: 1, notes: null },
  ],
  regras: [
    { sort: 112, criterio: 'A referência é igual a...', value: 'MODULO_GEN', condicao2: null, valor_condicao2: null, block: false, new_reference: 'PREMONT', new_kind: 'FABRICADO' },
    { sort: 117, criterio: 'A referência é igual a...', value: 'MODULO_GEN', condicao2: 'A descrição começa com...', valor_condicao2: 'Itens Personalizados', block: true },
    { sort: 129, criterio: 'A descrição começa com...', value: 'Parafuso 4.0 x 45', condicao2: null, block: false, new_reference: 'PAR40x45', new_kind: 'COMPRADO' },
    { sort: 200, criterio: 'Critério que não existe', value: 'x', condicao2: null, block: true },
  ],
};

describe('Dinabox (banco real)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let adminDb: PrismaClient;
  let fake: Server;
  const tok: Record<string, string> = {};
  const seen: { token?: string; auth?: string; project?: string } = {};

  beforeAll(async () => {
    // Servidor no lugar do Dinabox: confere o login e devolve o pedido.json.
    fake = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (req.method === 'POST' && req.url === '/api/v1/token') {
          seen.token = body;
          const p = new URLSearchParams(body);
          if (p.get('username') === 'fabrica' && p.get('password') === 's3nha&Dinabox') {
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ token: 'tk-123' }));
          } else res.writeHead(401).end('{}');
          return;
        }
        if (req.url?.startsWith('/api/v1/project?')) {
          seen.auth = req.headers.authorization;
          seen.project = new URL(req.url, 'http://x').searchParams.get('project_id') ?? '';
          if (seen.project === '0717815036') res.writeHead(200, { 'Content-Type': 'application/json' }).end(PEDIDO);
          else res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"message":"not found"}');
          return;
        }
        res.writeHead(404).end();
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));
    process.env.DINABOX_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/api/v1`;

    adminDb = new PrismaClient({ datasources: { db: { url: dbUrl('postgres') } } });
    await adminDb.$executeRawUnsafe(`CREATE DATABASE "${DB_NAME}"`);
    execSync('npx prisma migrate deploy', { cwd: join(__dirname, '..'), env: { ...process.env, DATABASE_URL: TEST_DB }, stdio: 'ignore' });
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB } } });
    const hash = await bcrypt.hash('senha-forte-1', 4);
    for (const [k, role] of [['adm', 'ADMIN'], ['proj', 'PROJETISTA'], ['op', 'OPERADOR_CNC']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'proj', 'op']) {
      tok[k] = (await request(app.getHttpServer()).post('/api/auth/login').send({ email: `${k}@teste`, password: 'senha-forte-1' }).expect(200)).body.token;
    }
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    fake?.close();
    await prisma?.$disconnect();
    await adminDb?.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
    await adminDb?.$disconnect();
  });

  const api = () => request(app.getHttpServer());
  const as = (k: string) => ({ Authorization: `Bearer ${tok[k]}` });

  it('importa o cadastro do Speedy sem duplicar ao reimportar', async () => {
    const file = Buffer.from(JSON.stringify(CADASTRO));
    await api().post('/api/catalog/import-speedy').set(as('proj')).attach('file', file, 'cadastro-speedy.json').expect(403);
    const r1 = await api().post('/api/catalog/import-speedy').set(as('adm')).attach('file', file, 'cadastro-speedy.json').expect(201);
    expect(r1.body).toMatchObject({ productsCreated: 6, productsUpdated: 0, rules: 4, inactiveRules: [200], unknownCriteria: ['Critério que não existe'] });
    const r2 = await api().post('/api/catalog/import-speedy').set(as('adm')).attach('file', file, 'cadastro-speedy.json').expect(201);
    expect(r2.body).toMatchObject({ productsCreated: 0, productsUpdated: 6 });
    const prods = (await api().get('/api/catalog/products').set(as('proj')).expect(200)).body;
    expect(prods).toHaveLength(6);
    expect(prods.filter((p: any) => p.duplicated).map((p: any) => p.code)).toEqual(['DOB_DIV_RETA_AMORT', 'DOB_DIV_RETA_AMORT']);
    expect(prods.find((p: any) => p.code === 'PAR40X45').routes[0]).toMatchObject({ name: 'Parafuso 4.0 x 45 mm', operation: 'Almoxarifado' });
    await api().post('/api/catalog/import-speedy').set(as('adm')).attach('file', Buffer.from('{"x":1}'), 'outro.json').expect(400);
  });

  it('guarda o login do Dinabox cifrado e busca o projeto pelo código', async () => {
    await api().post('/api/dinabox/projects').set(as('proj')).send({ code: '0717815036' }).expect(400); // sem login cadastrado
    await api().put('/api/dinabox/settings').set(as('proj')).send({ username: 'fabrica', password: 'x' }).expect(403);
    await api().put('/api/dinabox/settings').set(as('adm')).send({ username: 'fabrica', password: 'errada' }).expect(200);
    await api().post('/api/dinabox/settings/test').set(as('adm')).expect(502);
    const s = await api().put('/api/dinabox/settings').set(as('adm')).send({ username: 'fabrica', password: 's3nha&Dinabox' }).expect(200);
    expect(s.body).toEqual(expect.objectContaining({ username: 'fabrica', hasPassword: true }));
    expect(JSON.stringify(s.body)).not.toContain('s3nha');
    const row = await prisma.dinaboxSettings.findUnique({ where: { id: 1 } });
    expect(row!.passwordEnc).not.toContain('s3nha');
    await api().post('/api/dinabox/settings/test').set(as('adm')).expect(201);
    expect(new URLSearchParams(seen.token).get('password')).toBe('s3nha&Dinabox');

    await api().post('/api/dinabox/projects').set(as('op')).send({ code: '0717815036' }).expect(403);
    await api().post('/api/dinabox/projects').set(as('proj')).send({ code: 'abc' }).expect(400);
    await api().post('/api/dinabox/projects').set(as('proj')).send({ code: '123456789' }).expect(502);
    const r = await api().post('/api/dinabox/projects').set(as('proj')).send({ code: '0717815036' }).expect(201);
    expect(seen.auth).toBe('Bearer tk-123');
    expect(r.body).toMatchObject({ code: '0717815036', name: 'GUARDA ROUPA', client: 'DOUGLAS' });

    const it = (await api().get(`/api/dinabox/projects/${r.body.projectId}`).set(as('proj')).expect(200)).body;
    expect(it.project).toMatchObject({ code: '0717815036', modules: 5, author: 'Paracatu Madeiras' });
    expect(it.import.source).toBe('api');
    const group = (op: string) => it.groups.find((g: any) => g.operation === op);
    // Um módulo por linha, com ID e medidas (como na Pré Montagem do Speedy).
    expect(group('Pré Montagem').rows.map((r: any) => [r.reference, r.module.id, r.quantity])).toEqual([['PREMONT', 'M7', 1], ['PREMONT', 'M8', 1], ['PREMONT', 'M9', 1], ['PREMONT', 'M10', 1]]);
    expect(group('Almoxarifado').rows[0]).toMatchObject({ reference: 'PAR40x45', quantity: 60, location: 'G3', available: 3852, missing: false });
    expect(group('Chapas e Fitas de borda').rows[0]).toMatchObject({ reference: 'CH15_Branco TX', missing: true, available: -22 });
    expect(group('Corte').rows.reduce((a: number, x: any) => a + x.quantity, 0)).toBe(74); // todas as peças, sem cadastro de GAVETA neste teste
    expect(it.lines.find((l: any) => l.description === 'Itens Personalizados').blocked).toBe(true);
    // Fitas e o que não tem cadastro vão para "Conferir COMPRADO" com aviso.
    expect(group('Conferir COMPRADO').rows.find((x: any) => x.reference === 'FT19x0.45_Poente')).toMatchObject({ unit: 'm', warning: 'Referência sem cadastro' });
  });

  it('aceita o pedido.json enviado à mão e soma vários projetos', async () => {
    const r = await api().post('/api/dinabox/projects/file').set(as('proj')).attach('file', PEDIDO, 'pedido.json').expect(201);
    expect(r.body.code).toBe('0717815036');
    expect(await prisma.project.count()).toBe(1); // mesmo projeto: não duplica
    expect(await prisma.dinaboxImport.count()).toBe(2); // mas guarda as duas buscas
    await api().post('/api/dinabox/projects/file').set(as('proj')).attach('file', Buffer.from('{"a":1}'), 'x.json').expect(400);

    const other = JSON.parse(PEDIDO.toString());
    other.project_id = '1111111111';
    other.project_description = 'CLOSET';
    const r2 = await api().post('/api/dinabox/projects/file').set(as('proj')).attach('file', Buffer.from(JSON.stringify(other)), 'pedido.json').expect(201);
    const list = (await api().get('/api/dinabox/projects').set(as('proj')).expect(200)).body;
    expect(list.map((p: any) => p.code).sort()).toEqual(['0717815036', '1111111111']);
    const needs = (await api().post('/api/dinabox/needs').set(as('proj')).send({ projectIds: [r.body.projectId, r2.body.projectId] }).expect(201)).body;
    const par = needs.groups.find((g: any) => g.operation === 'Almoxarifado').rows[0];
    expect(par).toMatchObject({ reference: 'PAR40x45', quantity: 120, projects: ['0717815036', '1111111111'] });
  });

  it('cria o lote direto do Dinabox: mesma conferência do CSV, peças com código nosso', async () => {
    const proj = (await api().get('/api/dinabox/projects').set(as('proj')).expect(200)).body.find((p: any) => p.code === '0717815036');
    await api().post('/api/dinabox/lot').set(as('op')).send({ projectIds: [proj.id], lotCode: '900' }).expect(403);
    expect((await api().get('/api/dinabox/next-lot-code').set(as('proj')).expect(200)).body.code).toBe('1');
    // Sem aprovação dos chefes não vira lote (Michael, 08/12); pendente também não.
    const no = (await api().post('/api/dinabox/lot').set(as('proj')).send({ projectIds: [proj.id], lotCode: '900' }).expect(400)).body;
    expect(no.message).toContain('0717815036');
    const ap = (await api().post('/api/approvals').set(as('proj')).send({ projectId: proj.id }).expect(201)).body;
    await api().post('/api/dinabox/lot').set(as('proj')).send({ projectIds: [proj.id], lotCode: '900' }).expect(400);
    await api().post(`/api/approvals/${ap.id}/approve`).set(as('adm')).send({}).expect(201);
    // Tela Criar lote: aprovado sem lote aparece em "aguardando produção", com peças e módulos.
    const waiting = (await api().get('/api/dinabox/aguardando').set(as('proj')).expect(200)).body;
    expect(waiting.find((p: any) => p.id === proj.id)).toMatchObject({ code: '0717815036', pieces: 74 });
    const r = (await api().post('/api/dinabox/lot').set(as('proj')).send({ projectIds: [proj.id], lotCode: '900', name: 'Cozinha teste', dueDate: '2027-01-16', notes: 'urgente' }).expect(201)).body;
    expect(r).toMatchObject({ projectId: proj.id, pieces: 74 });
    const prev = (await api().get(`/api/imports/${r.importId}`).set(as('proj')).expect(200)).body;
    expect(prev.summary).toMatchObject({ lotCodes: ['900'], activeRows: 74 });
    // Igual ao CSV do Speedy: material desconhecido trava a confirmação até ser cadastrado.
    expect(prev.summary.unknownMaterials).toEqual(['Branco TX 15mm', 'Branco TX 6mm', 'Poente 15mm']);
    for (const [code, t] of [['Branco TX 15mm', 15], ['Branco TX 6mm', 6], ['Poente 15mm', 15]] as const) {
      await prisma.material.create({ data: { code, name: code, thicknessMm: t } });
    }
    const done = (await api().post(`/api/imports/${r.importId}/confirm`).set(as('proj')).send({ projectId: proj.id }).expect(201)).body;
    const lot = await prisma.lot.findUniqueOrThrow({ where: { id: done.lotId } });
    expect(lot).toMatchObject({ name: 'Cozinha teste', notes: 'urgente' });
    expect(lot.dueDate!.toISOString().slice(0, 10)).toBe('2027-01-16');
    expect((await api().get('/api/dinabox/aguardando').set(as('proj')).expect(200)).body.find((p: any) => p.id === proj.id)).toBeUndefined();
    const pieces = await prisma.piece.findMany({ where: { lotId: done.lotId }, orderBy: { externalId: 'asc' } });
    expect(pieces).toHaveLength(74);
    expect(pieces[0].externalId).toBe('500001');
    const div = pieces.find((p) => p.name === 'Divisoria')!;
    expect(div).toMatchObject({ moduleCode: 'M8', pieceCode: 'P3', materialRaw: 'Branco TX 15mm', edgeLeft: '0.45 Poente', drillingB: `b${div.externalId}` });
    expect([Number(div.lengthMm), Number(div.widthMm)]).toEqual([1920, 514]); // igual ao Lote 83_Corte.csv
    expect((div.machining as any).A.length).toBeGreaterThan(0);
    // Editar usinagens da peça (plano de corte): tira tudo da face A e põe um furo; tipo errado é recusado.
    const url = `/api/lots/${done.lotId}/pieces/${div.id}/machining`;
    await api().post(url).set(as('op')).send({ machining: {} }).expect(403);
    await api().post(url).set(as('proj')).send({ machining: { A: [{ t: 'F3', x: 1, y: 1, z: 1, d: 1 }] } }).expect(400);
    const m = { ...(div.machining as any), A: [{ t: 'F1', x: 25.7, y: 50, z: 1.2, d: 0.5 }] };
    expect((await api().post(url).set(as('proj')).send({ machining: m, note: 'teste' }).expect(201)).body.operations).toBe(1 + ((div.machining as any).B?.length ?? 0));
    const after = await prisma.piece.findUniqueOrThrow({ where: { id: div.id } });
    expect((after.machining as any).A).toEqual([{ t: 'F1', x: 25.7, y: 50, z: 1.2, d: 0.5, r1: '', r2: '' }]);
    expect(await prisma.auditLog.count({ where: { action: 'alterar_usinagens', entityId: div.id } })).toBe(1);
    // Retalhos escolhidos para o lote: o plano usa eles primeiro, mesmo sem "usar retalhos do estoque".
    const mat = await prisma.material.findFirstOrThrow({ where: { code: 'Branco TX 15mm' } });
    await prisma.sheetFormat.create({ data: { materialId: mat.id, lengthMm: 2750, widthMm: 1840 } });
    const mk = async (code: string, l: number, w: number) => prisma.offcut.create({ data: { code, materialId: mat.id, lengthMm: l, widthMm: w, createdById: (await prisma.user.findFirstOrThrow()).id } });
    const o1 = await mk('R-900001', 2000, 1200);
    const o2 = await mk('R-900002', 1500, 700);
    const other = await prisma.lot.create({ data: { code: 'X1', projectId: proj.id, importId: (await prisma.import.create({ data: { fileId: (await prisma.importFile.findFirstOrThrow()).id, delimiter: ';', encoding: 'utf-8', headers: [], mapping: {}, createdById: (await prisma.user.findFirstOrThrow()).id } })).id } });
    await prisma.offcut.update({ where: { id: o2.id }, data: { reservedLotId: other.id } });
    const put = `/api/lots/${done.lotId}/retalhos`;
    expect((await api().put(put).set(as('proj')).send({ offcutIds: [o1.id, o2.id] }).expect(400)).body.message).toContain('X1');
    await api().put(put).set(as('proj')).send({ offcutIds: [o1.id] }).expect(200);
    const lotGet = (await api().get(`/api/lots/${done.lotId}`).set(as('proj')).expect(200)).body;
    expect(lotGet.reservedOffcuts.map((o: any) => o.code)).toEqual(['R-900001']);
    await api().patch(`/api/lots/${done.lotId}/dados`).set(as('proj')).send({ name: 'Cozinha 2', dueDate: null }).expect(200);
    expect(await prisma.lot.findUniqueOrThrow({ where: { id: done.lotId } })).toMatchObject({ name: 'Cozinha 2', dueDate: null });
    const g = (await api().post(`/api/lots/${done.lotId}/cut-plans`).set(as('proj')).send({ useOffcuts: false }).expect(201)).body;
    const sheets = await prisma.cutPlanSheet.findMany({ where: { planId: g.id }, include: { offcut: true } });
    expect(sheets.filter((s) => s.offcut).map((s) => s.offcut!.code)).toEqual(['R-900001']);
    // O retalho reservado para outro lote não entra nem com "usar retalhos do estoque".
    const g2 = (await api().post(`/api/lots/${done.lotId}/cut-plans`).set(as('proj')).send({ useOffcuts: true }).expect(201)).body;
    const sheets2 = await prisma.cutPlanSheet.findMany({ where: { planId: g2.id }, include: { offcut: true } });
    expect(sheets2.some((s) => s.offcut?.code === 'R-900002')).toBe(false);
    // Mesmo número de lote não pode repetir; próximo número sugerido.
    await api().post('/api/dinabox/lot').set(as('proj')).send({ projectIds: [proj.id], lotCode: '900' }).expect(400);
    expect((await api().get('/api/dinabox/next-lot-code').set(as('proj')).expect(200)).body.code).toBe('901');
  });

  it('exclui o projeto importado com código e motivo; lote trava; o que foi baixado volta ao estoque', async () => {
    const proj = await prisma.project.findUniqueOrThrow({ where: { code: '0717815036' } });
    const url = `/api/projects/${proj.id}`;
    const ok = { confirm: '0717815036', reason: 'projeto de teste' };
    // Só o Administrador por padrão.
    await api().get(`${url}/exclusao`).set(as('proj')).expect(403);
    await api().delete(url).set(as('proj')).send(ok).expect(403);
    // Com lote não sai (mesmo cancelado): exclui o lote antes.
    const pv = (await api().get(`${url}/exclusao`).set(as('adm')).expect(200)).body;
    expect(pv.lots.length).toBeGreaterThan(0);
    expect((await api().delete(url).set(as('adm')).send(ok).expect(400)).body.message).toContain(pv.lots[0].code);
    for (const l of pv.lots) await api().delete(`/api/lots/${l.id}`).set(as('adm')).send({ confirm: l.code, reason: 'teste' }).expect(200);

    await api().delete(url).set(as('adm')).send({ ...ok, confirm: '1' }).expect(400);
    await api().delete(url).set(as('adm')).send({ confirm: ok.confirm }).expect(400);

    // Cartão do quadro, volume e pedido de cancelamento ligados ao projeto.
    const adm = await prisma.user.findFirstOrThrow({ where: { email: 'adm@teste' } });
    const col = (await prisma.boardColumn.findFirst()) ?? (await prisma.boardColumn.create({ data: { name: 'Coluna', position: 1 } }));
    const card = await prisma.boardCard.create({ data: { title: 'Guarda roupa', columnId: col.id, position: 1, dinaboxCode: proj.code, labels: ['AGUARDANDO CANCELAMENTO', 'URGENTE'] } });
    const req = await prisma.projectCancelRequest.create({ data: { projectId: proj.id, reason: 'x', requestedById: adm.id } });
    await prisma.packVolume.create({ data: { projectId: proj.id, number: 1, code: 'V999999', createdById: adm.id, items: { create: [{ kind: 'AVULSO', description: 'x', userId: adm.id }] } } });

    const ap = await prisma.projectApproval.findFirstOrThrow({ where: { projectId: proj.id, status: 'APROVADO' } });
    const taken = (ap.items as any[]).filter((i) => i.taken > 0);
    expect(taken.length).toBeGreaterThan(0);
    const before = Number((await prisma.product.findUniqueOrThrow({ where: { id: taken[0].productId } })).stock);
    const pv2 = (await api().get(`${url}/exclusao`).set(as('adm')).expect(200)).body;
    expect(pv2).toMatchObject({ lots: [], approved: true, itemsTaken: taken.length, volumes: 1, shipped: 0, cards: [{ id: card.id }] });

    const r = (await api().delete(url).set(as('adm')).send(ok).expect(200)).body;
    expect(r).toMatchObject({ ok: true, code: '0717815036', volumes: 1, itemsReturned: taken.length });
    expect(await prisma.project.findUnique({ where: { id: proj.id } })).toBeNull();
    expect(await prisma.dinaboxImport.count({ where: { projectId: proj.id } })).toBe(0);
    const back = taken.filter((i) => i.productId === taken[0].productId).reduce((s, i) => s + i.taken, 0);
    expect(Number((await prisma.product.findUniqueOrThrow({ where: { id: taken[0].productId } })).stock)).toBeCloseTo(before + back, 4);
    expect((await prisma.boardCard.findUniqueOrThrow({ where: { id: card.id }, include: { comments: true } }))).toMatchObject({ labels: ['URGENTE'], comments: [{ text: expect.stringContaining('EXCLUÍDO') }] });
    expect((await prisma.projectCancelRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe('RETIRADO');
    expect((await prisma.auditLog.findFirstOrThrow({ where: { action: 'excluir_projeto', entityId: proj.id } })).details).toMatchObject({ motivo: 'projeto de teste' });

    // Dá para importar o mesmo código de novo; o outro projeto não foi tocado.
    const again = (await api().post('/api/dinabox/projects/file').set(as('proj')).attach('file', PEDIDO, 'pedido.json').expect(201)).body;
    expect(again.projectId).not.toBe(proj.id);
    expect(await prisma.project.count({ where: { code: '1111111111' } })).toBe(1);

    // "Material já usado": exclui sem devolver ao estoque.
    const ap2 = (await api().post('/api/approvals').set(as('proj')).send({ projectId: again.projectId }).expect(201)).body;
    await api().post(`/api/approvals/${ap2.id}/approve`).set(as('adm')).send({}).expect(201);
    const s1 = Number((await prisma.product.findUniqueOrThrow({ where: { id: taken[0].productId } })).stock);
    expect((await api().delete(`/api/projects/${again.projectId}`).set(as('adm')).send({ ...ok, returnStock: false }).expect(200)).body.itemsReturned).toBe(0);
    expect(Number((await prisma.product.findUniqueOrThrow({ where: { id: taken[0].productId } })).stock)).toBe(s1);
  });
});
