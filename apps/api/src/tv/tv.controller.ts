import { Controller, Delete, Get, Headers, Post, Query } from '@nestjs/common';
import { Public, RequirePermissions } from '../common/decorators';
import { TvService } from './tv.service';

@Controller('tv')
export class TvController {
  constructor(private readonly tv: TvService) {}

  /** Painel para quem está logado (abrir na TV a partir do sistema). */
  @Get()
  @RequirePermissions('lots.view')
  data() {
    return this.tv.data();
  }

  /** Painel pelo link da TV (sem login: o login vence em 12 horas). Só números da produção. */
  @Public()
  @Get('painel')
  async byKey(@Query('chave') q?: string, @Headers('x-tv-key') h?: string) {
    await this.tv.checkKey(h || q);
    return this.tv.data();
  }

  @Get('chave')
  @RequirePermissions('users.manage')
  keyInfo() {
    return this.tv.keyInfo();
  }

  @Post('chave')
  @RequirePermissions('users.manage')
  newKey() {
    return this.tv.newKey();
  }

  @Delete('chave')
  @RequirePermissions('users.manage')
  revoke() {
    return this.tv.revokeKey();
  }
}
