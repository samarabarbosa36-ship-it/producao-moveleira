import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { ProjectCancelService } from './cancel.service';

const target = (v: any) => ({ cardId: v?.cartao || v?.cardId || null, projectId: v?.projeto || v?.projectId || null });
const can = (me: AuthUser, p: string) => (me.permissions as string[]).includes(p);

/**
 * Cancelamento de projeto com dupla confirmação: alguém pede (com motivo), um chefe aprova ou rejeita.
 * O cancelamento de verdade só acontece na aprovação.
 */
@Controller('cancelamento')
export class ProjectCancelController {
  constructor(private readonly svc: ProjectCancelService) {}

  @Get()
  @RequirePermissions('projects.cancel.request')
  preview(@Query() q: any) {
    return this.svc.preview(target(q));
  }

  /** Pede o cancelamento (vai para aprovação). */
  @Post()
  @RequirePermissions('projects.cancel.request')
  request(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.request(target(b), b, me.id);
  }

  @Get('pedidos')
  @RequirePermissions('projects.cancel.request')
  list(@Query('status') status?: string) {
    return this.svc.list(status);
  }

  @Get('pedidos/contagem')
  @RequirePermissions('projects.cancel')
  count() {
    return this.svc.pendingCount();
  }

  @Post('pedidos/:id/aprovar')
  @RequirePermissions('projects.cancel')
  approve(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.decide(id, true, b?.note, me.id);
  }

  @Post('pedidos/:id/rejeitar')
  @RequirePermissions('projects.cancel')
  reject(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.decide(id, false, b?.note, me.id);
  }

  @Post('pedidos/:id/retirar')
  @RequirePermissions('projects.cancel.request')
  withdraw(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.withdraw(id, me.id, can(me, 'projects.cancel'));
  }

  /** Regra administrativa: quem pediu pode aprovar o próprio pedido? (padrão: não) */
  @Put('regra')
  @RequirePermissions('users.manage')
  rule(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.setSelfApprove(b?.selfApprove === true, me.id);
  }

  @Post('reativar')
  @RequirePermissions('projects.cancel')
  reactivate(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.reactivate(target(b), me.id);
  }
}
