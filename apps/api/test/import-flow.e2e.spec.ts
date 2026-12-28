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
        .send({ code, name, thicknessMm: t, grain: 'NONE', sheetFormats: [{ lengthMm: 2750, widthMm: 1850 }], aliases: [name] }).expect(201);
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
      await api().post('/api/materials').set(auth(admin)).send({ code: name.toUpperCase().replace(/\W+/g, '-'), name, thicknessMm: t, grain: 'NONE', sheetFormats: [], marginMm: 0, kerfMm: 0, aliases: [name] }).expect(201);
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
    let skipped: string; // peça A+B que quem conferiu tirou da lista
    let added: string; // peça só de um lado que quem conferiu mandou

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

    it('redefine a chapa e o plano para como o otimizador gerou', async () => {
      const get = async () => (await api().get(`/api/cut-plans/${planId}`).set(auth(admin)).expect(200)).body;
      let plan = await get();
      expect(plan.hasOriginal).toBe(true);
      expect(plan.original).toBeUndefined();
      expect(plan.sheets.every((x: any) => !x.changed)).toBe(true);
      const start = plan.sheets.map((sh: any) => [sh.id, sh.placements.map((p: any) => [p.id, Number(p.xMm), Number(p.yMm), p.rotated])]);
      const s1 = plan.sheets[0];
      const [a, b] = s1.placements;
      const url = (id: string) => `/api/cut-plans/${planId}/placements/${id}`;
      // Uma peça vai para uma chapa nova e outra peça da chapa 2 vem para a chapa 1 (se couber).
      await api().patch(url(a.id)).set(auth(admin)).send({ sheetId: 'new' }).expect(200);
      plan = await get();
      expect(plan.sheets[0].changed).toBe(true);
      expect(plan.sheets[plan.sheets.length - 1].changed).toBe(true);
      await api().post(`/api/cut-plans/${planId}/reset`).set(auth(operador)).send({ sheetId: s1.id }).expect(403);
      // Redefinir a chapa 1: a peça volta e a chapa nova, vazia, some.
      const r = await api().post(`/api/cut-plans/${planId}/reset`).set(auth(admin)).send({ sheetId: s1.id }).expect(201);
      expect(r.body).toMatchObject({ ok: true, sheetId: s1.id, moved: 1 });
      plan = await get();
      expect(plan.sheets.map((sh: any) => [sh.id, sh.placements.map((p: any) => [p.id, Number(p.xMm), Number(p.yMm), p.rotated])])).toEqual(start);
      expect(plan.sheets.every((x: any) => !x.changed)).toBe(true);
      // Plano todo: tira as duas peças da chapa 1 (a chapa pode sumir) e volta tudo.
      await api().patch(url(a.id)).set(auth(admin)).send({ sheetId: 'new' }).expect(200);
      await api().patch(url(b.id)).set(auth(admin)).send({ sheetId: 'new' }).expect(200);
      await api().post(`/api/cut-plans/${planId}/reset`).set(auth(admin)).send({}).expect(201);
      plan = await get();
      expect(plan.sheets.map((sh: any) => sh.placements.map((p: any) => [p.id, Number(p.xMm), Number(p.yMm), p.rotated])))
        .toEqual(start.map((x: any) => x[1]));
      expect(plan.sheets.map((x: any) => x.index)).toEqual(plan.sheets.map((_: any, i: number) => i + 1));
    });

    it('no plano, avisa as peças dos dois lados e guarda a conferência', async () => {
      let r = (await api().get(`/api/cut-plans/${planId}/other-side`).set(auth(operador)).expect(200)).body;
      expect(r.editable).toBe(true);
      expect(r.reviewed).toBeNull();
      expect(r.both).toBeGreaterThan(1);
      expect(r.pending).toBe(r.both);
      expect(r.items.every((x: any) => x.both && x.send && x.ops.A && x.ops.B)).toBe(true);
      skipped = r.items[0].id;
      added = r.others[0].id;
      const send = [...r.items.slice(1).map((x: any) => ({ pieceId: x.id })), { pieceId: added, notes: 'LED embaixo' }];
      await api().put(`/api/cut-plans/${planId}/other-side`).set(auth(operador)).send({ send }).expect(403);
      const outside = await prisma.piece.findFirstOrThrow({ where: { NOT: { lotId } } });
      await api().put(`/api/cut-plans/${planId}/other-side`).set(auth(admin)).send({ send: [{ pieceId: outside.id }] }).expect(400);
      r = (await api().put(`/api/cut-plans/${planId}/other-side`).set(auth(admin)).send({ send }).expect(200)).body;
      expect(r.reviewed.by).toBe('Admin');
      expect(r.pending).toBe(r.both);
      expect(r.items.find((x: any) => x.id === skipped).send).toBe(false);
      expect(r.items.find((x: any) => x.id === added)).toMatchObject({ both: false, send: true, notes: 'LED embaixo' });
      // Nada entra na aba antes de aprovar.
      expect(await prisma.secondSide.count()).toBe(0);
    });

    it('material com lado brilhante: escolher para cima/baixo antes de conferir, e aviso no G-code', async () => {
      let plan = (await api().get(`/api/cut-plans/${planId}`).set(auth(admin)).expect(200)).body;
      const sh = plan.sheets[0];
      // Material sem lado brilhante não aceita a escolha.
      await api().post(`/api/cut-plans/${planId}/sheets/${sh.index}/glossy`).set(auth(admin)).send({ up: true }).expect(400);
      await api().patch(`/api/materials/${sh.material.id}`).set(auth(admin)).send({ glossySide: true }).expect(200);
      await api().post(`/api/cut-plans/${planId}/sheets/${sh.index}/check`).set(auth(admin)).send({ checked: true }).expect(400);
      let g = (await api().get(`/api/cut-plans/${planId}/sheets/${sh.index}/gcode`).set(auth(admin)).expect(200)).body;
      if (g.content) expect(g.content.split('\r\n')[1]).toBe('(#### LADO BRILHANTE NAO ESCOLHIDO - CONFERIR NO PLANO ####)');
      await api().post(`/api/cut-plans/${planId}/sheets/${sh.index}/glossy`).set(auth(operador)).send({ up: false }).expect(403);
      await api().post(`/api/cut-plans/${planId}/sheets/${sh.index}/glossy`).set(auth(admin)).send({ up: 'x' }).expect(400);
      const r = (await api().post(`/api/cut-plans/${planId}/sheets/${sh.index}/glossy`).set(auth(admin)).send({ up: false, all: true }).expect(201)).body;
      const same = plan.sheets.filter((x: any) => x.material.id === sh.material.id).length;
      expect(r.updated).toBe(same);
      plan = (await api().get(`/api/cut-plans/${planId}`).set(auth(admin)).expect(200)).body;
      expect(plan.sheets[0].material.glossySide).toBe(true);
      expect(plan.sheets.filter((x: any) => x.material.id === sh.material.id).every((x: any) => x.glossyUp === false)).toBe(true);
      g = (await api().get(`/api/cut-plans/${planId}/sheets/${sh.index}/gcode`).set(auth(admin)).expect(200)).body;
      if (g.content) expect(g.content.split('\r\n').slice(0, 2)).toEqual(['%', '(#### LADO BRILHANTE PARA BAIXO ####)']);
      await api().post(`/api/cut-plans/${planId}/sheets/${sh.index}/glossy`).set(auth(admin)).send({ up: true }).expect(201);
      expect((await prisma.cutPlanSheet.findUniqueOrThrow({ where: { id: sh.id } })).glossyUp).toBe(true);
      await api().patch(`/api/materials/${sh.material.id}`).set(auth(admin)).send({ glossySide: false }).expect(200);
    });

    it('exige permissão e plano aprovado para seguir à liberação', async () => {
      await api().post(`/api/lots/${lotId}/cut-plans`).set(auth(operador)).send({}).expect(403);
      await api().post(`/api/cut-plans/${planId}/approve`).set(auth(operador)).expect(403);
      await api().post(`/api/lots/${lotId}/status`).set(auth(admin)).send({ status: 'AGUARDANDO_LIBERACAO' }).expect(400);

      // Michael 21/12: só aprova depois de conferir chapa por chapa (quem aprova é quem confere).
      const nSheets = await prisma.cutPlanSheet.count({ where: { planId } });
      let blocked = await api().post(`/api/cut-plans/${planId}/approve`).set(auth(admin)).send({ acceptUnplaced: true }).expect(400);
      expect(blocked.body.message).toMatch(new RegExp(`Confira todas as chapas.*${nSheets} de ${nSheets}`));
      await api().post(`/api/cut-plans/${planId}/sheets/1/check`).set(auth(operador)).send({}).expect(403);
      await api().post(`/api/cut-plans/${planId}/sheets/999/check`).set(auth(admin)).send({}).expect(404);
      for (let i = 1; i <= nSheets; i++) {
        const c = (await api().post(`/api/cut-plans/${planId}/sheets/${i}/check`).set(auth(admin)).send({}).expect(201)).body;
        expect(c).toMatchObject({ checked: true, mine: i, total: nSheets });
      }
      await api().post(`/api/cut-plans/${planId}/sheets/1/check`).set(auth(admin)).send({ checked: false }).expect(201);
      blocked = await api().post(`/api/cut-plans/${planId}/approve`).set(auth(admin)).send({ acceptUnplaced: true }).expect(400);
      expect(blocked.body.message).toMatch(/Falta 1 de .*chapa 1\./);
      await api().post(`/api/cut-plans/${planId}/sheets/1/check`).set(auth(admin)).send({ checked: true }).expect(201);
      const shown = (await api().get(`/api/cut-plans/${planId}`).set(auth(admin)).expect(200)).body;
      expect(shown.sheets.every((s: any) => s.checkedBy?.name && s.checkedAt)).toBe(true);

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

    it('ao aprovar, as sobras aproveitáveis do plano entram no estoque de retalhos', async () => {
      const plan = (await api().get(`/api/cut-plans/${planId}`).set(auth(admin)).expect(200)).body;
      const expected = plan.sheets.flatMap((sh: any) => sh.offcuts.map((o: any) => [sh.index, o.length, o.width]));
      expect(expected.length).toBeGreaterThan(0);
      const list = (await api().get(`/api/offcuts?planId=${planId}`).set(auth(operador)).expect(200)).body;
      expect(list).toHaveLength(expected.length);
      const got = list.map((o: any) => [o.sourceSheet, Number(o.lengthMm), Number(o.widthMm)]);
      expect(got.sort()).toEqual(expected.sort());
      for (const o of list) {
        expect(o).toMatchObject({ status: 'DISPONIVEL', sourceLotCode: '43' });
        expect(o.code).toMatch(/^R-\d{6}$/);
        expect(Number(o.lengthMm)).toBeGreaterThanOrEqual(500);
        expect(Number(o.widthMm)).toBeGreaterThanOrEqual(500);
      }
      expect(new Set(list.map((o: any) => o.code)).size).toBe(list.length);
    });

    it('ao aprovar, peças com usinagem nas faces A e B vão para "Usinar do outro lado"', async () => {
      const placed = await prisma.piece.findMany({ where: { lotId, placements: { some: { sheet: { planId } } } }, select: { id: true, machining: true, externalId: true } });
      const allBoth = placed.filter((p: any) => p.machining?.A?.length && p.machining?.B?.length);
      // Vale a conferência feita no plano: uma peça A+B tirada, uma peça de um lado só acrescentada.
      const both = allBoth.filter((p: any) => p.id !== skipped);
      const list = (await api().get('/api/other-side?status=PENDENTE').set(auth(operador)).expect(200)).body;
      const addedPiece = placed.find((p: any) => p.id === added)!;
      expect(list.items.map((r: any) => r.piece.externalId).sort()).toEqual([...both, addedPiece].map((p: any) => p.externalId).sort());
      expect(list.items.filter((r: any) => r.piece.id !== added).every((r: any) => r.origin === 'automatico' && r.face === 'B')).toBe(true);
      expect(list.items.find((r: any) => r.piece.id === added)).toMatchObject({ origin: 'manual', notes: 'LED embaixo' });
      const after = (await api().get(`/api/cut-plans/${planId}/other-side`).set(auth(operador)).expect(200)).body;
      expect(after.editable).toBe(false);
      expect(after.items.filter((x: any) => x.inList === 'PENDENTE').length).toBe(both.length + 1);
      await api().put(`/api/cut-plans/${planId}/other-side`).set(auth(admin)).send({ send: [] }).expect(400);
      expect(list.responsibles).toEqual([]); // nenhum gestor de produção cadastrado no teste
      expect((await api().get('/api/other-side/summary').set(auth(admin)).expect(200)).body).toEqual({ pending: both.length + 1, responsible: true });
      expect((await api().get('/api/other-side/summary').set(auth(operador)).expect(200)).body.responsible).toBe(false);

      // G-code da face B, peça virada no zero, sem contorno de corte, com batentes.
      const id = list.items.find((r: any) => r.piece.id !== added).id;
      const g = (await api().get(`/api/other-side/${id}/gcode`).set(auth(operador)).expect(200)).body;
      expect(g.errors).toEqual([]);
      expect(g.content).toContain('%');
      expect(g.content).not.toContain('(#### Corte ####)');
      expect(g.fileName).toMatch(/^L43_OUTRO_LADO_.*_FACE_B\.nc$/);
      expect(g.stops.length).toBeGreaterThan(0);

      // Só o responsável marca como feito.
      await api().post(`/api/other-side/${id}/status`).set(auth(operador)).send({ status: 'FEITO' }).expect(403);
      const done = (await api().post(`/api/other-side/${id}/status`).set(auth(admin)).send({ status: 'FEITO' }).expect(201)).body;
      expect(done).toMatchObject({ status: 'FEITO', doneBy: { name: 'Admin' } });

      // Envio à mão de outra peça (ex.: prateleira com rasgo de LED embaixo); repetir não duplica.
      const other = placed.find((p: any) => !allBoth.some((b: any) => b.id === p.id) && p.id !== added)!;
      const m1 = (await api().post('/api/other-side').set(auth(operador)).send({ pieceId: other.id, notes: 'LED embaixo' }).expect(201)).body;
      const m2 = (await api().post('/api/other-side').set(auth(operador)).send({ pieceId: other.id }).expect(201)).body;
      expect(m2.id).toBe(m1.id);
      expect(m1).toMatchObject({ origin: 'manual', status: 'PENDENTE', notes: 'LED embaixo' });
      expect((await api().get('/api/other-side/summary').set(auth(admin)).expect(200)).body.pending).toBe(both.length + 1);
    });

    it('apontamento: bipa as peças nas etapas, uma vez só, e mostra o andamento do lote', async () => {
      const [p1, p2] = await prisma.piece.findMany({ where: { lotId }, orderBy: { externalId: 'asc' }, take: 2 });
      // Lote ainda não liberado: não bipa.
      const no = (await api().post('/api/scans').set(auth(operador)).send({ code: p1.externalId, stage: 'Corte' }).expect(400)).body;
      expect(no.message).toContain('liberado');
      await api().post(`/api/lots/${lotId}/status`).set(auth(admin)).send({ status: 'LIBERADO' }).expect(201);
      await api().post('/api/scans').set(auth(operador)).send({ code: p1.externalId, stage: 'Lixar' }).expect(400);
      await api().post('/api/scans').set(auth(operador)).send({ code: 'nao-existe', stage: 'Corte' }).expect(404);
      const ok = (await api().post('/api/scans').set(auth(operador)).send({ code: ` ${p1.externalId} `, stage: 'Corte' }).expect(201)).body;
      expect(ok).toMatchObject({ result: 'ok', stage: 'Corte', piece: { externalId: p1.externalId, lot: { code: '43' } } });
      expect(ok.progress).toMatchObject({ stage: 'Corte', scanned: 1, doneExpected: 1 });
      // Primeira bipagem coloca o lote em produção.
      expect((await prisma.lot.findUniqueOrThrow({ where: { id: lotId } })).status).toBe('EM_PRODUCAO');
      const again = (await api().post('/api/scans').set(auth(admin)).send({ code: p1.externalId, stage: 'Corte' }).expect(201)).body;
      expect(again).toMatchObject({ result: 'repeated', scan: { user: { name: 'Operador' } } });
      await api().post('/api/scans').set(auth(operador)).send({ code: p2.externalId, stage: 'Corte' }).expect(201);
      await api().post('/api/scans').set(auth(operador)).send({ code: p1.externalId, stage: 'Fitagem' }).expect(201);
      const prog = (await api().get(`/api/scans/lots/${lotId}`).set(auth(operador)).expect(200)).body;
      const total = await prisma.piece.count({ where: { lotId } });
      expect(prog.stages[0]).toMatchObject({ stage: 'Corte', expected: total, scanned: 2 });
      const missing = (await api().get(`/api/scans/lots/${lotId}/pieces?stage=Corte`).set(auth(operador)).expect(200)).body.filter((x: any) => !x.scan);
      expect(missing).toHaveLength(total - 2);
      // Desfazer: quem bipou pode; o lote continua em produção.
      const rec = (await api().get('/api/scans/recent?stage=Corte').set(auth(operador)).expect(200)).body;
      expect(rec[0].piece.externalId).toBe(p2.externalId);
      await api().delete(`/api/scans/${rec[0].id}`).set(auth(operador)).expect(200);
      expect((await api().get(`/api/scans/lots/${lotId}`).set(auth(operador)).expect(200)).body.stages[0].scanned).toBe(1);
    });

    it('corte por chapa: marcar a chapa cortada dá o Corte em todas as peças dela', async () => {
      const list = (await api().get('/api/scans/corte/chapas').set(auth(operador)).expect(200)).body;
      const mine = list.find((l: any) => l.lot.id === lotId);
      expect(mine.cut).toBe(0);
      const [s1, s2] = mine.sheets;
      expect(s1.placements.length).toBe(s1.pieces);
      let r = (await api().post(`/api/scans/corte/chapas/${s1.id}`).set(auth(operador)).send({}).expect(201)).body;
      expect(r.cut).toBe(1);
      expect(r.sheets[0]).toMatchObject({ cutBy: 'Operador' });
      const onSheet = await prisma.cutPlanPlacement.findMany({ where: { sheetId: s1.id }, select: { pieceId: true } });
      const ids = [...new Set(onSheet.map((p) => p.pieceId))];
      expect(await prisma.pieceScan.count({ where: { pieceId: { in: ids }, stage: 'Corte' } })).toBe(ids.length);
      // Marcar de novo não duplica; peça já bipada antes continua uma vez só.
      await api().post(`/api/scans/corte/chapas/${s1.id}`).set(auth(operador)).send({}).expect(201);
      expect(await prisma.pieceScan.count({ where: { pieceId: { in: ids }, stage: 'Corte' } })).toBe(ids.length);
      // Outro operador não desmarca o que não marcou; o gestor desmarca.
      await api().post(`/api/scans/corte/chapas/${s2.id}`).set(auth(admin)).send({}).expect(201);
      await api().post(`/api/scans/corte/chapas/${s2.id}`).set(auth(operador)).send({ done: false }).expect(403);
      r = (await api().post(`/api/scans/corte/chapas/${s1.id}`).set(auth(operador)).send({ done: false }).expect(201)).body;
      expect(r.cut).toBe(1);
      expect(await prisma.pieceScan.count({ where: { pieceId: { in: ids }, stage: 'Corte' } })).toBe(0);
      // Plano que não é o aprovado não aparece.
      expect(list.every((l: any) => l.sheets.length > 0)).toBe(true);
    });
  });

  describe('Retalhos', () => {
    it('cadastra à mão com código sequencial, filtra por medida e registra alterações', async () => {
      const mat = await prisma.material.findFirstOrThrow({ where: { NOT: { name: { contains: 'etalho' } } } });
      await api().post('/api/offcuts').set(auth(admin)).send({ materialId: mat.id, lengthMm: 0, widthMm: 600 }).expect(400);
      const before = await prisma.offcut.count();
      const last = (await prisma.offcut.findFirst({ orderBy: { code: 'desc' } }))?.code ?? 'R-000000';
      const r = await api().post('/api/offcuts').set(auth(operador)).send({ materialId: mat.id, lengthMm: 1200, widthMm: 650.5, location: 'Colmeia A3', quantity: 2 }).expect(201);
      expect(r.body).toHaveLength(2);
      const n = Number(last.slice(2));
      expect(r.body.map((o: any) => o.code)).toEqual([n + 1, n + 2].map((x) => `R-${String(x).padStart(6, '0')}`));
      expect(await prisma.offcut.count()).toBe(before + 2);

      // Busca por uma peça de 640 × 1100 (em qualquer orientação) encontra o retalho de 1200 × 650,5.
      const found = (await api().get(`/api/offcuts?materialId=${mat.id}&minLength=640&minWidth=1100&status=DISPONIVEL`).set(auth(admin)).expect(200)).body;
      expect(found.map((o: any) => o.id)).toEqual(expect.arrayContaining(r.body.map((o: any) => o.id)));
      const tooBig = (await api().get(`/api/offcuts?materialId=${mat.id}&minLength=1300&minWidth=660`).set(auth(admin)).expect(200)).body;
      expect(tooBig.map((o: any) => o.id)).not.toContain(r.body[0].id);

      await api().patch(`/api/offcuts/${r.body[0].id}`).set(auth(admin)).send({ status: 'QUEBRADO' }).expect(400);
      const u = await api().patch(`/api/offcuts/${r.body[0].id}`).set(auth(admin)).send({ status: 'USADO', usedNote: 'Lote 76, peça 222502' }).expect(200);
      expect(u.body.status).toBe('USADO');
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'usar_retalho', entityId: r.body[0].id } });
      expect(log.details).toMatchObject({ code: r.body[0].code, para: 'Lote 76, peça 222502' });
    });
  });

  describe('Etiquetas', () => {
    it('cria os modelos padrão 100 × 50 e valida elementos', async () => {
      const list = (await api().get('/api/label-templates').set(auth(operador)).expect(200)).body;
      expect(list.map((t: any) => [t.type, Number(t.widthMm), Number(t.heightMm), t.isDefault])).toEqual([
        ['PECA', 100, 50, true],
        ['RETALHO', 100, 50, true],
        ['VOLUME', 100, 50, true],
        ['MODULO', 100, 50, true],
        ['FERRAMENTA', 100, 50, true],
      ]);
      await api().post('/api/label-templates').set(auth(operador)).send({ name: 'x', type: 'PECA', widthMm: 100, heightMm: 50, elements: [] }).expect(403);
      await api().post('/api/label-templates').set(auth(admin)).send({ name: 'x', type: 'PECA', widthMm: 100, heightMm: 50, elements: [{ type: 'foguete', x: 0, y: 0, w: 1, h: 1 }] }).expect(400);
      const c = await api().post('/api/label-templates').set(auth(admin))
        .send({ name: 'Pequena', type: 'PECA', widthMm: 60, heightMm: 40, isDefault: true, elements: [{ type: 'text', x: 1, y: 1, w: 50, h: 5, text: '{{PECA_ID}}' }] }).expect(201);
      const after = (await api().get('/api/label-templates?type=PECA').set(auth(admin)).expect(200)).body;
      expect(after.filter((t: any) => t.isDefault).map((t: any) => t.id)).toEqual([c.body.id]);
      await api().post('/api/label-templates').set(auth(admin)).send({ name: 'Pequena', type: 'PECA', widthMm: 60, heightMm: 40, elements: [] }).expect(400);
      await api().delete(`/api/label-templates/${c.body.id}`).set(auth(admin)).expect(200);
      const back = (await api().get('/api/label-templates?type=PECA').set(auth(admin)).expect(200)).body;
      expect(back).toHaveLength(1);
      expect(back[0].isDefault).toBe(true);
      await api().delete(`/api/label-templates/${back[0].id}`).set(auth(admin)).expect(400);
    });

    it('galeria de modelos prontos: todos cabem em 100 × 50 e podem ser salvos', async () => {
      const presets = (await api().get('/api/label-templates/presets').set(auth(operador)).expect(200)).body;
      expect(presets.filter((p: any) => p.type === 'PECA').length).toBeGreaterThanOrEqual(4);
      expect(presets.filter((p: any) => p.type === 'RETALHO').length).toBeGreaterThanOrEqual(2);
      const vars = (await api().get('/api/label-templates/variables').set(auth(operador)).expect(200)).body;
      for (const p of presets) {
        const known = new Set(vars[p.type].map((v: any) => v.key));
        for (const e of p.elements) {
          expect(e.x).toBeGreaterThanOrEqual(0);
          expect(e.y).toBeGreaterThanOrEqual(0);
          expect(e.x + e.w).toBeLessThanOrEqual(100.001);
          expect(e.y + e.h).toBeLessThanOrEqual(50.001);
          for (const m of `${e.text ?? ''}${e.value ?? ''}`.matchAll(/\{\{([A-Z0-9_]+)\}\}/g)) expect(known.has(m[1])).toBe(true);
        }
        const c = await api().post('/api/label-templates').set(auth(admin))
          .send({ name: `Galeria ${p.key}`, type: p.type, widthMm: 100, heightMm: 50, elements: p.elements }).expect(201);
        expect(c.body.elements).toHaveLength(p.elements.length);
        await api().delete(`/api/label-templates/${c.body.id}`).set(auth(admin)).expect(200);
      }
    });

    it('gera os dados das etiquetas de peças do plano com os valores do CSV', async () => {
      const lot = await prisma.lot.findFirstOrThrow({ where: { code: '43' } });
      const plan = await prisma.cutPlan.findFirstOrThrow({ where: { lotId: lot.id, status: 'APROVADO' }, include: { sheets: { include: { placements: true } } } });
      const total = plan.sheets.reduce((s, sh) => s + sh.placements.length, 0);
      const all = (await api().get(`/api/cut-plans/${plan.id}/labels`).set(auth(operador)).expect(200)).body;
      expect(all.items[0].vars).toMatchObject({ TIPO_LOTE: 'PRODUÇÃO', REPOSICAO: '' });
      // Cada ambiente do lote ganha uma letra (A, B...) na ordem em que aparece no CSV.
      const envs = await prisma.piece.findMany({ where: { lotId: lot.id }, select: { environment: true, importRow: { select: { rowNumber: true } } } });
      const firstRow = new Map<string, number>();
      for (const e of envs) if (e.environment) firstRow.set(e.environment.trim(), Math.min(firstRow.get(e.environment.trim()) ?? Infinity, e.importRow.rowNumber));
      const expected = [...firstRow.entries()].sort((a, b) => a[1] - b[1]).map(([e]) => e);
      for (const it of all.items) {
        if (!it.vars.AMBIENTE) continue;
        expect(it.vars.AMBIENTE_LETRA).toBe(String.fromCharCode(65 + expected.indexOf(it.vars.AMBIENTE.trim())));
      }
      expect(new Set(all.items.map((i: any) => i.vars.AMBIENTE_LETRA)).size).toBe(Math.min(expected.length, new Set(all.items.map((i: any) => i.vars.AMBIENTE)).size));
      // Peça com usinagem só na face B vai virada; o aviso sai na etiqueta.
      const pieces = await prisma.piece.findMany({ where: { lotId: lot.id }, select: { externalId: true, machining: true } });
      const onlyB = new Set(pieces.filter((p: any) => !(p.machining?.A?.length) && p.machining?.B?.length).map((p) => p.externalId));
      for (const it of all.items) {
        expect(it.vars.FACE_CIMA).toBe(onlyB.has(it.vars.PECA_ID) ? 'B' : 'A');
        expect(it.vars.VIRADA !== '').toBe(onlyB.has(it.vars.PECA_ID));
      }
      expect(all.items).toHaveLength(total);
      const one = (await api().get(`/api/cut-plans/${plan.id}/labels?sheet=1`).set(auth(operador)).expect(200)).body;
      expect(one.items).toHaveLength(plan.sheets.find((s) => s.index === 1)!.placements.length);
      expect(one.items[0].vars).toMatchObject({ LOTE: '43', CHAPA: '1', NUM: '1', INDICE: '1.1', TOTAL_CHAPAS: String(plan.sheets.length) });
      const piece = await prisma.piece.findFirstOrThrow({ where: { lotId: lot.id, externalId: one.items[0].vars.PECA_ID } });
      expect(one.items[0].vars.PECA_NOME).toBe(piece.name);
      expect(one.items[0].vars.COMPRIMENTO).toBe(String(Number(piece.lengthMm)).replace('.', ','));
      // Etiqueta com a peça deitada: em cima/embaixo = lados do comprimento (Left/Right do Speedy).
      expect(one.items[0].vars.FITA_SUP).toBe(piece.edgeLeft ?? '');
      expect(one.items[0].vars.FITA_ESQ).toBe(piece.edgeBottom ?? '');
      // Prateleira/lateral com fita só na frente: no Speedy vem em Left, que é um lado do comprimento.
      const front = await prisma.piece.findFirstOrThrow({ where: { lotId: lot.id, edgeLeft: { not: null }, edgeTop: null, edgeBottom: null, edgeRight: null } });
      const fi = all.items.find((it: any) => it.vars.PECA_ID === front.externalId);
      expect(fi.piece.edges).toEqual({ top: true, bottom: false, left: false, right: false });
      expect(fi.vars.FITA_COMP).toBe(front.edgeLeft);
      expect(fi.vars.FITA_LARG).toBe('');

      // Alterar as fitas à mão: escolher o lado no desenho da peça. Vale para etiqueta e plano; dá para desfazer.
      const url = `/api/lots/${lot.id}/pieces/${front.id}`;
      const before = (await api().get(url).set(auth(operador)).expect(200)).body;
      expect(before.speedyEdges).toEqual({ edgeTop: null, edgeLeft: front.edgeLeft, edgeRight: null, edgeBottom: null });
      expect(before.edgeOptions).toContain(front.edgeLeft);
      await api().post(`${url}/edges`).set(auth(operador)).send({ edgeRight: front.edgeLeft }).expect(403);
      const ch = (await api().post(`${url}/edges`).set(auth(admin)).send({ edgeRight: front.edgeLeft, edgeTop: '  ' }).expect(201)).body;
      expect(ch).toEqual({ ok: true, changed: 1 });
      const relabel = (await api().get(`/api/cut-plans/${plan.id}/labels`).set(auth(operador)).expect(200)).body.items.find((it: any) => it.vars.PECA_ID === front.externalId);
      expect(relabel.piece.edges).toEqual({ top: true, bottom: true, left: false, right: false });
      expect(relabel.vars.FITA_COMP).toBe(`2 × ${front.edgeLeft}`);
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'alterar_fitas', entityId: front.id } });
      expect(log.details).toMatchObject({ edgeRight: { de: null, para: front.edgeLeft } });
      await api().post(`${url}/edges`).set(auth(admin)).send(before.speedyEdges).expect(201);
      expect((await prisma.piece.findUniqueOrThrow({ where: { id: front.id } })).edgeRight).toBeNull();

      const off = (await api().get(`/api/offcut-labels?planId=${plan.id}`).set(auth(operador)).expect(200)).body;
      expect(off.items.length).toBe(await prisma.offcut.count({ where: { sourcePlanId: plan.id } }));
      expect(off.items[0].vars.CODIGO).toMatch(/^R-/);
      expect(off.items[0].vars.LOTE).toBe('43');
    });
  });

  describe('Máquina, ferramentas e cadastro automático de materiais', () => {
    it('cria a ALCA com os padrões da fábrica e as ferramentas, e permite alterar', async () => {
      const list = (await api().get('/api/machines').set(auth(operador)).expect(200)).body;
      expect(list).toHaveLength(1);
      const m = (await api().get(`/api/machines/${list[0].id}`).set(auth(operador)).expect(200)).body;
      expect(m).toMatchObject({ name: 'ALCA', isDefault: true });
      expect([Number(m.sheetLengthMm), Number(m.sheetWidthMm), Number(m.marginMm), Number(m.kerfMm)]).toEqual([2750, 1840, 10, 6]);
      expect(m.tools.filter((t: any) => t.defaultFor).map((t: any) => t.defaultFor).sort()).toEqual(['CONTORNO', 'CORTE', 'FURO', 'RASGO']);
      expect(m.tools.length).toBe(19);
      expect(m.tools.filter((t: any) => t.name === '6mm externo').map((t: any) => t.alignment)).toEqual(['EXTERNO', 'EXTERNO']);

      await api().patch(`/api/machines/${m.id}`).set(auth(operador)).send({ kerfMm: 8 }).expect(403);
      await api().patch(`/api/machines/${m.id}`).set(auth(admin)).send({ originCorner: 'MEIO' }).expect(400);
      // Nova ferramenta padrão de rasgo tira a marca da anterior.
      const t = await api().post(`/api/machines/${m.id}/tools`).set(auth(admin)).send({ name: 'Rasgo 8mm', type: 'RASGO', diameterMm: 8, position: 10, rpm: 18000, rapid: 1000, plunge: 500, feed: 2000, alignment: 'INTERNO', alignmentOffsetMm: -0.5, passes: 2, zEndMm: 0, condition: 'di == 8', defaultFor: 'RASGO' }).expect(201);
      expect(t.body).toMatchObject({ alignment: 'INTERNO', passes: 2, condition: 'di == 8', rapid: 1000 });
      await api().patch(`/api/machines/${m.id}/tools/${t.body.id}`).set(auth(admin)).send({ passes: 0 }).expect(400);
      const m2 = (await api().get(`/api/machines/${m.id}`).set(auth(admin)).expect(200)).body;
      expect(m2.tools.filter((x: any) => x.defaultFor === 'RASGO').map((x: any) => x.id)).toEqual([t.body.id]);
      await api().delete(`/api/machines/${m.id}/tools/${t.body.id}`).set(auth(admin)).expect(200);
      // V-Bit não pode ser padrão de Contorno (nem virar V-Bit sendo padrão), mas pode existir como ferramenta escolhida.
      const v = await api().post(`/api/machines/${m.id}/tools`).set(auth(admin)).send({ name: 'Bit V - 90°', type: 'CONTORNO', shape: 'V_BIT', diameterMm: 50.8, position: 8, rpm: 18000 }).expect(201);
      await api().patch(`/api/machines/${m.id}/tools/${v.body.id}`).set(auth(admin)).send({ defaultFor: 'CONTORNO' }).expect(400);
      await api().post(`/api/machines/${m.id}/tools`).set(auth(admin)).send({ name: 'x', type: 'CORTE', shape: 'XYZ', diameterMm: 6 }).expect(400);
      const c = (await api().get(`/api/machines/${m.id}`).set(auth(admin)).expect(200)).body.tools.find((x: any) => x.defaultFor === 'CONTORNO');
      if (c) await api().patch(`/api/machines/${m.id}/tools/${c.id}`).set(auth(admin)).send({ shape: 'V_BIT' }).expect(400);
      await api().delete(`/api/machines/${m.id}/tools/${v.body.id}`).set(auth(admin)).expect(200);
      // Várias máquinas (Michael 18/12): a nova copia as ferramentas e os padrões de corte; a padrão continua a ALCA.
      const g = (await api().post('/api/machines').set(auth(admin)).send({ name: 'Seccionadora', kind: 'SECCIONADORA', copyToolsFrom: m.id }).expect(201)).body;
      expect(g).toMatchObject({ kind: 'SECCIONADORA', isDefault: false });
      expect(Number(g.kerfMm)).toBe(6);
      expect((await api().get(`/api/machines/${g.id}`).set(auth(admin)).expect(200)).body.tools.length).toBe(19);
      await api().post('/api/machines').set(auth(admin)).send({ name: 'X', kind: 'FOGUETE' }).expect(400);
      expect((await api().get('/api/machines/default').set(auth(admin)).expect(200)).body.id).toBe(m.id);
      await api().delete(`/api/machines/${m.id}`).set(auth(admin)).expect(400);
      // Tirar a marca da única padrão não deixa o sistema sem padrão.
      await api().patch(`/api/machines/${m.id}`).set(auth(admin)).send({ isDefault: false }).expect(200);
      expect((await api().get('/api/machines/default').set(auth(admin)).expect(200)).body.id).toBe(m.id);
      await api().delete(`/api/machines/${g.id}`).set(auth(operador)).expect(403);
      await api().delete(`/api/machines/${g.id}`).set(auth(admin)).expect(200);
      expect(await prisma.tool.count({ where: { machineId: g.id } })).toBe(0);
    });

    it('gera o G-code de todas as chapas do plano do lote 43 no padrão do Lacut, sem sair da mesa', async () => {
      const lot = await prisma.lot.findFirstOrThrow({ where: { code: '43' } });
      const plan = await prisma.cutPlan.findFirstOrThrow({ where: { lotId: lot.id, status: 'APROVADO' }, include: { sheets: true } });
      let holes = 0;
      for (const sh of plan.sheets) {
        const r = (await api().get(`/api/cut-plans/${plan.id}/sheets/${sh.index}/gcode`).set(auth(operador)).expect(200)).body;
        expect(r.errors).toEqual([]);
        const lines: string[] = r.content.split('\r\n');
        expect(lines[0]).toBe('%');
        expect(lines.slice(-5)).toEqual(['G0 X0.0 Y2750.0', 'M5', 'M30', '%', '']);
        expect(r.fileName).toMatch(new RegExp(`^L43_${String(sh.index).padStart(4, '0')}_.+\\.nc$`));
        for (const l of lines.filter((x) => /^G[01] /.test(x))) {
          const z = /Z(-?[0-9.]+)/.exec(l);
          if (z) expect(Number(z[1])).toBeGreaterThanOrEqual(-1);
        }
        holes += r.stats.holes;
      }
      expect(holes).toBeGreaterThan(100);
      await api().get(`/api/cut-plans/${plan.id}/sheets/999/gcode`).set(auth(operador)).expect(404);
      const zip = await api().get(`/api/cut-plans/${plan.id}/gcode.zip`).set(auth(operador)).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (d: Buffer) => chunks.push(d));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(zip.headers['content-type']).toBe('application/zip');
      const body: Buffer = zip.body;
      expect(body.readUInt32LE(0)).toBe(0x04034b50);
      // Diretório central: uma entrada por chapa + LEIA-ME.txt
      expect(body.readUInt16LE(body.length - 22 + 10)).toBe(plan.sheets.length + 1);
      const first = (await api().get(`/api/cut-plans/${plan.id}/sheets/1/gcode`).set(auth(operador)).expect(200)).body;
      expect(body.includes(Buffer.from(first.content))).toBe(true);
    }, 30_000); // gera e confere todas as chapas do lote (com o corte único passa de 5 s quando a máquina está carregada)

    it('cadastra vários materiais de uma vez com a chapa, o refilo e a fresa da máquina, exigindo o veio', async () => {
      await api().post('/api/materials/bulk').set(auth(admin)).send({ materials: [{ name: 'Teste Lote A 18mm', thicknessMm: 18 }] }).expect(400);
      await api().post('/api/materials').set(auth(admin)).send({ code: 'SEM-VEIO', name: 'x', thicknessMm: 15 }).expect(400);
      const r = await api().post('/api/materials/bulk').set(auth(admin)).send({
        materials: [
          { name: 'Teste Lote A 18mm', alias: 'Teste Lote A 18mm', thicknessMm: 18, grain: 'LENGTH' },
          { name: 'Teste Lote B 6mm', thicknessMm: 6, grain: 'NONE' },
        ],
      }).expect(201);
      expect(r.body.map((m: any) => m.code)).toEqual(['TESTE-LOTE-A-18MM', 'TESTE-LOTE-B-6MM']);
      const a = (await api().get(`/api/materials/${r.body[0].id}`).set(auth(admin)).expect(200)).body;
      expect(a.grain).toBe('LENGTH');
      expect([Number(a.marginMm), Number(a.kerfMm)]).toEqual([10, 6]);
      expect(a.sheetFormats.map((f: any) => [Number(f.lengthMm), Number(f.widthMm)])).toEqual([[2750, 1840]]);
      expect(a.aliases.map((x: any) => x.alias)).toEqual(['Teste Lote A 18mm']);
      // Mudar a fresa da máquina e aplicar a todos os materiais; material sem chapa continua sem chapa.
      const mac = (await api().get('/api/machines/default').set(auth(admin)).expect(200)).body;
      const semChapa = await prisma.material.findFirstOrThrow({ where: { sheetFormats: { none: {} }, active: true } });
      const r2 = await api().patch(`/api/machines/${mac.id}`).set(auth(admin)).send({ kerfMm: 5, applyToMaterials: true }).expect(200);
      expect(r2.body.materialsUpdated).toBe(await prisma.material.count({ where: { active: true } }));
      const all = await prisma.material.findMany({ where: { active: true }, include: { sheetFormats: true } });
      for (const x of all) expect(Number(x.kerfMm)).toBe(5);
      expect((await prisma.sheetFormat.count({ where: { materialId: semChapa.id } }))).toBe(0);
      expect(await prisma.auditLog.count({ where: { action: 'aplicar_padroes_materiais' } })).toBe(1);
      // O mesmo nome do CSV não pode ir para dois materiais.
      await api().post('/api/materials/bulk').set(auth(admin)).send({ materials: [{ name: 'Outro', alias: 'Teste Lote A 18mm', thicknessMm: 18, grain: 'NONE' }] }).expect(400);
    });
  });

  describe('Avarias e lote de reposição', () => {
    it('registra avarias e cria um lote de reposição com as peças, no mesmo formato do CSV', async () => {
      const lot = await prisma.lot.findFirstOrThrow({ where: { code: '43' } });
      const [p1, p2] = await prisma.piece.findMany({ where: { lotId: lot.id }, orderBy: { externalId: 'asc' }, take: 2 });
      const found = (await api().get(`/api/damages/find-piece?code=${p1.externalId}`).set(auth(operador)).expect(200)).body;
      expect(found.map((x: any) => x.id)).toContain(p1.id);

      const d1 = (await api().post('/api/damages').set(auth(operador)).send({ pieceId: p1.id, reason: 'Lascou / quebrou', notes: 'canto' }).expect(201)).body;
      await api().post('/api/damages').set(auth(operador)).send({ pieceId: p1.id, reason: 'Outro' }).expect(400);
      await api().post('/api/damages').set(auth(operador)).send({ pieceId: p2.id, reason: 'Medida errada', quantity: 5 }).expect(400);
      const d2 = (await api().post('/api/damages').set(auth(operador)).send({ pieceId: p2.id, reason: 'Medida errada' }).expect(201)).body;
      expect((await api().get('/api/damages?status=ABERTA').set(auth(admin)).expect(200)).body).toHaveLength(2);

      const r = await api().post('/api/damages/replacement-lot').set(auth(operador)).send({ damageIds: [d1.id, d2.id] }).expect(201);
      expect(r.body.code).toBe('43-R1');
      const nl = (await api().get(`/api/lots/${r.body.id}`).set(auth(admin)).expect(200)).body;
      expect(nl).toMatchObject({ status: 'IMPORTADO', sourceLot: { code: '43' } });
      expect(nl.pieces.map((x: any) => x.externalId).sort()).toEqual([p1.externalId, p2.externalId].sort());
      // Lotes de avaria separados dos lotes de produção normal na lista, no painel e nas etiquetas.
      const avarias = (await api().get('/api/lots?tipo=avaria').set(auth(admin)).expect(200)).body;
      expect(avarias.map((x: any) => x.code)).toEqual(['43-R1']);
      expect(avarias[0].sourceLot).toMatchObject({ code: '43' });
      const normais = (await api().get('/api/lots?tipo=normal').set(auth(admin)).expect(200)).body;
      expect(normais.map((x: any) => x.code)).toContain('43');
      expect(normais.map((x: any) => x.code)).not.toContain('43-R1');
      expect((await api().get('/api/dashboard').set(auth(admin)).expect(200)).body).toMatchObject({ replacementLots: 1, openDamages: 0 });
      const np = await prisma.piece.findFirstOrThrow({ where: { lotId: r.body.id, externalId: p1.externalId } });
      expect([np.name, Number(np.lengthMm), np.materialId, np.edgeTop]).toEqual([p1.name, Number(p1.lengthMm), p1.materialId, p1.edgeTop]);
      expect(np.machining).toEqual(p1.machining);
      // CSV do lote de reposição: cabeçalho igual ao do arquivo de origem e as duas linhas originais.
      const csv = (await api().get(`/api/lots/${r.body.id}/original`).set(auth(admin)).expect(200)).text;
      const srcImp = await prisma.import.findUniqueOrThrow({ where: { id: lot.importId } });
      expect(csv.split('\r\n')[0]).toBe(srcImp.headers.join(srcImp.delimiter));
      expect(csv.trim().split('\r\n')).toHaveLength(3);
      // Avarias saem da lista de abertas e não podem ir para outro lote.
      expect((await api().get('/api/damages?status=ABERTA').set(auth(admin)).expect(200)).body).toHaveLength(0);
      await api().post('/api/damages/replacement-lot').set(auth(admin)).send({ damageIds: [d1.id] }).expect(400);
      await api().delete(`/api/damages/${d1.id}`).set(auth(admin)).expect(400);
      // O lote de reposição segue o fluxo normal: gera plano, aqui usando os retalhos do estoque (sobras do lote 43).
      // Material com fresa e refilo 0 (como aconteceu no lote 77): o plano usa os da máquina e nunca menos que a fresa de corte.
      await prisma.material.update({ where: { id: p1.materialId! }, data: { kerfMm: 0, marginMm: 0 } });
      const g = (await api().post(`/api/lots/${r.body.id}/cut-plans`).set(auth(admin)).send({ useOffcuts: true }).expect(201)).body;
      const sheetsOfP1 = await prisma.cutPlanSheet.findMany({ where: { planId: g.id, materialId: p1.materialId! } });
      expect(sheetsOfP1.length).toBeGreaterThan(0);
      for (const sh of sheetsOfP1) {
        expect(Number(sh.kerfMm)).toBeGreaterThanOrEqual(6);
        expect(Number(sh.marginMm)).toBeGreaterThanOrEqual(3);
      }
      for (let i = 1; i <= (await prisma.cutPlanSheet.count({ where: { planId: g.id } })); i++) {
        const gc = (await api().get(`/api/cut-plans/${g.id}/sheets/${i}/gcode`).set(auth(admin)).expect(200)).body;
        expect(gc.errors).toEqual([]);
      }
      expect(g.offcutsUsed).toBeGreaterThan(0);
      const lbl = (await api().get(`/api/cut-plans/${g.id}/labels`).set(auth(admin)).expect(200)).body;
      expect(lbl.items[0].vars).toMatchObject({ LOTE: '43-R1', TIPO_LOTE: 'AVARIA', REPOSICAO: 'REPOSIÇÃO lote 43', LOTE_ORIGEM: '43' });
      const plan = (await api().get(`/api/cut-plans/${g.id}`).set(auth(admin)).expect(200)).body;
      const fromStock = plan.sheets.filter((s: any) => s.offcut);
      expect(fromStock.length).toBe(g.offcutsUsed);
      for (const s of fromStock) {
        const o = await prisma.offcut.findUniqueOrThrow({ where: { id: s.offcut.id } });
        expect([Number(s.lengthMm), Number(s.widthMm)]).toEqual([Number(o.lengthMm), Number(o.widthMm)]);
        // Já fica reservado para o lote ao gerar o plano.
        expect([o.status, o.reservedLotId, o.reservedAuto]).toEqual(['RESERVADO', r.body.id, true]);
        expect(s.placements.length).toBeGreaterThan(0);
      }
      // Ao aprovar (depois de conferir as chapas), o retalho fica guardado para o lote até a chapa ser cortada.
      const n = await prisma.cutPlanSheet.count({ where: { planId: g.id } });
      for (let i = 1; i <= n; i++) await api().post(`/api/cut-plans/${g.id}/sheets/${i}/check`).set(auth(admin)).send({}).expect(201);
      await api().post(`/api/cut-plans/${g.id}/approve`).set(auth(admin)).send({ acceptUnplaced: true }).expect(201);
      const used = await prisma.offcut.findUniqueOrThrow({ where: { id: fromStock[0].offcut.id } });
      expect([used.status, used.reservedLotId]).toEqual(['RESERVADO', r.body.id]);
    });

    it('exclui lote com plano aprovado só com a permissão, devolvendo retalhos de chapas não cortadas', async () => {
      const lot = await prisma.lot.findFirstOrThrow({ where: { code: '43' } });
      const rep = await prisma.lot.findFirstOrThrow({ where: { code: '43-R1' } });
      const repPlan = await prisma.cutPlan.findFirstOrThrow({ where: { lotId: rep.id, status: 'APROVADO' }, include: { sheets: true } });
      const stockIds = repPlan.sheets.filter((s) => s.offcutId).map((s) => s.offcutId!);
      expect(stockIds.length).toBeGreaterThan(0);

      await api().delete(`/api/lots/${rep.id}`).set(auth(operador)).send({ confirm: '43-R1', reason: 'teste' }).expect(403);
      await api().delete(`/api/lots/${rep.id}`).set(auth(admin)).send({ confirm: '43', reason: 'teste' }).expect(400);
      await api().delete(`/api/lots/${rep.id}`).set(auth(admin)).send({ confirm: '43-R1' }).expect(400);
      // Lote com lote de reposição: exclui a reposição primeiro.
      const blocked = await api().delete(`/api/lots/${lot.id}`).set(auth(admin)).send({ confirm: '43', reason: 'teste' }).expect(400);
      expect(blocked.body.message).toMatch(/43-R1/);

      const r = (await api().delete(`/api/lots/${rep.id}`).set(auth(admin)).send({ confirm: '43-R1', reason: 'importado errado' }).expect(200)).body;
      expect(r).toMatchObject({ ok: true, code: '43-R1', plans: 1, offcutsReturned: stockIds.length });
      expect(await prisma.lot.count({ where: { id: rep.id } })).toBe(0);
      expect(await prisma.cutPlan.count({ where: { lotId: rep.id } })).toBe(0);
      for (const id of stockIds) expect((await prisma.offcut.findUniqueOrThrow({ where: { id } })).status).toBe('DISPONIVEL');
      // As avarias que geraram a reposição voltam a ficar abertas.
      expect(await prisma.damage.count({ where: { lotId: lot.id, status: 'EM_REPOSICAO' } })).toBe(0);

      // Lote 43 tem plano aprovado, bipagens e sobras no estoque: some tudo e o arquivo pode ser importado de novo.
      const planIds = (await prisma.cutPlan.findMany({ where: { lotId: lot.id }, select: { id: true } })).map((p) => p.id);
      const r2 = (await api().delete(`/api/lots/${lot.id}`).set(auth(admin)).send({ confirm: '43', reason: 'teste' }).expect(200)).body;
      expect(r2.pieces).toBeGreaterThan(0);
      expect(await prisma.piece.count({ where: { lotId: lot.id } })).toBe(0);
      expect(await prisma.import.count({ where: { id: lot.importId } })).toBe(0);
      expect(await prisma.offcut.count({ where: { sourcePlanId: { in: planIds } } })).toBe(0);
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'excluir_lote', entityId: lot.id } });
      expect(log.details).toMatchObject({ code: '43', motivo: 'teste' });
    });
  });
});
