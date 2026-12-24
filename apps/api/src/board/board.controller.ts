import {
  BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req, Res, UploadedFile, UploadedFiles, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { bool, str } from '../common/http';
import { diskUpload, sendStored } from '../common/file-storage';
import { assertNewCard, BoardService } from './board.service';
import { BoardFinanceService } from './finance.service';
import { BoardArchiveService } from './archive.service';
import { TrelloFilesService } from './trello-files.service';
import { TrelloSyncService } from './trello-sync.service';
import { BoardStageApprovalService } from './stage-approval.service';
import { BoardCardDeleteService } from './card-delete.service';
import { BoardLabelService } from './label.service';
import { BoardCardMatchService } from './card-match.service';

const values = (me: AuthUser) => (me.permissions as string[]).includes('board.values');
const fileName = (f: Express.Multer.File) => (Buffer.from(f.originalname, 'latin1').toString('utf8') || 'arquivo').replace(/[\r\n"\\/]/g, '_').slice(0, 200);

@Controller('board')
export class BoardController {
  constructor(
    private readonly svc: BoardService,
    private readonly trello: TrelloFilesService,
    private readonly sync: TrelloSyncService,
    private readonly finance: BoardFinanceService,
    private readonly archive: BoardArchiveService,
    private readonly stageApproval: BoardStageApprovalService,
    private readonly cardDelete: BoardCardDeleteService,
    private readonly match: BoardCardMatchService,
    private readonly labels: BoardLabelService,
  ) {}

  @Get()
  @RequirePermissions('board.view')
  board(@CurrentUser() me: AuthUser, @Query('arquivados') arq?: string) {
    return this.svc.board(values(me), { archived: arq === '1', userId: me.id });
  }

  /** Prazos das etapas: dias antes da entrega em que o projeto precisa sair de cada coluna. */
  @Put('prazos')
  @RequirePermissions('board.setup')
  stageDays(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.saveStageDays(body?.rows, me.id);
  }

  // ---------- Etiquetas (só quem tem board.labels cria, muda e apaga) ----------

  @Get('etiquetas')
  @RequirePermissions('board.view')
  labelList() {
    return this.labels.list();
  }

  @Post('etiquetas')
  @RequirePermissions('board.labels')
  labelCreate(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.labels.create(body, me.id);
  }

  @Put('etiquetas')
  @RequirePermissions('board.labels')
  labelUpdate(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.labels.update(body, me.id);
  }

  @Delete('etiquetas')
  @RequirePermissions('board.labels')
  labelRemove(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.labels.remove(body?.name, me.id);
  }

  @Get('concluidos')
  @RequirePermissions('board.view')
  months(@CurrentUser() me: AuthUser) {
    return this.svc.doneMonths(values(me));
  }

  @Get('concluidos/:month')
  @RequirePermissions('board.view')
  monthCards(@Param('month') month: string, @CurrentUser() me: AuthUser) {
    return this.svc.doneCards(month, values(me));
  }

  @Get('vendas')
  @RequirePermissions('board.values')
  sales(@Query('mes') mes?: string) {
    return this.svc.sales(mes || new Date().toISOString().slice(0, 7));
  }

  // ---------- Anexos do Trello (chave e token colados no sistema) ----------

  @Get('trello/anexos')
  @RequirePermissions('board.setup')
  trelloStatus() {
    return this.trello.status();
  }

  @Put('trello/acesso')
  @RequirePermissions('board.setup')
  trelloSave(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.trello.save(str(body, 'apiKey', { required: true, max: 100 })!, str(body, 'token', { required: true, max: 400 })!, me.id);
  }

  @Delete('trello/acesso')
  @RequirePermissions('board.setup')
  trelloRemove(@CurrentUser() me: AuthUser) {
    return this.trello.remove(me.id);
  }

  @Post('trello/anexos/baixar')
  @RequirePermissions('board.setup')
  trelloDownload(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.trello.downloadBatch(Number(body?.limit) || 5, me.id);
  }

  @Get('trello/quadros')
  @RequirePermissions('board.setup')
  trelloBoards() {
    return this.sync.boards();
  }

  @Patch('trello/sincronizar')
  @RequirePermissions('board.setup')
  trelloSyncConfig(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.sync.configure({ boardId: body?.boardId, enabled: body?.enabled, minutes: body?.minutes }, me.id);
  }

  @Post('trello/sincronizar')
  @RequirePermissions('board.setup')
  trelloSyncNow(@CurrentUser() me: AuthUser) {
    return this.sync.sync(me.id);
  }

  @Post('trello/anexos/tentar-de-novo')
  @RequirePermissions('board.setup')
  trelloRetry() {
    return this.trello.retry();
  }

  @Post('vendas/completar')
  @RequirePermissions('board.setup')
  complete(@CurrentUser() me: AuthUser) {
    return this.svc.completeFromTitles(me.id);
  }

  // ---------- Cartões ----------

  @Get('cards/:id')
  @RequirePermissions('board.view')
  card(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.card(id, values(me));
  }

  /**
   * Novo cartão feito por uma pessoa: cliente, ambiente, vendedor, entrega, prioridade, projetista
   * e pelo menos um anexo são obrigatórios. Aceita JSON ou formulário com arquivos (campo "dados" em JSON).
   */
  @Post('cards')
  @RequirePermissions('board.manage')
  @UseInterceptors(FilesInterceptor('files', 20, diskUpload(20)))
  async create(@Body() raw: any, @UploadedFiles() files: Express.Multer.File[] = [], @CurrentUser() me: AuthUser) {
    let body = raw ?? {};
    if (typeof raw?.dados === 'string') {
      try {
        body = JSON.parse(raw.dados);
      } catch {
        throw new BadRequestException('Dados do cartão inválidos.');
      }
    }
    assertNewCard(body, files.length);
    await this.match.assertNone({ name: String(body.clientName) }, [...(Array.isArray(body.environments) ? body.environments.map(String) : [String(body.environments)])]);
    const card = await this.svc.createCard(body, values(me), me.id);
    await this.svc.addFiles(card.id, files.map((f) => ({ name: fileName(f), mime: f.mimetype || 'application/octet-stream', file: f })), me.id, true);
    return card;
  }

  @Patch('cards/:id')
  @RequirePermissions('board.manage')
  update(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.updateCard(id, body, values(me), me.id);
  }

  // ---------- Financeiro (pagamentos do projeto) ----------

  @Get('cards/:id/pagamentos')
  @RequirePermissions('board.values')
  payments(@Param('id') id: string) {
    return this.finance.list(id);
  }

  @Post('cards/:id/pagamentos')
  @RequirePermissions('board.values', 'board.manage')
  addPayment(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.finance.add(id, b, me.id);
  }

  @Patch('cards/:id/pagamentos/:pid')
  @RequirePermissions('board.values', 'board.manage')
  updatePayment(@Param('id') id: string, @Param('pid') pid: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.finance.update(id, pid, b, me.id);
  }

  @Delete('cards/:id/pagamentos/:pid')
  @RequirePermissions('board.values', 'board.manage')
  removePayment(@Param('id') id: string, @Param('pid') pid: string, @CurrentUser() me: AuthUser) {
    return this.finance.remove(id, pid, me.id);
  }

  // ---------- Projetos arquivados ----------

  @Get('arquivados')
  @RequirePermissions('board.view')
  archived(@Query() q: any, @CurrentUser() me: AuthUser) {
    return this.archive.list(q, values(me));
  }

  @Post('cards/:id/move')
  @RequirePermissions('board.manage')
  move(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.moveCard(id, str(body, 'columnId', { required: true })!, str(body, 'beforeId'), me.id);
  }

  // ---------- Botão APROVAR (senha do quadro: só o administrador cria e troca) ----------

  @Get('senha-aprovacao')
  @RequirePermissions('board.view')
  approveInfo() {
    return this.stageApproval.info();
  }

  @Put('senha-aprovacao')
  @RequirePermissions('users.manage')
  approveSet(@Body() body: any, @CurrentUser() me: AuthUser) {
    return this.stageApproval.setPassword(body?.password, me.id);
  }

  @Delete('senha-aprovacao')
  @RequirePermissions('users.manage')
  approveRemove(@CurrentUser() me: AuthUser) {
    return this.stageApproval.removePassword(me.id);
  }

  @Post('cards/:id/aprovar')
  @RequirePermissions('board.manage')
  async approveCard(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    await this.stageApproval.approve(id, body?.password, me.id);
    return this.svc.card(id, values(me));
  }

  @Get('cards/:id/dinabox')
  @RequirePermissions('board.view')
  cardDinabox(@Param('id') id: string) {
    return this.svc.cardDinabox(id);
  }

  @Post('cards/:id/fila')
  @RequirePermissions('board.manage')
  toQueue(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.sendToQueue(id, str(body, 'columnId', { required: true })!, values(me), me.id);
  }

  @Post('cards/:id/pronto')
  @RequirePermissions('board.manage')
  queueDone(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.setQueueDone(id, body?.done !== false, values(me), me.id);
  }

  @Post('cards/:id/concluir')
  @RequirePermissions('board.manage')
  queueSubmit(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.queueSubmit(id, values(me), me.id);
  }

  @Post('cards/:id/aprovar-fila')
  @RequirePermissions('board.view')
  queueReview(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.queueReview(id, body?.ok !== false, values(me), me.id, me.role);
  }

  @Get('columns/:id/prontos')
  @RequirePermissions('board.view')
  queueDoneList(@Param('id') id: string, @Query('q') q?: string) {
    return this.svc.queueDoneList(id, q ?? '');
  }

  @Post('cards/:id/aprovacao')
  @RequirePermissions('board.manage')
  approval(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.sendToApproval(id, str(body, 'note', { max: 1000 }), me.id);
  }

  /** Cartões do mesmo cliente que podem ser o mesmo projeto (para juntar). */
  @Get('cards/:id/repetidos')
  @RequirePermissions('board.manage')
  duplicates(@Param('id') id: string) {
    return this.match.candidates(id);
  }

  /** Junta o cartão repetido neste: nada se perde, o repetido some. */
  @Post('cards/:id/juntar')
  @RequirePermissions('board.manage')
  mergeCards(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.match.merge(id, String(b?.otherId ?? ''), me.id);
  }

  /** O que some junto com o cartão, para a tela mostrar antes de confirmar. */
  @Get('cards/:id/exclusao')
  @RequirePermissions('board.manage')
  removePreview(@Param('id') id: string) {
    return this.cardDelete.preview(id);
  }

  /** Excluir o cartão de vez: motivo + senha de login de um administrador (até o próprio administrador digita). */
  @Delete('cards/:id')
  @RequirePermissions('board.manage')
  remove(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.cardDelete.remove(id, { password: body?.password, reason: str(body, 'reason', { max: 500 }) }, me.id);
  }

  @Post('cards/:id/comments')
  @RequirePermissions('board.view')
  comment(@Param('id') id: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    return this.svc.comment(id, str(body, 'text', { required: true, max: 20000 })!, me.id);
  }

  @Post('cards/:id/checklists')
  @RequirePermissions('board.manage')
  addChecklist(@Param('id') id: string, @Body() body: any) {
    return this.svc.addChecklist(id, str(body, 'name', { required: true, max: 120 })!);
  }

  @Patch('checklists/:id')
  @RequirePermissions('board.manage')
  renameChecklist(@Param('id') id: string, @Body() body: any) {
    return this.svc.renameChecklist(id, str(body, 'name', { required: true, max: 120 })!);
  }

  @Delete('checklists/:id')
  @RequirePermissions('board.manage')
  deleteChecklist(@Param('id') id: string) {
    return this.svc.deleteChecklist(id);
  }

  @Post('checklists/:id/items')
  @RequirePermissions('board.manage')
  addItem(@Param('id') id: string, @Body() body: any) {
    return this.svc.addItem(id, str(body, 'text', { required: true, max: 500 })!);
  }

  @Patch('items/:id')
  @RequirePermissions('board.manage')
  updateItem(@Param('id') id: string, @Body() body: any) {
    return this.svc.updateItem(id, { text: str(body, 'text', { max: 500 }), done: bool(body, 'done') });
  }

  @Delete('items/:id')
  @RequirePermissions('board.manage')
  deleteItem(@Param('id') id: string) {
    return this.svc.deleteItem(id);
  }

  @Post('cards/:id/attachments')
  @RequirePermissions('board.manage')
  @UseInterceptors(FilesInterceptor('files', 10, diskUpload(10)))
  upload(@Param('id') id: string, @UploadedFiles() files: Express.Multer.File[], @Body() body: any, @CurrentUser() me: AuthUser) {
    if (files?.length) return this.svc.addFiles(id, files.map((f) => ({ name: fileName(f), mime: f.mimetype || 'application/octet-stream', file: f })), me.id);
    const url = str(body, 'url', { max: 2000 });
    if (!url) throw new BadRequestException('Escolha um arquivo ou cole um link.');
    return this.svc.addLink(id, url, str(body, 'name', { max: 200 }), me.id);
  }

  @Get('attachments/:id')
  @RequirePermissions('board.view')
  async file(@Param('id') id: string, @Req() req: any, @Res() res: any) {
    const a = await this.svc.attachment(id);
    if (!a.content && !a.storagePath) return res.redirect(a.url);
    sendStored(req, res, a);
  }

  @Delete('attachments/:id')
  @RequirePermissions('board.manage')
  deleteAttachment(@Param('id') id: string) {
    return this.svc.deleteAttachment(id);
  }

  // ---------- Colunas e equipe ----------

  @Post('columns')
  @RequirePermissions('board.setup')
  createColumn(@Body() body: any) {
    return this.svc.createColumn(body);
  }

  @Put('columns/order')
  @RequirePermissions('board.setup')
  order(@Body() body: any) {
    if (!Array.isArray(body?.ids)) throw new BadRequestException('Envie a ordem das colunas.');
    return this.svc.orderColumns(body.ids.map(String));
  }

  @Patch('columns/:id')
  @RequirePermissions('board.setup')
  updateColumn(@Param('id') id: string, @Body() body: any) {
    return this.svc.updateColumn(id, body);
  }

  @Get('team')
  @RequirePermissions('board.view')
  team() {
    return this.svc.team();
  }

  @Post('team')
  @RequirePermissions('board.setup')
  addMember(@Body() body: any) {
    return this.svc.createMember(body);
  }

  @Post('team/varios')
  @RequirePermissions('board.setup')
  bulk(@Body() body: any) {
    return this.svc.bulkMembers(str(body, 'text', { required: true, max: 20000 })!);
  }

  @Patch('team/:id')
  @RequirePermissions('board.setup')
  updateMember(@Param('id') id: string, @Body() body: any) {
    return this.svc.updateMember(id, body);
  }

  @Post('team/ligar-logins')
  @RequirePermissions('board.setup')
  linkUsers() {
    return this.svc.linkUsers();
  }

  @Post('team/:id/juntar')
  @RequirePermissions('board.setup')
  merge(@Param('id') id: string, @Body() body: any) {
    return this.svc.mergeMembers(id, str(body, 'intoId', { required: true })!);
  }

  @Get('logins')
  @RequirePermissions('board.setup')
  logins() {
    return this.svc.logins();
  }

  // ---------- Avisos ----------

  @Get('avisos')
  @RequirePermissions('board.view')
  notifications(@CurrentUser() me: AuthUser) {
    return this.svc.myNotifications(me.id);
  }

  @Get('avisos/contagem')
  @RequirePermissions('board.view')
  unread(@CurrentUser() me: AuthUser) {
    return this.svc.unreadCount(me.id);
  }

  @Post('avisos/lidos')
  @RequirePermissions('board.view')
  read(@Body() body: any, @CurrentUser() me: AuthUser) {
    const ids = Array.isArray(body?.ids) ? body.ids.map(String) : null;
    return this.svc.markRead(me.id, ids, str(body, 'cardId'));
  }

  // ---------- Dinabox ----------

  @Get('projetos-dinabox')
  @RequirePermissions('board.view')
  dinaboxProjects() {
    return this.svc.dinaboxProjects();
  }

  @Get('projeto/:id/cartoes')
  @RequirePermissions('board.view')
  projectCards(@Param('id') id: string) {
    return this.svc.cardsForProject(id);
  }

  @Post('projeto/:id/cartao')
  @RequirePermissions('board.manage')
  cardFromProject(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.cardFromProject(id, values(me), me.id);
  }

  @Post('importar-trello')
  @RequirePermissions('board.setup')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 60 * 1024 * 1024 } }))
  importTrello(@UploadedFile() file: Express.Multer.File, @Body() body: any, @CurrentUser() me: AuthUser) {
    if (!file) throw new BadRequestException('Escolha o arquivo JSON exportado do Trello.');
    return this.svc.importTrello(file.buffer, body?.modo === 'tudo' ? 'tudo' : 'abertos', me.id);
  }
}
