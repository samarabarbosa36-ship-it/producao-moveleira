import { BadRequestException, Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { num, str } from '../common/http';
import { ApprovalsService } from './approvals.service';

@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly svc: ApprovalsService) {}

  @Get()
  @RequirePermissions('projects.view')
  list(@Query('status') status?: string) {
    return this.svc.list(status || undefined);
  }

  @Post('by-project')
  @RequirePermissions('projects.view')
  byProject(@Body() body: any) {
    const ids = Array.isArray(body?.projectIds) ? body.projectIds.filter((x: unknown) => typeof x === 'string').slice(0, 500) : [];
    return this.svc.byProject(ids);
  }

  @Get('notify-targets')
  @RequirePermissions('projects.view')
  notifyTargets() {
    return this.svc.notifyTargets();
  }

  @Get(':id')
  @RequirePermissions('projects.view')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Get(':id/preview')
  @RequirePermissions('projects.view')
  preview(@Param('id') id: string) {
    return this.svc.preview(id);
  }

  @Post()
  @RequirePermissions('dinabox.import')
  request(@Body() body: any, @CurrentUser() me: AuthUser) {
    const projectId = str(body, 'projectId', { required: true })!;
    const deliveryDate = str(body, 'deliveryDate', { max: 10 });
    if (deliveryDate && !/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) throw new BadRequestException('Data de entrega inválida.');
    return this.svc.request(projectId, { price: num(body, 'price', { min: 0 }), deliveryDate, note: str(body, 'note', { max: 1000 }) }, me.id);
  }

  @Post(':id/approve')
  @RequirePermissions('projects.approve')
  approve(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.approve(id, str(body, 'note', { max: 1000 }), me.id);
  }

  @Post(':id/reject')
  @RequirePermissions('projects.approve')
  reject(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.reject(id, str(body, 'note', { required: true, max: 1000 })!, me.id);
  }

  @Post(':id/take-missing')
  @RequirePermissions('stock.move')
  takeMissing(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.takeMissing(id, me.id);
  }

  @Post(':id/reverse')
  @RequirePermissions('projects.approve')
  reverse(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.reverse(id, str(body, 'note', { required: true, max: 1000 })!, me.id);
  }
}
