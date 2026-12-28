/** Projeto 3D feito no próprio sistema: do desenho até o lote, o plano de corte e o G-code. */
import { type Permission, ROLE_PERMISSIONS } from '../src/common/permissions';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'child_process';
import { join } from 'path';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const SERVER = process.env.TEST_PG_SERVER ?? 'postgresql://postgres@localhost:5432';
const DB_NAME = `producao_e2e_3d_${process.pid}_${Date.now()}`;
const dbUrl = (name: string) => {
  const u = new URL(SERVER);
  u.pathname = `/${name}`;
  return u.toString();
};
const TEST_DB = dbUrl(DB_NAME);
process.env.DATABASE_URL = TEST_DB;
process.env.JWT_SECRET = 'segredo-de-teste';

import { novoModulo, Projeto3D, SALA0 } from '../src/design3d/engine';

describe('Projeto 3D próprio (banco real)', () => {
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
      await prisma.user.create({ data: { email: `${k}@teste`, name: k, role, passwordHash: hash, extraPermissions: k === 'proj' ? ['design3d.view'] : [] } });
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

  const mat = async (name: string, t: number) => (await prisma.material.create({ data: { code: name, name, thicknessMm: t, kerfMm: 6, marginMm: 10, sheetFormats: { create: [{ lengthMm: 2750, widthMm: 1840 }] } } })).id;

  it('por enquanto só o administrador vê o Projeto 3D', () => {
    const quem = (p: Permission) => Object.entries(ROLE_PERMISSIONS).filter(([, l]) => l.includes(p)).map(([r]) => r);
    expect([quem('design3d.view'), quem('design3d.setup')]).toEqual([['ADMIN'], ['ADMIN']]);
  });
  it('do desenho ao plano de corte e G-code, sem Dinabox', async () => {
    const caixa = await mat('Branco TX 15mm', 15);
    await mat('Branco TX 6mm', 6);
    const frente = await mat('Freijo 18mm', 18);
    const dob = await prisma.product.create({ data: { code: 'DOB35', name: 'Dobradiça 35', kind: 'COMPRADO', stock: 50 } });

    await api().post('/api/projetos-3d').set(as('op')).send({ name: 'x' }).expect(403);
    const { id } = (await api().post('/api/projetos-3d').set(as('proj')).send({ name: 'Cozinha', client: 'Fulano' }).expect(201)).body;
    const d0 = (await api().get(`/api/projetos-3d/${id}`).set(as('proj')).expect(200)).body;
    expect(d0).toMatchObject({ code: '3D0001', rev: 1, locked: null, data: { mods: [] } });
    const base = (await api().get('/api/projetos-3d/base').set(as('proj')).expect(200)).body;
    expect(base.mats.find((m: any) => m.id === caixa)).toMatchObject({ nome: 'Branco TX', esp: 15 });
    await api().post(`/api/projetos-3d/${id}/produzir`).set(as('proj')).send({ rev: 1 }).expect(400); // vazio

    const data: Projeto3D = {
      sala: SALA0, mats: { caixa, frente }, ferr: { dobradica: dob.id },
      mods: [novoModulo('portas', 1, { s: 0 }), novoModulo('gavetas', 2, { s: 100 })],
    };
    const save = (rev: number, dt: Projeto3D) => api().put(`/api/projetos-3d/${id}`).set(as('proj')).send({ rev, name: 'Cozinha', client: 'Fulano', data: dt });
    await save(1, data).expect(200);
    await save(1, data).expect(409); // outra pessoa abriu a versão velha
    // Um em cima do outro: não vai para a produção.
    const bate = (await api().post(`/api/projetos-3d/${id}/produzir`).set(as('proj')).send({ rev: 2 }).expect(400)).body;
    expect(bate.message).toContain('em cima do');
    data.mods[1].s = 800;
    await save(2, data).expect(200);
    await api().post(`/api/projetos-3d/${id}/produzir`).set(as('proj')).send({ rev: 2 }).expect(409);
    const sent = (await api().post(`/api/projetos-3d/${id}/produzir`).set(as('proj')).set('Origin', 'https://fabrica.exemplo').send({ rev: 3 }).expect(201)).body;
    expect(sent).toMatchObject({ code: '3D0001', pieces: 8 + 5 + 24 });

    // Daqui para a frente é o caminho de sempre: aprovação, lote, plano.
    const proj = (await api().get(`/api/dinabox/projects/${sent.projectId}`).set(as('proj')).expect(200)).body;
    expect(proj.project).toMatchObject({ code: '3D0001', designId: id, modules: 2, client: 'Fulano' });
    expect(proj.lines.find((l: any) => l.reference === 'DOB35')).toMatchObject({ quantity: 4, productId: dob.id });
    const ap = (await api().post('/api/approvals').set(as('proj')).send({ projectId: sent.projectId }).expect(201)).body;
    expect((await api().post(`/api/projetos-3d/${id}/produzir`).set(as('proj')).send({ rev: 3 }).expect(400)).body.message).toContain('aprovação');
    await api().post(`/api/approvals/${ap.id}/approve`).set(as('adm')).send({}).expect(201);
    const r = (await api().post('/api/dinabox/lot').set(as('proj')).send({ projectIds: [sent.projectId], lotCode: '77' }).expect(201)).body;
    const prev = (await api().get(`/api/imports/${r.importId}`).set(as('proj')).expect(200)).body;
    expect(prev.summary).toMatchObject({ activeRows: sent.pieces, unknownMaterials: [], canConfirm: true });
    const { lotId } = (await api().post(`/api/imports/${r.importId}/confirm`).set(as('proj')).send({ projectId: sent.projectId }).expect(201)).body;
    const pieces = await prisma.piece.findMany({ where: { lotId } });
    const porta = pieces.find((p) => p.name === 'Porta Esq.')!;
    expect(porta).toMatchObject({ moduleCode: 'M1', materialRaw: 'Freijo 18mm', edgeLeft: '0.45 Freijo' });
    expect(porta.qrcode).toMatch(/^https:\/\/fabrica\.exemplo\/m3d\?qrcode=3D0001-M1-1P\d+-0$/);
    expect((porta.machining as any).B).toHaveLength(6);
    expect((await api().post(`/api/projetos-3d/${id}/produzir`).set(as('proj')).send({ rev: 3 }).expect(400)).body.message).toContain('lote 77');

    await api().get('/api/machines/default').set(as('adm')).expect(200); // cria a máquina padrão com as ferramentas
    const plan = (await api().post(`/api/lots/${lotId}/cut-plans`).set(as('proj')).send({})).body;
    const full = (await api().get(`/api/cut-plans/${plan.id}`).set(as('proj')).expect(200)).body;
    expect(full.unplaced).toHaveLength(0);
    expect(full.sheets.length).toBeGreaterThanOrEqual(3); // Branco 15, Branco 6 e Freijo 18
    for (const sh of full.sheets) {
      const g = (await api().get(`/api/cut-plans/${plan.id}/sheets/${sh.index}/gcode`).set(as('proj')).expect(200)).body;
      const txt = JSON.stringify(g);
      expect(txt).toMatch(/G1/);
    }

    // QR da peça: mostra o que foi para a produção, para qualquer um da fábrica.
    const ver = (await api().get('/api/projetos-3d/ver/3D0001').set(as('op')).expect(200)).body;
    expect(ver.data.mods).toHaveLength(2);
    await api().get('/api/projetos-3d/ver/3D9999').set(as('op')).expect(404);

    // Já está na produção: não apaga; mas dá para duplicar e seguir de outro jeito.
    await api().delete(`/api/projetos-3d/${id}`).set(as('proj')).expect(400);
    const cp = (await api().post('/api/projetos-3d').set(as('proj')).send({ name: 'Cozinha 2', copyOf: id }).expect(201)).body;
    expect((await api().get(`/api/projetos-3d/${cp.id}`).set(as('proj')).expect(200)).body).toMatchObject({ code: '3D0002', projectId: null, data: { mods: [{ n: 1 }, { n: 2 }] } });
    await api().delete(`/api/projetos-3d/${cp.id}`).set(as('proj')).expect(200);
    const rows = (await api().get('/api/projetos-3d').set(as('proj')).expect(200)).body;
    expect(rows).toEqual([expect.objectContaining({ code: '3D0001', modules: 2, project: { id: sent.projectId, code: '3D0001', approval: 'APROVADO', lots: 1 } })]);
  });

  it('pedras, pisos e tintas: só o administrador muda; o que sai da lista continua nos projetos prontos', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const manda = (dados: any, quem = 'adm', foto?: Buffer) => { const r = api().post('/api/projetos-3d/acabamentos').set(as(quem as any)).field('dados', JSON.stringify(dados)); return foto ? r.attach('file', foto, 'foto.png') : r; };
    const pedra = { nome: 'Preto da obra', tipo: 'pedra', cor: '#111111', desenho: 'granito', w: 1200, h: 800, brilho: 'polido' };
    await manda(pedra, 'proj').expect(403);
    await manda({ ...pedra, nome: ' ' }).expect(400);
    await manda(pedra, 'adm', Buffer.from('<svg onload="x"/>')).expect(400);
    const { id, lista } = (await manda(pedra, 'adm', png).expect(201)).body;
    expect(lista).toEqual([{ ...pedra, id, foto: expect.any(String) }]);
    await manda({ ...pedra, nome: 'preto DA obra' }).expect(409);
    const f = await api().get(`/api/projetos-3d/acabamentos/${id}/foto`).set(as('proj')).expect(200);
    expect([f.headers['content-type'], f.headers['x-content-type-options'], Buffer.compare(f.body, png)]).toEqual(['image/png', 'nosniff', 0]);
    // Muda o nome e a foto continua; tira a foto.
    expect((await manda({ ...pedra, id, nome: 'Preto novo' }).expect(201)).body.lista[0]).toMatchObject({ nome: 'Preto novo', foto: lista[0].foto });
    expect((await manda({ ...pedra, id, semFoto: true }).expect(201)).body.lista[0]).not.toHaveProperty('foto');
    await api().get(`/api/projetos-3d/acabamentos/${id}/foto`).set(as('proj')).expect(404);

    // No projeto: pedra desenhada, piso e parede pintados. Não viram peça.
    const p = (await api().post('/api/projetos-3d').set(as('proj')).send({ name: 'Pedras' }).expect(201)).body;
    const bloco = { id: 'b1', nome: 'Bancada', pts: [{ x: 0, y: 0 }, { x: 1200, y: 0 }, { x: 1200, y: 600 }, { x: 0, y: 600 }], y: 845, alt: 20, cor: id };
    await api().put(`/api/projetos-3d/${p.id}`).set(as('proj')).send({ rev: 1, name: 'Pedras', client: null, data: { sala: SALA0, mats: { caixa: '', frente: '' }, ferr: {}, mods: [], blocos: [bloco], piso: id, tintas: { 1: 'sis-tgelo' } } }).expect(200);
    expect((await api().get(`/api/projetos-3d/${p.id}`).set(as('proj')).expect(200)).body.data).toMatchObject({ blocos: [bloco], piso: id, tintas: { 1: 'sis-tgelo' } });
    await api().post(`/api/projetos-3d/${p.id}/produzir`).set(as('proj')).send({ rev: 2 }).expect(400);

    await api().delete(`/api/projetos-3d/acabamentos/${id}`).set(as('proj')).expect(403);
    expect((await api().delete(`/api/projetos-3d/acabamentos/${id}`).set(as('adm')).expect(200)).body).toEqual([expect.objectContaining({ id, fora: true })]);
    await manda({ ...pedra, id }).expect(404);
    await manda(pedra).expect(201); // o nome ficou livre
    await api().get('/api/projetos-3d/acabamentos').set(as('op')).expect(403);
    expect((await api().get('/api/projetos-3d/ver/3D0001').set(as('op')).expect(200)).body.acabs).toHaveLength(2);
    await api().delete(`/api/projetos-3d/${p.id}`).set(as('proj')).expect(200);
  });

  it('puxadores: cadastra com preço no Estoque, liga, tira; só o administrador muda', async () => {
    const manda = (dados: any, quem = 'adm') => api().post('/api/projetos-3d/puxadores').set(as(quem as any)).field('dados', JSON.stringify(dados));
    const novo = { nome: 'Alça teste 128', modelo: 'alca', cor: 'preto', novo: { code: 'PUX-T1', name: 'Alça teste 128', unit: 'un', cost: 12.5, margem: 40 } };
    await manda(novo, 'proj').expect(403);
    await api().post('/api/projetos-3d/puxadores/link').set(as('proj')).send({ link: 'https://loja.com/' }).expect(403);
    await api().post('/api/projetos-3d/puxadores/link').set(as('adm')).send({ link: 'http://127.0.0.1:5432/' }).expect(400);
    await manda({ ...novo, novo: { ...novo.novo, cost: 0 } }).expect(400);
    const r = (await manda(novo).expect(201)).body, x = r.lista.find((p: any) => p.id === r.id);
    expect(x).toMatchObject({ nome: 'Alça teste 128', modelo: 'alca', un: 'un' });
    const prod = await prisma.product.findUniqueOrThrow({ where: { id: x.prod } });
    expect([prod.code, Number(prod.cost), prod.category]).toEqual(['PUX-T1', 12.5, 'Puxadores']);
    await manda(novo).expect(409);
    // Não se mistura com pedras e tintas.
    expect((await api().get('/api/projetos-3d/acabamentos').set(as('adm')).expect(200)).body.some((p: any) => p.id === r.id)).toBe(false);
    expect((await api().get('/api/projetos-3d/puxadores').set(as('proj')).expect(200)).body).toHaveLength(1);
    await prisma.product.update({ where: { id: x.prod }, data: { active: false } });
    expect((await api().get('/api/projetos-3d/puxadores').set(as('proj')).expect(200)).body[0].prod).toBeUndefined();
    expect((await api().delete(`/api/projetos-3d/puxadores/${r.id}`).set(as('adm')).expect(200)).body).toEqual([expect.objectContaining({ id: r.id, fora: true })]);
  });
  it('biblioteca da empresa: salva a montagem editada, troca e tira; módulo editado, provençal e rodapé vão para o lote', async () => {
    const lib = (b: any, st = 201) => api().post('/api/projetos-3d/biblioteca').set(as('adm')).send(b).expect(st);
    const m = { ...novoModulo('aereo', 9, { l: 900, provencal: true, pratFixa: true, dobPonta: 80, matFrente: 'x', s: 300 }), aj: { base: { fita: { f: false } } }, extras: [{ id: 't1', nome: 'Tamponamento', ori: 'lado', mat: 'frente', w: 'E', h: 'A', d: 'P+E', x: 'L', y: '0', z: '0', fita: ['f'], preso: false }] };
    await api().get('/api/projetos-3d/biblioteca').set(as('op')).expect(403);
    await api().post('/api/projetos-3d/biblioteca').set(as('proj')).send({ nome: 'X', m }).expect(403); // só administrador muda a biblioteca
    const [a] = (await lib({ nome: 'Aéreo provençal', grupo: 'Cozinha', m })).body;
    expect(a).toMatchObject({ grupo: 'Cozinha', m: { nome: 'Aéreo provençal', tipo: 'aereo', provencal: true, aj: { base: { fita: { f: false } } }, extras: [{ x: 'L' }] } });
    expect(a.m).not.toHaveProperty('matFrente');
    expect(a.m).not.toHaveProperty('s');
    await lib({ nome: 'aéreo PROVENÇAL', grupo: 'cozinha', m }, 409);
    await lib({ id: 'nao-existe', nome: 'X', m }, 404);
    expect((await lib({ id: a.id, nome: 'Aéreo provençal', grupo: 'Cozinha', m: { ...m, l: 1000 } })).body).toMatchObject([{ id: a.id, m: { l: 1000 } }]);
    await Promise.all([1, 2, 3].map((i) => lib({ nome: `Junto ${i}`, m }))); // três pessoas ao mesmo tempo
    expect((await api().get('/api/projetos-3d/biblioteca').set(as('proj')).expect(200)).body).toHaveLength(4);
    expect((await api().delete(`/api/projetos-3d/biblioteca/${a.id}`).set(as('adm')).expect(200)).body).toHaveLength(3);

    const caixa = (await prisma.material.findFirstOrThrow({ where: { name: { startsWith: 'Branco TX' }, thicknessMm: 15 } })).id, frente = await mat('Louro 15mm', 15);
    await mat('Louro 6mm', 6);
    const rod = await prisma.product.create({ data: { code: 'ROD20', name: 'Rodapé madeira maciça', kind: 'COMPRADO', unit: 'm' } });
    const { id } = (await api().post('/api/projetos-3d').set(as('proj')).send({ name: 'Gourmet' }).expect(201)).body;
    const { id: _id, matFrente: _mf, ...aereo } = m;
    const data = {
      sala: SALA0, mats: { caixa, frente }, ferr: { rodape: rod.id },
      mods: [{ ...aereo, id: 'a', n: 1 }, novoModulo('portas', 2, { l: 1000, s: 0, provencal: true }), novoModulo('gavetas', 3, { l: 600, s: 1000, corr: 'invisivel' }), novoModulo('rodape', 4, { parede: -1, x: 300, y: 1500 })],
    };
    await api().put(`/api/projetos-3d/${id}`).set(as('proj')).send({ rev: 1, name: 'Gourmet', client: null, data }).expect(200);
    const sent = (await api().post(`/api/projetos-3d/${id}/produzir`).set(as('proj')).send({ rev: 2 }).expect(201)).body;
    const pj = (await api().get(`/api/dinabox/projects/${sent.projectId}`).set(as('proj')).expect(200)).body;
    // 1600 x 510 com uma divisória + avulso 1200 x 500 com uma divisória
    expect(pj.lines.filter((l: any) => l.reference === 'ROD20').reduce((t: number, l: any) => t + Number(l.quantity), 0)).toBeCloseTo(2 * 1.6 + 3 * 0.47 + 2 * 1.2 + 3 * 0.46, 2);
    const ap = (await api().post('/api/approvals').set(as('proj')).send({ projectId: sent.projectId }).expect(201)).body;
    await api().post(`/api/approvals/${ap.id}/approve`).set(as('adm')).send({}).expect(201);
    const r = (await api().post('/api/dinabox/lot').set(as('proj')).send({ projectIds: [sent.projectId], lotCode: '78' }).expect(201)).body;
    const prev = (await api().get(`/api/imports/${r.importId}`).set(as('proj')).expect(200)).body;
    expect(prev.summary).toMatchObject({ activeRows: sent.pieces, unknownMaterials: [], canConfirm: true });
    const { lotId } = (await api().post(`/api/imports/${r.importId}/confirm`).set(as('proj')).send({ projectId: sent.projectId }).expect(201)).body;
    const plan = (await api().post(`/api/lots/${lotId}/cut-plans`).set(as('proj')).send({})).body;
    const full = (await api().get(`/api/cut-plans/${plan.id}`).set(as('proj')).expect(200)).body;
    expect(full.unplaced).toHaveLength(0);
    for (const sh of full.sheets) await api().get(`/api/cut-plans/${plan.id}/sheets/${sh.index}/gcode`).set(as('proj')).expect(200);
  });

  it('padrões da empresa: só administrador muda, projeto novo leva a cópia e o antigo não mexe', async () => {
    const pega = async () => (await api().get('/api/projetos-3d/padroes').set(as('proj')).expect(200)).body;
    const novo = async () => { const { id } = (await api().post('/api/projetos-3d').set(as('proj')).send({ name: 'P' }).expect(201)).body; return () => api().get(`/api/projetos-3d/${id}`).set(as('proj')).expect(200).then((r) => r.body.data); };
    const a = await pega(), antigo = await novo();
    expect(a.rev).toBe(0);
    const p = { ...a.p, regras: { ...a.p.regras, folga: 4 }, mods: { ...a.p.mods, balcao: { ...a.p.mods.balcao, a: 745 } } };
    await api().put('/api/projetos-3d/padroes').set(as('proj')).send({ rev: 0, p }).expect(403);
    expect((await api().put('/api/projetos-3d/padroes').set(as('adm')).send({ rev: 0, p }).expect(200)).body).toEqual({ rev: 1, p });
    await api().put('/api/projetos-3d/padroes').set(as('adm')).send({ rev: 0, p }).expect(409);
    expect((await pega()).p).toEqual(p);
    expect((await (await novo())()).regras.folga).toBe(4);
    expect((await antigo()).regras.folga).toBe(3);
  });
});
