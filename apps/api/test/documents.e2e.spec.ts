/**
 * Documentos dos projetos: arquivos de todas as telas juntos, por cliente, respeitando permissões.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { newCard } from './new-card';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_docs_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';
process.env.FILES_DIR = mkdtempSync(join(tmpdir(), 'docs-'));

describe('Documentos dos projetos (banco real)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let adminDb: PrismaClient;
  const tok: Record<string, string> = {};
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    adminDb = new PrismaClient({ datasources: { db: { url: dbUrl('postgres') } } });
    await adminDb.$executeRawUnsafe(`CREATE DATABASE "${DB_NAME}"`);
    execSync('npx prisma migrate deploy', { cwd: join(__dirname, '..'), env: { ...process.env, DATABASE_URL: TEST_DB }, stdio: 'ignore' });
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB } } });
    const hash = await bcrypt.hash('senha-forte-1', 4);
    for (const [k, name, role] of [['adm', 'Michael', 'ADMIN'], ['proj', 'Samara', 'PROJETISTA'], ['op', 'Arthur', 'OPERADOR_CNC'], ['mont', 'Rian', 'MONTADOR']] as const) {
      ids[k] = (await prisma.user.create({ data: { email: `${k}@teste`, name, role, passwordHash: hash } })).id;
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'proj', 'op', 'mont']) {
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

  it('junta quadro e chamados do mesmo cliente e esconde o que a pessoa não pode ver', async () => {
    const col = (await api().post('/api/board/columns').set(as('adm')).send({ name: 'Projeto de venda' }).expect(201)).body;
    const card = (await newCard(app.getHttpServer(), as('adm'), prisma, { columnId: col.id, title: 'Cozinha', clientName: 'João Silva' }).expect(201)).body;
    await api().post(`/api/board/cards/${card.id}/attachments`).set(as('adm'))
      .attach('files', Buffer.from('%PDF-1.4'), { filename: 'projeto venda.pdf', contentType: 'application/pdf' }).expect(201);
    await api().post(`/api/board/cards/${card.id}/attachments`).set(as('adm')).send({ url: 'https://drive.google.com/x', name: 'Planta' }).expect(201);
    await api().post('/api/tickets').set(as('op'))
      .field('clientName', 'joao  silva').field('projectName', 'Painel').field('material', 'MDF').field('thicknessMm', '18').field('assigneeId', ids.proj)
      .attach('files', Buffer.alloc(1000, 1), { filename: 'medida.mp4', contentType: 'video/mp4' }).expect(201);

    const all = (await api().get('/api/documentos').set(as('adm')).expect(200)).body;
    expect(all.sources).toEqual(['quadro', 'chamado', 'posvenda', 'agenda']);
    expect(all.items).toHaveLength(4); // + o anexo obrigatório do cartão novo
    expect(new Set(all.items.map((d: any) => d.clientKey))).toEqual(new Set(['n:joao silva']));
    const pdf = all.items.find((d: any) => d.fileName === 'projeto venda.pdf');
    expect(pdf).toMatchObject({ source: 'quadro', context: 'Cozinha', to: `/quadro?cartao=${card.id}`, path: `/board/attachments/${pdf.id}` });
    expect(all.items.find((d: any) => d.fileName === 'Planta')).toMatchObject({ path: null, link: 'https://drive.google.com/x' });
    const vid = all.items.find((d: any) => d.fileName === 'medida.mp4');
    expect(vid.context).toMatch(/^Chamado #\d{4} · Painel$/);
    await api().get(`/api${vid.path}`).set(as('adm')).expect(200);

    // Montador só vê agenda e pós-venda: os arquivos do quadro e dos chamados ficam de fora.
    const m = (await api().get('/api/documentos').set(as('mont')).expect(200)).body;
    expect(m.sources).toEqual(['posvenda', 'agenda']);
    expect(m.items).toEqual([]);
  });
});
