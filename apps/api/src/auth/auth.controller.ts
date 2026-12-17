import { BadRequestException, Body, Controller, Get, HttpCode, Patch, Post, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Public } from '../common/decorators';
import { str } from '../common/http';
import { phoneOf, validPassword } from '../users/users.controller';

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
  async login(@Body() body: any) {
    const email = str(body, 'email', { required: true })!.toLowerCase();
    const password = typeof body?.password === 'string' ? body.password : '';
    const user = await this.prisma.user.findUnique({ where: { email } });
    const ok = user && user.active && (await bcrypt.compare(password, user.passwordHash));
    if (!ok) {
      await this.audit.log({ action: 'login_falhou', entity: 'user', details: { email } });
      throw new UnauthorizedException('E-mail ou senha inválidos.');
    }
    await this.audit.log({ userId: user.id, action: 'login', entity: 'user', entityId: user.id });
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
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  /** Meu perfil: nome, e-mail e WhatsApp (para os avisos do quadro e das aprovações). */
  @Get('perfil')
  async profile(@CurrentUser() me: AuthUser) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: me.id }, select: { id: true, name: true, email: true, role: true, phone: true, createdAt: true } });
    return u;
  }

  /** Cada usuário muda o próprio nome, WhatsApp e senha (a senha pede a senha atual). */
  @Patch('perfil')
  async updateProfile(@Body() body: any, @CurrentUser() me: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: me.id } });
    const data: { name?: string; phone?: string | null; passwordHash?: string } = {};
    const name = str(body, 'name', { max: 120 });
    if (name) data.name = name;
    const phone = phoneOf(body);
    if (phone !== undefined) data.phone = phone;
    if (body?.newPassword !== undefined && body.newPassword !== '') {
      const current = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
      if (!(await bcrypt.compare(current, user.passwordHash))) throw new BadRequestException('A senha atual não confere.');
      const next = validPassword(body.newPassword);
      if (await bcrypt.compare(next, user.passwordHash)) throw new BadRequestException('A nova senha é igual à atual.');
      data.passwordHash = await bcrypt.hash(next, 10);
    }
    if (!Object.keys(data).length) throw new BadRequestException('Nada para alterar.');
    await this.prisma.user.update({ where: { id: me.id }, data });
    // O WhatsApp também vale para a pessoa da equipe do quadro ligada a este login.
    if (data.phone !== undefined) await this.prisma.teamMember.updateMany({ where: { userId: me.id }, data: { phone: data.phone } });
    await this.audit.log({ userId: me.id, action: 'alterar-perfil', entity: 'user', entityId: me.id, details: { nome: data.name, whatsapp: data.phone, senhaAlterada: !!data.passwordHash } });
    return this.profile(me);
  }
}
