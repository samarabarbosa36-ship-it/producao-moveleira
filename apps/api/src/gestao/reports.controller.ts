import { Controller, ForbiddenException, Get, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators';
import { ReportsService } from './reports.service';

const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

/** Relatórios do mês. Cada parte só vem para quem tem a permissão dela (valores: board.values; fábrica: lots.view). */
@Controller('relatorios')
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  @Get()
  report(@Query('mes') mes: string | undefined, @CurrentUser() me: AuthUser) {
    const perms = me.permissions as string[];
    if (!perms.includes('board.values') && !perms.includes('lots.view')) throw new ForbiddenException('Sem permissão para ver relatórios.');
    return this.svc.report(mes || thisMonth(), perms);
  }

  @Get(':secao.csv')
  async csv(@Param('secao') secao: string, @Query('mes') mes: string | undefined, @CurrentUser() me: AuthUser, @Res() res: Response) {
    const { name, csv } = await this.svc.csv(secao, mes || thisMonth(), me.permissions as string[]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.send(csv);
  }
}
