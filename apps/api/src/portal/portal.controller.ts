import { Body, Controller, Delete, Get, Param, Patch, Post, Req, Res, UploadedFile, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { AuthUser, CurrentUser, Public, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { diskUpload, sendStored } from '../common/file-storage';
import { PortalService } from './portal.service';

/** IP de quem assinou: atrás do Cloudflare vem em cf-connecting-ip; na rede da fábrica, o do próprio pedido. */
const ipOf = (req: any) => String(req.headers['cf-connecting-ip'] ?? String(req.headers['x-forwarded-for'] ?? '').split(',')[0] ?? '').trim() || String(req.socket?.remoteAddress ?? '');

@Controller('portal')
export class PortalController {
  constructor(private readonly svc: PortalService) {}

  // ---------- Dentro do sistema ----------

  @Get('cartao/:cardId')
  @RequirePermissions('board.view')
  admin(@Param('cardId') cardId: string) {
    return this.svc.admin(cardId);
  }

  @Post('cartao/:cardId/link')
  @RequirePermissions('board.manage')
  newLink(@Param('cardId') cardId: string, @CurrentUser() me: AuthUser) {
    return this.svc.newLink(cardId, me.id);
  }

  @Delete('cartao/:cardId/link')
  @RequirePermissions('board.manage')
  disable(@Param('cardId') cardId: string, @CurrentUser() me: AuthUser) {
    return this.svc.disable(cardId, me.id);
  }

  @Patch('cartao/:cardId/opcoes')
  @RequirePermissions('board.manage')
  opts(@Param('cardId') cardId: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.setOpts(cardId, { fotos: b?.fotos, pagamentos: b?.pagamentos }, (me.permissions as string[]).includes('board.values'), me.id);
  }

  @Post('cartao/:cardId/documentos')
  @RequirePermissions('board.manage')
  @UseInterceptors(FileInterceptor('file', diskUpload(1)))
  addDoc(@Param('cardId') cardId: string, @UploadedFile() file: Express.Multer.File | undefined, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.addDocument(cardId, file, {
      title: str(b, 'title', { required: true, max: 120 })!,
      kind: str(b, 'kind') ?? 'OUTRO',
      needsSignature: String(b?.needsSignature ?? 'true') !== 'false',
      quoteId: str(b, 'quoteId'),
    }, me.id);
  }

  @Delete('cartao/:cardId/documentos/:id')
  @RequirePermissions('board.manage')
  cancelDoc(@Param('cardId') cardId: string, @Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.cancelDocument(cardId, id, me.id);
  }

  @Get('cartao/:cardId/documentos/:id/arquivo')
  @RequirePermissions('board.view')
  async docFile(@Param('cardId') cardId: string, @Param('id') id: string, @Req() req: any, @Res() res: any) {
    sendStored(req, res, await this.svc.documentFile(cardId, id), { inline: true });
  }

  @Get('cartao/:cardId/documentos/:id/assinatura')
  @RequirePermissions('board.view')
  async signature(@Param('cardId') cardId: string, @Param('id') id: string, @Res() res: any) {
    const d = await this.svc.documentFile(cardId, id);
    if (!d.signature) return res.status(404).json({ statusCode: 404, message: 'Ainda não assinado.' });
    res.setHeader('Content-Type', 'image/png');
    res.end(Buffer.from(d.signature));
  }

  // ---------- Link do cliente (sem login) ----------

  @Public()
  @Get('p/:token')
  data(@Param('token') token: string) {
    return this.svc.publicData(token);
  }

  @Public()
  @Get('p/:token/fotos/:fid')
  async photo(@Param('token') token: string, @Param('fid') fid: string, @Req() req: any, @Res() res: any) {
    sendStored(req, res, await this.svc.publicPhoto(token, fid), { inline: true });
  }

  @Public()
  @Get('p/:token/documentos/:id')
  async doc(@Param('token') token: string, @Param('id') id: string, @Req() req: any, @Res() res: any) {
    sendStored(req, res, await this.svc.publicDocument(token, id), { inline: true });
  }

  @Public()
  @Post('p/:token/documentos/:id/assinar')
  sign(@Param('token') token: string, @Param('id') id: string, @Body() b: any, @Req() req: any) {
    return this.svc.sign(token, id, {
      name: str(b, 'name', { required: true, max: 120 })!,
      doc: str(b, 'doc', { required: true, max: 30 })!,
      signature: typeof b?.signature === 'string' ? b.signature : '',
      accept: b?.accept === true,
      sha256: str(b, 'sha256', { required: true, max: 64 })!,
    }, { ip: ipOf(req), agent: String(req.headers['user-agent'] ?? '') });
  }

  @Public()
  @Post('p/:token/assistencia')
  @UseInterceptors(FilesInterceptor('files', 5, diskUpload(5)))
  openCase(@Param('token') token: string, @Body() b: any, @UploadedFiles() files: Express.Multer.File[] = []) {
    return this.svc.openCase(token, {
      type: str(b, 'type', { required: true, max: 30 })!,
      title: str(b, 'title', { required: true, max: 160 })!,
      description: str(b, 'description', { max: 4000 }),
      phone: str(b, 'phone', { max: 30 }),
    }, files);
  }
}
