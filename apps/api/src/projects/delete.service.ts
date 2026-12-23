import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { StockService } from '../stock/stock.service';
import { ApprovalItem } from '../approvals/approvals.service';
import { PENDING_LABEL } from './cancel.service';

const takenOf = (a: { items: Prisma.JsonValue }) => ((a.items as unknown as ApprovalItem[]) ?? []).filter((i) => i.taken > 0);

/**
 * Exclui um projeto de vez (Michael 23/12: "apagar os projetos importados, com a mesma confirmação dos lotes").
 * Apaga as buscas do Dinabox, as aprovações e os volumes; o que a aprovação baixou volta ao estoque (se pedido).
 * Projeto com lote (mesmo cancelado) não sai: os lotes são excluídos antes, cada um com a sua confirmação.
 * Cartão do quadro, agenda, assistência e orçamentos continuam, só perdem a ligação. Buscar o código de novo recria o projeto.
 */
@Injectable()
export class ProjectDeleteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly stock: StockService,
  ) {}

  private lots(tx: Prisma.TransactionClient, id: string) {
    return tx.lot.findMany({
      where: { OR: [{ projectId: id }, { projects: { some: { projectId: id } } }] },
      select: { id: true, code: true, status: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  private cards(tx: Prisma.TransactionClient, code: string) {
    return tx.boardCard.findMany({ where: { dinaboxCode: code, sourceCardId: null }, select: { id: true, number: true, title: true, labels: true } });
  }

  /** O que vai acontecer, para a tela mostrar antes de confirmar. */
  async preview(id: string) {
    const p = await this.prisma.project.findUnique({ where: { id }, select: { id: true, code: true, name: true, client: true } });
    if (!p) throw new NotFoundException('Projeto não encontrado.');
    const [lots, approved, volumes, shipped, cards] = await Promise.all([
      this.lots(this.prisma, id),
      this.prisma.projectApproval.findMany({ where: { projectId: id, status: 'APROVADO' }, select: { items: true } }),
      this.prisma.packVolume.count({ where: { projectId: id } }),
      this.prisma.packVolume.count({ where: { projectId: id, status: 'EXPEDIDO' } }),
      this.cards(this.prisma, p.code),
    ]);
    return {
      project: p, lots, approved: approved.length > 0, itemsTaken: approved.reduce((n, a) => n + takenOf(a).length, 0), volumes, shipped,
      cards: cards.map((c) => ({ id: c.id, number: c.number, title: c.title })),
    };
  }

  async remove(id: string, b: { confirm?: string | null; reason?: string | null; returnStock: boolean }, userId: string) {
    const reason = b.reason?.trim();
    if (!reason || reason.length < 3) throw new BadRequestException('Escreva o motivo da exclusão.');
    return this.prisma.$transaction(
      async (tx) => {
        // Trava o projeto e as aprovações: ninguém cria lote nem aprova enquanto apaga.
        await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "ProjectApproval" WHERE "projectId" = ${id} FOR UPDATE`;
        const p = await tx.project.findUnique({ where: { id }, select: { code: true, name: true, client: true } });
        if (!p) throw new NotFoundException('Projeto não encontrado.');
        if (b.confirm?.trim() !== p.code) throw new BadRequestException(`Para confirmar, digite o código do projeto (${p.code}).`);
        const lots = await this.lots(tx, id);
        if (lots.length) throw new BadRequestException(`Este projeto tem lote(s): ${lots.map((l) => l.code).join(', ')}. Exclua esses lotes primeiro.`);

        let returned = 0;
        if (b.returnStock) {
          for (const a of await tx.projectApproval.findMany({ where: { projectId: id, status: 'APROVADO' }, select: { items: true } })) {
            for (const it of takenOf(a)) {
              // Produto que saiu do cadastro não tem mais saldo para receber a devolução.
              if (!(await tx.product.findUnique({ where: { id: it.productId }, select: { id: true } }))) continue;
              await this.stock.apply(tx, { productId: it.productId, type: 'ENTRADA', quantity: it.taken, document: `Projeto ${p.code}`, note: `Projeto excluído: ${reason}` }, userId);
              returned++;
            }
          }
        }
        const volumes = (await tx.packVolume.deleteMany({ where: { projectId: id } })).count; // itens vão junto (cascade)
        const approvals = (await tx.projectApproval.deleteMany({ where: { projectId: id } })).count;
        const imports = (await tx.dinaboxImport.deleteMany({ where: { projectId: id } })).count;

        const cards = await this.cards(tx, p.code);
        // Pedido de cancelamento em aberto perde o sentido.
        const pending = await tx.projectCancelRequest.updateMany({
          where: { projectId: id, status: 'PENDENTE' },
          data: { status: 'RETIRADO', decidedById: userId, decidedAt: new Date(), decisionNote: `Projeto excluído: ${reason}` },
        });
        for (const c of cards) {
          if (pending.count && c.labels.includes(PENDING_LABEL)) {
            await tx.boardCard.update({ where: { id: c.id }, data: { labels: c.labels.filter((l) => l !== PENDING_LABEL) } });
          }
          await tx.boardComment.create({ data: { cardId: c.id, userId, type: 'producao', text: `Projeto ${p.code} EXCLUÍDO da produção. Motivo: ${reason}` } });
        }
        await tx.project.delete({ where: { id } }); // agenda, assistência e cancelamentos se soltam sozinhos
        const r = { code: p.code, imports, approvals, volumes, itemsReturned: returned };
        await this.audit.log({ userId, action: 'excluir_projeto', entity: 'project', entityId: id, details: { ...r, name: p.name, client: p.client, motivo: reason, voltouEstoque: b.returnStock } }, tx);
        return { ok: true, ...r };
      },
      { timeout: 60_000 },
    );
  }
}
