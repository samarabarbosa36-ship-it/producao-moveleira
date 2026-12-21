import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';

const KEY = 'board.approvePassword';
const MAX_TRIES = 5;
const LOCK_MS = 15 * 60 * 1000;

type Stored = { hash: string; updatedAt: string; updatedBy: string | null };
type MoveRule = { id: string; columnId: string; sourceCardId: string | null; stageApprovedColumnId: string | null; column: { name: string; approval: boolean } };

/**
 * Botão verde APROVAR do cartão. Com a senha do quadro (só o administrador cria e troca) o cartão fica liberado
 * para andar para frente (para a direita). Enquanto a senha existe, ninguém volta o cartão para uma etapa anterior,
 * nem o administrador (para corrigir engano, ele desliga a senha, move e cria de novo). Sem senha, funciona como antes.
 */
@Injectable()
export class BoardStageApprovalService {
  private tries = new Map<string, { n: number; until: number }>();

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private async stored(): Promise<Stored | null> {
    const s = await this.prisma.appSetting.findUnique({ where: { key: KEY } });
    const v = s?.value as Stored | null;
    return v?.hash ? v : null;
  }

  /** A regra (aprovar para avançar, não voltar) vale enquanto houver senha criada. */
  async active() {
    return !!(await this.stored());
  }

  async info() {
    const v = await this.stored();
    return { active: !!v, updatedAt: v?.updatedAt ?? null, updatedBy: v?.updatedBy ?? null };
  }

  async setPassword(password: unknown, userId: string) {
    const p = typeof password === 'string' ? password.trim() : '';
    if (p.length < 4) throw new BadRequestException('A senha precisa ter pelo menos 4 caracteres.');
    if (p.length > 100) throw new BadRequestException('Senha muito longa.');
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    const value: Stored = { hash: await bcrypt.hash(p, 10), updatedAt: new Date().toISOString(), updatedBy: u?.name ?? null };
    await this.prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
    await this.audit.log({ userId, action: 'senha-aprovar-cartao', entity: 'board', entityId: 'senha-aprovacao', details: {} });
    return this.info();
  }

  async removePassword(userId: string) {
    await this.prisma.appSetting.deleteMany({ where: { key: KEY } });
    await this.audit.log({ userId, action: 'senha-aprovar-cartao-removida', entity: 'board', entityId: 'senha-aprovacao', details: {} });
    return this.info();
  }

  /** Confere a senha e libera o cartão na coluna em que ele está. */
  async approve(cardId: string, password: unknown, userId: string) {
    const v = await this.stored();
    if (!v) throw new BadRequestException('O administrador ainda não criou a senha de aprovação (Quadro › Colunas e equipe).');
    const card = await this.prisma.boardCard.findUnique({ where: { id: cardId }, include: { column: { select: { name: true, approval: true } } } });
    if (!card) throw new NotFoundException('Cartão não encontrado.');
    if (card.sourceCardId) throw new BadRequestException('Cartão de fila separada não precisa de aprovação.');
    if (card.cancelledAt) throw new BadRequestException('Projeto cancelado.');
    if (!card.column.approval) throw new BadRequestException(`"${card.column.name}" não precisa de aprovação: o cartão pode ir direto para a direita.`);
    if (card.stageApprovedColumnId === card.columnId) throw new BadRequestException('Este cartão já está aprovado nesta etapa.');

    const t = this.tries.get(userId);
    if (t && t.n >= MAX_TRIES && t.until > Date.now()) {
      const min = Math.ceil((t.until - Date.now()) / 60000);
      throw new HttpException(`Senha errada ${MAX_TRIES} vezes. Tente de novo em ${min} min.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const ok = typeof password === 'string' && password.length > 0 && (await bcrypt.compare(password.trim(), v.hash));
    if (!ok) {
      const cur = t && t.until > Date.now() ? t : { n: 0, until: 0 };
      this.tries.set(userId, { n: cur.n + 1, until: Date.now() + LOCK_MS });
      throw new ForbiddenException('Senha errada.');
    }
    this.tries.delete(userId);

    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    const name = u?.name ?? 'Alguém';
    await this.prisma.boardCard.update({
      where: { id: cardId },
      data: { stageApprovedColumnId: card.columnId, stageApprovedAt: new Date(), stageApprovedBy: name },
    });
    await this.prisma.boardComment.create({ data: { cardId, userId, type: 'movido', text: `✅ Aprovado por ${name} na etapa "${card.column.name}".` } });
    await this.audit.log({ userId, action: 'aprovar-cartao', entity: 'board-card', entityId: cardId, details: { etapa: card.column.name } });
    return { ok: true };
  }

  /**
   * Regra de movimento entre colunas. Chamada só quando o cartão muda de coluna, por uma pessoa.
   * Para frente: livre, menos nas colunas marcadas "precisa de aprovação" (aí só aprovado). Para trás: ninguém.
   */
  async checkMove(card: MoveRule, toColumnId: string) {
    if (card.sourceCardId || !(await this.active())) return;
    const cols = await this.prisma.boardColumn.findMany({ where: { archived: false, queue: false }, orderBy: { position: 'asc' }, select: { id: true } });
    const from = cols.findIndex((c) => c.id === card.columnId);
    const to = cols.findIndex((c) => c.id === toColumnId);
    if (from < 0 || to < 0) return;
    if (to < from) throw new BadRequestException('O cartão só anda para frente (para a direita): não pode voltar para uma etapa anterior.');
    if (card.column.approval && card.stageApprovedColumnId !== card.columnId) {
      throw new BadRequestException(`Para sair de "${card.column.name}" o cartão precisa ser aprovado: abra o cartão e clique no botão verde APROVAR.`);
    }
  }
}
