/**
 * Materiais: foto da chapa (enviada ou do Dinabox) e fabricante/linha completados pelos projetos do Dinabox.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { MaterialInfoService } from '../src/materials/material-info.service';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_materiais_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

const PEDIDO = readFileSync(join(__dirname, 'fixtures/dinabox/pedido-0717815036.json'));
// PNG 1x1.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('Materiais com foto e fabricante (banco real)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let adminDb: PrismaClient;
  const tok: Record<string, string> = {};
  const downloads: string[] = [];

  beforeAll(async () => {
    adminDb = new PrismaClient({ datasources: { db: { url: dbUrl('postgres') } } });
    await adminDb.$executeRawUnsafe(`CREATE DATABASE "${DB_NAME}"`);
    execSync('npx prisma migrate deploy', { cwd: join(__dirname, '..'), env: { ...process.env, DATABASE_URL: TEST_DB }, stdio: 'ignore' });
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB } } });
    const hash = await bcrypt.hash('senha-forte-1', 4);
    for (const [k, role] of [['adm', 'ADMIN'], ['op', 'OPERADOR_CNC']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    // Sem internet no teste: a "miniatura do Dinabox" é um PNG local.
    jest.spyOn(app.get(MaterialInfoService), 'download').mockImplementation(async (url: string) => {
      downloads.push(url);
      return { mime: 'image/png', buf: PNG };
    });
    for (const k of ['adm', 'op']) {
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
  const mat = (code: string, name: string, thicknessMm: number, extra: Record<string, unknown> = {}) =>
    api().post('/api/materials').set(as('adm')).send({ code, name, thicknessMm, grain: 'NONE', aliases: [name], ...extra }).expect(201);

  it('envia, mostra e tira a foto do material; a lista não carrega a foto', async () => {
    const m = (await mat('BTX15', 'Branco TX 15mm', 15)).body;
    await api().get(`/api/materials/${m.id}/image`).set(as('op')).expect(404);
    await api().post(`/api/materials/${m.id}/image`).set(as('op')).attach('file', PNG, 'foto.png').expect(403);
    await api().post(`/api/materials/${m.id}/image`).set(as('adm')).attach('file', Buffer.from('oi'), { filename: 'x.txt', contentType: 'text/plain' }).expect(400);
    await api().post(`/api/materials/${m.id}/image`).set(as('adm')).attach('file', PNG, 'foto.png').expect(201);

    const img = await api().get(`/api/materials/${m.id}/image`).set(as('op')).expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(Buffer.from(img.body).equals(PNG)).toBe(true);
    const row = (await api().get('/api/materials').set(as('op')).expect(200)).body.find((x: any) => x.id === m.id);
    expect(row.imageAt).toBeTruthy();
    expect(row.image).toBeUndefined();

    await api().delete(`/api/materials/${m.id}/image`).set(as('adm')).expect(200);
    await api().get(`/api/materials/${m.id}/image`).set(as('op')).expect(404);
    expect((await prisma.material.findUnique({ where: { id: m.id } }))!.imageAt).toBeNull();
  });

  it('importar projeto do Dinabox completa fabricante e linha sem mexer no que foi digitado', async () => {
    await mat('POE15', 'Poente 15mm', 15, { manufacturer: 'Guararapes' });
    await mat('BTX6', 'Branco TX', 6); // achado pelo nome + espessura
    await api().post('/api/dinabox/projects/file').set(as('adm')).attach('file', PEDIDO, 'pedido.json').expect(201);

    const all = await prisma.material.findMany({ orderBy: { code: 'asc' } });
    const by = Object.fromEntries(all.map((m) => [m.code, m]));
    expect(by.BTX15).toMatchObject({ manufacturer: 'LINHA EXTRA', line: 'BRANCO DIVERSOS', dinaboxId: '1609847226' });
    expect(by.BTX6).toMatchObject({ manufacturer: 'LINHA EXTRA', line: 'BRANCO DIVERSOS' });
    expect(by.POE15).toMatchObject({ manufacturer: 'Guararapes', line: 'VERSÁTEIS' }); // fabricante digitado fica
    expect(downloads).toEqual([]); // na importação a foto vai em segundo plano (desligado no teste)
  });

  it('"Buscar no Dinabox" baixa as fotos, mas nunca troca a foto enviada à mão', async () => {
    const btx15 = await prisma.material.findUniqueOrThrow({ where: { code: 'BTX15' } });
    await api().post(`/api/materials/${btx15.id}/image`).set(as('adm')).attach('file', PNG, 'minha.png').expect(201);
    await api().post('/api/materials/from-dinabox').set(as('op')).expect(403);

    const r = (await api().post('/api/materials/from-dinabox').set(as('adm')).expect(201)).body;
    expect(r).toMatchObject({ found: 3, matched: 3, images: 2, notFound: [] });
    expect(downloads.sort()).toEqual([
      'https://www.dinabox.app/modulos/uploads/274/DB1609847226.png',
      'https://www.dinabox.app/modulos/uploads/274/DB1713979388.png',
    ]);
    const imgs = await prisma.materialImage.findMany({ include: { material: true } });
    expect(Object.fromEntries(imgs.map((i) => [i.material.code, i.source]))).toEqual({ BTX15: 'enviada', BTX6: 'dinabox', POE15: 'dinabox' });

    // Segunda vez: a foto do Dinabox já é a mesma, não baixa de novo.
    const again = (await api().post('/api/materials/from-dinabox').set(as('adm')).expect(201)).body;
    expect(again.images).toBe(0);
    expect(downloads).toHaveLength(2);
  });

  it('a busca acha pelo fabricante e a lista vem por fabricante', async () => {
    const r = (await api().get('/api/materials?q=linha extra').set(as('op')).expect(200)).body;
    expect(r.map((m: any) => m.code).sort()).toEqual(['BTX15', 'BTX6']);
    const all = (await api().get('/api/materials').set(as('op')).expect(200)).body;
    expect(all.map((m: any) => m.manufacturer)).toEqual(['Guararapes', 'LINHA EXTRA', 'LINHA EXTRA']);
  });
});
