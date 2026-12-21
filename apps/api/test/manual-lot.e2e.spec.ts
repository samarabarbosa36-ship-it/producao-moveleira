/**
 * Lote manual (peças digitadas) e usinagens padrão (dobradiças): mesmo caminho dos outros lotes
 * (conferência, lote, plano de corte, G-code).
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

describe('Lote manual e usinagens padrão (banco real)', () => {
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
    for (const [k, role] of [['adm', 'ADMIN'], ['ges', 'GESTOR'], ['op', 'OPERADOR_CNC']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'ges', 'op']) {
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
  let porta3 = '';
  let materialId = '';

  it('biblioteca: 3 padrões de porta, sem medidas inventadas; só aplica depois de preencher', async () => {
    const list = (await api().get('/api/usinagens-padrao').set(as('op')).expect(200)).body;
    expect(list.map((p: any) => p.name)).toEqual(['Porta com 2 dobradiças', 'Porta com 3 dobradiças', 'Porta com 4 dobradiças']);
    const p3 = list[1];
    porta3 = p3.id;
    expect(p3.params).toMatchObject({ hinges: 3, cupDiameter: null, cupDepth: null, edgeDistance: null, face: null, edge: null });
    expect(p3.missing.length).toBeGreaterThan(0);
    const err = await api().post(`/api/usinagens-padrao/${porta3}/previa`).set(as('op')).send({ length: 700, width: 400, thickness: 15 }).expect(400);
    expect(err.body.message).toContain('incompleta');
    // Operador não altera a biblioteca; o gestor preenche as medidas da empresa.
    await api().put(`/api/usinagens-padrao/${porta3}`).set(as('op')).send({ name: 'x', params: { hinges: 3 } }).expect(403);
    const saved = (await api().put(`/api/usinagens-padrao/${porta3}`).set(as('ges')).send({
      name: 'Porta com 3 dobradiças',
      params: { hinges: 3, face: 'B', edge: 'x0', cupDiameter: 35, cupDepth: 13.5, edgeDistance: 22.5, positionMode: 'distribuir', endDistance: 100, screwHoles: true, screwDiameter: 8, screwDepth: 10, screwSpacing: 48, screwOffset: 9.5 },
    }).expect(200)).body;
    expect(saved.missing).toEqual([]);
    // Prévia numa porta de 700 x 400: canecas a 100, 350 e 600 mm, 22,5 mm da borda, na face B (F2), em cm.
    const pv = (await api().post(`/api/usinagens-padrao/${porta3}/previa`).set(as('op')).send({ length: 700, width: 400, thickness: 15 }).expect(201)).body;
    expect(pv.face).toBe('B');
    const cups = pv.machining.B.filter((o: any) => o.d === 3.5);
    expect(cups.map((o: any) => [o.t, o.x, o.y, o.z])).toEqual([['F2', 2.25, 10, 1.35], ['F2', 2.25, 35, 1.35], ['F2', 2.25, 60, 1.35]]);
    const screws = pv.machining.B.filter((o: any) => o.d === 0.8);
    expect(screws).toHaveLength(6);
    expect(screws[0]).toMatchObject({ x: 3.2, y: 7.6, z: 1 });
    // Caneca mais funda que a peça e porta pequena demais dão erro claro.
    await api().post(`/api/usinagens-padrao/${porta3}/previa`).set(as('op')).send({ length: 700, width: 400, thickness: 12 }).expect(400);
    expect((await api().post(`/api/usinagens-padrao/${porta3}/previa`).set(as('op')).send({ length: 150, width: 400, thickness: 15 }).expect(400)).body.message).toContain('não cabem');
  });

  it('cria o lote manual, confere e segue o mesmo caminho até o G-code', async () => {
    materialId = (await api().post('/api/materials').set(as('adm'))
      .send({ code: 'BTX15', name: 'Branco TX 15mm', thicknessMm: 15, grain: 'NONE', sheetFormats: [{ lengthMm: 2750, widthMm: 1840 }], marginMm: 10, kerfMm: 6, aliases: ['Branco TX 15mm'] }).expect(201)).body.id;
    const opts = (await api().get('/api/lotes-manuais/opcoes').set(as('ges')).expect(200)).body;
    expect(opts.materials.map((m: any) => m.id)).toContain(materialId);
    // Michael 21/12: número do lote automático e em sequência (o digitado é ignorado).
    expect(opts.nextCode).toBe('M001');
    await api().get('/api/lotes-manuais/opcoes').set(as('op')).expect(403);

    const body = {
      code: 'M1', name: 'Portas cozinha', description: 'Reposição', client: 'Fábrica',
      pieces: [
        { name: 'Lateral', materialId, length: 700, width: 550, quantity: 4, edges: { left: '0.45 Branco TX' } },
        { name: 'Prateleira', materialId, length: 600, width: 450, quantity: 8 },
        { name: 'Porta', materialId, length: 700, width: 400, quantity: 2, presetId: porta3, note: 'Com dobradiças' },
      ],
    };
    await api().post('/api/lotes-manuais').set(as('ges')).send({ ...body, pieces: [{ ...body.pieces[0], materialId: null }] }).expect(400);
    await api().post('/api/lotes-manuais').set(as('ges')).send({ ...body, pieces: [{ ...body.pieces[0], quantity: 0 }] }).expect(400);
    await api().post('/api/lotes-manuais').set(as('ges')).send({ ...body, pieces: [] }).expect(400);
    const r = (await api().post('/api/lotes-manuais').set(as('ges')).send(body).expect(201)).body;
    expect(r).toMatchObject({ pieces: 14, code: 'M001' });
    // Com a conferência ainda aberta, o próximo já é o seguinte.
    expect((await api().get('/api/lotes-manuais/opcoes').set(as('ges')).expect(200)).body.nextCode).toBe('M002');
    // Conferência normal da importação, depois o lote.
    const prev = (await api().get(`/api/imports/${r.importId}`).set(as('ges')).expect(200)).body;
    expect(prev.summary.errorRows).toBe(0);
    const c = (await api().post(`/api/imports/${r.importId}/confirm`).set(as('ges')).send({ newProject: { code: 'MAN-M1', name: 'Portas cozinha' } }).expect(201)).body;
    const lot = await prisma.lot.findUniqueOrThrow({ where: { id: c.lotId }, include: { pieces: true } });
    expect(lot).toMatchObject({ code: 'M001', origin: 'MANUAL' });
    expect(lot.pieces).toHaveLength(14);
    expect(lot.pieces.every((p) => p.materialId === materialId)).toBe(true);
    expect(new Set(lot.pieces.map((p) => p.externalId)).size).toBe(14);
    const porta = lot.pieces.find((p) => p.name === 'Porta')!;
    expect((porta.machining as any).B).toHaveLength(9);
    expect(lot.pieces.find((p) => p.name === 'Lateral')!.edgeLeft).toBe('0.45 Branco TX');
    expect((await api().get('/api/lots?tipo=manual').set(as('op')).expect(200)).body.map((l: any) => [l.code, l.origin])).toEqual([['M001', 'MANUAL']]);

    // Plano de corte e G-code com o mesmo motor.
    const plan = (await api().post(`/api/lots/${lot.id}/cut-plans`).set(as('ges')).send({}).expect(201)).body;
    const full = (await api().get(`/api/cut-plans/${plan.id}`).set(as('ges')).expect(200)).body;
    expect(full.unplaced).toHaveLength(0);
    // Sem sobra mínima na tela: usa a da máquina (500 × 500), não 0 (toda tira virava retalho).
    expect([Number(full.params.minOffcutLengthMm), Number(full.params.minOffcutWidthMm)]).toEqual([500, 500]);
    for (const sh of full.sheets) for (const o of sh.offcuts ?? []) expect(Math.min(o.length, o.width)).toBeGreaterThanOrEqual(500);
    const g = (await api().get(`/api/cut-plans/${plan.id}/sheets/${full.sheets[0].index}/gcode`).set(as('ges')).expect(200)).body;
    expect(g.gcode ?? g.content ?? JSON.stringify(g)).toMatch(/G0|G1/);
  });
  it('lote com vários projetos ou sem projeto (Michael 15/12)', async () => {
    const pa = await prisma.project.create({ data: { code: 'VP-A', name: 'Cozinha A' } });
    const pb = await prisma.project.create({ data: { code: 'VP-B', name: 'Quarto B' } });
    const mk = async (code: string) => {
      const r = (await api().post('/api/lotes-manuais').set(as('ges'))
        .send({ code: 'qualquer', name: code, pieces: [{ name: 'Peça', materialId, length: 500, width: 300, quantity: 1 }] }).expect(201)).body;
      expect(r.code).toBe(code);
      return r.importId;
    };
    // Sem escolha nenhuma: recusa (não cria lote sem dizer).
    const i1 = await mk('M002');
    await api().post(`/api/imports/${i1}/confirm`).set(as('ges')).send({}).expect(400);
    const c1 = (await api().post(`/api/imports/${i1}/confirm`).set(as('ges')).send({ projectIds: [pb.id, pa.id] }).expect(201)).body;
    let lot = (await api().get(`/api/lots/${c1.lotId}`).set(as('op')).expect(200)).body;
    expect(lot.projectId).toBe(pb.id);
    expect(lot.projects.map((l: any) => l.project.code).sort()).toEqual(['VP-A', 'VP-B']);
    // O lote aparece nos dois projetos.
    for (const p of [pa, pb]) {
      const pr = (await api().get(`/api/projects/${p.id}`).set(as('adm')).expect(200)).body;
      expect(pr.lots.map((l: any) => l.code)).toContain('M002');
    }
    // Sem projeto.
    const i2 = await mk('M003');
    const c2 = (await api().post(`/api/imports/${i2}/confirm`).set(as('ges')).send({ noProject: true }).expect(201)).body;
    lot = (await api().get(`/api/lots/${c2.lotId}`).set(as('op')).expect(200)).body;
    expect(lot.project.code).toBe('SEM-PROJETO');
    // Ligar depois, na tela do lote; operador não pode.
    await api().post(`/api/lots/${c2.lotId}/projects`).set(as('op')).send({ projectIds: [pa.id] }).expect(403);
    await api().post(`/api/lots/${c2.lotId}/projects`).set(as('ges')).send({ projectIds: ['nao-existe'] }).expect(400);
    await api().post(`/api/lots/${c2.lotId}/projects`).set(as('ges')).send({ projectIds: [pa.id] }).expect(201);
    lot = (await api().get(`/api/lots/${c2.lotId}`).set(as('op')).expect(200)).body;
    expect([lot.projectId, lot.projects.map((l: any) => l.projectId)]).toEqual([pa.id, [pa.id]]);
    // E voltar a nenhum.
    await api().post(`/api/lots/${c1.lotId}/projects`).set(as('ges')).send({ projectIds: [] }).expect(201);
    lot = (await api().get(`/api/lots/${c1.lotId}`).set(as('op')).expect(200)).body;
    expect(lot.project.code).toBe('SEM-PROJETO');
    expect(lot.projects).toHaveLength(1);
  });
});
