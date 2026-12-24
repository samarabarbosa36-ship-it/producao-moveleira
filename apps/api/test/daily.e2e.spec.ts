/**
 * Resumo do dia (o que cada um tem para resolver e o aviso da manhã), prazos das etapas e busca geral.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { stageDate } from '../src/board/stage-date';
import { addDays, localDay } from '../src/common/local-day';
import { DailyService } from '../src/daily/daily.service';
import { PARACATU } from './company';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_daily_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';
const FILES = mkdtempSync(join(tmpdir(), 'arquivos-'));
process.env.FILES_DIR = FILES;

describe('Resumo do dia, prazos e busca (banco real)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let adminDb: PrismaClient;
  const tok: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const sent: { endpoint: string; payload: any }[] = [];

  beforeAll(async () => {
    adminDb = new PrismaClient({ datasources: { db: { url: dbUrl('postgres') } } });
    await adminDb.$executeRawUnsafe(`CREATE DATABASE "${DB_NAME}"`);
    execSync('npx prisma migrate deploy', { cwd: join(__dirname, '..'), env: { ...process.env, DATABASE_URL: TEST_DB }, stdio: 'ignore' });
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB } } });
    const hash = await bcrypt.hash('senha-forte-1', 4);
    for (const [k, role, name] of [['proj', 'PROJETISTA', 'Samara'], ['vend', 'VENDEDOR', 'Rafael'], ['adm', 'ADMIN', 'Chefe'], ['mont', 'MONTADOR', 'Rian']] as const) {
      const u = await prisma.user.create({ data: { email: `${k}@teste`, name, role, passwordHash: hash } });
      ids[k] = u.id;
    }
    const { AppModule } = await import('../src/app.module');
    const { PushService } = await import('../src/common/push.service');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    // Não sai para a internet: guarda o que seria enviado.
    app.get(PushService).sender = async (sub: any, payload: string) => {
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    };
    for (const k of ['proj', 'vend', 'adm', 'mont']) {
      tok[k] = (await request(app.getHttpServer()).post('/api/auth/login').send({ email: `${k}@teste`, password: 'senha-forte-1' }).expect(200)).body.token;
    }
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await adminDb?.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
    await adminDb?.$disconnect();
    rmSync(FILES, { recursive: true, force: true });
  });

  const api = () => request(app.getHttpServer());
  const auth = (k: string) => ({ Authorization: `Bearer ${tok[k]}` });
  const today = localDay();
  const d = (n: number) => new Date(`${addDays(today, n)}T00:00:00Z`);

  it('data da etapa: entrega menos os dias, e fim de semana vira sexta', () => {
    expect(stageDate('2027-01-29', 7)).toBe('2027-01-22');
    expect(stageDate('2027-01-29', 5)).toBe('2027-01-22'); // caiu no domingo 24
    expect(stageDate('2027-01-29', 6)).toBe('2027-01-22'); // caiu no sábado 23
    expect(stageDate('2027-01-29', 0)).toBe('2027-01-29');
    expect(stageDate(null, 3)).toBeNull();
    expect(stageDate('2027-01-29', null)).toBeNull();
  });

  it('prazos das etapas, resumo de cada pessoa e aviso uma vez por dia', async () => {
    const member = (name: string, functions: string[], k?: string) => prisma.teamMember.create({ data: { name, functions, phone: '38999990000', userId: k ? ids[k] : null } });
    const samara = await member('Samara', ['PROJETISTA'], 'proj');
    const rafael = await member('Rafael', ['VENDEDOR'], 'vend');
    const fernando = await member('Fernando', ['GERENTE_PRODUCAO']);
    const col = (name: string, position: number, extra = {}) => prisma.boardColumn.create({ data: { name, position, ...extra } });
    const venda = await col('Projeto de venda', 1);
    const medida = await col('Medida fina', 2, { ownerIds: [fernando.id], sale: true });
    const exec = await col('Executivo', 3, { maxDays: 5 });
    const fim = await col('Concluído', 4, { done: true });

    const rows = (a: any, b: any, c: any) => ({ rows: [{ id: venda.id, daysBefore: a }, { id: medida.id, daysBefore: b }, { id: exec.id, daysBefore: c }] });
    await api().put('/api/board/prazos').set(auth('vend')).send(rows(null, 30, 20)).expect(403);
    expect((await api().put('/api/board/prazos').set(auth('adm')).send(rows(null, 10, 20)).expect(400)).body.message).toContain('10 dias ou menos');
    await api().put('/api/board/prazos').set(auth('adm')).send({ rows: [{ id: fim.id, daysBefore: 2 }] }).expect(400);
    await api().put('/api/board/prazos').set(auth('adm')).send(rows('', 30, 20)).expect(200);
    expect((await prisma.boardColumn.findUniqueOrThrow({ where: { id: medida.id } })).daysBefore).toBe(30);

    const card = (title: string, columnId: string, due: number | null, extra = {}) => prisma.boardCard.create({ data: { title, columnId, position: 1, sellerId: rafael.id, designerId: samara.id, dueDate: due == null ? null : d(due), ...extra } });
    await card('Atrasado', venda.id, -2);
    await card('Etapa vencida', medida.id, 10, { saleValue: 100, payments: { create: { description: 'Entrada', amount: 50, date: d(-3) } } });
    await card('Parado', exec.id, 90, { enteredAt: new Date(Date.now() - 9 * 86400000), saleValue: 100, payments: { create: { description: 'Entrada', amount: 50, date: d(5) } } });
    await card('Da semana', venda.id, 3);
    await card('Sem financeiro', exec.id, null);
    await card('Concluído velho', fim.id, -20);
    await card('Cancelado', venda.id, -5, { cancelledAt: new Date() });
    await prisma.scheduleEvent.create({ data: { kind: 'MONTAGEM', date: d(0), title: 'Montagem X', memberIds: [samara.id] } });

    const get = async (k: string) => (await api().get('/api/resumo').set(auth(k)).expect(200)).body;
    const flat = (b: any) => Object.fromEntries(b.sections.map((s: any) => [s.key, s.items.map((i: any) => i.text)]));
    expect(flat(await get('vend'))).toEqual({ atrasados: ['Atrasado'], semana: ['Da semana'], receber: ['Etapa vencida'], financeiro: ['Sem financeiro'] });
    // Projetista: não vê dinheiro; "Medida fina" tem responsável (Fernando), então a etapa vencida é dele.
    expect(flat(await get('proj'))).toEqual({ atrasados: ['Atrasado'], parados: ['Parado'], semana: ['Da semana'], agenda: ['Montagem X'] });
    expect((await get('vend')).team).toBeUndefined();
    const boss = await get('adm');
    expect(boss.linked).toBe(false);
    expect(boss.team.map((t: any) => t.name)).toEqual(['Fernando', 'Rafael', 'Samara']);
    expect(flat(boss.team[0])).toEqual({ etapa: ['Etapa vencida'] });
    expect(boss.config).toEqual({ enabled: true, time: '07:30', days: [1, 2, 3, 4, 5, 6] });

    // Aviso da manhã.
    const sub = (k: string) => api().post('/api/push/assinar').set(auth(k)).send({ endpoint: `https://push.teste/${k}`, keys: { p256dh: 'x', auth: 'y' }, device: 'teste' });
    for (const k of ['vend', 'proj', 'mont']) await sub(k);
    await api().put('/api/resumo/config').set(auth('vend')).send({ enabled: true, time: '08:00', days: [3] }).expect(403);
    await api().put('/api/resumo/config').set(auth('adm')).send({ enabled: true, time: '25:00', days: [3] }).expect(400);
    await api().put('/api/resumo/config').set(auth('adm')).send({ enabled: true, time: '08:00', days: [] }).expect(400);
    await api().put('/api/resumo/config').set(auth('adm')).send({ enabled: true, time: '08:00', days: [1, 2, 3, 4, 5, 6, 0] }).expect(200);
    const svc = app.get(DailyService);
    const at = (h: string) => new Date(`${today}T${h}:00-03:00`);
    sent.length = 0;
    expect(await svc.tick(at('07:59'))).toBe(0);
    expect(await svc.tick(at('11:30'))).toBe(0); // servidor ficou desligado a manhã toda: não manda fora de hora
    expect(await svc.tick(at('08:01'))).toBe(2); // o montador não tem nada hoje
    expect(await svc.tick(at('08:02'))).toBe(0);
    expect(sent.map((s) => s.endpoint).sort()).toEqual(['https://push.teste/proj', 'https://push.teste/vend']);
    expect(sent.find((s) => s.endpoint.endsWith('vend'))!.payload).toMatchObject({ body: '1 projeto atrasado · 1 entrega na semana · 1 com pagamento vencido · 1 sem informação financeira', url: '/resumo' });
    await api().put('/api/resumo/config').set(auth('adm')).send({ enabled: false, time: '08:00', days: [0, 1, 2, 3, 4, 5, 6] }).expect(200);
    expect(await svc.tick(new Date(at('08:01').getTime() + 86400000))).toBe(0);
  });

  it('busca geral: sem acento, por número, e cada um só acha o que pode ver', async () => {
    const other = await prisma.company.create({ data: { name: 'Outra Empresa' } });
    await prisma.companyAccess.createMany({ data: [{ userId: ids.vend, companyId: PARACATU }], skipDuplicates: true });
    await prisma.client.create({ data: { name: 'João Conceição', companyId: PARACATU, phone: '5538988887777' } });
    await prisma.client.create({ data: { name: 'João Secreto', companyId: other.id } });
    const c = await prisma.boardCard.create({ data: { title: 'João Conceição - Cozinha 100%', columnId: (await prisma.boardColumn.findFirstOrThrow()).id, position: 9 } });
    await prisma.material.create({ data: { code: 'MDF_JOAO', name: 'MDF João', thicknessMm: 18 } });
    const find = async (k: string, q: string) => Object.fromEntries((await api().get('/api/busca').query({ q }).set(auth(k)).expect(200)).body.map((g: any) => [g.key, g.items.map((i: any) => i.title)]));
    expect(await find('vend', 'joao conceicao')).toEqual({ cartoes: [`#${c.number} João Conceição - Cozinha 100%`], clientes: ['João Conceição'] });
    expect((await find('vend', 'JOÃO')).clientes).toEqual(['João Conceição']);
    expect((await find('adm', 'joao')).clientes.sort()).toEqual(['João Conceição', 'João Secreto']);
    expect((await find('adm', 'joao')).materiais).toEqual(['MDF João']);
    expect((await find('vend', `#${c.number}`)).cartoes).toContain(`#${c.number} João Conceição - Cozinha 100%`);
    // % é texto, não curinga; aspas não quebram a consulta.
    expect((await find('vend', '100%')).cartoes).toHaveLength(1);
    expect(await find('vend', "o'%_x")).toEqual({});
    expect(await find('vend', ' ')).toEqual({});
    expect(await find('mont', 'joao')).toEqual({});
  });
});
