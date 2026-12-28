import { BadRequestException, Body, Controller, Delete, Get, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { Design3DService } from './design3d.service';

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
  @RequirePermissions('dinabox.import')
  list() { return this.svc.list(); }

  @Get('base')
  @RequirePermissions('dinabox.import')
  base() { return this.svc.base(); }

  @Get('biblioteca')
  @RequirePermissions('dinabox.import')
  modelos() { return this.svc.modelos(); }

  @Get('padroes')
  @RequirePermissions('dinabox.import')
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

  @Get('ver/:code')
  @RequirePermissions('projects.view')
  viewer(@Param('code') code: string) { return this.svc.viewer(code); }

  @Get(':id')
  @RequirePermissions('dinabox.import')
  get(@Param('id') id: string) { return this.svc.get(id); }

  @Post()
  @RequirePermissions('dinabox.import')
  create(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.create(str(b, 'name', { required: true, max: 120 })!, str(b, 'client', { max: 120 }), str(b, 'copyOf', { max: 60 }), me.id);
  }

  @Put(':id')
  @RequirePermissions('dinabox.import')
  save(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.save(id, { rev: rev(b), name: str(b, 'name', { required: true, max: 120 })!, client: str(b, 'client', { max: 120 }), data: b?.data }, me.id);
  }

  @Delete(':id')
  @RequirePermissions('dinabox.import')
  remove(@Param('id') id: string, @CurrentUser() me: AuthUser) { return this.svc.remove(id, me.id); }

  @Post(':id/produzir')
  @RequirePermissions('dinabox.import')
  send(@Param('id') id: string, @Body() b: any, @Req() req: Request, @CurrentUser() me: AuthUser) { return this.svc.send(id, rev(b), origem(req), me.id); }
}
