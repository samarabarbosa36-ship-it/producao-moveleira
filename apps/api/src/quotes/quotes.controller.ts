import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { str } from '../common/http';
import { checkDoc, ItemInput, QuoteInput, QuotesService } from './quotes.service';
import { CompaniesService, Empresa } from '../companies/companies';
import { QuoteImagesService } from './quote-images.service';

const num = (v: unknown, what: string) => {
  if (v === null || v === undefined || v === '') return 0;
  const s = String(v).trim();
  const n = typeof v === 'number' ? v : Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  if (!Number.isFinite(n)) throw new BadRequestException(`${what}: valor inválido.`);
  return n;
};
const day = (v: string | null) => {
  if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException('Data inválida.');
  return v;
};

function input(b: any): QuoteInput {
  const o: QuoteInput = {};
  const has = (k: string) => k in (b ?? {});
  for (const k of ['clientId', 'dealId', 'cardId', 'sellerId'] as const) if (has(k)) o[k] = str(b, k);
  if (has('clientName')) o.clientName = str(b, 'clientName', { max: 160 }) ?? '';
  for (const [k, max] of [['phone', 30], ['email', 120], ['city', 80], ['address', 250], ['paymentTerms', 1000], ['notes', 3000], ['internalNote', 2000]] as const) if (has(k)) o[k] = str(b, k, { max });
  if (has('validUntil')) o.validUntil = day(str(b, 'validUntil'));
  if (has('deliveryDays')) {
    const v = b.deliveryDays === null || b.deliveryDays === '' ? null : Math.trunc(Number(b.deliveryDays));
    if (v != null && !(v >= 1 && v <= 730)) throw new BadRequestException('Prazo de entrega: de 1 a 730 dias.');
    o.deliveryDays = v;
  }
  if (has('discount')) {
    o.discount = num(b.discount, 'Desconto');
    if (o.discount < 0) throw new BadRequestException('Desconto não pode ser negativo.');
  }
  if (has('dinaboxCodes')) {
    if (!Array.isArray(b.dinaboxCodes)) throw new BadRequestException('Projetos do Dinabox inválidos.');
    o.dinaboxCodes = b.dinaboxCodes.map((c: unknown) => String(c ?? '').trim()).filter(Boolean).slice(0, 20);
  }
  if (has('doc')) o.doc = checkDoc(b.doc);
  if (has('items')) {
    if (!Array.isArray(b.items)) throw new BadRequestException('Itens inválidos.');
    o.items = b.items.map((i: any): ItemInput => ({
      title: String(i?.title ?? '').slice(0, 160), description: i?.description ? String(i.description).slice(0, 6000) : null,
      quantity: num(i?.quantity ?? 1, 'Quantidade'), unitPrice: num(i?.unitPrice, 'Valor'),
    }));
  }
  return o;
}

/** Orçamentos: quem vê valores (board.values) e mexe no CRM (crm.manage) faz e manda proposta. */
@Controller('orcamentos')
export class QuotesController {
  constructor(private readonly svc: QuotesService, private readonly companies: CompaniesService, private readonly imgs: QuoteImagesService) {}

  /** Empresa do CRM (cabeçalho x-empresa). Sem empresa (ex.: orçamento aberto pelo cartão do quadro) não filtra. */
  private async co(e: string | null, me: AuthUser) {
    return e ? (await this.companies.resolve(e, me)).id : null;
  }

  @Get()
  @RequirePermissions('board.values', 'crm.view')
  async list(@CurrentUser() me: AuthUser, @Empresa() e: string | null, @Query('status') status?: string, @Query('cliente') clientId?: string, @Query('cartao') cardId?: string, @Query('atendimento') dealId?: string) {
    return this.svc.list({ status, clientId, cardId, dealId }, await this.co(e, me));
  }

  @Get('config')
  @RequirePermissions('board.values', 'crm.view')
  async config(@CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.config(await this.co(e, me));
  }

