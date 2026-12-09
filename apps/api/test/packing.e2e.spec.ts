/**
 * Embalagem e carregamento (fase 4, parte 2): o que vai para a embalagem vem do roteiro (embalagem marcada);
 * peças entram bipando, módulos e ferragens pelo botão; volume fechado ganha etiqueta e é bipado no carregamento.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { contentSummary } from '../src/packing/packing.service';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_emb_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

const PEDIDO = readFileSync(join(__dirname, 'fixtures/dinabox/pedido-0717815036.json'));
const CADASTRO = {
  formato: 'speedy-cadastro-v1',
  operacoes: [{ name: 'Corte', sequence: 10 }, { name: 'Pré Montagem', sequence: 20 }, { name: 'Almoxarifado', sequence: null }],
  produtos: [
    { cod: 5, code: 'MODULO_GEN', name: 'MÓDULO GENÉRICO', kind: 'F', family: 'Geral', unit: 'un', location: null, stock: 0, reserved: 0, reorder_point: 0 },
    { cod: 6, code: 'PC_GEN', name: 'PEÇA GENÉRICA', kind: 'F', family: 'Geral', unit: 'un', location: null, stock: 0, reserved: 0, reorder_point: 0 },
    { cod: 38, code: 'PAR40X45', name: 'PARAFUSO 4.0 X 45 MM', kind: 'C', family: 'Geral', unit: 'un', location: 'G3', stock: 3852, reserved: 0, reorder_point: 1000 },
  ],
  roteiros: [
    { product_cod: 5, name: 'Módulo', operation: 'Pré Montagem', packaging: 1, notes: null },
    // Peça vai para a embalagem, mas a do módulo pré-montado não vai solta (vai o módulo inteiro), como no Speedy.
    { product_cod: 6, name: 'Peça genérica', operation: 'Corte', packaging: 1, notes: null },
    // Parafuso vai mesmo com o módulo pré-montado ("bloqueia_premontado" no Speedy).
    { product_cod: 38, name: 'Parafuso 4.0 x 45 mm%', operation: 'Almoxarifado', packaging: 1, notes: null, bloqueia_premontado: 1 },
  ],
  regras: [
    { sort: 129, criterio: 'A descrição começa com...', value: 'Parafuso 4.0 x 45', condicao2: null, block: false, new_reference: 'PAR40x45', new_kind: 'COMPRADO' },
    // Módulo "Itens Personalizados" (T, tamponamentos) não é pré-montado: as peças vão soltas.
    { sort: 130, criterio: 'A descrição começa com...', value: 'Itens Personalizados', condicao2: null, block: false, new_reference: null, new_kind: null, new_operation: 'Corte' },
  ],
};

describe('Embalagem e carregamento (banco real)', () => {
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
    await prisma?.$disconnect();
    await adminDb?.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
    await adminDb?.$disconnect();
  });

  const api = () => request(app.getHttpServer());
  const as = (k: string) => ({ Authorization: `Bearer ${tok[k]}` });
  let projectId = '';
  let vol1 = '';

  it('lista o que embalar: módulos, peças soltas e ferragens', async () => {
    await api().post('/api/catalog/import-speedy').set(as('adm')).attach('file', Buffer.from(JSON.stringify(CADASTRO)), 'cadastro-speedy.json').expect(201);
    projectId = (await api().post('/api/dinabox/projects/file').set(as('proj')).attach('file', PEDIDO, 'pedido.json').expect(201)).body.projectId;
    const ap = (await api().post('/api/approvals').set(as('proj')).send({ projectId }).expect(201)).body;
    await api().post(`/api/approvals/${ap.id}/approve`).set(as('adm')).send({}).expect(201);
    for (const [code, t] of [['Branco TX 15mm', 15], ['Branco TX 6mm', 6], ['Poente 15mm', 15]] as const) {
      await prisma.material.create({ data: { code, name: code, thicknessMm: t } });
    }
    const r = (await api().post('/api/dinabox/lot').set(as('proj')).send({ projectIds: [projectId], lotCode: '900' }).expect(201)).body;
    await api().post(`/api/imports/${r.importId}/confirm`).set(as('proj')).send({ projectId }).expect(201);

    const list = (await api().get('/api/packing/projects').set(as('op')).expect(200)).body;
    expect(list.map((p: any) => p.id)).toContain(projectId);
    const v = (await api().get(`/api/packing/projects/${projectId}`).set(as('op')).expect(200)).body;
    expect(v.fromDinabox).toBe(true);
    const mods = v.expected.filter((e: any) => e.kind === 'MODULO');
    expect(mods.map((m: any) => m.reference)).toEqual(['M7', 'M8', 'M9', 'M10']);
    const tamp = v.expected.filter((e: any) => e.kind === 'PECA');
    expect(tamp).toHaveLength(6);
    expect(tamp.every((t: any) => t.pieceIds.length === 1)).toBe(true);
    const par = v.expected.find((e: any) => e.kind === 'ITEM');
    expect(par).toMatchObject({ reference: 'PAR40x45', quantity: 60, packed: 0 });
  });

  it('abre volume, bipa peça (repetida avisa), põe módulo e ferragem', async () => {
    await api().post(`/api/packing/projects/${projectId}/volumes`).set(as('proj')).send({}).expect(403);
    const v = (await api().post(`/api/packing/projects/${projectId}/volumes`).set(as('op')).send({ description: 'Tamponamentos' }).expect(201)).body;
    vol1 = v.id;
    expect(v).toMatchObject({ number: 1, status: 'ABERTO' });
    expect(v.code).toMatch(/^V\d{6}$/);
    const view = (await api().get(`/api/packing/projects/${projectId}`).set(as('op')).expect(200)).body;
    const tamp = view.expected.filter((e: any) => e.kind === 'PECA');
    const piece = await prisma.piece.findUnique({ where: { id: tamp[0].pieceIds[0] } });
    const ok = (await api().post(`/api/packing/volumes/${vol1}/scan`).set(as('op')).send({ code: piece!.externalId }).expect(201)).body;
    expect(ok.result).toBe('ok');
    const again = (await api().post(`/api/packing/volumes/${vol1}/scan`).set(as('op')).send({ code: piece!.externalId }).expect(201)).body;
    expect(again).toMatchObject({ result: 'repeated', volume: { number: 1 } });
    await api().post(`/api/packing/volumes/${vol1}/scan`).set(as('op')).send({ code: '999999' }).expect(404);
    await api().post(`/api/packing/volumes/${vol1}/scan`).set(as('op')).send({ code: v.code }).expect(400);
    // Módulo M9 e 36 parafusos (de 60); mais que o que falta é recusado.
    const m9 = view.expected.find((e: any) => e.reference === 'M9');
    await api().post(`/api/packing/volumes/${vol1}/items`).set(as('op')).send({ key: m9.key }).expect(201);
    await api().post(`/api/packing/volumes/${vol1}/items`).set(as('op')).send({ key: m9.key }).expect(400);
    const par = view.expected.find((e: any) => e.kind === 'ITEM');
    await api().post(`/api/packing/volumes/${vol1}/items`).set(as('op')).send({ key: par.key, quantity: 36 }).expect(201);
    await api().post(`/api/packing/volumes/${vol1}/items`).set(as('op')).send({ key: par.key, quantity: 30 }).expect(400);
    await api().post(`/api/packing/volumes/${vol1}/items`).set(as('op')).send({ description: '  ' }).expect(400);
    await api().post(`/api/packing/volumes/${vol1}/items`).set(as('op')).send({ description: 'Puxadores', quantity: 18 }).expect(201);
    const after = (await api().get(`/api/packing/projects/${projectId}`).set(as('op')).expect(200)).body;
    expect(after.expected.find((e: any) => e.reference === 'M9').packed).toBe(1);
    expect(after.expected.find((e: any) => e.kind === 'ITEM').packed).toBe(36);
    expect(after.expected.filter((e: any) => e.kind === 'PECA').reduce((a: number, e: any) => a + e.packed, 0)).toBe(1);
    expect(after.volumes[0].items).toHaveLength(4);
    // Peso como no Speedy: peças a 700 kg/m³; módulo = soma das peças; ferragem e item à mão = 0.
    const pk = (l: any, w: any, t: any) => Number(l) * Number(w) * Number(t) / 1e9 * 700;
    const m9raw = JSON.parse(PEDIDO.toString()).woodwork.find((m: any) => m.ref === 'M9');
    const m9kg = m9raw.parts.reduce((a: number, x: any) => a + pk(x.height, x.width, x.thickness) * (Number(x.count) || 1), 0);
    const pkg = pk(piece!.lengthMm, piece!.widthMm, piece!.thicknessMm);
    expect(after.volumes[0].weightKg).toBeCloseTo(m9kg + pkg, 2);
    expect(after.weightKg).toBeCloseTo(m9kg + pkg, 2);
  });

  it('fecha, imprime a etiqueta e confere no carregamento', async () => {
    // Volume vazio não fecha; volume aberto não carrega.
    const empty = (await api().post(`/api/packing/projects/${projectId}/volumes`).set(as('op')).send({}).expect(201)).body;
    expect(empty.number).toBe(2);
    await api().post(`/api/packing/volumes/${empty.id}/close`).set(as('op')).expect(400);
    await api().post('/api/packing/ship').set(as('op')).send({ code: empty.code }).expect(400);
    await api().delete(`/api/packing/volumes/${empty.id}`).set(as('op')).expect(200);

    const c = (await api().post(`/api/packing/volumes/${vol1}/close`).set(as('op')).expect(201)).body;
    expect(c.status).toBe('FECHADO');
    expect(c.closedBy.name).toBe('op');
    // Fechado: não entra nem sai nada.
    await api().post(`/api/packing/volumes/${vol1}/items`).set(as('op')).send({ description: 'x' }).expect(400);
    await api().delete(`/api/packing/items/${c.items[0].id}`).set(as('op')).expect(400);

    const lab = (await api().get(`/api/volume-labels?projectId=${projectId}`).set(as('op')).expect(200)).body;
    expect(lab.items).toHaveLength(1);
    expect(lab.items[0].vars).toMatchObject({ VOLUME: '1', TOTAL_VOLUMES: '1', VOLUME_CODIGO: c.code, PROJETO_CODIGO: '0717815036', DESCRICAO: 'Tamponamentos', MODULOS: 'M9' });
    expect(lab.items[0].vars.CONTEUDO).toContain('1 peça');
    expect(Number(lab.items[0].vars.PESO.replace(',', '.'))).toBeCloseTo(c.weightKg, 1);
    const tpl = (await api().get('/api/label-templates?type=VOLUME').set(as('op')).expect(200)).body;
    expect(tpl[0]).toMatchObject({ type: 'VOLUME', isDefault: true });

    await api().post('/api/packing/ship').set(as('op')).send({ code: c.code, projectId: '00000000-0000-0000-0000-000000000000' }).expect(400);
    const s = (await api().post('/api/packing/ship').set(as('op')).send({ code: c.code.toLowerCase(), projectId }).expect(201)).body;
    expect(s.result).toBe('ok');
    expect((await api().post('/api/packing/ship').set(as('op')).send({ code: c.code }).expect(201)).body.result).toBe('repeated');
    // Carregado: só o gestor reabre.
    await api().post(`/api/packing/volumes/${vol1}/reopen`).set(as('op')).expect(403);
    const re = (await api().post(`/api/packing/volumes/${vol1}/reopen`).set(as('adm')).expect(201)).body;
    expect(re).toMatchObject({ status: 'ABERTO', shippedAt: null });
  });

  it('etiqueta do módulo: bipada na embalagem põe o módulo no volume', async () => {
    const lab = (await api().get(`/api/module-labels?projectId=${projectId}`).set(as('op')).expect(200)).body;
    expect(lab.items.map((i: any) => i.vars.MODULO)).toEqual(['M7', 'M8', 'M9', 'M10']);
    const m7 = lab.items[0].vars;
    expect(m7).toMatchObject({ MODULO_CODIGO: '0717815036.M7', MODULO_NOME: 'Torre', QTD_PECAS: '43', COPIA: '1/1' });
    const tpl = (await api().get('/api/label-templates?type=MODULO').set(as('op')).expect(200)).body;
    expect(tpl[0]).toMatchObject({ type: 'MODULO', isDefault: true });
    const v = (await api().post(`/api/packing/projects/${projectId}/volumes`).set(as('op')).send({}).expect(201)).body;
    const ok = (await api().post(`/api/packing/volumes/${v.id}/scan`).set(as('op')).send({ code: '0717815036.M7' }).expect(201)).body;
    expect(ok).toMatchObject({ result: 'ok', module: { reference: 'M7' }, volume: { number: v.number } });
    const again = (await api().post(`/api/packing/volumes/${v.id}/scan`).set(as('op')).send({ code: '0717815036.M7' }).expect(201)).body;
    expect(again).toMatchObject({ result: 'repeated', volume: { number: v.number } });
    // M9 já foi embalado pelo botão no volume 1.
    expect((await api().post(`/api/packing/volumes/${v.id}/scan`).set(as('op')).send({ code: '0717815036.M9' }).expect(201)).body).toMatchObject({ result: 'repeated', volume: { number: 1 } });
    await api().post(`/api/packing/volumes/${v.id}/scan`).set(as('op')).send({ code: '9999.M7' }).expect(400);
    await api().post(`/api/packing/volumes/${v.id}/scan`).set(as('op')).send({ code: '0717815036.M99' }).expect(404);
  });

  it('acompanhamento do projeto: etapa de cada coisa, da aprovação ao carregamento', async () => {
    const pr = (await api().get(`/api/projects/${projectId}/progress`).set(as('op')).expect(200)).body;
    const st = Object.fromEntries(pr.steps.map((x: any) => [x.key, x]));
    expect(Object.keys(st)).toEqual(['dinabox', 'aprovacao', 'lote', 'plano', 'corte', 'duplagem', 'fitagem', 'embalagem', 'carregamento', 'montagem']);
    expect(st.dinabox.state).toBe('done');
    expect(st.aprovacao.state).toBe('done');
    expect(st.lote).toMatchObject({ state: 'done' });
    expect(st.lote.detail).toContain('900');
    expect(st.plano).toMatchObject({ state: 'todo', done: 0, total: 1 });
    expect(st.corte).toMatchObject({ state: 'todo', done: 0, total: 74 });
    expect(st.duplagem.state).toBe('skip');
    expect(st.embalagem.state).toBe('doing');
    expect(st.carregamento).toMatchObject({ done: 0 });
    expect(pr.current).toBe('Embalagem'); // a mais adiantada em andamento
    expect(pr.overall).toBeGreaterThan(0);
    const list = (await api().get('/api/projects/progress').set(as('op')).expect(200)).body;
    expect(list.map((x: any) => x.project.id)).toContain(projectId);
  });

  it('resumo do conteúdo para a etiqueta', () => {
    expect(contentSummary([
      { kind: 'MODULO', reference: 'M9', description: 'Torre', quantity: 1, unit: 'un' },
      { kind: 'PECA', reference: null, description: 'a', quantity: 1, unit: 'un' },
      { kind: 'PECA', reference: null, description: 'b', quantity: 1, unit: 'un' },
      { kind: 'ITEM', reference: 'PAR', description: 'Parafuso', quantity: 36, unit: 'un' },
      { kind: 'AVULSO', reference: null, description: 'Manual', quantity: 1, unit: 'un' },
    ])).toBe('M9 Torre; 2 peças; Parafuso ×36; Manual');
  });
});
