import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { num } from '../common/http';
import { LabelsService } from './labels.service';
import { LABEL_PRESETS } from './label-elements';

@Controller()
export class LabelsController {
  constructor(private readonly labels: LabelsService) {}

  @Get('label-templates')
  @RequirePermissions('lots.view')
  list(@Query('type') type?: string) {
    return this.labels.listTemplates(type);
  }

  @Get('label-templates/variables')
  @RequirePermissions('lots.view')
  variables() {
    return this.labels.variables();
  }

  @Get('label-templates/presets')
  @RequirePermissions('lots.view')
  presets() {
    return LABEL_PRESETS;
  }

  @Get('label-templates/:id')
  @RequirePermissions('lots.view')
  get(@Param('id') id: string) {
    return this.labels.getTemplate(id);
  }

  @Post('label-templates')
  @RequirePermissions('labels.manage')
  create(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.labels.createTemplate(body, me);
  }

  @Patch('label-templates/:id')
  @RequirePermissions('labels.manage')
  update(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.labels.updateTemplate(id, body, me);
  }

  @Delete('label-templates/:id')
  @RequirePermissions('labels.manage')
  remove(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.labels.deleteTemplate(id, me);
  }

  @Get('cut-plans/:planId/labels')
  @RequirePermissions('lots.view')
  pieces(@Param('planId') planId: string, @Query('sheet') sheet?: string) {
    return this.labels.pieceLabels(planId, num({ sheet }, 'sheet', { int: true, min: 1 }) ?? undefined);
  }

  @Get('tool-labels')
  @RequirePermissions('tools.view')
  tools(@Query('ids') ids?: string) {
    return this.labels.toolLabels({ ids });
  }

  @Get('offcut-labels')
  @RequirePermissions('offcuts.view')
  offcuts(@Query('ids') ids?: string, @Query('planId') planId?: string) {
    return this.labels.offcutLabels({ ids, planId });
  }
}
