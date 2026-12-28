import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { PickingService } from './picking.service';

const list = (v: unknown) => (Array.isArray(v) ? v : []).filter((x: any) => x && typeof x.productId === 'string').slice(0, 1000).map((x: any) => ({ productId: x.productId as string, quantity: Number(x.quantity) }));

/** Estoque › Separação: o almoxarifado separa e entrega os itens dos projetos aprovados. */
@Controller('separacao')
export class PickingController {
  constructor(private readonly svc: PickingService) {}

  @Get()
  @RequirePermissions('stock.view')
  queue(@Query('todos') all?: string) {
    return this.svc.queue(all === '1');
  }

  @Get('pessoas')
  @RequirePermissions('stock.view')
  people() {
    return this.svc.people();
  }

  @Get(':id')
  @RequirePermissions('stock.view')
  detail(@Param('id') id: string) {
    return this.svc.detail(id);
  }

  @Post(':id/separar')
  @RequirePermissions('stock.move')
  separate(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.separate(id, list(b?.items), me.id, typeof b?.note === 'string' ? b.note.slice(0, 300) : null);
  }

  @Post(':id/bipar')
  @RequirePermissions('stock.move')
  scan(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.scan(id, typeof b?.code === 'string' ? b.code.slice(0, 120) : '', me.id);
  }

  @Post(':id/entregar')
  @RequirePermissions('stock.move')
  deliver(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.deliver(id, {
      receivedBy: typeof b?.receivedBy === 'string' ? b.receivedBy.slice(0, 120) : '',
      memberId: typeof b?.memberId === 'string' ? b.memberId : null,
      note: typeof b?.note === 'string' ? b.note.slice(0, 500) : null,
      items: Array.isArray(b?.items) ? list(b.items) : null,
    }, me.id);
  }
}
