import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { OffcutsService } from './offcuts.service';

@Controller('offcuts')
export class OffcutsController {
  constructor(private readonly offcuts: OffcutsService) {}

  @Get()
  @RequirePermissions('offcuts.view')
  list(@Query() q: Record<string, string>) {
    return this.offcuts.list(q);
  }

  @Get(':id')
  @RequirePermissions('offcuts.view')
  get(@Param('id') id: string) {
    return this.offcuts.get(id);
  }

  @Post()
  @RequirePermissions('offcuts.manage')
  create(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.offcuts.create(body, me);
  }

  @Patch(':id')
  @RequirePermissions('offcuts.manage')
  update(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.offcuts.update(id, body, me);
  }
}
