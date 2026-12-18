import { BadRequestException, Body, Controller, createParamDecorator, ExecutionContext, ForbiddenException, Get, Injectable, NotFoundException, Param, Patch, Post, Put } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';

/** Empresa escolhida na tela (cabeçalho x-empresa), ou null. */
export const Empresa = createParamDecorator((_: unknown, ctx: ExecutionContext): string | null => {
  const v = ctx.switchToHttp().getRequest().headers['x-empresa'];
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, 64) : null;
});

/** Admin (quem cuida dos usuários) entra no CRM de todas as empresas. */
export const seesAllCompanies = (me: AuthUser) => (me.permissions as string[]).includes('users.manage');

@Injectable()
export class CompaniesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Empresas que a pessoa pode abrir no CRM. */
  async mine(me: AuthUser) {
    return this.prisma.company.findMany({
      where: { active: true, ...(seesAllCompanies(me) ? {} : { access: { some: { userId: me.id } } }) },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  /** Confere a empresa escolhida: tem que existir, estar ativa e a pessoa ter acesso. */
  async resolve(id: string | null, me: AuthUser) {
    if (!id) throw new BadRequestException('Escolha a empresa do CRM.');
    const c = await this.prisma.company.findUnique({ where: { id }, include: { access: { where: { userId: me.id }, select: { userId: true } } } });
    if (!c || !c.active) throw new BadRequestException('Empresa não encontrada. Escolha a empresa de novo.');
    if (!seesAllCompanies(me) && !c.access.length) throw new ForbiddenException(`Você não tem acesso ao CRM da ${c.name}. Peça ao administrador.`);
    return { id: c.id, name: c.name, quoteInfo: c.quoteInfo };
  }

  /** Para telas fora do CRM que criam cliente (ex.: Medição): a escolhida se puder, senão a primeira que a pessoa pode. */
  async resolveOrFirst(id: string | null, me: AuthUser) {
    if (id) {
      try { return await this.resolve(id, me); } catch { /* cai para a primeira */ }
    }
    const first = (await this.mine(me))[0] ?? (await this.prisma.company.findFirst({ where: { active: true }, orderBy: { createdAt: 'asc' } }));
    if (!first) throw new BadRequestException('Cadastre uma empresa em Configurações › Empresas.');
    return { id: first.id, name: first.name, quoteInfo: null };
  }
}

@Controller('empresas')
export class CompaniesController {
  constructor(private readonly prisma: PrismaService, private readonly svc: CompaniesService, private readonly audit: AuditService) {}

  /** Empresas que posso abrir no CRM. */
  @Get('minhas')
  mine(@CurrentUser() me: AuthUser) {
    return this.svc.mine(me);
  }

  /** Todas, com quem tem acesso (tela do admin). */
  @Get()
  @RequirePermissions('users.manage')
  async list() {
    const rows = await this.prisma.company.findMany({
      orderBy: { name: 'asc' },
      include: { access: { select: { userId: true } }, _count: { select: { clients: true } } },
    });
    return rows.map(({ access, ...c }) => ({ ...c, userIds: access.map((a) => a.userId) }));
  }

  @Post()
  @RequirePermissions('users.manage')
  async create(@Body() b: any, @CurrentUser() me: AuthUser) {
    const name = str(b, 'name', { required: true, max: 80 })!;
    try {
      const c = await this.prisma.company.create({ data: { name, access: { create: [{ userId: me.id }] } } });
      await this.audit.log({ userId: me.id, action: 'criar', entity: 'company', entityId: c.id, details: { name } });
      return c;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BadRequestException('Já existe uma empresa com esse nome.');
      throw e;
    }
  }

  @Patch(':id')
  @RequirePermissions('users.manage')
  async update(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    if (!(await this.prisma.company.findUnique({ where: { id } }))) throw new NotFoundException('Empresa não encontrada.');
    const data: Prisma.CompanyUpdateInput = {};
    if (b?.name !== undefined) data.name = str(b, 'name', { required: true, max: 80 })!;
    if (typeof b?.active === 'boolean') data.active = b.active;
    try {
      const c = await this.prisma.company.update({ where: { id }, data });
      await this.audit.log({ userId: me.id, action: 'alterar', entity: 'company', entityId: id, details: data as Record<string, unknown> });
      return c;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BadRequestException('Já existe uma empresa com esse nome.');
      throw e;
    }
  }

  /** Quem pode entrar no CRM desta empresa (troca a lista inteira). */
  @Put(':id/acessos')
  @RequirePermissions('users.manage')
  async setAccess(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    if (!(await this.prisma.company.findUnique({ where: { id } }))) throw new NotFoundException('Empresa não encontrada.');
    const ids: string[] = Array.isArray(b?.userIds) ? [...new Set<string>(b.userIds.filter((x: unknown) => typeof x === 'string'))] : [];
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true } });
    await this.prisma.$transaction([
      this.prisma.companyAccess.deleteMany({ where: { companyId: id } }),
      this.prisma.companyAccess.createMany({ data: users.map((u) => ({ userId: u.id, companyId: id })) }),
    ]);
    await this.audit.log({ userId: me.id, action: 'acessos', entity: 'company', entityId: id, details: { usuarios: users.length } });
    return { ok: true, count: users.length };
  }
}
