import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { PENDING_LABEL } from '../projects/cancel.service';

const key = (s: string) => s.trim().toLocaleLowerCase('pt-BR');

/**
 * Etiquetas do quadro. O cartão guarda o nome; aqui fica a lista oficial com a cor.
 * Etiqueta que veio do Trello e ainda não tem cor também aparece na lista (sem cadastro, uses > 0).
 */
@Injectable()
export class BoardLabelService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async list() {
    const [defs, used] = await Promise.all([
      this.prisma.boardLabel.findMany(),
      this.prisma.$queryRaw<{ name: string; uses: number }[]>`
        SELECT l AS name, COUNT(*)::int AS uses FROM "BoardCard", UNNEST(labels) AS l GROUP BY l`,
    ]);
    const all = new Map<string, { name: string; color: string | null; uses: number }>();
    for (const u of used) if (u.name !== PENDING_LABEL) all.set(u.name, { name: u.name, color: null, uses: u.uses });
    for (const d of defs) all.set(d.name, { name: d.name, color: d.color, uses: all.get(d.name)?.uses ?? 0 });
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  async create(body: any, userId: string) {
    const name = this.name(body?.name);
    const color = this.color(body?.color);
    await this.assertFree(name);
    await this.prisma.boardLabel.create({ data: { name, color } });
    await this.audit.log({ userId, action: 'criar-etiqueta', entity: 'board-label', details: { nome: name, cor: color } });
    return { name, color, uses: 0 };
  }

  /** Troca nome e/ou cor; o nome novo vale em todos os cartões que já têm a etiqueta. */
  async update(body: any, userId: string) {
    const old = await this.mustExist(body?.name);
    const name = this.name(body?.newName ?? old.name);
    const color = this.color(body?.color);
    if (name !== old.name) await this.assertFree(name, old.name);
    await this.prisma.$transaction(async (tx) => {
      await tx.boardLabel.upsert({ where: { name: old.name }, create: { name, color }, update: { name, color } });
      if (name !== old.name) await tx.$executeRaw`UPDATE "BoardCard" SET labels = array_replace(labels, ${old.name}, ${name}) WHERE ${old.name} = ANY(labels)`;
    });
    await this.audit.log({ userId, action: 'alterar-etiqueta', entity: 'board-label', details: { de: old.name, para: name, cor: color } });
    return { name, color, uses: old.uses };
  }

  /** Apaga a etiqueta e tira de todos os cartões. */
  async remove(rawName: unknown, userId: string) {
    const old = await this.mustExist(rawName);
    await this.prisma.$transaction([
      this.prisma.boardLabel.deleteMany({ where: { name: old.name } }),
      this.prisma.$executeRaw`UPDATE "BoardCard" SET labels = array_remove(labels, ${old.name}) WHERE ${old.name} = ANY(labels)`,
    ]);
    await this.audit.log({ userId, action: 'apagar-etiqueta', entity: 'board-label', details: { nome: old.name, cartoes: old.uses } });
    return { ok: true, cards: old.uses };
  }

  /** Etiquetas digitadas num cartão: só as que existem (criar é com o administrador). Volta com o nome oficial. */
  async known(names: string[]) {
    if (!names.length) return [];
    const all = new Map((await this.list()).map((l) => [key(l.name), l.name]));
    all.set(key(PENDING_LABEL), PENDING_LABEL);
    return [...new Set(names.map((n) => {
      const hit = all.get(key(n));
      if (!hit) throw new BadRequestException(`A etiqueta "${n}" não existe. Peça a um administrador para criar.`);
      return hit;
    }))];
  }

  private async mustExist(raw: unknown) {
    const hit = (await this.list()).find((l) => l.name === raw);
    if (!hit) throw new NotFoundException('Etiqueta não encontrada.');
    return hit;
  }

  private async assertFree(name: string, except?: string) {
    if (key(name) === key(PENDING_LABEL)) throw new BadRequestException('Este nome é usado pelo sistema. Escolha outro.');
    const hit = (await this.list()).find((l) => l.name !== except && key(l.name) === key(name));
    if (hit) throw new ConflictException(`Já existe a etiqueta "${hit.name}".`);
  }

  private name(v: unknown) {
    const n = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
    if (!n) throw new BadRequestException('Dê um nome para a etiqueta.');
    if (n.length > 40) throw new BadRequestException('Nome muito longo: use até 40 letras.');
    return n;
  }

  private color(v: unknown) {
    if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) throw new BadRequestException('Escolha a cor da etiqueta.');
    return v.toLowerCase();
  }
}
