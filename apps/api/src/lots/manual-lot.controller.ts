import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { ManualLotService } from './manual-lot.service';

/** Lote manual (peças digitadas) e biblioteca de usinagens padrão. */
@Controller()
export class ManualLotController {
  constructor(private readonly svc: ManualLotService) {}

  @Get('lotes-manuais/opcoes')
  @RequirePermissions('lots.manual')
  options() {
    return this.svc.options();
  }

  /** Monta a lista de corte e abre a conferência da importação (mesmo caminho de todo lote). */
  @Post('lotes-manuais')
  @RequirePermissions('lots.manual', 'imports.manage')
  create(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.create(b, me.id);
  }

  @Get('usinagens-padrao')
  @RequirePermissions('lots.view')
  presets() {
    return this.svc.presets();
  }

  @Post('usinagens-padrao')
  @RequirePermissions('machines.manage')
  createPreset(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.savePreset(null, b, me.id);
  }

  @Put('usinagens-padrao/:id')
  @RequirePermissions('machines.manage')
  updatePreset(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.savePreset(id, b, me.id);
  }

  /** Furos que a usinagem padrão faz numa peça (para conferir no desenho antes de usar). */
  @Post('usinagens-padrao/previa')
  @RequirePermissions('lots.view')
  previewDraft(@Body() b: any) {
    return this.svc.previewPreset(null, b);
  }

  @Post('usinagens-padrao/:id/previa')
  @RequirePermissions('lots.view')
  preview(@Param('id') id: string, @Body() b: any) {
    return this.svc.previewPreset(id, b);
  }
}
