import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { DailyService } from './daily.service';

@Controller('resumo')
export class DailyController {
  constructor(private readonly svc: DailyService, private readonly audit: AuditService) {}

  @Get()
  mine(@CurrentUser() me: AuthUser) {
    return this.svc.mine(me.id);
  }

  /** Manda agora o meu resumo para os meus aparelhos (para ver como chega). */
  @Post('testar')
  test(@CurrentUser() me: AuthUser) {
    return this.svc.sendTo(me.id);
  }

  @Put('config')
  @RequirePermissions('users.manage')
  async config(@Body() body: any, @CurrentUser() me: AuthUser) {
    const cfg = await this.svc.saveConfig(body);
    await this.audit.log({ userId: me.id, action: 'resumo-do-dia', entity: 'app-setting', details: cfg });
    return cfg;
  }
}
