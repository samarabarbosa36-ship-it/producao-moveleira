import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { ProjectCancelService } from './cancel.service';

const target = (v: any) => ({ cardId: v?.cartao || v?.cardId || null, projectId: v?.projeto || v?.projectId || null });

@Controller('cancelamento')
export class ProjectCancelController {
  constructor(private readonly svc: ProjectCancelService) {}

  @Get()
  @RequirePermissions('projects.cancel')
  preview(@Query() q: any) {
    return this.svc.preview(target(q));
  }

  @Post()
  @RequirePermissions('projects.cancel')
  cancel(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.cancel(target(b), b, me.id);
  }

  @Post('reativar')
  @RequirePermissions('projects.cancel')
  reactivate(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.reactivate(target(b), me.id);
  }
}
