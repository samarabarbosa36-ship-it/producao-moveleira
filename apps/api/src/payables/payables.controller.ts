import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { PayablesService } from './payables.service';

const money = (v: unknown) => {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim();
  const n = typeof v === 'number' ? v : Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  if (!Number.isFinite(n)) throw new BadRequestException('Valor inválido.');
  return n;
};
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

@Controller('contas-pagar')
export class PayablesController {
  constructor(private readonly svc: PayablesService) {}

  @Get()
  @RequirePermissions('payables.view')
  list(@Query('mes') mes?: string, @Query('pedido') pedido?: string) {
    return this.svc.list({ month: mes || thisMonth(), purchaseOrderId: pedido || undefined });
  }

  @Get('categorias')
  @RequirePermissions('payables.view')
  categories() {
    return this.svc.categories();
  }

  @Post()
  @RequirePermissions('payables.manage')
  create(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.create({
      description: str(b, 'description', { required: true, max: 200 })!,
      category: str(b, 'category', { required: true, max: 60 })!,
      supplierId: str(b, 'supplierId'), payee: str(b, 'payee', { max: 120 }), purchaseOrderId: str(b, 'purchaseOrderId'),
      document: str(b, 'document', { max: 60 }), amount: money(b?.amount) ?? NaN, dueDate: str(b, 'dueDate', { required: true })!,
      installments: Number(b?.installments ?? 1), mode: b?.mode === 'repetir' ? 'repetir' : 'dividir', note: str(b, 'note', { max: 1000 }),
    }, me.id);
  }

  @Patch(':id')
  @RequirePermissions('payables.manage')
  update(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    const d: Parameters<PayablesService['update']>[1] = {};
    if ('description' in (b ?? {})) d.description = str(b, 'description', { max: 200 }) ?? '';
    if ('category' in (b ?? {})) d.category = str(b, 'category', { max: 60 }) ?? '';
    if ('supplierId' in (b ?? {})) d.supplierId = str(b, 'supplierId');
    if ('payee' in (b ?? {})) d.payee = str(b, 'payee', { max: 120 });
    if ('document' in (b ?? {})) d.document = str(b, 'document', { max: 60 });
    if ('note' in (b ?? {})) d.note = str(b, 'note', { max: 1000 });
    if ('amount' in (b ?? {})) d.amount = money(b.amount) ?? NaN;
    if ('dueDate' in (b ?? {})) d.dueDate = str(b, 'dueDate') ?? '';
    return this.svc.update(id, d, me.id);
  }

  @Post(':id/pagar')
  @RequirePermissions('payables.manage')
  pay(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.pay(id, { paidAt: str(b, 'paidAt', { required: true })!, paidAmount: money(b?.paidAmount), method: str(b, 'method', { max: 40 }) }, me.id);
  }

  @Post(':id/desfazer-pagamento')
  @RequirePermissions('payables.manage')
  unpay(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.unpay(id, me.id);
  }

  @Post(':id/cancelar')
  @RequirePermissions('payables.manage')
  cancel(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.cancel(id, str(b, 'reason', { required: true, max: 300 })!, b?.next === true, me.id);
  }
}
