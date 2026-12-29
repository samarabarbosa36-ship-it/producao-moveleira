import { BadRequestException, Body, Controller, Delete, Get, Param, Post, Put, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { num, str } from '../common/http';
import { Design3DService, MAX_FOTO } from './design3d.service';

const rev = (b: any) => {
  if (!Number.isInteger(b?.rev)) throw new BadRequestException('Falta a versão do projeto.');
  return b.rev as number;
};
/** Endereço por onde a pessoa entrou no sistema: vai no QR da etiqueta. */
export const origem = (req: Pick<Request, 'headers' | 'protocol'>) => {
  const o = String(req.headers.origin ?? '');
  return /^https?:\/\/[^/\s;]+$/.test(o) ? o : `${req.protocol}://${req.headers.host}`;
};

@Controller('projetos-3d')
export class Design3DController {
  constructor(private readonly svc: Design3DService) {}

  @Get()
  @RequirePermissions('design3d.view')
  list() { return this.svc.list(); }

  @Get('base')
  @RequirePermissions('design3d.view')
  base() { return this.svc.base(); }

  @Get('biblioteca')
  @RequirePermissions('design3d.view')
  modelos() { return this.svc.modelos(); }

  @Get('padroes')
  @RequirePermissions('design3d.view')
  padroes() { return this.svc.padroes(); }

  @Put('padroes')
  @RequirePermissions('design3d.setup')
  savePadroes(@Body() b: any, @CurrentUser() me: AuthUser) { return this.svc.savePadroes(rev(b), b?.p, me.id); }

  @Post('biblioteca')
  @RequirePermissions('design3d.setup')
  saveModelo(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.saveModelo({ id: str(b, 'id', { max: 40 }), nome: str(b, 'nome', { required: true, max: 60 })!, grupo: str(b, 'grupo', { max: 40 }), m: b?.m }, me.id);
  }

  @Delete('biblioteca/:id')
  @RequirePermissions('design3d.setup')
  removeModelo(@Param('id') id: string, @CurrentUser() me: AuthUser) { return this.svc.removeModelo(id, me.id); }

  @Get('acabamentos')
  @RequirePermissions('design3d.view')
  acabamentos() { return this.svc.acabamentos(); }

  /** Cria ou muda uma pedra, um piso ou uma tinta: "dados" em JSON e a foto, se tiver. */
  @Post('acabamentos')
  @RequirePermissions('design3d.setup')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FOTO } }))
  saveAcabamento(@Body() b: any, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() me: AuthUser) {
    let d: any;
    try { d = JSON.parse(String(b?.dados ?? '')); } catch { throw new BadRequestException('Dados inválidos.'); }
    return this.svc.saveAcabamento(d, file, me.id);
  }

  @Delete('acabamentos/:id')
  @RequirePermissions('design3d.setup')
  removeAcabamento(@Param('id') id: string, @CurrentUser() me: AuthUser) { return this.svc.removeAcabamento(id, me.id); }

  /** O desenho aberto pelo QR também mostra as fotos: por isso basta ver projetos. */
  @Get('acabamentos/:id/foto')
  @RequirePermissions('projects.view')
  async foto(@Param('id') id: string, @Res() res: Response) {
    const f = await this.svc.fotoAcabamento(id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=604800'); // foto nova = endereço novo (?v=)
    res.send(f.foto);
  }

  @Get('puxadores')
  @RequirePermissions('design3d.view')
  puxadores() { return this.svc.puxadores(); }

  @Post('puxadores')
  @RequirePermissions('design3d.setup')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FOTO } }))
  savePuxador(@Body() b: any, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() me: AuthUser) {
    let d: any;
    try { d = JSON.parse(String(b?.dados ?? '')); } catch { throw new BadRequestException('Dados inválidos.'); }
    const n = d?.novo, custo = n && num(n, 'cost', { min: 0 });
    if (n && !custo) throw new BadRequestException('Escreva o preço do puxador.');
    return this.svc.savePuxador(d, n ? { code: str(n, 'code', { required: true, max: 40 })!, name: str(n, 'name', { required: true, max: 160 })!, unit: n.unit === 'm' ? 'm' : 'un', cost: custo!, margem: num(n, 'margem', { min: 0 }) } : null, file, me.id);
  }

  @Post('puxadores/link')
  @RequirePermissions('design3d.setup')
  linkPuxador(@Body() b: any) { return this.svc.linkPuxador(str(b, 'link', { required: true, max: 2000 })!); }

  @Delete('puxadores/:id')
  @RequirePermissions('design3d.setup')
  removePuxador(@Param('id') id: string, @CurrentUser() me: AuthUser) { return this.svc.removePuxador(id, me.id); }

  @Get('ver/:code')
  @RequirePermissions('projects.view')
  viewer(@Param('code') code: string) { return this.svc.viewer(code); }

  @Get(':id')
  @RequirePermissions('design3d.view')
  get(@Param('id') id: string) { return this.svc.get(id); }

  @Post()
  @RequirePermissions('design3d.view')
  create(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.create(str(b, 'name', { required: true, max: 120 })!, str(b, 'client', { max: 120 }), str(b, 'copyOf', { max: 60 }), me.id);
  }

  @Put(':id')
  @RequirePermissions('design3d.view')
  save(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.save(id, { rev: rev(b), name: str(b, 'name', { required: true, max: 120 })!, client: str(b, 'client', { max: 120 }), data: b?.data }, me.id);
  }

  @Delete(':id')
  @RequirePermissions('design3d.view')
  remove(@Param('id') id: string, @CurrentUser() me: AuthUser) { return this.svc.remove(id, me.id); }

  @Post(':id/produzir')
  @RequirePermissions('design3d.view')
  send(@Param('id') id: string, @Body() b: any, @Req() req: Request, @CurrentUser() me: AuthUser) { return this.svc.send(id, rev(b), origem(req), me.id); }
}
