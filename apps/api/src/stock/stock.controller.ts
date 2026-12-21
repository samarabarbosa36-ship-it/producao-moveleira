import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Prisma, StockMoveType } from '@prisma/client';
import type { Response } from 'express';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { num, str } from '../common/http';
import { StockService } from './stock.service';

/** { valor, margem, cor?, comp? } do preço para orçamento; tudo vazio = sem preço próprio (usa o custo do estoque, sem margem). */
export function prodPricing(v: any): Prisma.InputJsonObject | null {
  if (!v || typeof v !== 'object') return null;
  const n = (x: any, max: number) => {
    if (x === null || x === undefined || x === '') return null;
    const k = Number(x);
    if (!Number.isFinite(k) || k < 0 || k > max) throw new BadRequestException('Preço ou margem inválidos.');
    return Math.round(k * 10000) / 10000;
  };
  const valor = n(v.valor, 1e7), margem = n(v.margem, 10000);
  // Modelo de puxador: cor (#rrggbb) e comprimento (mm) para o 3D do orçamento.
  const cor = typeof v.cor === 'string' && /^#[0-9a-f]{6}$/i.test(v.cor) ? v.cor.toLowerCase() : null;
  const comp = n(v.comp, 5000);
  if (valor == null && margem == null && cor == null && comp == null) return null;
  return { valor, margem, ...(cor ? { cor } : {}), ...(comp != null ? { comp } : {}) };
}

@Controller('stock')
export class StockController {
  constructor(private readonly svc: StockService) {}

  @Get()
  @RequirePermissions('stock.view')
  list() {
    return this.svc.list();
  }

  @Get('categories')
  @RequirePermissions('stock.view')
  categories() {
    return this.svc.categories();
  }

  @Get('movements')
  @RequirePermissions('stock.view')
  movements(@Query() q: Record<string, string>) {
    return this.svc.movements({ productId: q.productId || undefined, type: q.type || undefined, limit: q.limit ? Number(q.limit) : 200 });
  }

  @Get('export.csv')
  @RequirePermissions('stock.view')
  async export(@Res() res: Response) {
    const csv = await this.svc.exportCsv();
    const name = `Estoque ${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.send(csv);
  }

  /** Preço para orçamento de vários produtos (custo usado no orçamento e margem de lucro). */
  @Patch('pricing')
  @RequirePermissions('stock.manage')
  pricing(@Body() body: any, @CurrentUser() me: AuthUser) {
    const items = Array.isArray(body?.items) ? body.items.slice(0, 3000) : [];
    if (!items.length) throw new BadRequestException('Nada para salvar.');
    return this.svc.setPricing(items.map((it: any) => ({ id: str(it, 'id', { required: true })!, pricing: prodPricing(it?.pricing) })), me.id);
  }

  @Post('products')
  @RequirePermissions('stock.manage')
  create(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.create({
      code: str(body, 'code', { required: true, max: 40 })!, name: str(body, 'name', { required: true, max: 160 })!,
      category: str(body, 'category', { max: 60 }), unit: str(body, 'unit', { max: 10 }) ?? 'un',
      cost: num(body, 'cost', { min: 0 }), pricing: prodPricing(body?.pricing),
    }, me.id);
  }

  @Get(':id')
  @RequirePermissions('stock.view')
  product(@Param('id') id: string) {
    return this.svc.product(id);
  }

  @Patch(':id')
  @RequirePermissions('stock.manage')
  update(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const d: Parameters<StockService['updateProduct']>[1] = {};
    if ('location' in (body ?? {})) d.location = str(body, 'location', { max: 30 });
    if ('category' in (body ?? {})) d.category = str(body, 'category', { max: 60 });
    if ('reorderPoint' in (body ?? {})) d.reorderPoint = num(body, 'reorderPoint', { min: 0 });
    if ('cost' in (body ?? {})) d.cost = num(body, 'cost', { min: 0 });
    if ('pricing' in (body ?? {})) d.pricing = prodPricing(body.pricing);
    return this.svc.updateProduct(id, d, me.id);
  }

  @Post('movements')
  @RequirePermissions('stock.move')
  move(@Body() body: any, @CurrentUser() me: AuthUser) {
    const type = str(body, 'type', { required: true }) as StockMoveType;
    return this.svc.move({
      productId: str(body, 'productId', { required: true })!, type,
      quantity: num(body, 'quantity', { required: true })!, unitCost: num(body, 'unitCost', { min: 0 }),
      document: str(body, 'document', { max: 100 }), supplier: str(body, 'supplier', { max: 120 }), note: str(body, 'note', { max: 500 }),
    }, me.id);
  }

  @Post('entry')
  @RequirePermissions('stock.move')
  entry(@Body() body: any, @CurrentUser() me: AuthUser) {
    const items = Array.isArray(body?.items) ? body.items.slice(0, 300) : [];
    return this.svc.entryBatch({
      document: str(body, 'document', { max: 100 }), supplier: str(body, 'supplier', { max: 120 }), note: str(body, 'note', { max: 500 }),
      items: items.map((it: any) => ({ productId: str(it, 'productId', { required: true })!, quantity: num(it, 'quantity', { required: true })!, unitCost: num(it, 'unitCost', { min: 0 }) })),
    }, me.id);
  }

  @Post('count')
  @RequirePermissions('stock.move')
  count(@Body() body: any, @CurrentUser() me: AuthUser) {
    const items = Array.isArray(body?.items) ? body.items.slice(0, 2000) : [];
    return this.svc.count({
      note: str(body, 'note', { required: true, max: 500 })!,
      items: items.map((it: any) => ({ productId: str(it, 'productId', { required: true })!, counted: num(it, 'counted', { required: true })! })),
    }, me.id);
  }

  @Post('import-speedy')
  @RequirePermissions('stock.manage')
  @UseInterceptors(FilesInterceptor('files', 4, { limits: { fileSize: 10 * 1024 * 1024 } }))
  importSpeedy(@UploadedFiles() files: Express.Multer.File[], @CurrentUser() me: AuthUser) {
    if (!files?.length) throw new BadRequestException('Envie os arquivos Fabricados.csv e/ou Comprados.csv exportados do Speedy.');
    return this.svc.importSpeedy(files.map((f) => ({ name: Buffer.from(f.originalname, 'latin1').toString('utf8'), buffer: f.buffer })), me.id);
  }
}
