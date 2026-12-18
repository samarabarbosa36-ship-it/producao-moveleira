import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { CrmService } from './crm.service';
import { CompaniesService, Empresa } from '../companies/companies';

const values = (me: AuthUser) => (me.permissions as string[]).includes('board.values');

@Controller('crm')
export class CrmController {
  constructor(private readonly svc: CrmService, private readonly companies: CompaniesService) {}

  /** Empresa do CRM escolhida na tela, conferindo o acesso. */
  private async co(id: string | null, me: AuthUser) {
    return (await this.companies.resolve(id, me)).id;
  }

  @Get('meta')
  @RequirePermissions('crm.view')
  meta(@CurrentUser() me: AuthUser) {
    return this.svc.meta(me.id);
  }

  @Get('clientes')
  @RequirePermissions('crm.view')
  async clients(@Query() q: any, @Empresa() e: string | null, @CurrentUser() me: AuthUser) {
    return this.svc.clients(await this.co(e, me), q);
  }

  @Post('clientes')
  @RequirePermissions('crm.manage')
  async createClient(@Body() b: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.createClient(await this.co(e, me), b, me.id, values(me));
  }

  @Post('clientes/do-quadro')
  @RequirePermissions('crm.manage')
  async fromBoard(@Body() b: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.fromBoard(await this.co(e, me), me.id, b?.titulo === true);
  }

  @Get('clientes/:id')
  @RequirePermissions('crm.view')
  async client(@Param('id') id: string, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.client(await this.co(e, me), id, values(me));
  }

  @Patch('clientes/:id')
  @RequirePermissions('crm.manage')
  async updateClient(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.updateClient(await this.co(e, me), id, b, me.id, values(me));
  }

  @Post('clientes/:id/juntar')
  @RequirePermissions('crm.manage')
  async merge(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.mergeClient(await this.co(e, me), id, String(b?.intoId ?? ''), me.id);
  }

  @Post('clientes/:id/contatos')
  @RequirePermissions('crm.manage')
  async addInteraction(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.addInteraction(await this.co(e, me), id, b, me.id);
  }

  @Delete('contatos/:id')
  @RequirePermissions('crm.manage')
  async deleteInteraction(@Param('id') id: string, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.deleteInteraction(await this.co(e, me), id, me.id);
  }

  @Get('atendimentos')
  @RequirePermissions('crm.view')
  async deals(@Query() q: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.deals(await this.co(e, me), q, values(me));
  }

  @Post('atendimentos')
  @RequirePermissions('crm.manage')
  async createDeal(@Body() b: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.createDeal(await this.co(e, me), b, me.id, values(me));
  }

  @Get('atendimentos/:id')
  @RequirePermissions('crm.view')
  async deal(@Param('id') id: string, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.deal(await this.co(e, me), id, values(me));
  }

  @Patch('atendimentos/:id')
  @RequirePermissions('crm.manage')
  async updateDeal(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.updateDeal(await this.co(e, me), id, b, me.id, values(me));
  }

  @Post('atendimentos/:id/projeto')
  @RequirePermissions('crm.manage', 'board.manage')
  async toProject(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.toProject(await this.co(e, me), id, b, me.id, values(me));
  }

  @Get('retornos')
  @RequirePermissions('crm.view')
  async followUps(@Query('todos') todos: string, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.followUps(await this.co(e, me), me.id, todos === '1', values(me));
  }

  @Get('retornos/contagem')
  @RequirePermissions('crm.view')
  async followUpCount(@CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    // Contador do menu: sem empresa escolhida (ou sem acesso) conta 0 em vez de dar erro.
    const co = await this.companies.resolve(e, me).then((c) => c.id, () => null);
    if (!co) return { due: 0 };
    return this.svc.followUpCount(co, me.id);
  }

  @Patch('cartao/:cardId')
  @RequirePermissions('crm.manage', 'board.manage')
  async linkCard(@Param('cardId') cardId: string, @Body() b: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.linkCard(await this.co(e, me), cardId, b?.clientId ? String(b.clientId) : null);
  }
}
