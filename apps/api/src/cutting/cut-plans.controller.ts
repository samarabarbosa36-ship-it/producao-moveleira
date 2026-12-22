import { Body, Controller, Get, Param, Query, ParseIntPipe, Patch, Post, Put, Res } from '@nestjs/common';
import { Response } from 'express';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { CutPlansService } from './cut-plans.service';

@Controller()
export class CutPlansController {
  constructor(private readonly plans: CutPlansService) {}

  @Get('lots/:id/cut-plans')
  @RequirePermissions('lots.view')
  list(@Param('id') id: string) {
    return this.plans.list(id);
  }

  @Post('lots/:id/cut-plans')
  @RequirePermissions('cutplans.manage')
  generate(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.plans.generate(id, body, me);
  }

  /** Opções de organização para comparar (nada é salvo). */
  @Post('lots/:id/cut-plans/options')
  @RequirePermissions('cutplans.manage')
  options(@Param('id') id: string, @Body() body: any) {
    return this.plans.options(id, body);
  }

  @Get('cut-plans/:planId')
  @RequirePermissions('lots.view')
  get(@Param('planId') planId: string) {
    return this.plans.get(planId);
  }

  @Get('cut-plans/:planId/gcode.zip')
  @RequirePermissions('lots.view')
  async gcodeZip(@Param('planId') planId: string, @Res() res: Response) {
    const z = await this.plans.gcodeZip(planId);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(z.fileName)}`);
    res.send(z.data);
  }

  @Get('cut-plans/:planId/sheets/:index/gcode')
  @RequirePermissions('lots.view')
  gcode(@Param('planId') planId: string, @Param('index', ParseIntPipe) index: number) {
    return this.plans.gcode(planId, index);
  }

  @Get('cut-plans/:planId/sheets/:index/simulacao')
  @RequirePermissions('lots.view')
  simulate(@Param('planId') planId: string, @Param('index', ParseIntPipe) index: number, @Query('ver') ver?: string) {
    return this.plans.simulate(planId, index, ver);
  }

  @Post('cut-plans/:planId/approve')
  @RequirePermissions('cutplans.approve')
  approve(@Param('planId') planId: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.plans.approve(planId, body, me);
  }

  /** Lado brilhante para cima/baixo na CNC: { up: true | false | null, all?: true }. */
  @Post('cut-plans/:planId/sheets/:index/glossy')
  @RequirePermissions('cutplans.manage')
  glossy(@Param('planId') planId: string, @Param('index', ParseIntPipe) index: number, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.plans.setGlossy(planId, index, body, me);
  }

  /** Conferência da chapa antes de aprovar: { checked: true | false }. */
  @Post('cut-plans/:planId/sheets/:index/check')
  @RequirePermissions('cutplans.approve')
  check(@Param('planId') planId: string, @Param('index', ParseIntPipe) index: number, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.plans.checkSheet(planId, index, body, me);
  }

  @Get('cut-plans/:planId/other-side')
  @RequirePermissions('lots.view')
  otherSide(@Param('planId') planId: string) {
    return this.plans.otherSide(planId);
  }

  @Put('cut-plans/:planId/other-side')
  @RequirePermissions('cutplans.manage')
  saveOtherSide(@Param('planId') planId: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.plans.saveOtherSide(planId, body, me);
  }

  @Patch('cut-plans/:planId/placements/:placementId')
  @RequirePermissions('cutplans.manage')
  move(@Param('planId') planId: string, @Param('placementId') placementId: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.plans.movePlacement(planId, placementId, body, me);
  }

  /** Volta uma chapa (sheetId) ou o plano todo para como o otimizador deixou. */
  @Post('cut-plans/:planId/reset')
  @RequirePermissions('cutplans.manage')
  reset(@Param('planId') planId: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.plans.resetLayout(planId, body, me);
  }
}
