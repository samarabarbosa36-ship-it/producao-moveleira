import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { bool, str } from '../common/http';
import { effectivePermissions, PERMISSIONS, ROLE_LABELS, ROLE_PERMISSIONS } from '../common/permissions';

const ROLES = Object.keys(ROLE_LABELS) as Role[];

function permList(body: any, key: string): string[] | null {
  const v = body?.[key];
  if (v === undefined) return null;
  if (!Array.isArray(v) || v.some((p) => typeof p !== 'string' || !(p in PERMISSIONS))) {
    throw new BadRequestException(`"${key}" deve ser uma lista de permissões válidas.`);
  }
  return v;
}

/** Telefone do WhatsApp: guarda só dígitos com DDI (55 + DDD + número). Vazio = sem telefone. */
export function phoneOf(body: any): string | null | undefined {
  if (body?.phone === undefined) return undefined;
  const d = String(body.phone ?? '').replace(/\D/g, '');
  if (!d) return null;
  const full = d.length === 10 || d.length === 11 ? `55${d}` : d;
  if (full.length < 12 || full.length > 13) throw new BadRequestException('Telefone inválido: use DDD + número (ex.: 38 99999-1234).');
  return full;
}

export function validPassword(p: unknown): string {
  if (typeof p !== 'string' || p.length < 8) throw new BadRequestException('A senha deve ter pelo menos 8 caracteres.');
  return p;
}

@Controller()
export class UsersController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get('permissions')
  catalog() {
    return {
      permissions: Object.entries(PERMISSIONS).map(([key, label]) => ({ key, label })),
      roles: ROLES.map((r) => ({ key: r, label: ROLE_LABELS[r], permissions: ROLE_PERMISSIONS[r] })),
    };
  }

  @Get('users')
  @RequirePermissions('users.manage')
  async list() {
    const users = await this.prisma.user.findMany({ orderBy: { name: 'asc' } });
    return users.map(({ passwordHash, ...u }) => ({ ...u, permissions: effectivePermissions(u) }));
  }

  @Post('users')
  @RequirePermissions('users.manage')
  async create(@Body() body: any, @CurrentUser() me: AuthUser) {
    const role = body?.role as Role;
    if (!ROLES.includes(role)) throw new BadRequestException('Perfil inválido.');
    const email = str(body, 'email', { required: true, max: 200 })!.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new BadRequestException('E-mail já cadastrado.');
    const user = await this.prisma.user.create({
      data: {
        name: str(body, 'name', { required: true, max: 120 })!,
        email,
        role,
        passwordHash: await bcrypt.hash(validPassword(body?.password), 10),
        mustChangePassword: true,
        extraPermissions: permList(body, 'extraPermissions') ?? [],
        revokedPermissions: permList(body, 'revokedPermissions') ?? [],
        phone: phoneOf(body) ?? null,
      },
    });
    await this.audit.log({ userId: me.id, action: 'criar', entity: 'user', entityId: user.id, details: { email, role } });
    return { id: user.id };
  }

  @Patch('users/:id')
  @RequirePermissions('users.manage')
  async update(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const current = await this.prisma.user.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Usuário não encontrado.');
    const data: any = {};
    const name = str(body, 'name', { max: 120 });
    if (name) data.name = name;
    if (body?.role !== undefined) {
      if (!ROLES.includes(body.role)) throw new BadRequestException('Perfil inválido.');
      data.role = body.role;
    }
    const active = bool(body, 'active');
    if (active !== null) {
      if (id === me.id && !active) throw new BadRequestException('Você não pode desativar o próprio usuário.');
      data.active = active;
    }
    const extra = permList(body, 'extraPermissions');
    if (extra) data.extraPermissions = extra;
    const revoked = permList(body, 'revokedPermissions');
    if (revoked) data.revokedPermissions = revoked;
    const phone = phoneOf(body);
    if (phone !== undefined) data.phone = phone;
    if (body?.password !== undefined) {
      data.passwordHash = await bcrypt.hash(validPassword(body.password), 10);
      // Senha definida por outra pessoa é provisória: o dono cria a própria no próximo acesso.
      data.mustChangePassword = id !== me.id;
    }

    await this.prisma.user.update({ where: { id }, data });
    const { passwordHash, ...logged } = data;
    await this.audit.log({
      userId: me.id, action: 'alterar', entity: 'user', entityId: id,
      details: { ...logged, senhaAlterada: !!passwordHash },
    });
    return { ok: true };
  }

  @Get('audit')
  @RequirePermissions('audit.view')
  async auditLog(@Query('entity') entity?: string, @Query('entityId') entityId?: string, @Query('take') take?: string) {
    const rows = await this.prisma.auditLog.findMany({
      where: { entity: entity || undefined, entityId: entityId || undefined },
      orderBy: { at: 'desc' },
      take: Math.min(Number(take) || 200, 1000),
      include: { user: { select: { name: true } } },
    });
    return rows.map((r) => ({ ...r, id: r.id.toString() }));
  }
}
