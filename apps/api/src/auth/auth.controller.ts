import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, HttpStatus, Patch, Post, Req, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AllowPendingPassword, AuthUser, CurrentUser, Public } from '../common/decorators';
import { str } from '../common/http';
import { phoneOf, validPassword } from '../users/users.controller';

/**
 * Proteção do login aberto na internet: depois de 8 senhas erradas seguidas no mesmo e-mail
 * (ou 30 do mesmo endereço de internet) em 15 minutos, bloqueia por 15 minutos.
 */
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_EMAIL = 8;
const MAX_PER_IP = 30;
const fails = new Map<string, number[]>();
function recent(key: string) {
  const now = Date.now();
  const list = (fails.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length) fails.set(key, list);
  else fails.delete(key);
  return list;
}
function addFail(key: string) {
  fails.set(key, [...recent(key), Date.now()]);
}
export function clientIp(req: any): string {
  // Atrás da Cloudflare o endereço real vem em CF-Connecting-IP.
  const cf = req?.headers?.['cf-connecting-ip'];
  if (typeof cf === 'string' && cf) return cf.trim();
  return String(req?.ip ?? req?.socket?.remoteAddress ?? '');
}
/** Para os testes. */
export const resetLoginLimits = () => fails.clear();

@Controller('auth')
export class AuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: any, @Req() req: any) {
    const email = str(body, 'email', { required: true })!.toLowerCase();
    const password = typeof body?.password === 'string' ? body.password : '';
    const ipKey = `ip:${clientIp(req)}`;
    const mailKey = `mail:${email}`;
    if (recent(mailKey).length >= MAX_PER_EMAIL || recent(ipKey).length >= MAX_PER_IP) {
      throw new HttpException('Muitas tentativas de senha errada. Espere 15 minutos e tente de novo.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const user = await this.prisma.user.findUnique({ where: { email } });
    const ok = user && user.active && (await bcrypt.compare(password, user.passwordHash));
    if (!ok) {
      addFail(mailKey);
      addFail(ipKey);
      await this.audit.log({ action: 'login_falhou', entity: 'user', details: { email, ip: clientIp(req) } });
      throw new UnauthorizedException('E-mail ou senha inválidos.');
    }
    fails.delete(mailKey);
    await this.audit.log({ userId: user.id, action: 'login', entity: 'user', entityId: user.id, details: { ip: clientIp(req) } });
    return { token: await this.jwt.signAsync({ sub: user.id }) };
  }

  /**
   * Link temporário (2 h) para abrir um arquivo direto no navegador: vídeo tocando sem baixar tudo,
   * download grande sem passar pela memória. Só vale para aquele endereço e só para GET;
   * as permissões continuam sendo conferidas com o usuário de quem pediu.
   */
  @Post('link-arquivo')
  @HttpCode(200)
  async fileLink(@Body() body: any, @CurrentUser() me: AuthUser) {
    const path = str(body, 'path', { required: true, max: 500 })!;
    if (!/^\/api\/[\w\-./%]+$/.test(path) || path.includes('..')) throw new BadRequestException('Endereço inválido.');
    const ft = await this.jwt.signAsync({ sub: me.id, ft: true, p: path }, { expiresIn: '2h' });
    return { url: `${path}?ft=${encodeURIComponent(ft)}` };
  }

  @Get('me')
  @AllowPendingPassword()
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  /** Meu perfil: nome, e-mail e WhatsApp (para os avisos do quadro e das aprovações). */
  @Get('perfil')
  async profile(@CurrentUser() me: AuthUser) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: me.id }, select: { id: true, name: true, email: true, role: true, phone: true, createdAt: true } });
    return u;
  }

  /** Confere a senha atual (com o mesmo limite de tentativas do login) e devolve a nova já cifrada. */
  private async newPasswordHash(body: any, user: { email: string; passwordHash: string }) {
    const key = `mail:${user.email}`;
    if (recent(key).length >= MAX_PER_EMAIL) throw new HttpException('Muitas tentativas de senha errada. Espere 15 minutos e tente de novo.', HttpStatus.TOO_MANY_REQUESTS);
    const current = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    if (!(await bcrypt.compare(current, user.passwordHash))) {
      addFail(key);
      throw new BadRequestException('A senha atual não confere.');
    }
    const next = validPassword(body?.newPassword);
    if (await bcrypt.compare(next, user.passwordHash)) throw new BadRequestException('A nova senha precisa ser diferente da atual.');
    return bcrypt.hash(next, 10);
  }

  /**
   * Primeiro acesso: troca a senha criada pelo administrador pela própria. Pede a senha recebida para que um
   * aparelho que ficou logado não consiga tomar a conta depois que o administrador redefine a senha.
   */
  @Post('criar-senha')
  @HttpCode(200)
  @AllowPendingPassword()
  async createPassword(@Body() body: any, @CurrentUser() me: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: me.id } });
    if (!user.mustChangePassword) throw new BadRequestException('Você já criou a sua senha. Para trocar, use Meu perfil.');
    const passwordHash = await this.newPasswordHash(body, user);
    await this.prisma.user.update({ where: { id: me.id }, data: { passwordHash, mustChangePassword: false } });
    await this.audit.log({ userId: me.id, action: 'alterar-perfil', entity: 'user', entityId: me.id, details: { senhaAlterada: true, primeiroAcesso: true } });
    return { ok: true };
  }

  /** Cada usuário muda o próprio nome, WhatsApp e senha (a senha pede a senha atual). */
  @Patch('perfil')
  async updateProfile(@Body() body: any, @CurrentUser() me: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: me.id } });
    const data: { name?: string; phone?: string | null; passwordHash?: string; mustChangePassword?: boolean } = {};
    const name = str(body, 'name', { max: 120 });
    if (name) data.name = name;
    const phone = phoneOf(body);
    if (phone !== undefined) data.phone = phone;
    if (body?.newPassword !== undefined && body.newPassword !== '') {
      data.passwordHash = await this.newPasswordHash(body, user);
      data.mustChangePassword = false;
    }
    if (!Object.keys(data).length) throw new BadRequestException('Nada para alterar.');
    await this.prisma.user.update({ where: { id: me.id }, data });
    // O WhatsApp também vale para a pessoa da equipe do quadro ligada a este login.
    if (data.phone !== undefined) await this.prisma.teamMember.updateMany({ where: { userId: me.id }, data: { phone: data.phone } });
    await this.audit.log({ userId: me.id, action: 'alterar-perfil', entity: 'user', entityId: me.id, details: { nome: data.name, whatsapp: data.phone, senhaAlterada: !!data.passwordHash } });
    return this.profile(me);
  }
}
