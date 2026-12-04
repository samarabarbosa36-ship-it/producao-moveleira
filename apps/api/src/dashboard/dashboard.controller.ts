import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { RequirePermissions } from '../common/decorators';

/** Indicadores básicos da Fase 1 (o dashboard completo é a Fase 6). */
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermissions('lots.view')
  async summary() {
    const [projects, byStatus, pieces, pendingImports, unlinkedPieces, replacementLots, openDamages] = await Promise.all([
      this.prisma.project.count(),
      this.prisma.lot.groupBy({ by: ['status'], _count: true }),
      this.prisma.piece.count({ where: { lot: { status: { not: 'CANCELADO' } } } }),
      this.prisma.import.count({ where: { status: 'PREVIEW' } }),
      this.prisma.piece.count({ where: { materialId: null, lot: { status: { not: 'CANCELADO' } } } }),
      // Lotes de avaria (reposição) ainda em andamento.
      this.prisma.lot.count({ where: { sourceLotId: { not: null }, status: { notIn: ['FINALIZADO', 'CANCELADO'] } } }),
      this.prisma.damage.count({ where: { status: 'ABERTA' } }),
    ]);
    return {
      projects,
      lotsByStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
      pieces,
      pendingImports,
      unlinkedPieces,
      replacementLots,
      openDamages,
    };
  }
}
