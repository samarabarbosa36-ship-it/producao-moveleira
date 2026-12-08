import { BadRequestException, Controller, Get, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { PrismaService } from '../common/prisma.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { CatalogService } from './catalog.service';

export function parseJsonFile(file?: Express.Multer.File): unknown {
  if (!file) throw new BadRequestException('Envie o arquivo.');
  try {
    return JSON.parse(file.buffer.toString('utf8').replace(/^﻿/, ''));
  } catch {
    throw new BadRequestException('O arquivo não é um JSON válido.');
  }
}

@Controller('catalog')
export class CatalogController {
  constructor(private readonly svc: CatalogService, private readonly prisma: PrismaService) {}

  @Get('products')
  @RequirePermissions('catalog.view')
  products(@Query() q: Record<string, string>) {
    return this.svc.listProducts(q);
  }

  @Get('operations')
  @RequirePermissions('catalog.view')
  operations() {
    return this.prisma.operation.findMany({ orderBy: [{ sequence: 'asc' }, { name: 'asc' }] });
  }

  @Get('rules')
  @RequirePermissions('catalog.view')
  rules() {
    return this.prisma.importRule.findMany({ orderBy: { sort: 'asc' } });
  }

  @Post('import-speedy')
  @RequirePermissions('catalog.manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024 } }))
  importSpeedy(@UploadedFile() file: Express.Multer.File, @CurrentUser() me: AuthUser) {
    return this.svc.importSpeedy(parseJsonFile(file), me.id);
  }
}
