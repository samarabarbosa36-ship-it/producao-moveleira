import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { ProductivityService } from './productivity.service';

const plan = (b: any) => {
  const every = Number(b?.every);
  if (!Number.isInteger(every)) throw new BadRequestException('Intervalo inválido.');
  return {
    machineId: str(b, 'machineId'), equipment: str(b, 'equipment', { max: 80 }), task: str(b, 'task', { required: true, max: 160 })!,
    every, unit: str(b, 'unit', { required: true })!, notes: str(b, 'notes', { max: 1000 }),
    ...(typeof b?.active === 'boolean' ? { active: b.active } : {}),
    ...('lastDoneAt' in (b ?? {}) ? { lastDoneAt: str(b, 'lastDoneAt') } : {}),
  };
};

@Controller()
export class ProductivityController {
  constructor(private readonly svc: ProductivityService) {}

  @Get('produtividade')
  @RequirePermissions('lots.view')
  report(@Query('de') de?: string, @Query('ate') ate?: string) {
    return this.svc.report(de, ate);
  }

  @Get('manutencao')
  @RequirePermissions('lots.view')
  plans() {
    return this.svc.plans();
  }

  @Post('manutencao')
  @RequirePermissions('maintenance.manage')
  create(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.savePlan(null, plan(b), me.id);
  }

  @Patch('manutencao/:id')
  @RequirePermissions('maintenance.manage')
  update(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.savePlan(id, plan(b), me.id);
  }

  @Delete('manutencao/:id')
  @RequirePermissions('maintenance.manage')
  remove(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.remove(id, me.id);
  }

  @Post('manutencao/:id/feita')
  @RequirePermissions('maintenance.done')
  done(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    const c = b?.cost === undefined || b?.cost === null || b?.cost === '' ? null : (String(b.cost).includes(',') ? Number(String(b.cost).replace(/\./g, '').replace(',', '.')) : Number(b.cost));
    return this.svc.done(id, { doneAt: str(b, 'doneAt'), note: str(b, 'note', { max: 1000 }), cost: c }, me.id);
  }
}
