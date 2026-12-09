import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { AgendaService } from './agenda.service';

const manage = (me: AuthUser) => (me.permissions as string[]).includes('agenda.manage');

@Controller('agenda')
export class AgendaController {
  constructor(private readonly svc: AgendaService) {}

  @Get('meta')
  @RequirePermissions('agenda.view')
  meta(@CurrentUser() me: AuthUser) {
    return this.svc.meta(me.id);
  }

  @Get()
  @RequirePermissions('agenda.view')
  list(@Query() q: any) {
    return this.svc.list(q);
  }

  @Get('minha')
  @RequirePermissions('agenda.view')
  mine(@CurrentUser() me: AuthUser) {
    return this.svc.mine(me.id);
  }

  @Get('minha/hoje')
  @RequirePermissions('agenda.view')
  today(@CurrentUser() me: AuthUser) {
    return this.svc.todayCount(me.id);
  }

  @Get('para-agendar')
  @RequirePermissions('agenda.view')
  toSchedule() {
    return this.svc.toSchedule();
  }

  @Get('cartao/:cardId')
  @RequirePermissions('agenda.view')
  forCard(@Param('cardId') cardId: string) {
    return this.svc.forCard(cardId);
  }

  @Get(':id')
  @RequirePermissions('agenda.view')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Post()
  @RequirePermissions('agenda.manage')
  create(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.create(b, me.id);
  }

  @Patch(':id')
  @RequirePermissions('agenda.manage')
  update(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.update(id, b, me.id);
  }

  @Post(':id/situacao')
  @RequirePermissions('agenda.view')
  status(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.setStatus(id, b, me.id, manage(me));
  }

  @Delete(':id')
  @RequirePermissions('agenda.manage')
  remove(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.remove(id, me.id);
  }
}
