import { Body, Controller, Get, Post, Put, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { RatingsService } from './ratings.service';

/** Avaliação diária do sistema. Todo usuário responde a própria; ler as respostas exige ratings.view. */
@Controller('avaliacoes')
export class RatingsController {
  constructor(private readonly svc: RatingsService) {}

  /** O sistema abriu: diz se a telinha deve aparecer agora (só na primeira vez do dia). */
  @Post('abrir')
  open(@CurrentUser() me: AuthUser) {
    return this.svc.open(me.id);
  }

  @Get('hoje')
  mine(@CurrentUser() me: AuthUser) {
    return this.svc.mine(me.id);
  }

  @Put('hoje')
  answer(@CurrentUser() me: AuthUser, @Body() b: any) {
    return this.svc.answer(me.id, b?.stars, str(b, 'problem', { max: 2000 }), str(b, 'idea', { max: 2000 }));
  }

  @Get()
  @RequirePermissions('ratings.view')
  month(@Query('mes') mes?: string) {
    return this.svc.month(mes);
  }
}
