import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ShopTool, ShopToolRepair, ShopToolUse } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/decorators';
import { removeStored } from '../common/file-storage';
import { num, str } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { PushService } from '../common/push.service';

export type ToolStatus = 'LIVRE' | 'USANDO' | 'MANUTENCAO' | 'BAIXA';
type Tx = Prisma.TransactionClient;
type Person = { memberId: string | null; personName: string };
type Loaded = ShopTool & { uses: (ShopToolUse & { member: { phone: string | null } | null })[]; repairs: ShopToolRepair[] };

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

function dateOnly(body: any, key: string): Date | null {
  const v = str(body, key);
  if (!v) return null;
  const d = new Date(`${v}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime()) || day(d) !== v) throw new BadRequestException('Data inválida.');
  return d;
}

/** Prazo de devolver: data e hora completas, no futuro. Vazio = sem prazo. */
function due(body: any): Date | null {
  const v = str(body, 'dueAt');
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new BadRequestException('Prazo inválido.');
  if (d.getTime() < Date.now() - 60_000) throw new BadRequestException('O prazo para devolver já passou. Escolha outro.');
  return d;
}

@Injectable()
export class ShopToolsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly push: PushService) {}

  async list() {
    const [tools, people] = await Promise.all([
      this.prisma.shopTool.findMany({
        orderBy: [{ name: 'asc' }, { number: 'asc' }],
        include: {
          uses: { where: { state: { in: ['FILA', 'USANDO'] } }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], include: { member: { select: { phone: true } } } },
          repairs: { where: { doneAt: null } },
        },
      }),
      this.prisma.teamMember.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    ]);
    return { tools: tools.map((t) => this.view(t)), people };
  }

  private view(t: Loaded) {
    const use = t.uses.find((u) => u.state === 'USANDO') ?? null;
    const repair = t.repairs[0] ?? null;
    const status: ToolStatus = t.retiredAt ? 'BAIXA' : repair ? 'MANUTENCAO' : use ? 'USANDO' : 'LIVRE';
    return {
      id: t.id, number: t.number, name: t.name, details: t.details, location: t.location, notes: t.notes, photoAt: t.photoAt, retiredReason: t.retiredReason, status,
      late: !!use?.dueAt && use.dueAt.getTime() < Date.now(),
      use: use && { id: use.id, memberId: use.memberId, personName: use.personName, phone: use.member?.phone ?? null, purpose: use.purpose, takenAt: use.takenAt, dueAt: use.dueAt },
      queue: t.uses.filter((u) => u.state === 'FILA').map((u) => ({ id: u.id, memberId: u.memberId, personName: u.personName, phone: u.member?.phone ?? null, purpose: u.purpose, wantedDate: day(u.wantedDate), createdAt: u.createdAt })),
      repair: repair && { problem: repair.problem, personName: repair.personName, place: repair.place, expectedDate: day(repair.expectedDate), openedAt: repair.openedAt },
    };
  }

  async count() {
    return { late: await this.prisma.shopToolUse.count({ where: { state: 'USANDO', dueAt: { lt: new Date() }, tool: { retiredAt: null } } }) };
  }

  async history(id: string) {
    await this.mustExist(id);
    const [uses, repairs] = await Promise.all([
      this.prisma.shopToolUse.findMany({ where: { toolId: id, state: { in: ['USANDO', 'DEVOLVIDA'] } }, orderBy: { takenAt: 'desc' }, take: 50 }),
      this.prisma.shopToolRepair.findMany({ where: { toolId: id }, orderBy: { openedAt: 'desc' }, take: 50 }),
    ]);
    return {
      uses: uses.map((u) => ({ id: u.id, personName: u.personName, purpose: u.purpose, takenAt: u.takenAt, dueAt: u.dueAt, returnedAt: u.returnedAt, returnNote: u.returnNote })),
      repairs: repairs.map((r) => ({ id: r.id, problem: r.problem, personName: r.personName, place: r.place, openedAt: r.openedAt, doneAt: r.doneAt, doneNote: r.doneNote, cost: r.cost == null ? null : Number(r.cost) })),
    };
  }

  async mustExist(id: string) {
    const t = await this.prisma.shopTool.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Ferramenta não encontrada.');
    return t;
  }

  private async active(id: string) {
    const t = await this.mustExist(id);
    if (t.retiredAt) throw new BadRequestException('Esta ferramenta teve baixa. Reative antes.');
    return t;
  }

  private fields(body: any) {
    return {
      name: str(body, 'name', { required: true, max: 120 })!, details: str(body, 'details', { max: 200 }),
      location: str(body, 'location', { max: 120 }), notes: str(body, 'notes', { max: 1000 }),
    };
  }

  async create(body: any, me: AuthUser) {
    const t = await this.prisma.shopTool.create({ data: this.fields(body) });
    await this.log(me, 'cadastrar', t);
    return { id: t.id, number: t.number };
  }

  async update(id: string, body: any, me: AuthUser) {
    await this.mustExist(id);
    const t = await this.prisma.shopTool.update({ where: { id }, data: this.fields(body) });
    await this.log(me, 'alterar', t);
    return { ok: true };
  }

  async setPhoto(id: string, photoPath: string | null, photoMime: string | null, me: AuthUser) {
    const t = await this.prisma.shopTool.update({ where: { id }, data: { photoPath, photoMime, photoAt: photoPath ? new Date() : null } });
    await this.log(me, photoPath ? 'foto' : 'tirar_foto', t);
  }

  /** Só apaga cadastro feito por engano. Com histórico, o certo é dar baixa. */
  async remove(id: string, me: AuthUser) {
    const t = await this.mustExist(id);
    const [u, r] = await Promise.all([this.prisma.shopToolUse.count({ where: { toolId: id } }), this.prisma.shopToolRepair.count({ where: { toolId: id } })]);
    if (u || r) throw new BadRequestException('Esta ferramenta já tem histórico. Use "Dar baixa".');
    await this.prisma.shopTool.delete({ where: { id } });
    await removeStored(t.photoPath);
    await this.log(me, 'excluir', t);
    return { ok: true };
  }

  private async person(body: any): Promise<Person> {
    const memberId = str(body, 'memberId');
    if (!memberId) return { memberId: null, personName: str(body, 'personName', { required: true, max: 120 })! };
    const m = await this.prisma.teamMember.findUnique({ where: { id: memberId } });
    if (!m || !m.active) throw new BadRequestException('Escolha uma pessoa da equipe.');
    return { memberId: m.id, personName: m.name };
  }

  /** Entrega a ferramenta. Com queueId, quem estava na fila sai dela e passa a usar. */
  async lend(id: string, body: any, me: AuthUser) {
    const t = await this.active(id);
    const dueAt = due(body);
    const queueId = str(body, 'queueId');
    const purpose = str(body, 'purpose', { max: 300 });
    const who = queueId ? null : await this.person(body);
    const use = await this.once('Esta ferramenta já está com alguém. Atualize a tela.', () => this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      if (await tx.shopToolRepair.count({ where: { toolId: id, doneAt: null } })) throw new BadRequestException('A ferramenta está em manutenção.');
      const data = { state: 'USANDO', takenAt: new Date(), dueAt };
      if (queueId) {
        const q = await tx.shopToolUse.findFirst({ where: { id: queueId, toolId: id, state: 'FILA' } });
        if (!q) throw new NotFoundException('Esta pessoa não está mais na lista de espera.');
        return tx.shopToolUse.update({ where: { id: q.id }, data: { ...data, purpose: purpose ?? q.purpose } });
      }
      // Quem pegou direto e também estava na fila não fica esperando à toa.
      if (who!.memberId) await tx.shopToolUse.updateMany({ where: { toolId: id, state: 'FILA', memberId: who!.memberId }, data: { state: 'CANCELADA' } });
      return tx.shopToolUse.create({ data: { ...data, toolId: id, ...who!, purpose, createdById: me.id } });
    }));
    await this.log(me, 'entregar', t, { pessoa: use.personName, prazo: dueAt });
    return { ok: true };
  }

  async changeDue(id: string, body: any, me: AuthUser) {
    const t = await this.active(id);
    const dueAt = due(body);
    const r = await this.prisma.shopToolUse.updateMany({ where: { toolId: id, state: 'USANDO' }, data: { dueAt } });
    if (!r.count) throw new BadRequestException('Ninguém está com esta ferramenta.');
    await this.log(me, 'mudar_prazo', t, { prazo: dueAt });
    return { ok: true };
  }

  /** Devolução. Se voltou com defeito, já abre a manutenção junto. */
  async giveBack(id: string, body: any, me: AuthUser) {
    const t = await this.active(id);
    const note = str(body, 'note', { max: 500 });
    const problem = body?.damaged === true ? str(body, 'problem', { required: true, max: 1000 })! : null;
    const next = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const use = await tx.shopToolUse.findFirst({ where: { toolId: id, state: 'USANDO' } });
      if (!use) throw new BadRequestException('Ninguém está com esta ferramenta. Atualize a tela.');
      await tx.shopToolUse.update({ where: { id: use.id }, data: { state: 'DEVOLVIDA', returnedAt: new Date(), returnNote: note } });
      if (problem) await tx.shopToolRepair.create({ data: { toolId: id, problem, personName: use.personName, openedByName: me.name } });
      return problem ? null : this.next(tx, id);
    });
    await this.log(me, 'devolver', t, { observacao: note, defeito: problem });
    this.tellNext(t, next);
    return { ok: true, next: next && { id: next.id, personName: next.personName } };
  }

  async enqueue(id: string, body: any, me: AuthUser) {
    const t = await this.active(id);
    const who = await this.person(body);
    const wantedDate = dateOnly(body, 'wantedDate');
    const purpose = str(body, 'purpose', { max: 300 });
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      if (await tx.shopToolUse.count({ where: { toolId: id, state: 'FILA', ...(who.memberId ? { memberId: who.memberId } : { memberId: null, personName: who.personName }), wantedDate } })) {
        throw new BadRequestException(`${who.personName} já está na lista de espera desta ferramenta.`);
      }
      const last = await tx.shopToolUse.aggregate({ where: { toolId: id, state: 'FILA' }, _max: { position: true } });
      await tx.shopToolUse.create({ data: { toolId: id, ...who, state: 'FILA', wantedDate, purpose, position: (last._max.position ?? 0) + 1, createdById: me.id } });
    });
    await this.log(me, 'reservar', t, { pessoa: who.personName, dia: day(wantedDate) });
    return { ok: true };
  }

  async moveUp(id: string, useId: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const q = await tx.shopToolUse.findMany({ where: { toolId: id, state: 'FILA' }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
      const i = q.findIndex((x) => x.id === useId);
      if (i < 0) throw new NotFoundException('Esta pessoa não está mais na lista de espera.');
      if (i > 0) [q[i - 1], q[i]] = [q[i], q[i - 1]];
      for (const [k, x] of q.entries()) await tx.shopToolUse.update({ where: { id: x.id }, data: { position: k + 1 } });
    });
    return { ok: true };
  }

  async dequeue(id: string, useId: string, me: AuthUser) {
    const t = await this.mustExist(id);
    const r = await this.prisma.shopToolUse.updateMany({ where: { id: useId, toolId: id, state: 'FILA' }, data: { state: 'CANCELADA' } });
    if (!r.count) throw new NotFoundException('Esta pessoa não está mais na lista de espera.');
    await this.log(me, 'tirar_da_fila', t);
    return { ok: true };
  }

  /** Manda para manutenção. Se estava com alguém, conta como devolvida. */
  async openRepair(id: string, body: any, me: AuthUser) {
    const t = await this.active(id);
    const problem = str(body, 'problem', { required: true, max: 1000 })!;
    const place = str(body, 'place', { max: 200 });
    const expectedDate = dateOnly(body, 'expectedDate');
    await this.once('Esta ferramenta já está em manutenção.', () => this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const use = await tx.shopToolUse.findFirst({ where: { toolId: id, state: 'USANDO' } });
      if (use) await tx.shopToolUse.update({ where: { id: use.id }, data: { state: 'DEVOLVIDA', returnedAt: new Date(), returnNote: 'Foi para manutenção' } });
      await tx.shopToolRepair.create({ data: { toolId: id, problem, place, expectedDate, personName: use?.personName ?? null, openedByName: me.name } });
    }));
    await this.log(me, 'manutencao', t, { defeito: problem });
    return { ok: true };
  }

  async editRepair(id: string, body: any, me: AuthUser) {
    const t = await this.active(id);
    const data = { problem: str(body, 'problem', { required: true, max: 1000 })!, place: str(body, 'place', { max: 200 }), expectedDate: dateOnly(body, 'expectedDate') };
    const r = await this.prisma.shopToolRepair.updateMany({ where: { toolId: id, doneAt: null }, data });
    if (!r.count) throw new BadRequestException('Esta ferramenta não está em manutenção.');
    await this.log(me, 'alterar_manutencao', t, data);
    return { ok: true };
  }

  async finishRepair(id: string, body: any, me: AuthUser) {
    const t = await this.active(id);
    const cost = num(body, 'cost', { min: 0 });
    const doneNote = str(body, 'note', { max: 500 });
    const r = await this.prisma.shopToolRepair.updateMany({ where: { toolId: id, doneAt: null }, data: { doneAt: new Date(), doneNote, cost } });
    if (!r.count) throw new BadRequestException('Esta ferramenta não está em manutenção.');
    const next = await this.next(this.prisma, id);
    await this.log(me, 'manutencao_pronta', t, { custo: cost });
    this.tellNext(t, next);
    return { ok: true, next: next && { id: next.id, personName: next.personName } };
  }

  async retire(id: string, body: any, me: AuthUser) {
    const t = await this.active(id);
    const retiredReason = str(body, 'reason', { required: true, max: 300 })!;
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      await tx.shopToolUse.updateMany({ where: { toolId: id, state: 'USANDO' }, data: { state: 'DEVOLVIDA', returnedAt: now, returnNote: `Baixa: ${retiredReason}` } });
      await tx.shopToolUse.updateMany({ where: { toolId: id, state: 'FILA' }, data: { state: 'CANCELADA' } });
      await tx.shopToolRepair.updateMany({ where: { toolId: id, doneAt: null }, data: { doneAt: now, doneNote: `Baixa: ${retiredReason}` } });
      await tx.shopTool.update({ where: { id }, data: { retiredAt: now, retiredReason } });
    });
    await this.log(me, 'baixa', t, { motivo: retiredReason });
    return { ok: true };
  }

  async restore(id: string, me: AuthUser) {
    const t = await this.mustExist(id);
    await this.prisma.shopTool.update({ where: { id }, data: { retiredAt: null, retiredReason: null } });
    await this.log(me, 'reativar', t);
    return { ok: true };
  }

  // ---------- auxiliares ----------

  /** Duas pessoas mexendo na mesma ferramenta ao mesmo tempo: a segunda espera a primeira. */
  private async lock(tx: Tx, id: string) {
    const [t] = await tx.$queryRaw<{ retiredAt: Date | null }[]>`SELECT "retiredAt" FROM "ShopTool" WHERE "id" = ${id} FOR UPDATE`;
    if (!t || t.retiredAt) throw new BadRequestException('Esta ferramenta não está mais na lista. Atualize a tela.');
  }

  private async once<T>(message: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException(message);
      throw e;
    }
  }

  /** Primeiro da fila que já pode pegar (reserva para um dia futuro espera o dia, no horário da fábrica). */
  private next(db: Tx | PrismaService, toolId: string) {
    const today = new Date(`${new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })}T00:00:00Z`);
    return db.shopToolUse.findFirst({ where: { toolId, state: 'FILA', OR: [{ wantedDate: null }, { wantedDate: { lte: today } }] }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  }

  private tellNext(t: ShopTool, next: ShopToolUse | null) {
    if (next?.memberId) void this.push.toMembers([next.memberId], { title: '🧰 Chegou a sua vez', body: `${t.name} está livre. Pegue no almoxarifado.`, url: '/ferramentas', tag: `ferramenta-${t.id}` });
  }

  private log(me: AuthUser, action: string, t: ShopTool, details: Record<string, unknown> = {}) {
    return this.audit.log({ userId: me.id, action, entity: 'ferramenta', entityId: t.id, details: { numero: t.number, nome: t.name, ...details } as any });
  }
}
