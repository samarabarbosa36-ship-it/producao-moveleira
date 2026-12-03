/**
 * Teste de ponta a ponta com banco PostgreSQL real (DATABASE_URL_TEST) e os CSVs reais do Speedy.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

// Cada execução cria um banco temporário próprio (e o apaga no fim), sem tocar em bancos existentes.
const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_${process.pid}_${Date.now()}`;
// Aceita também conexão por socket, ex.: postgresql://root@localhost?host=/var/run/postgresql
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

const fixture = (n: string) => readFileSync(join(__dirname, 'fixtures', n));

describe('Fluxo de importação (banco real)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin_db: PrismaClient;
  let admin: string;
  let operador: string;

  beforeAll(async () => {
    admin_db = new PrismaClient({ datasources: { db: { url: dbUrl('postgres') } } });
    await admin_db.$executeRawUnsafe(`CREATE DATABASE "${DB_NAME}"`);
    execSync('npx prisma migrate deploy', {
      cwd: join(__dirname, '..'), env: { ...process.env, DATABASE_URL: TEST_DB }, stdio: 'ignore',
    });
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB } } });
    const hash = await bcrypt.hash('senha-forte-1', 4);
    await prisma.user.create({ data: { email: 'admin@teste', name: 'Admin', role: 'ADMIN', passwordHash: hash } });
    await prisma.user.create({ data: { email: 'op@teste', name: 'Operador', role: 'OPERADOR_CNC', passwordHash: hash } });
    execSync('npx ts-node prisma/seed.ts', { cwd: join(__dirname, '..'), env: { ...process.env, DATABASE_URL: TEST_DB } });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    const login = async (email: string) =>
      (await request(app.getHttpServer()).post('/api/auth/login').send({ email, password: 'senha-forte-1' }).expect(200)).body.token;
    admin = await login('admin@teste');
    operador = await login('op@teste');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await admin_db?.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
    await admin_db?.$disconnect();
  });

  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('rejeita sem login e sem permissão', async () => {
    await api().get('/api/lots').expect(401);
    await api().post('/api/imports').set(auth(operador)).attach('file', fixture('lote71.csv'), 'x.csv').expect(403);
    await api().post('/api/auth/login').send({ email: 'admin@teste', password: 'errada' }).expect(401);
  });

  let importId: string;
  it('cria prévia do lote 71 e aponta materiais não cadastrados', async () => {
    const up = await api().post('/api/imports').set(auth(admin)).attach('file', fixture('lote71.csv'), 'Lote 71_Corte bruno jesus.csv').expect(201);
    importId = up.body.id;
    const p = await api().get(`/api/imports/${importId}`).set(auth(admin)).expect(200);
    expect(p.body.summary.activeRows).toBe(27);
    expect(p.body.summary.unknownMaterials).toEqual(['Nogueira Caiapo 15mm', 'Poente 15mm', 'Poente 6mm']);
    expect(p.body.summary.canConfirm).toBe(false);
    await api().post(`/api/imports/${importId}/confirm`).set(auth(admin)).send({ newProject: { code: 'P71', name: 'Expositor' } }).expect(400);
    // A confirmação recusada não deixa lote nem projeto criados.
    expect(await prisma.lot.count()).toBe(0);
    expect(await prisma.project.count()).toBe(0);
    expect((await prisma.import.findUnique({ where: { id: importId } }))!.status).toBe('PREVIEW');
  });

  it('cadastra materiais, corrige uma linha e confirma criando lote e peças', async () => {
    for (const [code, name, t] of [['POE15', 'Poente 15mm', 15], ['POE6', 'Poente 6mm', 6], ['NOG15', 'Nogueira Caiapo 15mm', 15]] as const) {
      await api().post('/api/materials').set(auth(admin))
        .send({ code, name, thicknessMm: t, sheetFormats: [{ lengthMm: 2750, widthMm: 1850 }], aliases: [name] }).expect(201);
    }
    const p = await api().get(`/api/imports/${importId}`).set(auth(admin)).expect(200);
    expect(p.body.summary.canConfirm).toBe(true);

    const row = p.body.rows[0];
    await api().patch(`/api/imports/${importId}/rows/${row.id}`).set(auth(admin)).send({ overrides: { notes: 'Conferido' } }).expect(200);
    const last = p.body.rows[26];
    await api().patch(`/api/imports/${importId}/rows/${last.id}`).set(auth(admin)).send({ excluded: true }).expect(200);

    const c = await api().post(`/api/imports/${importId}/confirm`).set(auth(admin))
      .send({ newProject: { code: 'DINABOX-0803596902', name: 'Expositor Paracatu' } }).expect(201);
    expect(c.body.pieces).toBe(26);

    const lot = await api().get(`/api/lots/${c.body.lotId}`).set(auth(admin)).expect(200);
    expect(lot.body.code).toBe('71');
    expect(lot.body.status).toBe('IMPORTADO');
    expect(lot.body.pieces).toHaveLength(26);
    const first = lot.body.pieces.find((x: any) => x.externalId === '211384');
    expect(first.notes).toBe('Conferido');
    expect(first.lengthMm).toBe('670');
    expect(first.material.code).toBe('POE15');
    // O original da linha corrigida continua intacto.
    const detail = await api().get(`/api/lots/${c.body.lotId}/pieces/${first.id}`).set(auth(admin)).expect(200);
    expect(detail.body.importRow.original['Observacao']).toBe('Lam. 1C, enc. p/ Pre Montagem');
    const lateral = lot.body.pieces.find((x: any) => x.externalId === '211398');
    expect(lateral.machiningCount).toBe(1);

    // Arquivo original idêntico ao enviado.
    const orig = await api().get(`/api/lots/${c.body.lotId}/original`).set(auth(admin)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (d: Buffer) => chunks.push(d));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(Buffer.compare(orig.body, fixture('lote71.csv'))).toBe(0);

    // Confirmar de novo é recusado.
    await api().post(`/api/imports/${importId}/confirm`).set(auth(admin)).send({ newProject: { code: 'X', name: 'X' } }).expect(409);
  });

  it('bloqueia reimportação das mesmas peças', async () => {
    const up = await api().post('/api/imports').set(auth(admin)).attach('file', fixture('lote71.csv'), 'de-novo.csv').expect(201);
    expect(up.body.duplicateOfLot).toBe('71');
    const p = await api().get(`/api/imports/${up.body.id}`).set(auth(admin)).expect(200);
    const codes = p.body.rows.flatMap((r: any) => r.issues.map((i: any) => i.code));
    expect(codes.filter((c: string) => c === 'ja_importada')).toHaveLength(26);
    // A linha excluída antes (não importada) não é acusada.
    expect(p.body.summary.errorRows).toBe(26);
    await api().post(`/api/imports/${up.body.id}/cancel`).set(auth(admin)).expect(201);
  });

  it('importa o lote 43 (660 peças) com mapeamento ajustado', async () => {
    const up = await api().post('/api/imports').set(auth(admin)).attach('file', fixture('lote43.csv'), 'Lote 43.csv').expect(201);
    let p = await api().get(`/api/imports/${up.body.id}`).set(auth(admin)).expect(200);
    for (const name of p.body.summary.unknownMaterials as string[]) {
      const t = Number(/(\d+)mm/.exec(name)![1]);
      await api().post('/api/materials').set(auth(admin)).send({ code: name.toUpperCase().replace(/\W+/g, '-'), name, thicknessMm: t, aliases: [name] }).expect(201);
    }
    // Desmapear uma coluna opcional e conferir que a prévia reflete.
    const mapping = { ...p.body.import.mapping, notes: null };
    p = await api().patch(`/api/imports/${up.body.id}/mapping`).set(auth(admin)).send({ mapping }).expect(200);
    expect(p.body.rows[0].values.notes).toBeNull();
    await api().patch(`/api/imports/${up.body.id}/mapping`).set(auth(admin)).send({ mapping: { notes: 'Inexistente' } }).expect(400);
    expect(p.body.summary.canConfirm).toBe(true);
    const c = await api().post(`/api/imports/${up.body.id}/confirm`).set(auth(admin)).send({ newProject: { code: 'IAGO', name: 'Apartamento Iago' } }).expect(201);
    expect(c.body.pieces).toBe(660);
  }, 60_000);

  it('controla transições de status e exige justificativa', async () => {
    const lot = await prisma.lot.findFirstOrThrow({ where: { code: '71' } });
    await api().post(`/api/lots/${lot.id}/status`).set(auth(admin)).send({ status: 'FINALIZADO' }).expect(400);
    await api().post(`/api/lots/${lot.id}/status`).set(auth(admin)).send({ status: 'CANCELADO' }).expect(400);
    await api().post(`/api/lots/${lot.id}/status`).set(auth(admin)).send({ status: 'EM_CONFERENCIA' }).expect(201);
    await api().post(`/api/lots/${lot.id}/status`).set(auth(operador)).send({ status: 'AGUARDANDO_PLANO' }).expect(403);
    const events = await prisma.lotEvent.findMany({ where: { lotId: lot.id } });
    expect(events.map((e) => e.toStatus)).toEqual(['IMPORTADO', 'EM_CONFERENCIA']);
    expect(await prisma.auditLog.count({ where: { entity: 'lot', entityId: lot.id } })).toBe(1);
  });

  it('cancelar o lote libera as peças para nova importação', async () => {
    const lot = await prisma.lot.findFirstOrThrow({ where: { code: '71' } });
    await api().post(`/api/lots/${lot.id}/status`).set(auth(admin)).send({ status: 'CANCELADO', note: 'Projeto revisado' }).expect(201);
    const up = await api().post('/api/imports').set(auth(admin)).attach('file', fixture('lote71.csv'), 'revisado.csv').expect(201);
    const p = await api().get(`/api/imports/${up.body.id}`).set(auth(admin)).expect(200);
    expect(p.body.summary.canConfirm).toBe(true);
  });

  it('não permite excluir modelo de importação já usado', async () => {
    const t = await prisma.importTemplate.findFirstOrThrow();
    await api().delete(`/api/import-templates/${t.id}`).set(auth(admin)).expect(400);
  });

  describe('Plano de corte', () => {
    let lotId: string;
    let planId: string;

    it('gera o plano do lote 43 com os parâmetros cadastrados no material', async () => {
      lotId = (await prisma.lot.findFirstOrThrow({ where: { code: '43' } })).id;
      // Materiais sem tamanho de chapa: as peças deles ficam fora do plano, com o motivo.
      let g = await api().post(`/api/lots/${lotId}/cut-plans`).set(auth(admin)).send({}).expect(201);
      expect(g.body.version).toBe(1);
      const v1 = (await api().get(`/api/cut-plans/${g.body.id}`).set(auth(admin)).expect(200)).body;
      expect(v1.unplaced.length).toBeGreaterThan(0);
      expect(v1.unplaced[0].reason).toMatch(/sem tamanho de chapa/);

      // Cadastra chapa 2750 × 1840, refilo 10 e fresa 7 nos materiais (exceto retalho).
      const mats = await prisma.material.findMany();
      for (const m of mats.filter((x) => !/retalho/i.test(x.name))) {
        await api().patch(`/api/materials/${m.id}`).set(auth(admin))
          .send({ sheetFormats: [{ lengthMm: 2750, widthMm: 1840 }], marginMm: 10, kerfMm: 7 }).expect(200);
      }
      g = await api().post(`/api/lots/${lotId}/cut-plans`).set(auth(admin)).send({ minOffcutLengthMm: 500, minOffcutWidthMm: 500 }).expect(201);
      expect(g.body.version).toBe(2);
      expect(g.body.sheetCount).toBeGreaterThan(0);
      planId = g.body.id;

      const plan = (await api().get(`/api/cut-plans/${planId}`).set(auth(operador)).expect(200)).body;
      const placed = plan.sheets.reduce((s: number, sh: any) => s + sh.placements.length, 0);
      expect(placed + plan.unplaced.length).toBe(660);
      for (const u of plan.unplaced) expect(u.piece.materialRaw).toMatch(/retalho/i);
      for (const sh of plan.sheets) {
        expect(Number(sh.lengthMm)).toBe(2750);
        for (const pl of sh.placements) {
          expect(Number(pl.xMm)).toBeGreaterThanOrEqual(10);
          expect(Number(pl.xMm) + Number(pl.lengthMm)).toBeLessThanOrEqual(2740);
          expect(Number(pl.yMm) + Number(pl.widthMm)).toBeLessThanOrEqual(1830);
        }
      }
      expect(plan.utilization).toBeGreaterThan(0.5);

      const versions = (await api().get(`/api/lots/${lotId}/cut-plans`).set(auth(admin)).expect(200)).body;
      expect(versions.map((v: any) => [v.version, v.status])).toEqual([[2, 'RASCUNHO'], [1, 'SUBSTITUIDO']]);
      expect((await prisma.lot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe('PLANO_GERADO');
    }, 60_000);

    it('permite mover, girar e trocar a peça de chapa, sem sobrepor', async () => {
      const get = async () => (await api().get(`/api/cut-plans/${planId}`).set(auth(admin)).expect(200)).body;
      let plan = await get();
      const s1 = plan.sheets[0];
      const [a, b] = s1.placements;
      const url = (id: string) => `/api/cut-plans/${planId}/placements/${id}`;
      await api().patch(url(a.id)).set(auth(operador)).send({ xMm: 10, yMm: 10 }).expect(403);
      // Em cima de outra peça: recusado.
      await api().patch(url(a.id)).set(auth(admin)).send({ xMm: Number(b.xMm), yMm: Number(b.yMm) }).expect(400);
      // Fora do refilo: recusado.
      await api().patch(url(a.id)).set(auth(admin)).send({ xMm: 0, yMm: 0 }).expect(400);

      // Para uma chapa nova: o sistema acha o lugar sozinho.
      const before = plan.sheets.length;
      const r = await api().patch(url(a.id)).set(auth(admin)).send({ sheetId: 'new' }).expect(200);
      expect(r.body).toMatchObject({ x: 10, y: 10 });
      plan = await get();
      expect(plan.sheets.length).toBe(before + 1);
      const last = plan.sheets[plan.sheets.length - 1];
      expect(last.placements.map((p: any) => p.id)).toEqual([a.id]);
      expect(Number(last.usedAreaMm2)).toBeCloseTo(Number(a.lengthMm) * Number(a.widthMm), 3);

      // Girar no lugar (material sem veio) e depois mover dentro da chapa.
      const rot = await api().patch(url(a.id)).set(auth(admin)).send({ rotated: !a.rotated, xMm: 10, yMm: 10 });
      if (Number(a.lengthMm) <= 1820 && Number(a.widthMm) <= 2730) {
        expect(rot.status).toBe(200);
        plan = await get();
        const moved = plan.sheets[plan.sheets.length - 1].placements[0];
        expect([Number(moved.lengthMm), Number(moved.widthMm)]).toEqual([Number(a.widthMm), Number(a.lengthMm)]);
      }
      // Devolve para a chapa 1: a chapa extra, vazia, é removida.
      await api().patch(url(a.id)).set(auth(admin)).send({ sheetId: s1.id, rotated: a.rotated }).expect(200);
      plan = await get();
      expect(plan.sheets.length).toBe(before);
      expect(plan.sheets.map((x: any) => x.index)).toEqual(plan.sheets.map((_: any, i: number) => i + 1));
    });

    it('exige permissão e plano aprovado para seguir à liberação', async () => {
      await api().post(`/api/lots/${lotId}/cut-plans`).set(auth(operador)).send({}).expect(403);
      await api().post(`/api/cut-plans/${planId}/approve`).set(auth(operador)).expect(403);
      await api().post(`/api/lots/${lotId}/status`).set(auth(admin)).send({ status: 'AGUARDANDO_LIBERACAO' }).expect(400);

      // Peças fora do plano (retalho) exigem confirmação explícita.
      await api().post(`/api/cut-plans/${planId}/approve`).set(auth(admin)).send({}).expect(400);
      await api().post(`/api/cut-plans/${planId}/approve`).set(auth(admin)).send({ acceptUnplaced: true }).expect(201);
      await api().post(`/api/cut-plans/${planId}/approve`).set(auth(admin)).send({ acceptUnplaced: true }).expect(400);
      expect((await prisma.lot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe('AGUARDANDO_LIBERACAO');
      // Com o plano aprovado, não se gera outro sem voltar o lote.
      await api().post(`/api/lots/${lotId}/cut-plans`).set(auth(admin)).send({}).expect(400);
      expect(await prisma.auditLog.count({ where: { entity: 'cut_plan', action: { in: ['gerar_plano', 'aprovar_plano'] } } })).toBe(3);
      expect(await prisma.auditLog.count({ where: { entity: 'cut_plan', action: 'mover_peca' } })).toBeGreaterThanOrEqual(2);
    });
  });
});
