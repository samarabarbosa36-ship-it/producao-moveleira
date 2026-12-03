import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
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

  @Get('cut-plans/:planId')
  @RequirePermissions('lots.view')
  get(@Param('planId') planId: string) {
    return this.plans.get(planId);
  }

  @Get('cut-plans/:planId/sheets/:index/gcode')
  @RequirePermissions('lots.view')
  gcode(@Param('planId') planId: string, @Param('index', ParseIntPipe) index: number) {
    return this.plans.gcode(planId, index);
  }

  @Post('cut-plans/:planId/approve')
  @RequirePermissions('cutplans.approve')
  approve(@Param('planId') planId: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.plans.approve(planId, body, me);
  }

  @Patch('cut-plans/:planId/placements/:placementId')
  @RequirePermissions('cutplans.manage')
  move(@Param('planId') planId: string, @Param('placementId') placementId: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.plans.movePlacement(planId, placementId, body, me);
  }
}
