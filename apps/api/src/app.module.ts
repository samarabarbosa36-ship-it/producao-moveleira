import { MaterialInfoService } from './materials/material-info.service';
import { BackupController } from './common/backup-status';
import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { UploadCleanupInterceptor } from './common/upload-cleanup.interceptor';
import { DocumentsController } from './documents/documents.controller';
import { MeasureController } from './measure/measure.controller';
import { JwtModule } from '@nestjs/jwt';
import { PrismaService } from './common/prisma.service';
import { AuditService } from './common/audit.service';
import { AuthGuard } from './auth/auth.guard';
import { AuthController } from './auth/auth.controller';
import { UploadsController } from './uploads/uploads.controller';
import { PushController } from './common/push.controller';
import { PushService } from './common/push.service';
import { UsersController } from './users/users.controller';
import { MaterialsController } from './materials/materials.controller';
import { ProjectsController } from './projects/projects.controller';
import { LotsController } from './lots/lots.controller';
import { ImportsController, ImportTemplatesController } from './imports/imports.controller';
import { ImportsService } from './imports/imports.service';
import { DashboardController } from './dashboard/dashboard.controller';
import { TvController } from './tv/tv.controller';
import { TvService } from './tv/tv.service';
import { CutPlansController } from './cutting/cut-plans.controller';
import { CutPlansService } from './cutting/cut-plans.service';
import { OffcutsController } from './offcuts/offcuts.controller';
import { OffcutsService } from './offcuts/offcuts.service';
import { LabelsController } from './labels/labels.controller';
import { LabelsService } from './labels/labels.service';
import { MachinesController } from './machines/machines.controller';
import { CamController } from './cutting/cam.controller';
import { AspireController } from './cutting/aspire.controller';
import { DamagesController } from './damages/damages.controller';
import { TicketsController } from './tickets/tickets.controller';
import { OtherSideController } from './other-side/other-side.controller';
import { CatalogController } from './catalog/catalog.controller';
import { CatalogService } from './catalog/catalog.service';
import { DinaboxController } from './dinabox/dinabox.controller';
import { DinaboxService } from './dinabox/dinabox.service';
import { Design3DController } from './design3d/design3d.controller';
import { Design3DService } from './design3d/design3d.service';
import { StockController } from './stock/stock.controller';
import { StockService } from './stock/stock.service';
import { ApprovalsController } from './approvals/approvals.controller';
import { ApprovalsService } from './approvals/approvals.service';
import { ScansController } from './production/scans.controller';
import { ScansService } from './production/scans.service';
import { PackingController } from './packing/packing.controller';
import { PackingService } from './packing/packing.service';
import { ProgressService } from './projects/progress.service';
import { BoardController } from './board/board.controller';
import { DailyController } from './daily/daily.controller';
import { DailyService } from './daily/daily.service';
import { SearchController } from './search/search.controller';
import { OverviewController } from './gestao/overview.controller';
import { OverviewService } from './gestao/overview.service';
import { ReportsController } from './gestao/reports.controller';
import { ReportsService } from './gestao/reports.service';
import { PurchasesController } from './purchases/purchases.controller';
import { PurchasesService } from './purchases/purchases.service';
import { PayablesController } from './payables/payables.controller';
import { ChatController } from './crm/chat.controller';
import { ChatService } from './crm/chat.service';
import { ProductivityController } from './production/productivity.controller';
import { ProductivityService } from './production/productivity.service';
import { CaixaController } from './caixa/caixa.controller';
import { CaixaService } from './caixa/caixa.service';
import { ResultsController } from './results/results.controller';
import { ResultsService } from './results/results.service';
import { PontoController } from './ponto/ponto.controller';
import { PontoService } from './ponto/ponto.service';
import { ShopToolsController } from './shop-tools/shop-tools.controller';
import { ShopToolsService } from './shop-tools/shop-tools.service';
import { PickingController } from './picking/picking.controller';
import { PickingService } from './picking/picking.service';
import { RatingsController } from './ratings/ratings.controller';
import { RatingsService } from './ratings/ratings.service';
import { PortalController } from './portal/portal.controller';
import { PortalService } from './portal/portal.service';
import { PayablesService } from './payables/payables.service';
import { QuotesController } from './quotes/quotes.controller';
import { QuotesService } from './quotes/quotes.service';
import { QuoteImagesService } from './quotes/quote-images.service';
import { BoardService } from './board/board.service';
import { BoardFinanceService } from './board/finance.service';
import { BoardTimelineService } from './board/timeline.service';
import { BoardStageApprovalService } from './board/stage-approval.service';
import { ManualLotService } from './lots/manual-lot.service';
import { ManualLotController } from './lots/manual-lot.controller';
import { BoardArchiveService } from './board/archive.service';
import { BoardEventsService } from './board/board-events.service';
import { TrelloFilesService } from './board/trello-files.service';
import { TrelloSyncService } from './board/trello-sync.service';
import { CrmService } from './crm/crm.service';
import { CompaniesController, CompaniesService } from './companies/companies';
import { CrmController } from './crm/crm.controller';
import { AgendaService } from './agenda/agenda.service';
import { AgendaController } from './agenda/agenda.controller';
import { ProjectCancelService } from './projects/cancel.service';
import { BoardCardDeleteService } from './board/card-delete.service';
import { BoardLabelService } from './board/label.service';
import { BoardCardMatchService } from './board/card-match.service';
import { ProjectDeleteService } from './projects/delete.service';
import { ProjectCancelController } from './projects/cancel.controller';
import { ServiceCaseService } from './service/service.service';
import { ServiceCaseController } from './service/service.controller';

