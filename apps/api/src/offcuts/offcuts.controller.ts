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

  @Get('resumo')
  @RequirePermissions('offcuts.view')
  summary() {
    return this.offcuts.summary();
  }

  @Get('pessoas')
  @RequirePermissions('offcuts.manage')
  people() {
    return this.offcuts.people();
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

  @Post(':id/usar')
  @RequirePermissions('offcuts.manage')
  use(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.offcuts.use(id, body, me);
  }

  @Post(':id/reservar')
  @RequirePermissions('offcuts.manage')
  reserve(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.offcuts.reserve(id, body, me);
  }

  @Post(':id/liberar')
  @RequirePermissions('offcuts.manage')
  release(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.offcuts.release(id, body, me);
  }

  @Post(':id/descartar')
  @RequirePermissions('offcuts.manage')
  discard(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.offcuts.discard(id, body, me);
  }

  @Post(':id/devolver')
  @RequirePermissions('offcuts.manage')
  giveBack(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.offcuts.giveBack(id, me);
  }
}
