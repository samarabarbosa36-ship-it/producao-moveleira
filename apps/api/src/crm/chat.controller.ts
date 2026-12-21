import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { CompaniesService, Empresa } from '../companies/companies';
import { ChatService } from './chat.service';

@Controller('crm/conversas')
export class ChatController {
  constructor(private readonly svc: ChatService, private readonly companies: CompaniesService) {}

  private async co(id: string | null, me: AuthUser) {
    return (await this.companies.resolve(id, me)).id;
  }

  @Get()
  @RequirePermissions('crm.view')
  async list(@Query('q') q: string | undefined, @Empresa() e: string | null, @CurrentUser() me: AuthUser) {
    return this.svc.list(await this.co(e, me), q);
  }

  @Get('respostas-rapidas')
  @RequirePermissions('crm.view')
  quick() {
    return this.svc.quick();
  }

  @Put('respostas-rapidas')
  @RequirePermissions('crm.manage')
  saveQuick(@Body() b: any) {
    return this.svc.saveQuick(b?.list);
  }

  @Get(':clientId')
  @RequirePermissions('crm.view')
  async messages(@Param('clientId') id: string, @Empresa() e: string | null, @CurrentUser() me: AuthUser) {
    return this.svc.messages(await this.co(e, me), id);
  }

  @Post(':clientId')
  @RequirePermissions('crm.manage')
  async add(@Param('clientId') id: string, @Body() b: any, @Empresa() e: string | null, @CurrentUser() me: AuthUser) {
    return this.svc.add(await this.co(e, me), id, {
      direction: str(b, 'direction', { required: true })!, text: str(b, 'text', { required: true, max: 4000 })!, via: str(b, 'via') ?? 'MANUAL', at: str(b, 'at'),
    }, { id: me.id, name: me.name });
  }

  @Delete(':clientId/:id')
  @RequirePermissions('crm.manage')
  async remove(@Param('clientId') cid: string, @Param('id') id: string, @Empresa() e: string | null, @CurrentUser() me: AuthUser) {
    return this.svc.remove(await this.co(e, me), cid, id, me.id, (me.permissions as string[]).includes('users.manage'));
  }
}