const secret = process.env.JWT_SECRET;
if (!secret) throw new Error('Defina a variável JWT_SECRET.');

@Module({
  imports: [JwtModule.register({ global: true, secret, signOptions: { expiresIn: '12h' } })],
  controllers: [BackupController,
    DocumentsController,
    MeasureController,
    AuthController, UploadsController, PushController, UsersController, MaterialsController, ProjectsController, LotsController,
    ImportsController, ImportTemplatesController, DashboardController, TvController, CutPlansController,
    OffcutsController, LabelsController, MachinesController, CamController, AspireController, DamagesController, TicketsController, OtherSideController,
    DailyController, SearchController, CatalogController, DinaboxController, Design3DController, StockController, ApprovalsController, ScansController, PackingController, BoardController, CrmController, CompaniesController, AgendaController, ProjectCancelController, ServiceCaseController, ManualLotController, OverviewController, ReportsController, PurchasesController, PayablesController, ResultsController, PortalController, CaixaController, ProductivityController, ChatController, QuotesController, PontoController, RatingsController, ShopToolsController, PickingController,
  ],
  providers: [PrismaService, AuditService, PushService, DailyService, MaterialInfoService, ImportsService, CutPlansService, OffcutsService, LabelsService, CatalogService, DinaboxService, Design3DService, StockService, ApprovalsService, ScansService, PackingService, ProgressService, BoardService, BoardFinanceService, BoardTimelineService, BoardStageApprovalService, BoardCardDeleteService, BoardCardMatchService, BoardLabelService, ManualLotService, BoardArchiveService, BoardEventsService, TrelloFilesService, TrelloSyncService, CrmService, CompaniesService, AgendaService, ProjectCancelService, ProjectDeleteService, ServiceCaseService, OverviewService, ReportsService, PurchasesService, PayablesService, ResultsService, PortalService, CaixaService, ProductivityService, ChatService, QuotesService, QuoteImagesService, TvService, PontoService, RatingsService, ShopToolsService, PickingService, { provide: APP_GUARD, useClass: AuthGuard }, { provide: APP_INTERCEPTOR, useClass: UploadCleanupInterceptor }],
})
export class AppModule {}
