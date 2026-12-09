import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { CrmService } from './crm.service';

const values = (me: AuthUser) => (me.permissions as string[]).includes('board.values');

@Controller('crm')
export class CrmController {
  constructor(private readonly svc: CrmService) {}

  @Get('meta')
  @RequirePermissions('crm.view')
  meta(@CurrentUser() me: AuthUser) {
    return this.svc.meta(me.id);
  }

  @Get('clientes')
  @RequirePermissions('crm.view')
  clients(@Query() q: any) {
    return this.svc.clients(q);
  }

  @Post('clientes')
  @RequirePermissions('crm.manage')
  createClient(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.createClient(b, me.id, values(me));
  }

  @Post('clientes/do-quadro')
  @RequirePermissions('crm.manage')
  fromBoard(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.fromBoard(me.id, b?.titulo === true);
  }

  @Get('clientes/:id')
  @RequirePermissions('crm.view')
  client(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.client(id, values(me));
  }

  @Patch('clientes/:id')
  @RequirePermissions('crm.manage')
  updateClient(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.updateClient(id, b, me.id, values(me));
  }

  @Post('clientes/:id/juntar')
  @RequirePermissions('crm.manage')
  merge(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.mergeClient(id, String(b?.intoId ?? ''), me.id);
  }

  @Post('clientes/:id/contatos')
  @RequirePermissions('crm.manage')
  addInteraction(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.addInteraction(id, b, me.id);
  }

  @Delete('contatos/:id')
  @RequirePermissions('crm.manage')
  deleteInteraction(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.deleteInteraction(id, me.id);
  }

  @Get('atendimentos')
  @RequirePermissions('crm.view')
  deals(@Query() q: any, @CurrentUser() me: AuthUser) {
    return this.svc.deals(q, values(me));
  }

  @Post('atendimentos')
  @RequirePermissions('crm.manage')
  createDeal(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.createDeal(b, me.id, values(me));
  }

  @Get('atendimentos/:id')
  @RequirePermissions('crm.view')
  deal(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.deal(id, values(me));
  }

  @Patch('atendimentos/:id')
  @RequirePermissions('crm.manage')
  updateDeal(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.updateDeal(id, b, me.id, values(me));
  }

  @Post('atendimentos/:id/projeto')
  @RequirePermissions('crm.manage', 'board.manage')
  toProject(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.toProject(id, b, me.id, values(me));
  }

  @Get('retornos')
  @RequirePermissions('crm.view')
  followUps(@Query('todos') todos: string, @CurrentUser() me: AuthUser) {
    return this.svc.followUps(me.id, todos === '1', values(me));
  }

  @Get('retornos/contagem')
  @RequirePermissions('crm.view')
  followUpCount(@CurrentUser() me: AuthUser) {
    return this.svc.followUpCount(me.id);
  }

  @Patch('cartao/:cardId')
  @RequirePermissions('crm.manage', 'board.manage')
  linkCard(@Param('cardId') cardId: string, @Body() b: any) {
    return this.svc.linkCard(cardId, b?.clientId ? String(b.clientId) : null);
  }
}
