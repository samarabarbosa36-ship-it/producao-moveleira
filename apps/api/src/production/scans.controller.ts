import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { ScansService, STAGES } from './scans.service';

@Controller('scans')
export class ScansController {
  constructor(private readonly svc: ScansService) {}

  @Get('stages')
  @RequirePermissions('lots.view')
  stages() {
    return STAGES;
  }

  @Post()
  @RequirePermissions('production.scan')
  scan(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.scan(str(body, 'code', { required: true, max: 60 })!, str(body, 'stage', { required: true, max: 40 })!, me.id, str(body, 'lotId', { max: 60 }));
  }

  @Delete(':id')
  @RequirePermissions('production.scan')
  undo(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.undo(id, me);
  }

  @Get('corte/chapas')
  @RequirePermissions('lots.view')
  cutSheets(@Query('lote') lotId?: string) {
    return this.svc.cutSheets(lotId || undefined);
  }

  @Post('corte/chapas/:id')
  @RequirePermissions('production.scan')
  markSheet(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.markSheet(id, body?.done !== false, me);
  }

  @Get('recent')
  @RequirePermissions('lots.view')
  recent(@Query('stage') stage?: string) {
    return this.svc.recent(stage || undefined);
  }

  @Get('lots/:lotId')
  @RequirePermissions('lots.view')
  progress(@Param('lotId') lotId: string) {
    return this.svc.lotProgress(lotId);
  }

  @Get('lots/:lotId/pieces')
  @RequirePermissions('lots.view')
  pieces(@Param('lotId') lotId: string, @Query('stage') stage: string) {
    return this.svc.lotPieces(lotId, stage);
  }
}
