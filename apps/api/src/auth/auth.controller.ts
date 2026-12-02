import { Body, Controller, Get, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Public } from '../common/decorators';
import { str } from '../common/http';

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

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }
}
