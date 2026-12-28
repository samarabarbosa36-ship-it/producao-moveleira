/** Ferramentas do almoxarifado: entregar, devolver, lista de espera, manutenção, foto e baixa. */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PARACATU } from './company';
import { PrismaClient } from '@prisma/client';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_ferr_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';
process.env.FILES_DIR = mkdtempSync(join(tmpdir(), 'pm-ferr-'));

describe('Ferramentas (banco real)', () => {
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
    for (const [k, role] of [['adm', 'ADMIN'], ['alm', 'ALMOXARIFE'], ['op', 'OPERADOR_CNC'], ['ven', 'VENDEDOR']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash, companyAccess: { create: { companyId: PARACATU } } } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'alm', 'op', 'ven']) {
      tok[k] = (await request(app.getHttpServer()).post('/api/auth/login').send({ email: `${k}@teste`, password: 'senha-forte-1' }).expect(200)).body.token;
    }
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await adminDb?.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
    await adminDb?.$disconnect();
    rmSync(process.env.FILES_DIR!, { recursive: true, force: true });
  });

  const api = () => request(app.getHttpServer());
  const as = (k: string) => ({ Authorization: `Bearer ${tok[k]}`, 'x-empresa': PARACATU });

  const inHours = (h: number) => new Date(Date.now() + h * 3600000).toISOString();
  const tool = async (id: string) => (await api().get('/api/ferramentas').set(as('op')).expect(200)).body.tools.find((t: any) => t.id === id);
  let rian: string;
  let paulo: string;
  let id: string;

  it('cadastra só com permissão; vendedor não vê', async () => {
    rian = (await prisma.teamMember.create({ data: { name: 'Rian', phone: '5538999990001' } })).id;
    paulo = (await prisma.teamMember.create({ data: { name: 'Paulo' } })).id;
    await api().get('/api/ferramentas').set(as('ven')).expect(403);
    await api().post('/api/ferramentas').set(as('op')).send({ name: 'Furadeira' }).expect(403);
    await api().post('/api/ferramentas').set(as('alm')).send({ name: ' ' }).expect(400);
    id = (await api().post('/api/ferramentas').set(as('alm')).send({ name: 'Furadeira', details: 'Makita', location: 'Armário 2' }).expect(201)).body.id;
    expect(await tool(id)).toMatchObject({ name: 'Furadeira', status: 'LIVRE', use: null, queue: [], repair: null, late: false });
  });

  it('entrega, muda o prazo, mostra atraso e não entrega duas vezes', async () => {
    await api().post(`/api/ferramentas/${id}/entregar`).set(as('op')).send({ memberId: rian }).expect(403);
    await api().post(`/api/ferramentas/${id}/entregar`).set(as('alm')).send({}).expect(400);
    await api().post(`/api/ferramentas/${id}/entregar`).set(as('alm')).send({ memberId: rian, dueAt: inHours(-2) }).expect(400);
    // Dois cliques ao mesmo tempo: só um vale.
    const r = await Promise.all([rian, paulo].map((memberId) => api().post(`/api/ferramentas/${id}/entregar`).set(as('alm')).send({ memberId, dueAt: inHours(2), purpose: 'Montagem' })));
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    await api().post(`/api/ferramentas/${id}/devolver`).set(as('alm')).send({ note: 'ok' }).expect(201);
    await api().post(`/api/ferramentas/${id}/devolver`).set(as('alm')).send({}).expect(400);
    await api().post(`/api/ferramentas/${id}/entregar`).set(as('alm')).send({ memberId: rian, dueAt: inHours(2) }).expect(201);
    expect(await tool(id)).toMatchObject({ status: 'USANDO', late: false, use: { personName: 'Rian', phone: '5538999990001' } });
    await prisma.shopToolUse.updateMany({ where: { state: 'USANDO' }, data: { dueAt: new Date(Date.now() - 60000) } });
    expect((await tool(id)).late).toBe(true);
    expect((await api().get('/api/ferramentas/contagem').set(as('alm')).expect(200)).body).toEqual({ late: 1 });
    await api().post(`/api/ferramentas/${id}/prazo`).set(as('alm')).send({ dueAt: null }).expect(201);
    expect(await tool(id)).toMatchObject({ late: false, use: { dueAt: null } });
  });

  it('lista de espera: ordem, repetido, subir, dia marcado e entrega para o próximo', async () => {
    const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    await api().post(`/api/ferramentas/${id}/fila`).set(as('alm')).send({ personName: 'Visitante', wantedDate: day }).expect(201);
    await api().post(`/api/ferramentas/${id}/fila`).set(as('alm')).send({ memberId: paulo, purpose: 'Porta' }).expect(201);
    await api().post(`/api/ferramentas/${id}/fila`).set(as('alm')).send({ memberId: paulo }).expect(400);
    await api().post(`/api/ferramentas/${id}/fila`).set(as('alm')).send({ memberId: rian, wantedDate: '2026-02-31' }).expect(400);
    let t = await tool(id);
    expect(t.queue.map((q: any) => q.personName)).toEqual(['Visitante', 'Paulo']);
    expect(t.queue[0].wantedDate).toBe(day);
    // Quem reservou para outro dia ainda não é o próximo.
    expect((await api().post(`/api/ferramentas/${id}/devolver`).set(as('alm')).send({}).expect(201)).body.next.personName).toBe('Paulo');
    await api().post(`/api/ferramentas/${id}/fila/${t.queue[1].id}/subir`).set(as('alm')).expect(201);
    t = await tool(id);
    expect(t.queue.map((q: any) => q.personName)).toEqual(['Paulo', 'Visitante']);
    await api().post(`/api/ferramentas/${id}/entregar`).set(as('alm')).send({ queueId: t.queue[0].id, dueAt: inHours(24) }).expect(201);
    t = await tool(id);
    expect(t).toMatchObject({ status: 'USANDO', use: { personName: 'Paulo', purpose: 'Porta' } });
    await api().delete(`/api/ferramentas/${id}/fila/${t.queue[0].id}`).set(as('alm')).expect(200);
    expect((await tool(id)).queue).toEqual([]);
  });

  it('manutenção: devolver com defeito, não entrega, pronta com custo', async () => {
    await api().post(`/api/ferramentas/${id}/devolver`).set(as('alm')).send({ damaged: true }).expect(400);
    await api().post(`/api/ferramentas/${id}/devolver`).set(as('alm')).send({ damaged: true, problem: 'Não liga' }).expect(201);
    expect(await tool(id)).toMatchObject({ status: 'MANUTENCAO', use: null, repair: { problem: 'Não liga', personName: 'Paulo' } });
    await api().post(`/api/ferramentas/${id}/manutencao`).set(as('alm')).send({ problem: 'De novo' }).expect(409);
    await api().post(`/api/ferramentas/${id}/entregar`).set(as('alm')).send({ memberId: rian }).expect(400);
    await api().patch(`/api/ferramentas/${id}/manutencao`).set(as('alm')).send({ problem: 'Escova gasta', place: 'Oficina', expectedDate: '2099-01-10' }).expect(200);
    expect((await tool(id)).repair).toMatchObject({ problem: 'Escova gasta', place: 'Oficina', expectedDate: '2099-01-10' });
    await api().post(`/api/ferramentas/${id}/manutencao/pronta`).set(as('alm')).send({ cost: '45,90', note: 'Trocou escova' }).expect(201);
    expect((await tool(id)).status).toBe('LIVRE');
    const h = (await api().get(`/api/ferramentas/${id}/historico`).set(as('op')).expect(200)).body;
    expect(h.repairs[0]).toMatchObject({ doneNote: 'Trocou escova', cost: 45.9 });
    expect(h.uses).toHaveLength(3);
  });

  it('foto, exclusão e baixa', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await api().post(`/api/ferramentas/${id}/foto`).set(as('alm')).attach('file', Buffer.from('x'), { filename: 'a.svg', contentType: 'image/svg+xml' }).expect(400);
    await api().post(`/api/ferramentas/${id}/foto`).set(as('alm')).attach('file', png, { filename: 'a.png', contentType: 'image/png' }).expect(201);
    expect((await api().get(`/api/ferramentas/${id}/foto`).set(as('op')).expect(200)).headers['content-type']).toBe('image/png');
    expect(readdirSync(process.env.FILES_DIR!).length).toBeGreaterThan(0);
    await api().delete(`/api/ferramentas/${id}`).set(as('alm')).expect(400);
    const other = (await api().post('/api/ferramentas').set(as('alm')).send({ name: 'Errada' }).expect(201)).body.id;
    await api().delete(`/api/ferramentas/${other}`).set(as('alm')).expect(200);
    await api().post(`/api/ferramentas/${id}/entregar`).set(as('alm')).send({ memberId: rian }).expect(201);
    await api().post(`/api/ferramentas/${id}/baixa`).set(as('alm')).send({}).expect(400);
    await api().post(`/api/ferramentas/${id}/baixa`).set(as('alm')).send({ reason: 'Perdida' }).expect(201);
    expect(await tool(id)).toMatchObject({ status: 'BAIXA', use: null, retiredReason: 'Perdida' });
    await api().post(`/api/ferramentas/${id}/entregar`).set(as('alm')).send({ memberId: rian }).expect(400);
    await api().post(`/api/ferramentas/${id}/reativar`).set(as('alm')).expect(201);
    expect((await tool(id)).status).toBe('LIVRE');
  });

  it('etiquetas: modelo padrão de ferramenta, dados e QR que abre a ferramenta', async () => {
    await api().get('/api/tool-labels').set(as('ven')).expect(403);
    const t = (await prisma.shopTool.findUniqueOrThrow({ where: { id } }));
    const r = (await api().get(`/api/tool-labels?ids=${id}`).set(as('op')).expect(200)).body;
    expect(r.items).toHaveLength(1);
    expect(r.items[0].vars).toMatchObject({ NUMERO: String(t.number), CODIGO: `FER-${String(t.number).padStart(4, '0')}`, NOME: 'Furadeira', DETALHES: 'Makita', LOCAL: 'Armário 2', LINK: `/ferramentas?abrir=${t.number}` });
    // Sem ids: todas as que não tiveram baixa.
    const all = (await api().get('/api/tool-labels').set(as('alm')).expect(200)).body.items;
    expect(all.length).toBe(await prisma.shopTool.count({ where: { retiredAt: null } }));
    const tpls = (await api().get('/api/label-templates?type=FERRAMENTA').set(as('alm')).expect(200)).body;
    expect(tpls).toHaveLength(1);
    expect(tpls[0]).toMatchObject({ isDefault: true, type: 'FERRAMENTA' });
    expect(tpls[0].elements.some((e: any) => e.type === 'qrcode' && e.value === '{{LINK}}')).toBe(true);
  });
});
