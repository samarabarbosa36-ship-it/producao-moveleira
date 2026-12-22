import { BadRequestException, Injectable } from '@nestjs/common';
import { ROLE_LABELS } from '../common/permissions';
import { PrismaService } from '../common/prisma.service';
import { dayOf } from '../ponto/ponto.service';

const today = () => new Date(`${dayOf(new Date())}T00:00:00Z`);

@Injectable()
export class RatingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** O índice único (pessoa + dia) decide: só quem consegue criar a linha do dia mostra a telinha. */
  async open(userId: string) {
    const r = await this.prisma.systemRating.createMany({ data: [{ userId, day: today() }], skipDuplicates: true });
    return { show: r.count === 1 };
  }

  async mine(userId: string) {
    const r = await this.prisma.systemRating.findUnique({ where: { userId_day: { userId, day: today() } } });
    return { stars: r?.stars ?? null, problem: r?.problem ?? null, idea: r?.idea ?? null, answeredAt: r?.answeredAt ?? null };
  }

  async answer(userId: string, stars: unknown, problem: string | null, idea: string | null) {
    if (!Number.isInteger(stars) || (stars as number) < 1 || (stars as number) > 5) throw new BadRequestException('Escolha de 1 a 5 estrelas.');
    const day = today();
    const data = { stars: stars as number, problem, idea, answeredAt: new Date() };
    await this.prisma.systemRating.upsert({ where: { userId_day: { userId, day } }, create: { userId, day, ...data }, update: data });
    return this.mine(userId);
  }

  async month(monthIn?: string) {
    const month = monthIn || dayOf(new Date()).slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('Mês inválido (AAAA-MM).');
    const [y, m] = month.split('-').map(Number);
    const rows = await this.prisma.systemRating.findMany({
      where: { day: { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) }, answeredAt: { not: null } },
      orderBy: [{ day: 'desc' }, { answeredAt: 'desc' }],
      include: { user: { select: { name: true, role: true } } },
    });
    const stars = rows.map((r) => r.stars ?? 0);
    return {
      month,
      average: rows.length ? stars.reduce((a, b) => a + b, 0) / rows.length : null,
      counts: [5, 4, 3, 2, 1].map((n) => ({ stars: n, count: stars.filter((s) => s === n).length })),
      rows: rows.map((r) => ({
        id: r.id, day: r.day.toISOString().slice(0, 10), answeredAt: r.answeredAt, stars: r.stars, problem: r.problem, idea: r.idea,
        user: { name: r.user.name, role: ROLE_LABELS[r.user.role] },
      })),
    };
  }
}
