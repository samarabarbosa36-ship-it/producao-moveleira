import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { bool, str } from '../common/http';
import { OrderItemInput, PurchasesService, SupplierInput } from './purchases.service';

const day = (v: string | null) => {
  if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException('Data inválida.');
  return v;
};
const items = (b: any): OrderItemInput[] => {
  if (!Array.isArray(b?.items)) throw new BadRequestException('Inclua os itens do pedido.');
  return b.items.map((i: any) => ({
    productId: String(i?.productId ?? ''),
    quantity: Number(String(i?.quantity ?? '').replace(',', '.')),
    unitCost: i?.unitCost === null || i?.unitCost === undefined || i?.unitCost === '' ? null : Number(String(i.unitCost).replace(',', '.')),
  }));
};
const supplier = (b: any): SupplierInput => {
  const out: SupplierInput = {};
  if ('name' in (b ?? {})) out.name = str(b, 'name', { max: 120 });
  for (const [k, max] of [['document', 30], ['contact', 80], ['phone', 30], ['email', 120], ['city', 80], ['notes', 1000]] as const) if (k in (b ?? {})) out[k] = str(b, k, { max });
  if ('active' in (b ?? {})) out.active = bool(b, 'active');
  return out;
};

@Controller('compras')
export class PurchasesController {
  constructor(private readonly svc: PurchasesService) {}

  @Get('fornecedores')
  @RequirePermissions('purchases.view')
  suppliers() {
    return this.svc.suppliers();
  }

  @Post('fornecedores')
  @RequirePermissions('purchases.manage')
  createSupplier(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.createSupplier(supplier(b), me.id);
  }

  @Get('fornecedores/do-estoque')
  @RequirePermissions('purchases.manage')
  namesFromStock() {
    return this.svc.supplierNamesFromStock();
  }

  @Post('fornecedores/do-estoque')
  @RequirePermissions('purchases.manage')
  importNames(@Body() b: any, @CurrentUser() me: AuthUser) {
    if (!Array.isArray(b?.names)) throw new BadRequestException('Escolha os nomes.');
    return this.svc.importSupplierNames(b.names, me.id);
  }

  @Patch('fornecedores/:id')
  @RequirePermissions('purchases.manage')
  updateSupplier(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.updateSupplier(id, supplier(b), me.id);
  }

  @Get('sugestao')
  @RequirePermissions('purchases.view')
  suggestions() {
    return this.svc.suggestions();
  }

  @Get('pedidos')
  @RequirePermissions('purchases.view')
  orders(@Query('status') status?: string, @Query('fornecedor') supplierId?: string) {
    return this.svc.orders({ status, supplierId });
  }

  @Post('pedidos')
  @RequirePermissions('purchases.manage')
  create(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.create({ supplierId: str(b, 'supplierId', { required: true })!, expectedDate: day(str(b, 'expectedDate')), note: str(b, 'note', { max: 1000 }), items: items(b) }, me.id);
  }

  @Get('pedidos/:id')
  @RequirePermissions('purchases.view')
  order(@Param('id') id: string) {
    return this.svc.order(id);
  }

  @Get('pedidos/:id/texto')
  @RequirePermissions('purchases.view')
  text(@Param('id') id: string) {
    return this.svc.text(id);
  }

  @Patch('pedidos/:id')
  @RequirePermissions('purchases.manage')
  update(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    const d: Parameters<PurchasesService['update']>[1] = {};
    if ('supplierId' in (b ?? {})) d.supplierId = str(b, 'supplierId', { required: true })!;
    if ('expectedDate' in (b ?? {})) d.expectedDate = day(str(b, 'expectedDate'));
    if ('note' in (b ?? {})) d.note = str(b, 'note', { max: 1000 });
    if ('items' in (b ?? {})) d.items = items(b);
    return this.svc.update(id, d, me.id);
  }

  @Post('pedidos/:id/enviar')
  @RequirePermissions('purchases.manage')
  send(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.send(id, me.id);
  }

  @Post('pedidos/:id/cancelar')
  @RequirePermissions('purchases.manage')
  cancel(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.cancel(id, str(b, 'reason', { required: true, max: 300 })!, me.id);
  }

  @Post('pedidos/:id/encerrar')
  @RequirePermissions('purchases.manage')
  close(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.close(id, str(b, 'reason', { required: true, max: 300 })!, me.id);
  }

  /** Chegou material: dá entrada no estoque. Precisa também poder dar entrada no estoque (stock.move). */
  @Post('pedidos/:id/receber')
  @RequirePermissions('purchases.manage', 'stock.move')
  receive(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    if (!Array.isArray(b?.items)) throw new BadRequestException('Informe o que chegou.');
    const its = b.items.map((i: any) => ({
      itemId: String(i?.itemId ?? ''),
      quantity: Number(String(i?.quantity ?? '').replace(',', '.')),
      unitCost: i?.unitCost === null || i?.unitCost === undefined || i?.unitCost === '' ? null : Number(String(i.unitCost).replace(',', '.')),
    }));
    return this.svc.receive(id, { document: str(b, 'document', { max: 60 }), items: its, takeProjects: b?.takeProjects !== false }, me.id);
  }
}
