import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { diskUpload, sendStored } from '../common/file-storage';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { ServiceCaseService } from './service.service';

const upload = FilesInterceptor('files', 10, diskUpload(10));

@Controller('assistencia')
export class ServiceCaseController {
  constructor(private readonly svc: ServiceCaseService) {}

  @Get('meta')
  @RequirePermissions('service.view')
  meta(@CurrentUser() me: AuthUser) {
    return this.svc.meta(me.id);
  }

  @Get()
  @RequirePermissions('service.view')
  list(@Query() q: any) {
    return this.svc.list(q);
  }

  @Get('contagem')
  @RequirePermissions('service.view')
  count() {
    return this.svc.openCount();
  }

  @Get('buscar')
  @RequirePermissions('service.view')
  search(@Query('q') q = '') {
    return this.svc.search(String(q));
  }

  @Get('pos-venda')
  @RequirePermissions('service.view')
  postSale() {
    return this.svc.postSaleTodo();
  }

  @Get('cartao/:cardId')
  @RequirePermissions('service.view')
  forCard(@Param('cardId') cardId: string) {
    return this.svc.forCard(cardId);
  }

  @Get('cliente/:clientId')
  @RequirePermissions('service.view')
  forClient(@Param('clientId') clientId: string) {
    return this.svc.forClient(clientId);
  }

  @Get(':id')
  @RequirePermissions('service.view')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Post()
  @RequirePermissions('service.manage')
  create(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.create(b, me.id);
  }

  @Patch(':id')
  @RequirePermissions('service.manage')
  update(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.update(id, b, me.id);
  }

  @Post(':id/situacao')
  @RequirePermissions('service.manage')
  status(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.setStatus(id, b, me.id);
  }

  // Comentários e fotos: qualquer um que vê a assistência (montador manda a foto do problema).
  @Post(':id/comentarios')
  @RequirePermissions('service.view')
  comment(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.comment(id, b, me.id);
  }

  @Post(':id/arquivos')
  @RequirePermissions('service.view')
  @UseInterceptors(upload)
  addFiles(@Param('id') id: string, @UploadedFiles() files: Express.Multer.File[] = [], @CurrentUser() me: AuthUser) {
    return this.svc.addFiles(id, files, me.id);
  }

  @Get(':id/arquivos/:fid')
  @RequirePermissions('service.view')
  async file(@Param('id') id: string, @Param('fid') fid: string, @Req() req: any, @Res() res: any) {
    const f = await this.svc.file(id, fid);
    sendStored(req, res, f, { inline: f.inline });
  }

  @Delete(':id/arquivos/:fid')
  @RequirePermissions('service.manage')
  removeFile(@Param('id') id: string, @Param('fid') fid: string, @CurrentUser() me: AuthUser) {
    return this.svc.removeFile(id, fid, me.id);
  }

  @Get(':id/pecas')
  @RequirePermissions('service.manage')
  pieces(@Param('id') id: string, @Query('q') q = '') {
    return this.svc.pieces(id, String(q));
  }

  @Post(':id/pecas')
  @RequirePermissions('service.manage')
  requestPiece(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.requestPiece(id, b, me.id);
  }
}
