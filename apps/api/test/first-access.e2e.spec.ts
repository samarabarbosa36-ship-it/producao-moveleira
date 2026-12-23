/** Primeiro acesso: senha criada pelo administrador só serve para a pessoa criar a própria. */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_senha_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => { const u = new URL(SERVER); u.pathname = `/${name}`; return u.toString(); };
process.env.DATABASE_URL = dbUrl(DB_NAME);
process.env.JWT_SECRET = 'segredo-de-teste';

describe('Senha própria obrigatória no primeiro acesso (banco real)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let adminDb: PrismaClient;
  let adm = '';
  let ana = '';
  let anaId = '';
  const api = () => request(app.getHttpServer());
  const login = (email: string, password: string) => api().post('/api/auth/login').send({ email, password });
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });
  const criar = (t: string, currentPassword: string | undefined, newPassword: string) => api().post('/api/auth/criar-senha').set(as(t)).send({ currentPassword, newPassword });

  beforeAll(async () => {
    adminDb = new PrismaClient({ datasources: { db: { url: dbUrl('postgres') } } });
    await adminDb.$executeRawUnsafe(`CREATE DATABASE "${DB_NAME}"`);
    execSync('npx prisma migrate deploy', { cwd: join(__dirname, '..'), env: process.env, stdio: 'ignore' });
    prisma = new PrismaClient();
    await prisma.user.create({ data: { email: 'adm@teste', name: 'adm', role: 'ADMIN', passwordHash: await bcrypt.hash('senha-forte-1', 4) } });
    const { AppModule } = await import('../src/app.module');
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    adm = (await login('adm@teste', 'senha-forte-1').expect(200)).body.token;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await adminDb.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
    await adminDb.$disconnect();
  });

  it('usuário novo entra, mas o servidor bloqueia tudo até criar a própria senha', async () => {
    anaId = (await api().post('/api/users').set(as(adm)).send({ name: 'Ana', email: 'ana@teste', role: 'ADMIN', password: 'provisoria-1' }).expect(201)).body.id;
    ana = (await login('ana@teste', 'provisoria-1').expect(200)).body.token;
    expect((await api().get('/api/auth/me').set(as(ana)).expect(200)).body.mustChangePassword).toBe(true);
    for (const url of ['/api/users', '/api/lots', '/api/auth/perfil']) {
      expect((await api().get(url).set(as(ana)).expect(403)).body.code).toBe('CRIAR_SENHA');
    }
    await api().patch('/api/auth/perfil').set(as(ana)).send({ name: 'Outra' }).expect(403);
    await api().post('/api/auth/link-arquivo').set(as(ana)).send({ path: '/api/users' }).expect(403);
  });

  it('recusa senha recebida errada, senha curta e senha igual', async () => {
    await criar(ana, undefined, 'minha-senha-1').expect(400);
    await criar(ana, 'errada-errada', 'minha-senha-1').expect(400);
    await criar(ana, 'provisoria-1', 'curta').expect(400);
    await criar(ana, 'provisoria-1', 'provisoria-1').expect(400);
    await api().get('/api/users').set(as(ana)).expect(403);
  });

  it('depois de criar, usa o sistema e só a senha nova entra', async () => {
    await criar(ana, 'provisoria-1', 'minha-senha-1').expect(200);
    await api().get('/api/users').set(as(ana)).expect(200);
    await login('ana@teste', 'provisoria-1').expect(401);
    await login('ana@teste', 'minha-senha-1').expect(200);
    await criar(ana, 'minha-senha-1', 'outra-senha-1').expect(400);
  });

  it('continua podendo trocar quando quiser em Meu perfil, sem ser obrigada de novo', async () => {
    await api().patch('/api/auth/perfil').set(as(ana)).send({ currentPassword: 'minha-senha-1', newPassword: 'minha-senha-2' }).expect(200);
    await api().get('/api/users').set(as(ana)).expect(200);
  });

  it('administrador redefine a senha: vale de novo; mudar outros dados ou a própria senha não obriga', async () => {
    await api().patch(`/api/users/${anaId}`).set(as(adm)).send({ name: 'Ana Maria' }).expect(200);
    await api().get('/api/users').set(as(ana)).expect(200);
    await api().patch(`/api/users/${anaId}`).set(as(adm)).send({ password: 'provisoria-2' }).expect(200);
    await api().get('/api/users').set(as(ana)).expect(403);
    const me = (await api().get('/api/auth/me').set(as(adm))).body;
    await api().patch(`/api/users/${me.id}`).set(as(adm)).send({ password: 'senha-forte-2' }).expect(200);
    await api().get('/api/users').set(as(adm)).expect(200);
  });

  it('trava depois de 8 senhas erradas', async () => {
    for (let i = 0; i < 8; i++) await criar(ana, 'errada-errada', 'minha-senha-3').expect(400);
    await criar(ana, 'provisoria-2', 'minha-senha-3').expect(429);
  });

  it('a migração marca só quem ainda usa a senha criada por outra pessoa', async () => {
    const admId = (await prisma.user.findUniqueOrThrow({ where: { email: 'adm@teste' } })).id;
    const mk = async (k: string, logs: [string, 'adm' | 'self', boolean?][]) => {
      const u = await prisma.user.create({ data: { email: `${k}@m`, name: k, role: 'VENDEDOR', passwordHash: 'x' } });
      for (const [action, by, senhaAlterada] of logs) await prisma.auditLog.create({ data: { action, entity: 'user', entityId: u.id, userId: by === 'adm' ? admId : u.id, details: { senhaAlterada } } });
    };
    await mk('nunca-trocou', [['criar', 'adm'], ['login', 'self'], ['alterar', 'adm', false], ['alterar-perfil', 'self', false]]);
    await mk('trocou', [['criar', 'adm'], ['alterar-perfil', 'self', true], ['alterar', 'adm', false]]);
    await mk('redefinida', [['criar', 'adm'], ['alterar-perfil', 'self', true], ['alterar', 'adm', true]]);
    await mk('instalacao', [['login', 'self']]);
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20261223160000_trocar_senha_primeiro_acesso/migration.sql'), 'utf8');
    await prisma.$executeRawUnsafe(sql.slice(sql.indexOf('UPDATE "User"')));
    const marked = await prisma.user.findMany({ where: { email: { endsWith: '@m' }, mustChangePassword: true }, orderBy: { name: 'asc' } });
    expect(marked.map((u) => u.name)).toEqual(['nunca-trocou', 'redefinida']);
  });
});
