import { Body, Controller, Get, Param, Post, Put, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { parseJsonFile } from '../catalog/catalog.controller';
import { DinaboxService } from './dinabox.service';

/** Nome, previsão de entrega, observações e retalhos escolhidos na tela Criar lote. */
export function lotMetaOf(body: any) {
  const name = str(body, 'name', { max: 120 });
  const notes = str(body, 'notes', { max: 2000 });
  const due = typeof body?.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(body.dueDate) ? body.dueDate.slice(0, 10) : null;
  const offcutIds = Array.isArray(body?.offcutIds) ? [...new Set(body.offcutIds.filter((x: unknown) => typeof x === 'string'))].slice(0, 200) as string[] : [];
  return { name, notes, dueDate: due, offcutIds };
}
export type LotMeta = ReturnType<typeof lotMetaOf>;

@Controller('dinabox')
export class DinaboxController {
  constructor(private readonly svc: DinaboxService) {}

  @Get('settings')
  @RequirePermissions('dinabox.settings')
  settings() {
    return this.svc.getSettings();
  }

  @Put('settings')
  @RequirePermissions('dinabox.settings')
  save(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.saveSettings(str(body, 'username', { required: true, max: 200 })!, str(body, 'password', { max: 200 }), me.id);
  }

  @Post('settings/test')
  @RequirePermissions('dinabox.settings')
  test() {
    return this.svc.testLogin();
  }

  @Get('projects')
  @RequirePermissions('dinabox.import')
  list() {
    return this.svc.listProjects();
  }

  @Post('projects')
  @RequirePermissions('dinabox.import')
  importApi(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.importFromApi(str(body, 'code', { required: true, max: 30 })!, me.id);
  }

  @Post('projects/file')
  @RequirePermissions('dinabox.import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 30 * 1024 * 1024 } }))
  importFile(@UploadedFile() file: Express.Multer.File, @CurrentUser() me: AuthUser) {
    return this.svc.saveProject(parseJsonFile(file), 'arquivo', me.id);
  }

  @Get('projects/:id')
  @RequirePermissions('dinabox.import')
  items(@Param('id') id: string) {
    return this.svc.projectItems(id);
  }

  /** O JSON do Dinabox como foi buscado (o mesmo pedido.json do plugin do Speedy), para conferir o que veio. */
  @Get('projects/:id/json')
  @RequirePermissions('dinabox.import')
  async json(@Param('id') id: string, @Res() res: Response) {
    const r = await this.svc.rawJson(id);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(r.name)}"`);
    res.send(JSON.stringify(r.raw, null, 2));
  }

  @Get('next-lot-code')
  @RequirePermissions('dinabox.import', 'imports.manage')
  nextLot() {
    return this.svc.nextLotCode();
  }

  @Post('lot')
  @RequirePermissions('dinabox.import', 'imports.manage')
  lot(@Body() body: any, @CurrentUser() me: AuthUser) {
    const ids = Array.isArray(body?.projectIds) ? body.projectIds.filter((x: unknown) => typeof x === 'string').slice(0, 50) : [];
    return this.svc.createLot(ids, str(body, 'lotCode', { required: true, max: 30 })!, me.id, lotMetaOf(body));
  }

  /** Projetos aprovados que ainda não têm lote (tela Criar lote, como o "Projetos aguardando produção" do Dinabox). */
  @Get('aguardando')
  @RequirePermissions('dinabox.import', 'imports.manage')
  waiting() {
    return this.svc.waitingProjects();
  }

  @Post('needs')
  @RequirePermissions('dinabox.import')
  needs(@Body() body: any) {
    const ids = Array.isArray(body?.projectIds) ? body.projectIds.filter((x: unknown) => typeof x === 'string').slice(0, 50) : [];
    return this.svc.needs(ids);
  }
}
