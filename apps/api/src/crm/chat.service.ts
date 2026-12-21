import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';

const QUICK_KEY = 'crm.quickReplies';
const DEFAULT_QUICK = [
  { t: 'Boas-vindas', b: 'Olá, {NOME}! Tudo bem? Aqui é {EU}, da {EMPRESA}. Fico à disposição para o seu projeto.' },
  { t: 'Agendar medição', b: 'Olá, {NOME}! Podemos agendar a medição? Qual o melhor dia e horário para você?' },
  { t: 'Orçamento enviado', b: '{NOME}, acabei de enviar o seu orçamento. Qualquer dúvida é só me chamar por aqui.' },
  { t: 'Retorno', b: 'Oi, {NOME}! Passando para saber se conseguiu ver a proposta. Posso ajudar em algo?' },
];

/**
 * Conversa com o cliente no CRM, estilo WhatsApp, sem serviço pago: a mensagem escrita aqui abre no WhatsApp para enviar
 * (wa.me) e fica guardada; a resposta do cliente é colada por quem atendeu. Tudo por empresa do CRM.
 */
@Injectable()
export class ChatService {
  constructor(private readonly prisma: PrismaService) {}

  private async client(co: string, id: string) {
    const c = await this.prisma.client.findFirst({ where: { id, companyId: co }, select: { id: true, name: true, phone: true, number: true, seller: { select: { name: true } } } });
    if (!c) throw new NotFoundException('Cliente não encontrado.');
    return c;
  }

  /** Lista de conversas: clientes com mensagem, a mais recente primeiro. */
  async list(co: string, q?: string) {
    const b = q?.trim();
    const last = await this.prisma.clientMessage.groupBy({
      by: ['clientId'], where: { client: { companyId: co, ...(b ? { OR: [{ name: { contains: b, mode: 'insensitive' } }, { phone: { contains: b.replace(/\D/g, '') || b } }] } : {}) } },
      _max: { at: true }, _count: true, orderBy: { _max: { at: 'desc' } }, take: 200,
    });
    const ids = last.map((l) => l.clientId);
    const [clients, msgs] = await Promise.all([
      this.prisma.client.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, phone: true, number: true } }),
      Promise.all(ids.map((id) => this.prisma.clientMessage.findFirst({ where: { clientId: id }, orderBy: { at: 'desc' }, select: { text: true, direction: true, at: true } }))),
    ]);
    return last.map((l, i) => {
      const c = clients.find((x) => x.id === l.clientId)!;
      const m = msgs[i];
      return { client: c, count: l._count, last: m ? { text: m.text.slice(0, 120), direction: m.direction, at: m.at } : null };
    });
  }

  async messages(co: string, clientId: string) {
    const c = await this.client(co, clientId);
    const rows = await this.prisma.clientMessage.findMany({ where: { clientId }, orderBy: { at: 'asc' }, take: 1000 });
    return { client: c, messages: rows };
  }

  async add(co: string, clientId: string, b: { direction: string; text: string; via: string; at: string | null }, user: { id: string; name: string }) {
    await this.client(co, clientId);
    if (!['OUT', 'IN'].includes(b.direction)) throw new BadRequestException('Direção inválida.');
    const text = b.text.trim();
    if (!text) throw new BadRequestException('Escreva a mensagem.');
    let at = new Date();
    if (b.at) {
      at = new Date(b.at);
      if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 60000) throw new BadRequestException('Data e hora inválidas.');
    }
    const m = await this.prisma.clientMessage.create({
      data: { clientId, direction: b.direction, text: text.slice(0, 4000), via: b.direction === 'OUT' && b.via === 'WHATSAPP_LINK' ? 'WHATSAPP_LINK' : 'MANUAL', userId: user.id, authorName: user.name, at },
    });
    // O histórico do cliente (CRM) ganha uma linha por mensagem enviada, para "último contato" e para quem olha o cliente.
    if (b.direction === 'OUT') await this.prisma.clientInteraction.create({ data: { clientId, type: 'WHATSAPP', text: `Mensagem: ${text.slice(0, 300)}`, userId: user.id, at } });
    return m;
  }

  async remove(co: string, clientId: string, id: string, userId: string, canAll: boolean) {
    await this.client(co, clientId);
    const m = await this.prisma.clientMessage.findFirst({ where: { id, clientId } });
    if (!m) throw new NotFoundException('Mensagem não encontrada.');
    if (!canAll && m.userId !== userId) throw new BadRequestException('Só quem registrou pode apagar.');
    await this.prisma.clientMessage.delete({ where: { id } });
    return { ok: true };
  }

  async quick() {
    const r = await this.prisma.appSetting.findUnique({ where: { key: QUICK_KEY } });
    return (r?.value as { t: string; b: string }[] | null) ?? DEFAULT_QUICK;
  }

  async saveQuick(list: unknown) {
    if (!Array.isArray(list) || list.length > 40) throw new BadRequestException('Lista inválida.');
    const clean = list.map((x) => ({ t: String((x as { t?: unknown })?.t ?? '').trim().slice(0, 40), b: String((x as { b?: unknown })?.b ?? '').trim().slice(0, 1000) })).filter((x) => x.t && x.b);
    await this.prisma.appSetting.upsert({ where: { key: QUICK_KEY }, create: { key: QUICK_KEY, value: clean as Prisma.InputJsonValue }, update: { value: clean as Prisma.InputJsonValue } });
    return clean;
  }
}
