/** Retalhos: reserva automática pelo plano, trava, quem usou, avisos ao lote e volta ao estoque. */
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
const DB_NAME = `producao_e2e_ret_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';
process.env.FILES_DIR = mkdtempSync(join(tmpdir(), 'pm-ret-'));

describe('Retalhos (banco real)', () => {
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
    for (const [k, role] of [['adm', 'ADMIN'], ['alm', 'ALMOXARIFE'], ['op', 'OPERADOR_CNC'], ['ges', 'GESTOR']] as const) {
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash, companyAccess: { create: { companyId: PARACATU } } } });
    }
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    for (const k of ['adm', 'alm', 'op', 'ges']) {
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

  let mat: string, adm: string, seq = 0;
  /** Lote com uma peça de 700 × 500 por medida pedida. */
  const mkLot = async (code: string, sizes: [number, number][] = [[700, 500]]) => {
    const proj = await prisma.project.create({ data: { code: `P${code}`, name: `Projeto ${code}` } });
    const file = await prisma.importFile.create({ data: { fileName: `${code}.csv`, sizeBytes: 1, sha256: code, content: new Uint8Array([1]) } });
    const imp = await prisma.import.create({ data: { fileId: file.id, delimiter: ';', encoding: 'utf-8', headers: ['a'], mapping: {}, createdById: adm, status: 'CONFIRMED' } });
    const lot = await prisma.lot.create({ data: { code, projectId: proj.id, importId: imp.id, status: 'AGUARDANDO_PLANO' } });
    for (const [i, [l, w]] of sizes.entries()) {
      const row = await prisma.importRow.create({ data: { importId: imp.id, rowNumber: i + 2, original: { a: '1' } } });
      await prisma.piece.create({ data: { lotId: lot.id, importRowId: row.id, externalId: `${600000 + seq++}`, name: 'Porta', lengthMm: l, widthMm: w, thicknessMm: 15, quantity: 1, materialRaw: 'MDF', materialId: mat } });
    }
    return lot.id;
  };
  const mkOff = async (l: number, w: number) => (await api().post('/api/offcuts').set(as('alm')).send({ materialId: mat, lengthMm: l, widthMm: w, location: 'A1' }).expect(201)).body[0].id as string;
  const gen = async (lot: string) => (await api().post(`/api/lots/${lot}/cut-plans`).set(as('adm')).send({ useOffcuts: true }).expect(201)).body as { id: string; sheetCount: number; offcutsUsed: number };
  const approve = async (plan: { id: string; sheetCount: number }) => {
    for (let i = 1; i <= plan.sheetCount; i++) await api().post(`/api/cut-plans/${plan.id}/sheets/${i}/check`).set(as('adm')).send({}).expect(201);
    return api().post(`/api/cut-plans/${plan.id}/approve`).set(as('adm')).send({});
  };
  const off = (id: string) => prisma.offcut.findUniqueOrThrow({ where: { id } });
  const act = (id: string, a: string, body: any, k = 'alm') => api().post(`/api/offcuts/${id}/${a}`).set(as(k)).send(body);
  const status = (lot: string, to: string, note?: string) => api().post(`/api/lots/${lot}/status`).set(as('adm')).send({ status: to, note });

  beforeAll(async () => {
    adm = (await prisma.user.findFirstOrThrow({ where: { email: 'adm@teste' } })).id;
    mat = (await prisma.material.create({ data: { code: 'RT-MDF', name: 'MDF Branco', thicknessMm: 15, marginMm: 10, kerfMm: 6, sheetFormats: { create: { lengthMm: 2750, widthMm: 1840 } } } })).id;
  });
  afterEach(async () => { await prisma.offcut.updateMany({ where: { status: { in: ['DISPONIVEL', 'RESERVADO'] } }, data: { status: 'DESCARTADO', reservedLotId: null } }); });

  it('gerar plano reserva sozinho, trava para os outros e cortar a chapa dá baixa com o nome', async () => {
    const o = await mkOff(800, 600);
    const lot = await mkLot('90');
    const other = await mkLot('91');
    const plan = await gen(lot);
    expect(plan.offcutsUsed).toBe(1);
    expect(await off(o)).toMatchObject({ status: 'RESERVADO', reservedLotId: lot, reservedAuto: true });
    // Outro lote não pega o mesmo retalho, nem escolhendo à mão.
    expect((await gen(other)).offcutsUsed).toBe(0);
    expect((await api().put(`/api/lots/${other}/retalhos`).set(as('adm')).send({ offcutIds: [o] }).expect(400)).body.message).toContain('reservado para o lote 90');
    // Almoxarife e operador não usam, não descartam, não liberam e não mudam a medida.
    expect((await act(o, 'usar', { purpose: 'gaveta' }).expect(400)).body.message).toContain('lote 90');
    await act(o, 'usar', { purpose: 'gaveta', force: true }).expect(403);
    await act(o, 'descartar', { reason: 'x', force: true }, 'op').expect(403);
    await act(o, 'liberar', { reason: 'x' }).expect(403);
    await api().patch(`/api/offcuts/${o}`).set(as('alm')).send({ status: 'USADO', usedNote: 'x' }).expect(400);
    await api().patch(`/api/offcuts/${o}`).set(as('alm')).send({ lengthMm: 300 }).expect(400);
    await api().patch(`/api/offcuts/${o}`).set(as('alm')).send({ location: 'B2', lengthMm: 800 }).expect(200);
    // Refazer o plano continua com o mesmo retalho.
    const plan2 = await gen(lot);
    expect(plan2.offcutsUsed).toBe(1);
    await approve(plan2).then((r) => expect(r.status).toBe(201));
    expect(await off(o)).toMatchObject({ status: 'RESERVADO', reservedLotId: lot });
    const row = (await api().get('/api/offcuts?status=RESERVADO&search=90').set(as('op')).expect(200)).body.find((x: any) => x.id === o);
    expect(row).toMatchObject({ sheet: { index: 1, planStatus: 'APROVADO', lotCode: '90' }, reservedLot: { code: '90' } });
    await status(lot, 'LIBERADO').expect(201);
    const sheet = await prisma.cutPlanSheet.findFirstOrThrow({ where: { planId: plan2.id } });
    const cut = (done: boolean) => api().post(`/api/scans/corte/chapas/${sheet.id}`).set(as('adm')).send({ done });
    await cut(true).expect((r) => expect(r.status).toBeLessThan(300));
    expect(await off(o)).toMatchObject({ status: 'USADO', usedBy: 'adm', reservedLotId: null, usedNote: 'Lote 90, plano v2, chapa 1' });
    await act(o, 'devolver', {}).expect(400);
    await cut(false).expect((r) => expect(r.status).toBeLessThan(300));
    expect(await off(o)).toMatchObject({ status: 'RESERVADO', reservedLotId: lot, usedBy: null });
    // Bipando a peça em vez de marcar a chapa, dá baixa do mesmo jeito; desfazer devolve.
    const piece = await prisma.piece.findFirstOrThrow({ where: { lotId: lot } });
    const scan = (await api().post('/api/scans').set(as('op')).send({ code: piece.externalId, stage: 'Corte' }).expect((r) => expect(r.status).toBeLessThan(300))).body;
    expect(await off(o)).toMatchObject({ status: 'USADO', usedBy: 'op' });
    await api().delete(`/api/scans/${scan.scan.id}`).set(as('op')).expect((r) => expect(r.status).toBeLessThan(300));
    expect((await off(o)).status).toBe('RESERVADO');
    // Terminar o lote sem marcar a chapa também dá baixa.
    await status(lot, 'FINALIZADO').expect(201);
    expect((await off(o)).status).toBe('USADO');
    const ev = (await api().get(`/api/offcuts/${o}`).set(as('op')).expect(200)).body.events.map((e: any) => e.type);
    expect(ev).toEqual(expect.arrayContaining(['RESERVA', 'USO', 'ALTERACAO']));
  });

  it('alguém pega o retalho do lote mesmo assim: fica o nome, o lote é avisado e não libera até refazer', async () => {
    const o = await mkOff(800, 600);
    const lot = await mkLot('92');
    const plan = await gen(lot);
    await approve(plan).then((r) => expect(r.status).toBe(201));
    await act(o, 'usar', { person: 'Pablo', purpose: 'Conserto do balcão', force: true }, 'ges').expect(201);
    expect(await off(o)).toMatchObject({ status: 'USADO', usedBy: 'Pablo', usedNote: 'Conserto do balcão', takenFromLotId: lot });
    const l = (await api().get(`/api/lots/${lot}`).set(as('adm')).expect(200)).body;
    expect(l.missingOffcuts).toMatchObject([{ usedBy: 'Pablo', usedNote: 'Conserto do balcão' }]);
    expect(l.events.some((e: any) => /usado por Pablo/.test(e.note))).toBe(true);
    expect((await status(lot, 'LIBERADO').expect(400)).body.message).toContain('Pablo');
    // Devolveu: volta guardado para o mesmo lote.
    await act(o, 'devolver', {}).expect(201);
    expect(await off(o)).toMatchObject({ status: 'RESERVADO', reservedLotId: lot, takenFromLotId: null, usedBy: null });
    // Liberado pelo gestor: o plano refeito não depende mais do aviso.
    await act(o, 'liberar', {}, 'ges').expect(400);
    await act(o, 'liberar', { reason: 'quebrou a ponta' }, 'ges').expect(201);
    expect(await off(o)).toMatchObject({ status: 'DISPONIVEL', takenFromLotId: lot });
    await act(o, 'descartar', { reason: 'quebrou' }).expect(201);
    await status(lot, 'PLANO_GERADO').expect(201);
    expect((await gen(lot)).offcutsUsed).toBe(0);
    expect((await off(o)).takenFromLotId).toBeNull();
  });

  it('refazer o plano aprovado ou cancelar o lote devolve o retalho e apaga as sobras que não existem', async () => {
    const o = await mkOff(800, 600);
    const lot = await mkLot('93', [[700, 500], [2000, 900]]);
    const plan = await gen(lot);
    await approve(plan).then((r) => expect(r.status).toBe(201));
    const made = await prisma.offcut.findMany({ where: { sourcePlanId: plan.id } });
    expect(made.length).toBeGreaterThan(0);
    const listed = (await api().get(`/api/offcuts?planId=${plan.id}`).set(as('op')).expect(200)).body;
    expect(listed.every((x: any) => x.origin === 'NAO_CORTADO')).toBe(true);
    await status(lot, 'PLANO_GERADO').expect(201);
    const again = await gen(lot);
    // A sobra do próprio plano desfeito não vira chapa do plano novo.
    expect(again.offcutsUsed).toBe(1);
    expect(await prisma.offcut.count({ where: { sourcePlanId: plan.id } })).toBe(0);
    await approve(again).then((r) => expect(r.status).toBe(201));
    await status(lot, 'CANCELADO', 'cliente desistiu').expect(201);
    expect(await off(o)).toMatchObject({ status: 'DISPONIVEL', reservedLotId: null });
    expect(await prisma.offcut.count({ where: { sourcePlanId: again.id } })).toBe(0);
  });

  it('dois lotes gerando ao mesmo tempo: só um fica com o retalho', async () => {
    const o = await mkOff(800, 600);
    const [a, b] = [await mkLot('94'), await mkLot('95')];
    const r = await Promise.all([gen(a), gen(b)]);
    expect(r.map((x) => x.offcutsUsed).sort()).toEqual([0, 1]);
    expect([a, b]).toContain((await off(o)).reservedLotId);
  });

  it('uso avulso guarda quem, para quê e a sobra; reserva à mão; escolha do lote', async () => {
    const o = await mkOff(1000, 600);
    await act(o, 'usar', { person: 'Junior' }).expect(400);
    await act(o, 'usar', { person: 'Junior', purpose: 'gabarito', restLengthMm: 1000, restWidthMm: 600 }).expect(400);
    const r = (await act(o, 'usar', { person: 'Junior', purpose: 'gabarito', restLengthMm: 400, restWidthMm: 600 }).expect(201)).body;
    expect(r).toMatchObject({ status: 'USADO', usedBy: 'Junior', usedNote: 'gabarito' });
    const rest = await prisma.offcut.findUniqueOrThrow({ where: { code: r.restCode } });
    expect([Number(rest.lengthMm), Number(rest.widthMm), rest.status, rest.location]).toEqual([400, 600, 'DISPONIVEL', 'A1']);
    await act(o, 'usar', { person: 'Rian', purpose: 'x' }).expect(400);
    expect((await api().get('/api/offcuts?status=USADO&search=junior').set(as('op')).expect(200)).body.map((x: any) => x.id)).toEqual([o]);

    const m = await mkOff(800, 600);
    await act(m, 'reservar', { person: 'Marcus, painel da TV' }).expect(201);
    const lot = await mkLot('96');
    expect((await gen(lot)).offcutsUsed).toBe(0);
    await act(m, 'liberar', {}).expect(201);
    // Escolhido para o lote aparece como reservado na lista; desmarcar solta.
    await api().put(`/api/lots/${lot}/retalhos`).set(as('adm')).send({ offcutIds: [m] }).expect(200);
    expect(await off(m)).toMatchObject({ status: 'RESERVADO', reservedAuto: false });
    expect((await api().get(`/api/offcuts?livresPara=${lot}`).set(as('adm')).expect(200)).body.some((x: any) => x.id === m)).toBe(true);
    await api().put(`/api/lots/${lot}/retalhos`).set(as('adm')).send({ offcutIds: [] }).expect(200);
    expect((await off(m)).status).toBe('DISPONIVEL');
    expect((await api().get('/api/offcuts/resumo').set(as('op')).expect(200)).body.DISPONIVEL).toBeGreaterThan(0);
  });
});
