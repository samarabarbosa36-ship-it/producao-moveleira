import { Injectable, Logger } from '@nestjs/common';
import * as webpush from 'web-push';
import { PrismaService } from './prisma.service';

export interface PushMessage {
  title: string;
  body: string;
  /** Tela que abre ao tocar na notificação (ex.: /quadro?cartao=...). */
  url?: string;
  /** Notificações com a mesma tag se substituem (não empilha 10 avisos do mesmo cartão). */
  tag?: string;
}

type Sender = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<unknown>;

/**
 * Notificações no celular/computador (Web Push, padrão dos navegadores; grátis, sem serviço pago).
 * As chaves (VAPID) são criadas sozinhas na primeira vez e ficam no banco (AppSetting push.vapid).
 * Só funciona com HTTPS (link oficial), e no iPhone só com o app adicionado à tela de início.
 * Erro ao avisar nunca atrapalha a ação que gerou o aviso.
 */
@Injectable()
export class PushService {
  private readonly log = new Logger('Push');
  private keys?: { publicKey: string; privateKey: string };
  /** Os testes trocam por um falso, para não sair para a internet. */
  sender: Sender = (sub, payload) => webpush.sendNotification(sub, payload, { TTL: 24 * 3600 });

  constructor(private readonly prisma: PrismaService) {}

  async vapid() {
    if (this.keys) return this.keys;
    const row = await this.prisma.appSetting.findUnique({ where: { key: 'push.vapid' } });
    let k = row?.value as { publicKey: string; privateKey: string } | undefined;
    if (!k?.publicKey || !k?.privateKey) {
      k = webpush.generateVAPIDKeys();
      await this.prisma.appSetting.upsert({ where: { key: 'push.vapid' }, update: { value: k }, create: { key: 'push.vapid', value: k } });
    }
    webpush.setVapidDetails(process.env.PUSH_SUBJECT || 'https://paracatumadeiras.app.br', k.publicKey, k.privateKey);
    this.keys = k;
    return k;
  }

  async publicKey() {
    return (await this.vapid()).publicKey;
  }

  /** Manda para todos os aparelhos dessas pessoas (usuários). Não espera a resposta dos celulares. */
  toUsers(userIds: (string | null | undefined)[], msg: PushMessage) {
    const ids = [...new Set(userIds.filter((x): x is string => !!x))];
    if (!ids.length) return Promise.resolve(0);
    return this.deliver(ids, msg).catch((e) => {
      this.log.warn(`Falha ao mandar notificação: ${e?.message ?? e}`);
      return 0;
    });
  }

  /** Pessoas da equipe do quadro: avisa o login ligado a cada uma. */
  async toMembers(memberIds: string[], msg: PushMessage) {
    if (!memberIds.length) return 0;
    try {
      const people = await this.prisma.teamMember.findMany({ where: { id: { in: memberIds }, userId: { not: null } }, select: { userId: true } });
      return this.toUsers(people.map((p) => p.userId), msg);
    } catch {
      return 0;
    }
  }

  private async deliver(userIds: string[], msg: PushMessage) {
    const subs = await this.prisma.pushSubscription.findMany({ where: { userId: { in: userIds } } });
    if (!subs.length) return 0;
    await this.vapid();
    const payload = JSON.stringify({
      title: msg.title.slice(0, 80),
      body: msg.body.slice(0, 240),
      url: msg.url && msg.url.startsWith('/') ? msg.url : '/',
      tag: msg.tag,
    });
    let ok = 0;
    await Promise.all(
      subs.map(async (s) => {
        try {
          await this.sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
          ok++;
          await this.prisma.pushSubscription.update({ where: { id: s.id }, data: { lastOkAt: new Date() } }).catch(() => undefined);
        } catch (e: any) {
          // 404/410: o aparelho desativou ou desinstalou: some da lista.
          if (e?.statusCode === 404 || e?.statusCode === 410) await this.prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
          else this.log.warn(`Notificação não entregue (${e?.statusCode ?? e?.message ?? e}).`);
        }
      }),
    );
    return ok;
  }
}
