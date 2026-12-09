import { Controller, Get } from '@nestjs/common';
import { AuthUser, CurrentUser } from '../common/decorators';
import { OverviewService } from './overview.service';

@Controller('gestao')
export class OverviewController {
  constructor(private readonly svc: OverviewService) {}

  /** Visão geral: cada bloco aparece conforme as permissões de quem está logado. */
  @Get('visao-geral')
  overview(@CurrentUser() me: AuthUser) {
    return this.svc.overview(me.permissions as string[]);
  }
}
