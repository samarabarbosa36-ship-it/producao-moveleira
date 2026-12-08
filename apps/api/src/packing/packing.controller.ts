import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { num, str } from '../common/http';
import { PackingService } from './packing.service';

@Controller()
export class PackingController {
  constructor(private readonly svc: PackingService) {}

  @Get('packing/projects')
  @RequirePermissions('lots.view')
  projects() {
    return this.svc.projects();
  }

  @Get('packing/projects/:id')
  @RequirePermissions('lots.view')
  project(@Param('id') id: string) {
    return this.svc.projectView(id);
  }

  @Post('packing/projects/:id/volumes')
  @RequirePermissions('production.pack')
  create(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.createVolume(id, str(body, 'description', { max: 120 }), me.id);
  }

  @Get('packing/volumes/:id')
  @RequirePermissions('lots.view')
  volume(@Param('id') id: string) {
    return this.svc.getVolume(id);
  }

  @Patch('packing/volumes/:id')
  @RequirePermissions('production.pack')
  update(@Param('id') id: string, @Body() body: any) {
    return this.svc.updateVolume(id, str(body, 'description', { max: 120 }));
  }

  @Post('packing/volumes/:id/scan')
  @RequirePermissions('production.pack')
  scan(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.scanPiece(id, str(body, 'code', { required: true, max: 60 })!, me.id);
  }

  @Post('packing/volumes/:id/items')
  @RequirePermissions('production.pack')
  add(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.addItem(id, {
      key: str(body, 'key', { max: 300 }), description: str(body, 'description', { max: 200 }),
      quantity: num(body, 'quantity'), unit: str(body, 'unit', { max: 10 }),
    }, me.id);
  }

  @Delete('packing/items/:id')
  @RequirePermissions('production.pack')
  removeItem(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.removeItem(id, me.id);
  }

  @Post('packing/volumes/:id/close')
  @RequirePermissions('production.pack')
  close(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.close(id, me.id);
  }

  @Post('packing/volumes/:id/reopen')
  @RequirePermissions('production.pack')
  reopen(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.reopen(id, me);
  }

  @Delete('packing/volumes/:id')
  @RequirePermissions('production.pack')
  remove(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.remove(id, me.id);
  }

  @Post('packing/ship')
  @RequirePermissions('production.pack')
  ship(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.ship(str(body, 'code', { required: true, max: 30 })!, str(body, 'projectId', { max: 60 }), me.id);
  }

  @Get('module-labels')
  @RequirePermissions('lots.view')
  moduleLabels(@Query('projectId') projectId: string) {
    return this.svc.moduleLabels(projectId);
  }

  @Get('volume-labels')
  @RequirePermissions('lots.view')
  labels(@Query('ids') ids?: string, @Query('projectId') projectId?: string) {
    return this.svc.labels({ ids, projectId });
  }
}