  @Put('config')
  @RequirePermissions('board.setup')
  async saveConfig(@Body() b: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.saveConfig({ company: b?.company, defaults: b?.defaults }, me.id, await this.co(e, me));
  }

  @Put('opcoes')
  @RequirePermissions('board.values', 'crm.manage')
  async saveOptions(@Body() b: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.saveOptions(b?.options ?? null, me.id, await this.co(e, me));
  }

  /** Preços para a calculadora por módulos: custo da chapa dos materiais e custo dos produtos comprados do estoque. */
  @Get('precos')
  @RequirePermissions('board.values', 'crm.view')
  precos() {
    return this.svc.precos();
  }

  // ---------- Imagens do ambiente (3D e IA) ----------

  private sendImg(res: any, img: { mime: string; buf: Buffer }, cache: string) {
    res.setHeader('Content-Type', img.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', cache);
    res.send(img.buf);
  }

  /** Foto da chapa para o 3D da calculadora (vendedor não precisa da permissão de Materiais). */
  @Get('foto-material/:id')
  @RequirePermissions('board.values', 'crm.view')
  async materialPhoto(@Param('id') id: string, @Res() res: any) {
    this.sendImg(res, await this.imgs.materialPhoto(id), 'private, max-age=86400');
  }

  @Get('imagens/:imgId')
  @RequirePermissions('board.values', 'crm.view')
  async image(@Param('imgId') id: string, @Res() res: any) {
    this.sendImg(res, await this.imgs.get(id), 'private, max-age=604800, immutable');
  }

  @Get('ia/config')
  @RequirePermissions('board.values', 'crm.view')
  aiInfo() {
    return this.imgs.aiInfo();
  }

  /** Chave da IA do Google: só quem configura o quadro (administrador). */
  @Put('ia/config')
  @RequirePermissions('board.setup')
  saveAi(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.imgs.saveAi(b ?? {}, me.id);
  }

  @Post('ia/imagem')
  @RequirePermissions('board.values', 'crm.manage')
  realistic(@Body() b: any, @CurrentUser() me: AuthUser) {
    return this.imgs.realistic(b ?? {}, me.id);
  }

  @Post(':id/imagens')
  @RequirePermissions('board.values', 'crm.manage')
  saveImage(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.imgs.save(id, String(b?.kind ?? ''), b?.data, me.id);
  }

  @Get('dinabox/:code')
  @RequirePermissions('board.values', 'crm.view')
  dinabox(@Param('code') code: string) {
    return this.svc.dinabox(code.trim());
  }

  @Get(':id')
  @RequirePermissions('board.values', 'crm.view')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Post()
  @RequirePermissions('board.values', 'crm.manage')
  async create(@Body() b: any, @CurrentUser() me: AuthUser, @Empresa() e: string | null) {
    return this.svc.create(input(b), me.id, await this.co(e, me));
  }

  @Patch(':id')
  @RequirePermissions('board.values', 'crm.manage')
  update(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    return this.svc.update(id, input(b), me.id);
  }

  @Patch(':id/contrato')
  @RequirePermissions('board.values', 'crm.manage')
  contract(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    const p = checkDoc(b?.doc ?? null);
    if (!p) throw new BadRequestException('Dados do contrato inválidos.');
    return this.svc.saveContract(id, p, me.id, checkDoc(b?.init ?? null));
  }

  @Post(':id/copiar')
  @RequirePermissions('board.values', 'crm.manage')
  copy(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.copy(id, me.id);
  }

  @Post(':id/enviar')
  @RequirePermissions('board.values', 'crm.manage')
  send(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.svc.send(id, me.id);
  }

  @Post(':id/decidir')
  @RequirePermissions('board.values', 'crm.manage')
  decide(@Param('id') id: string, @Body() b: any, @CurrentUser() me: AuthUser) {
    if (typeof b?.approved !== 'boolean') throw new BadRequestException('Diga se o cliente aprovou.');
    return this.svc.decide(id, { approved: b.approved, note: str(b, 'note', { max: 500 }), setCardValue: b?.setCardValue !== false }, me.id);
  }
}
