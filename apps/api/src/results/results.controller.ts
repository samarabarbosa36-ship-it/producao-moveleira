import { BadRequestException, Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { ResultsService } from './results.service';

const money = (v: unknown) => {
  const s = String(v ?? '').trim();
  const n = typeof v === 'number' ? v : Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  if (!s || !Number.isFinite(n)) throw new BadRequestException('Valor inválido.');
  return n;
};

/** Custo real × orçado dos projetos (Quadro de Gestão › Custo real × orçado). */
@Controller('resultados')
export class ResultsController {
  constructor(private readonly svc: ResultsService) {}

  @Get()
  @RequirePermissions('results.view')
  list(@Query('mes') mes?: string, @Query('status') status?: string, @Query('busca') busca?: string) {
    return this.svc.list({ mes, status, busca });
  }

  @Get(':cardId')
  @RequirePermissions('results.view')
  card(@Param('cardId') cardId: string) {
    return this.svc.card(cardId);
  }

  @Post(':cardId/custos')
  @RequirePermissions('results.manage')
  add(@Param('cardId') cardId: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.addCost(cardId, {
      date: str(b, 'date', { required: true })!,
      category: str(b, 'category', { required: true, max: 60 })!,
      description: str(b, 'description', { required: true, max: 200 })!,
      amount: money(b?.amount),
    }, me.id);
  }

  @Delete(':cardId/custos/:id')
  @RequirePermissions('results.manage')
  remove(@Param('cardId') cardId: string, @Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.removeCost(cardId, id, me.id);
  }
}
