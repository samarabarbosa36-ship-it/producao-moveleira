import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Post } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { AuthUser, CurrentUser } from './decorators';
import { PushService } from './push.service';

/** Cadastro dos aparelhos que querem receber notificações (botão "Ativar avisos neste aparelho"). */
@Controller('push')
export class PushController {
  constructor(private readonly prisma: PrismaService, private readonly push: PushService) {}

  @Get('chave')
  async key(@CurrentUser() me: AuthUser) {
    const devices = await this.prisma.pushSubscription.count({ where: { userId: me.id } });
    return { publicKey: await this.push.publicKey(), devices };
  }

  @Post('assinar')
  @HttpCode(200)
  async subscribe(@Body() body: any, @CurrentUser() me: AuthUser) {
    const endpoint = String(body?.endpoint ?? '');
    const p256dh = String(body?.keys?.p256dh ?? '');
    const auth = String(body?.keys?.auth ?? '');
    if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth || p256dh.length > 300 || auth.length > 100) {
      throw new BadRequestException('Aparelho inválido.');
    }
    const device = String(body?.device ?? '').slice(0, 120) || null;
    // O mesmo aparelho, se trocar de usuário, passa a avisar o usuário novo.
    await this.prisma.pushSubscription.upsert({
      where: { endpoint },
      update: { userId: me.id, p256dh, auth, device },
      create: { userId: me.id, endpoint, p256dh, auth, device },
    });
    return { ok: true };
  }

  @Delete('assinar')
  async unsubscribe(@Body() body: any, @CurrentUser() me: AuthUser) {
    const endpoint = String(body?.endpoint ?? '');
    await this.prisma.pushSubscription.deleteMany({ where: { endpoint, userId: me.id } });
    return { ok: true };
  }

  /** Manda uma notificação de teste para os aparelhos de quem pediu. */
  @Post('teste')
  @HttpCode(200)
  async test(@CurrentUser() me: AuthUser) {
    const sent = await this.push.toUsers([me.id], { title: 'Paracatu Madeiras', body: `Tudo certo, ${me.name.split(' ')[0]}! Os avisos vão chegar neste aparelho.`, url: '/perfil', tag: 'teste' });
    return { sent };
  }
}
