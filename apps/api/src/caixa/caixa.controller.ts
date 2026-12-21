import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { CaixaService } from './caixa.service';

const money = (v: unknown) => {
  const s = String(v ?? '').trim();
  const n = typeof v === 'number' ? v : Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  if (!s || !Number.isFinite(n)) throw new BadRequestException('Valor inválido.');
  return n;
};
const pct = (v: unknown) => (v === null || v === '' || v === undefined ? null : money(v));
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

@Controller()
export class CaixaController {
  constructor(private readonly svc: CaixaService) {}

  /** Quem tem commissions.view vê todos; o vendedor (valores do quadro + login ligado à equipe) vê só a própria. */
  @Get('comissoes')
  async list(@Query('mes') mes: string | undefined, @CurrentUser() me: AuthUser) {
    const perms = me.permissions as string[];
    if (perms.includes('commissions.view')) return { ...(await this.svc.commissions(mes || thisMonth(), null)), all: true, manage: perms.includes('commissions.manage') };
    const m = perms.includes('board.values') ? await this.svc.memberOf(me.id) : null;
    if (!m) throw new ForbiddenException('Seu login não está ligado a um vendedor da equipe (Colunas e equipe). Peça ao administrador.');
    return { ...(await this.svc.commissions(mes || thisMonth(), m.id)), all: false, manage: false };
  }

  @Patch('comissoes/vendedor/:id')
  @RequirePermissions('commissions.manage')
  sellerPct(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.setSellerPct(id, pct(b?.pct), me.id);
  }

  @Patch('comissoes/cartao/:id')
  @RequirePermissions('commissions.manage')
  cardPct(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.setCardPct(id, pct(b?.pct), me.id);
  }

  @Post('comissoes/fechar')
  @RequirePermissions('commissions.manage')
  close(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.close(str(b, 'sellerId', { required: true })!, str(b, 'month', { required: true })!, str(b, 'dueDate', { required: true })!, me.id);
  }

  @Delete('comissoes/fechamento/:id')
  @RequirePermissions('commissions.manage')
  reopen(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.reopen(id, me.id);
  }

  @Get('fluxo-caixa')
  @RequirePermissions('payables.view', 'board.values')
  cashflow(@Query('por') por?: string, @Query('n') n?: string) {
    const by = por === 'semana' ? 'semana' : 'mes';
    const count = Math.max(1, Math.min(by === 'semana' ? 26 : 24, Number(n) || (by === 'semana' ? 12 : 6)));
    return this.svc.cashflow(by, count);
  }

  @Put('fluxo-caixa/saldo')
  @RequirePermissions('payables.manage')
  opening(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.setOpening(money(b?.value), me.id);
  }
}
