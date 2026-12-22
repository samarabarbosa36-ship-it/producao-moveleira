import { Body, Controller, ForbiddenException, Get, Param, Post, Put, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { PontoService } from './ponto.service';

/** Ponto (controle interno) e relatório do dia. Todo usuário bate o próprio; ver o dos outros exige ponto.view. */
@Controller('ponto')
export class PontoController {
  constructor(private readonly svc: PontoService) {}

  private target(me: AuthUser, userId?: string) {
    if (!userId || userId === me.id) return me.id;
    if (!me.permissions.includes('ponto.view')) throw new ForbiddenException('Você só pode ver o seu próprio ponto.');
    return userId;
  }

  @Get('dia')
  day(@CurrentUser() me: AuthUser, @Query('dia') dia?: string, @Query('usuario') usuario?: string) {
    const id = this.target(me, usuario);
    return this.svc.day(id, dia, id === me.id);
  }

  @Get('mes')
  month(@CurrentUser() me: AuthUser, @Query('mes') mes?: string, @Query('usuario') usuario?: string) {
    return this.svc.month(this.target(me, usuario), mes);
  }

  @Get('equipe')
  @RequirePermissions('ponto.view')
  team(@Query('dia') dia?: string) {
    return this.svc.team(dia);
  }

  @Post('bater')
  punch(@CurrentUser() me: AuthUser) {
    return this.svc.punch(me.id);
  }

  @Post('ajuste')
  adjust(@CurrentUser() me: AuthUser, @Body() b: any) {
    return this.svc.adjust(me.id, str(b, 'day', { required: true })!, str(b, 'time', { required: true })!, str(b, 'reason', { max: 200 }));
  }

  @Post('batidas/:id/cancelar')
  cancel(@CurrentUser() me: AuthUser, @Param('id') id: string, @Body() b: any) {
    return this.svc.cancel(me.id, id, str(b, 'reason', { max: 200 }));
  }

  @Put('relatorio')
  report(@CurrentUser() me: AuthUser, @Body() b: any) {
    return this.svc.saveReport(me.id, str(b, 'day', { required: true })!, b?.items, str(b, 'pending', { max: 3000 }));
  }
}
