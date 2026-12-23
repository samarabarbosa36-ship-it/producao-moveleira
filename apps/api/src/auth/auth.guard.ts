import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../common/prisma.service';
import { IS_PUBLIC_KEY, PENDING_PASSWORD_KEY, PERMISSIONS_KEY } from '../common/decorators';
import { effectivePermissions, Permission } from '../common/permissions';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    // Link temporário de arquivo (?ft=): só leitura (GET/HEAD) e só o endereço para o qual foi gerado.
    const ft = !bearer && (req.method === 'GET' || req.method === 'HEAD') && typeof req.query?.ft === 'string' ? (req.query.ft as string) : undefined;
    const token = bearer ?? ft;
    if (!token) throw new UnauthorizedException('Faça login para continuar.');

    let payload: { sub: string; ft?: boolean; p?: string };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException(ft ? 'Link do arquivo vencido. Abra de novo pelo sistema.' : 'Sessão expirada. Faça login novamente.');
    }
    if (!!payload.ft !== !!ft || (ft && payload.p !== String(req.originalUrl ?? req.url).split('?')[0])) throw new UnauthorizedException('Link de arquivo inválido.');
    // Busca o usuário a cada requisição: desativar ou mudar permissões vale na hora.
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.active) throw new UnauthorizedException('Usuário inativo.');

    const permissions = effectivePermissions(user);
    req.user = { id: user.id, name: user.name, email: user.email, role: user.role, permissions, mustChangePassword: user.mustChangePassword };

    // Primeiro acesso: nada do sistema abre até a pessoa criar a própria senha.
    if (user.mustChangePassword && !this.reflector.getAllAndOverride<boolean>(PENDING_PASSWORD_KEY, targets)) {
      throw new ForbiddenException({ statusCode: 403, code: 'CRIAR_SENHA', message: 'Crie a sua própria senha para continuar. Recarregue a página.' });
    }

    const required = this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS_KEY, targets) ?? [];
    const missing = required.filter((p) => !permissions.includes(p));
    if (missing.length) throw new ForbiddenException('Você não tem permissão para esta ação.');
    return true;
  }
}
