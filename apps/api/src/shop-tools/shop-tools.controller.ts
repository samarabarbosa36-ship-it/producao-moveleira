import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { diskUpload, keepUpload, removeStored, sendStored } from '../common/file-storage';
import { ShopToolsService } from './shop-tools.service';

const PHOTO = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

/** Estoque › Ferramentas: quem está com cada ferramenta, reservas, lista de espera e manutenção. */
@Controller('ferramentas')
export class ShopToolsController {
  constructor(private readonly svc: ShopToolsService) {}

  @Get()
  @RequirePermissions('tools.view')
  list() {
    return this.svc.list();
  }

  /** Contador do menu: quantas passaram do prazo de devolver. */
  @Get('contagem')
  @RequirePermissions('tools.manage')
  count() {
    return this.svc.count();
  }

  @Get(':id/historico')
  @RequirePermissions('tools.view')
  history(@Param('id') id: string) {
    return this.svc.history(id);
  }

  @Get(':id/foto')
  @RequirePermissions('tools.view')
  async photo(@Param('id') id: string, @Req() req: any, @Res() res: any) {
    const t = await this.svc.mustExist(id);
    if (!t.photoPath) throw new NotFoundException('Ferramenta sem foto.');
    sendStored(req, res, { fileName: `${t.name}.jpg`, mimeType: t.photoMime, storagePath: t.photoPath });
  }

  @Post()
  @RequirePermissions('tools.manage')
  create(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.create(body, me);
  }

  @Patch(':id')
  @RequirePermissions('tools.manage')
  update(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.update(id, body, me);
  }

  @Delete(':id')
  @RequirePermissions('tools.manage')
  remove(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.remove(id, me);
  }

  @Post(':id/foto')
  @RequirePermissions('tools.manage')
  @UseInterceptors(FileInterceptor('file', diskUpload(1)))
  async setPhoto(@Param('id') id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() me: AuthUser) {
    if (!file) throw new BadRequestException('Escolha uma foto.');
    const mime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
    if (!PHOTO.has(mime)) throw new BadRequestException('A foto precisa ser JPG, PNG ou WebP.');
    const t = await this.svc.mustExist(id);
    const path = await keepUpload(file);
    await this.svc.setPhoto(id, path, mime, me);
    await removeStored(t.photoPath);
    return { ok: true };
  }

  @Delete(':id/foto')
  @RequirePermissions('tools.manage')
  async removePhoto(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    const t = await this.svc.mustExist(id);
    await this.svc.setPhoto(id, null, null, me);
    await removeStored(t.photoPath);
    return { ok: true };
  }

  @Post(':id/entregar')
  @RequirePermissions('tools.manage')
  lend(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.lend(id, body, me);
  }

  @Post(':id/prazo')
  @RequirePermissions('tools.manage')
  due(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.changeDue(id, body, me);
  }

  @Post(':id/devolver')
  @RequirePermissions('tools.manage')
  giveBack(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.giveBack(id, body, me);
  }

  @Post(':id/fila')
  @RequirePermissions('tools.manage')
  enqueue(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.enqueue(id, body, me);
  }

  @Post(':id/fila/:useId/subir')
  @RequirePermissions('tools.manage')
  up(@Param('id') id: string, @Param('useId') useId: string) {
    return this.svc.moveUp(id, useId);
  }

  @Delete(':id/fila/:useId')
  @RequirePermissions('tools.manage')
  dequeue(@Param('id') id: string, @Param('useId') useId: string, @CurrentUser() me: AuthUser) {
    return this.svc.dequeue(id, useId, me);
  }

  @Post(':id/manutencao')
  @RequirePermissions('tools.manage')
  repair(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.openRepair(id, body, me);
  }

  @Patch(':id/manutencao')
  @RequirePermissions('tools.manage')
  editRepair(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.editRepair(id, body, me);
  }

  @Post(':id/manutencao/pronta')
  @RequirePermissions('tools.manage')
  repaired(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.finishRepair(id, body, me);
  }

  @Post(':id/baixa')
  @RequirePermissions('tools.manage')
  retire(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.retire(id, body, me);
  }

  @Post(':id/reativar')
  @RequirePermissions('tools.manage')
  restore(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.restore(id, me);
  }
}
