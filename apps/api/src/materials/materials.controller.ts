import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { GrainDirection, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { bool, num, str } from '../common/http';
import { defaultMachine } from '../machines/machines.controller';
import { MAX_IMAGE, MaterialInfoService } from './material-info.service';

const GRAINS = Object.values(GrainDirection);

function materialData(body: any, partial: boolean) {
  const req = !partial;
  const data: Record<string, unknown> = {};
  const set = (k: string, v: unknown) => {
    if (v !== null && v !== undefined) data[k] = v;
  };
  set('code', str(body, 'code', { required: req, max: 60 }));
  set('name', str(body, 'name', { required: req, max: 120 }));
  for (const k of ['manufacturer', 'line', 'supplier', 'color', 'pattern', 'unit', 'notes']) {
    if (body?.[k] !== undefined) data[k] = str(body, k, { max: 500 });
  }
  set('thicknessMm', num(body, 'thicknessMm', { required: req, min: 0.1 }));
  if (body?.costPerSheet !== undefined) data.costPerSheet = num(body, 'costPerSheet', { min: 0 });
  set('marginMm', num(body, 'marginMm', { min: 0 }));
  set('kerfMm', num(body, 'kerfMm', { min: 0 }));
  set('stockSheets', num(body, 'stockSheets', { min: 0, int: true }));
  set('minStockSheets', num(body, 'minStockSheets', { min: 0, int: true }));
  if (body?.grain !== undefined) {
    if (!GRAINS.includes(body.grain)) throw new BadRequestException('Sentido do veio inválido.');
    data.grain = body.grain;
  }
  set('active', bool(body, 'active'));
  set('glossySide', bool(body, 'glossySide'));
  if (body?.pricing !== undefined) data.pricing = pricingData(body.pricing) ?? Prisma.JsonNull;
  return data;
}

/**
 * Preço do material para o orçamento por módulos (como a tela de precificação do Dinabox, mas por material):
 * valor da chapa por m² ou por chapa, margem de lucro (%), desperdício (% ou vazio = o da calculadora),
 * fita de borda deste material por metro ou por rolo e a margem da fita. Tudo vazio = sem preço (null).
 */
const FITAS = ['19', '22', '29', '35', '45', '64'];
export function pricingData(p: any): Prisma.InputJsonObject | null {
  if (p === null) return null;
  if (typeof p !== 'object' || Array.isArray(p)) throw new BadRequestException('Preço do material inválido.');
  const n = (k: string, max: number) => {
    const v = p[k];
    if (v === null || v === undefined || v === '') return null;
    const x = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
    if (!Number.isFinite(x) || x < 0 || x > max) throw new BadRequestException(`Valor inválido no preço do material (${k}).`);
    return Math.round(x * 10000) / 10000;
  };
  const out = {
    modo: p.modo === 'chapa' ? 'chapa' : 'm2',
    valor: n('valor', 1e6), margem: n('margem', 10000), perda: n('perda', 500),
    fita: n('fita', 1e6), fitaUn: p.fitaUn === 'rolo' ? 'rolo' : 'm', rolo: n('rolo', 100000), margemFita: n('margemFita', 10000),
    acr045: n('acr045', 1000), acr10: n('acr10', 1000), fitas: {} as Record<string, number>,
  };
  // Fita por largura (19, 22, 29, 35, 45, 64 mm), como no Dinabox.
  if (p.fitas != null) {
    if (typeof p.fitas !== 'object' || Array.isArray(p.fitas)) throw new BadRequestException('Fitas do material inválidas.');
    for (const w of FITAS) {
      const v = p.fitas[w];
      if (v === null || v === undefined || v === '') continue;
      const x = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
      if (!Number.isFinite(x) || x < 0 || x > 1e6) throw new BadRequestException(`Valor inválido na fita de ${w} mm.`);
      out.fitas[w] = Math.round(x * 10000) / 10000;
    }
  }
  if ([out.valor, out.margem, out.perda, out.fita, out.margemFita, out.acr045, out.acr10].every((x) => x == null) && !Object.keys(out.fitas).length) return null;
  return out;
}

function sheetFormats(body: any): { lengthMm: number; widthMm: number }[] | null {
  if (body?.sheetFormats === undefined) return null;
  if (!Array.isArray(body.sheetFormats)) throw new BadRequestException('"sheetFormats" deve ser uma lista.');
  return body.sheetFormats.map((f: any) => ({
    lengthMm: num(f, 'lengthMm', { required: true, min: 1 })!,
    widthMm: num(f, 'widthMm', { required: true, min: 1 })!,
  }));
}

function aliases(body: any): string[] | null {
  if (body?.aliases === undefined) return null;
  if (!Array.isArray(body.aliases) || body.aliases.some((a: unknown) => typeof a !== 'string')) {
    throw new BadRequestException('"aliases" deve ser uma lista de textos.');
  }
  return [...new Set<string>(body.aliases.map((a: string) => a.trim().replace(/\s+/g, ' ')).filter(Boolean))];
}

@Controller('materials')
export class MaterialsController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly info: MaterialInfoService) {}

  @Get()
  @RequirePermissions('materials.view')
  list(@Query('q') q?: string, @Query('includeInactive') includeInactive?: string) {
    return this.prisma.material.findMany({
      where: {
        active: includeInactive === 'true' ? undefined : true,
        OR: q
          ? [
              { name: { contains: q, mode: 'insensitive' } },
              { code: { contains: q, mode: 'insensitive' } },
              { manufacturer: { contains: q, mode: 'insensitive' } },
              { line: { contains: q, mode: 'insensitive' } },
              { aliases: { some: { alias: { contains: q, mode: 'insensitive' } } } },
            ]
          : undefined,
      },
      include: { sheetFormats: true, aliases: true, _count: { select: { pieces: true } } },
      orderBy: [{ manufacturer: 'asc' }, { line: 'asc' }, { name: 'asc' }, { thicknessMm: 'asc' }],
    });
  }

  /**
   * Opções das listas da janela do material: o que já foi digitado em outros materiais (fabricante, linha por fabricante,
   * fornecedor, cor, padrão, unidade, espessura) + fornecedores de Compras + espessuras comuns.
   */
  @Get('options')
  @RequirePermissions('materials.view')
  async options() {
    const [mats, sups] = await Promise.all([
      this.prisma.material.findMany({ select: { manufacturer: true, line: true, supplier: true, color: true, pattern: true, unit: true, thicknessMm: true } }),
      this.prisma.supplier.findMany({ select: { name: true } }),
    ]);
    const uniq = (xs: (string | null | undefined)[]) =>
      [...new Map(xs.map((x) => (x ?? '').trim()).filter(Boolean).map((x) => [x.toLocaleLowerCase('pt-BR'), x])).values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const lines: Record<string, string[]> = {};
    for (const m of mats) {
      const k = (m.manufacturer ?? '').trim();
      if (m.line?.trim()) (lines[k] ??= []).push(m.line);
    }
    for (const k of Object.keys(lines)) lines[k] = uniq(lines[k]);
    const esp = new Set<number>([3, 6, 9, 12, 15, 18, 25]);
    mats.forEach((m) => esp.add(Number(m.thicknessMm)));
    return {
      manufacturer: uniq(mats.map((m) => m.manufacturer)),
      line: uniq(mats.map((m) => m.line)),
      lineByManufacturer: lines,
      supplier: uniq([...mats.map((m) => m.supplier), ...sups.map((s) => s.name)]),
      color: uniq(mats.map((m) => m.color)),
      pattern: uniq(mats.map((m) => m.pattern)),
      unit: uniq(['chapa', 'm²', ...mats.map((m) => m.unit)]),
      thicknessMm: [...esp].filter((x) => x > 0).sort((a, b) => a - b),
    };
  }

  /** Fabricante, linha e foto da chapa a partir dos projetos do Dinabox já importados (só completa o que está em branco). */
  @Post('from-dinabox')
  @RequirePermissions('materials.manage')
  async fromDinabox(@CurrentUser() me: AuthUser) {
    const r = await this.info.fillFromAllProjects();
    await this.audit.log({ userId: me.id, action: 'completar_dinabox', entity: 'material', entityId: '-', details: { ...r, notFound: r.notFound.slice(0, 50) } });
    return r;
  }

  @Get(':id/image')
  @RequirePermissions('materials.view')
  async image(@Param('id') id: string, @Res() res: any) {
    const img = await this.info.image(id);
    res.setHeader('Content-Type', img.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // O endereço leva ?v=<imageAt>: foto nova = endereço novo, então pode guardar em cache.
    res.setHeader('Cache-Control', 'private, max-age=604800');
    res.send(Buffer.from(img.content));
  }

  @Post(':id/image')
  @RequirePermissions('materials.manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE } }))
  async uploadImage(@Param('id') id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() me: AuthUser) {
    if (!file) throw new BadRequestException('Escolha uma foto.');
    await this.info.setImage(id, file.mimetype, file.buffer, 'enviada');
    await this.audit.log({ userId: me.id, action: 'foto', entity: 'material', entityId: id, details: { tamanho: file.size, tipo: file.mimetype } });
    return { ok: true };
  }

  @Delete(':id/image')
  @RequirePermissions('materials.manage')
  async removeImage(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    await this.info.removeImage(id);
    await this.audit.log({ userId: me.id, action: 'tirar_foto', entity: 'material', entityId: id, details: {} });
    return { ok: true };
  }

  @Get(':id')
  @RequirePermissions('materials.view')
  async get(@Param('id') id: string) {
    const m = await this.prisma.material.findUnique({
      where: { id },
      include: { sheetFormats: true, aliases: true, _count: { select: { pieces: true } } },
    });
    if (!m) throw new NotFoundException('Material não encontrado.');
    return m;
  }

  /**
   * Cadastro em lote dos materiais que apareceram no CSV: só o veio precisa ser escolhido.
   * Chapa, refilo e fresa vêm da máquina padrão (Configurações > Máquina).
   */
  @Post('bulk')
  @RequirePermissions('materials.manage')
  async bulk(@Body() body: any, @CurrentUser() me: AuthUser) {
    const list = body?.materials;
    if (!Array.isArray(list) || !list.length || list.length > 200) throw new BadRequestException('Informe de 1 a 200 materiais.');
    const machine = await defaultMachine(this.prisma);
    const rows = list.map((m: any, i: number) => {
      const name = str(m, 'name', { required: true, max: 120 })!;
      const alias = str(m, 'alias', { max: 200 }) ?? name;
      if (!GRAINS.includes(m?.grain)) throw new BadRequestException(`Escolha o veio de "${name}".`);
      const code = str(m, 'code', { max: 60 }) ?? (name.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '') || `MAT-${i + 1}`);
      return { code, name, alias, grain: m.grain as GrainDirection, thicknessMm: num(m, 'thicknessMm', { required: true, min: 0.1 })! };
    });
    await this.ensureAliasesFree(rows.map((r) => r.alias));
    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = [];
        for (const r of rows) {
          const m = await tx.material.create({
            data: {
              code: r.code, name: r.name, thicknessMm: r.thicknessMm, grain: r.grain,
              marginMm: machine.marginMm, kerfMm: machine.kerfMm,
              sheetFormats: { create: [{ lengthMm: machine.sheetLengthMm, widthMm: machine.sheetWidthMm }] },
              aliases: { create: [{ alias: r.alias }] },
            },
          });
          await this.audit.log({ userId: me.id, action: 'criar', entity: 'material', entityId: m.id, details: { ...r, padraoDaMaquina: machine.name } }, tx);
          created.push(m);
        }
        return created;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BadRequestException('Já existe um material com um destes códigos ou nomes no CSV. Ajuste o código.');
      }
      throw e;
    }
  }

  /** Espaço entre peças (fresa) da máquina em todos os materiais ativos que estão diferentes. Plano já gerado não muda. */
  @Post('use-machine-kerf')
  @RequirePermissions('materials.manage')
  async useMachineKerf(@CurrentUser() me: AuthUser) {
    const machine = await defaultMachine(this.prisma);
    const kerf = machine.kerfMm;
    return this.prisma.$transaction(async (tx) => {
      const diff = await tx.material.findMany({ where: { active: true, NOT: { kerfMm: kerf } }, select: { id: true, code: true, kerfMm: true } });
      if (diff.length) await tx.material.updateMany({ where: { id: { in: diff.map((m) => m.id) } }, data: { kerfMm: kerf } });
      for (const m of diff) {
        await this.audit.log({ userId: me.id, action: 'alterar', entity: 'material', entityId: m.id, details: { kerfMm: { de: Number(m.kerfMm), para: Number(kerf) }, motivo: 'espaço da máquina em todos' } }, tx);
      }
      return { updated: diff.length, kerfMm: Number(kerf) };
    });
  }

  /** Preços de vários materiais de uma vez (aba Preços da tela Materiais). */
  @Patch('pricing')
  @RequirePermissions('materials.manage')
  async savePricing(@Body() body: any, @CurrentUser() me: AuthUser) {
    const list = body?.items;
    if (!Array.isArray(list) || !list.length || list.length > 2000) throw new BadRequestException('Informe de 1 a 2000 materiais.');
    const rows = list.map((x: any) => ({ id: str(x, 'id', { required: true, max: 60 })!, pricing: pricingData(x?.pricing ?? null) }));
    return this.prisma.$transaction(async (tx) => {
      const ids = rows.map((r) => r.id);
      const found = await tx.material.findMany({ where: { id: { in: ids } }, select: { id: true, pricing: true } });
      if (found.length !== new Set(ids).size) throw new NotFoundException('Material não encontrado.');
      const before = new Map(found.map((m) => [m.id, m.pricing]));
      let updated = 0;
      for (const r of rows) {
        if (JSON.stringify(before.get(r.id) ?? null) === JSON.stringify(r.pricing)) continue;
        await tx.material.update({ where: { id: r.id }, data: { pricing: r.pricing ?? Prisma.JsonNull } });
        await this.audit.log({ userId: me.id, action: 'alterar', entity: 'material', entityId: r.id, details: { pricing: { de: before.get(r.id) ?? null, para: r.pricing } } }, tx);
        updated++;
      }
      return { updated };
    }, { timeout: 60000 });
  }

  @Post()
  @RequirePermissions('materials.manage')
  async create(@Body() body: any, @CurrentUser() me: AuthUser) {
    if (!GRAINS.includes(body?.grain)) throw new BadRequestException('Escolha o sentido do veio do material.');
    // Sem chapa/refilo/fresa informados, usa os padrões da máquina.
    const machine = await defaultMachine(this.prisma);
    const data = materialData(
      { marginMm: Number(machine.marginMm), kerfMm: Number(machine.kerfMm), ...body },
      false,
    ) as Prisma.MaterialCreateInput;
    const formats = sheetFormats(body) ?? [{ lengthMm: Number(machine.sheetLengthMm), widthMm: Number(machine.sheetWidthMm) }];
    const al = aliases(body) ?? [];
    await this.ensureAliasesFree(al);
    try {
      const m = await this.prisma.$transaction(async (tx) => {
        const m = await tx.material.create({
          data: {
            ...data,
            sheetFormats: { create: formats },
            aliases: { create: al.map((alias) => ({ alias })) },
          },
        });
        await this.audit.log({ userId: me.id, action: 'criar', entity: 'material', entityId: m.id, details: { ...data, formats, aliases: al } }, tx);
        return m;
      });
      return m;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BadRequestException('Já existe um material com este código, formato de chapa ou nome no CSV.');
      }
      throw e;
    }
  }

  @Patch(':id')
  @RequirePermissions('materials.manage')
  async update(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const current = await this.prisma.material.findUnique({ where: { id }, include: { sheetFormats: true, aliases: true } });
    if (!current) throw new NotFoundException('Material não encontrado.');
    const data = materialData(body, true);
    const formats = sheetFormats(body);
    const al = aliases(body);
    if (al) await this.ensureAliasesFree(al, id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.material.update({ where: { id }, data });
        if (formats) {
          await tx.sheetFormat.deleteMany({ where: { materialId: id } });
          await tx.sheetFormat.createMany({ data: formats.map((f) => ({ ...f, materialId: id })) });
        }
        if (al) {
          await tx.materialAlias.deleteMany({ where: { materialId: id } });
          await tx.materialAlias.createMany({ data: al.map((alias) => ({ alias, materialId: id })) });
        }
        await this.audit.log({
          userId: me.id, action: 'alterar', entity: 'material', entityId: id,
          details: {
            antes: { ...current, sheetFormats: current.sheetFormats.map((f) => `${f.lengthMm}x${f.widthMm}`), aliases: current.aliases.map((a) => a.alias) },
            mudancas: { ...data, sheetFormats: formats ?? undefined, aliases: al ?? undefined },
          },
        }, tx);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BadRequestException('Código, formato de chapa ou nome no CSV repetido.');
      }
      throw e;
    }
    return { ok: true };
  }

  /** Vincula um nome do CSV (ex.: "Poente 15mm") a um material existente. */
  @Post(':id/aliases')
  @RequirePermissions('materials.manage')
  async addAlias(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const alias = str(body, 'alias', { required: true, max: 200 })!.replace(/\s+/g, ' ');
    if (!(await this.prisma.material.findUnique({ where: { id } }))) throw new NotFoundException('Material não encontrado.');
    await this.ensureAliasesFree([alias], id);
    const a = await this.prisma.materialAlias.upsert({ where: { alias }, update: {}, create: { alias, materialId: id } });
    await this.audit.log({ userId: me.id, action: 'vincular_nome', entity: 'material', entityId: id, details: { alias } });
    return a;
  }

  @Delete(':id')
  @RequirePermissions('materials.manage')
  async deactivate(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const reason = str(body, 'reason', { required: true, max: 500 });
    await this.prisma.material.update({ where: { id }, data: { active: false } });
    await this.audit.log({ userId: me.id, action: 'desativar', entity: 'material', entityId: id, details: { reason } });
    return { ok: true };
  }

  private async ensureAliasesFree(list: string[], materialId?: string) {
    if (!list.length) return;
    const taken = await this.prisma.materialAlias.findMany({
      where: { alias: { in: list, mode: 'insensitive' }, materialId: materialId ? { not: materialId } : undefined },
      include: { material: true },
    });
    if (taken.length) {
      throw new BadRequestException(
        `O nome "${taken[0].alias}" já está vinculado ao material ${taken[0].material.code} (${taken[0].material.name}).`,
      );
    }
  }
}
