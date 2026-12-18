import { BadRequestException, Body, Controller, Get, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { diskUpload, originalName } from '../common/file-storage';
import { assertNewCard, BoardService, moneyOf } from '../board/board.service';
import { phoneOf } from '../users/users.controller';
import { CompaniesService, Empresa } from '../companies/companies';

const MAX_FILES = 40;
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const can = (me: AuthUser, p: string) => (me.permissions as string[]).includes(p);
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function list(v: unknown, label: string, max = 40): string[] {
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;\n]/) : [];
  const out = [...new Set(arr.map((x) => String(x ?? '').trim().slice(0, 80)).filter(Boolean))].slice(0, max);
  if (!out.length) throw new BadRequestException(`Informe ${label}.`);
  return out;
}

/**
 * Medição: o vendedor mede na casa do cliente (trena a laser, croqui, fotos com cotas) e ao salvar
 * o sistema cria o cartão no Quadro de projetos, na lista "Projeto de venda" do projetista escolhido,
 * com os desenhos e fotos anexados (aparecem também em Documentos dos projetos).
 */
@Controller('medicao')
export class MeasureController {
  constructor(private readonly prisma: PrismaService, private readonly board: BoardService, private readonly audit: AuditService, private readonly companies: CompaniesService) {}

  /** Projetistas, vendedores e as listas "Projeto de venda" do quadro. */
  @Get('opcoes')
  @RequirePermissions('board.manage')
  async options(@CurrentUser() me: AuthUser) {
    const team = await this.prisma.teamMember.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, functions: true, userId: true } });
    const columns = await this.saleColumns();
    return {
      designers: team.filter((t) => t.functions.includes('PROJETISTA')).map(({ id, name }) => ({ id, name, column: this.columnFor(columns, { id, name })?.name ?? null })),
      sellers: team.filter((t) => t.functions.includes('VENDEDOR') || t.functions.includes('CHEFE')).map(({ id, name }) => ({ id, name })),
      meMemberId: team.find((t) => t.userId === me.id)?.id ?? null,
      hasColumn: columns.length > 0,
    };
  }

  /** Busca de clientes já cadastrados (CRM) para não duplicar. */
  @Get('clientes')
  @RequirePermissions('board.manage')
  async clients(@Query('q') q = '', @CurrentUser() me?: AuthUser, @Empresa() e?: string | null) {
    const co = (await this.companies.resolveOrFirst(e ?? null, me!)).id;
    const t = q.trim();
    if (t.length < 2) return [];
    const digits = t.replace(/\D/g, '');
    const rows = await this.prisma.client.findMany({
      where: { companyId: co, archived: false, OR: [{ name: { contains: t, mode: 'insensitive' } }, ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : [])] },
      orderBy: { updatedAt: 'desc' }, take: 10, select: { id: true, name: true, phone: true, city: true },
    });
    return rows;
  }

  /** Salva a medição: cria (ou acha) o cliente, cria o cartão do projeto e anexa os arquivos. */
  @Post()
  @RequirePermissions('board.manage')
  @UseInterceptors(FilesInterceptor('files', MAX_FILES, diskUpload(MAX_FILES)))
  async save(@Body() body: any, @UploadedFiles() files: Express.Multer.File[] = [], @CurrentUser() me: AuthUser, @Empresa() e: string | null = null) {
    // Cliente novo da medição entra no CRM da empresa escolhida (ou na primeira que a pessoa pode abrir).
    const co = (await this.companies.resolveOrFirst(e, me)).id;
    let d: any;
    try {
      d = typeof body?.dados === 'string' ? JSON.parse(body.dados) : body ?? {};
    } catch {
      throw new BadRequestException('Dados da medição inválidos.');
    }
    if (!files.length) throw new BadRequestException('Tire pelo menos uma foto ou faça um desenho antes de salvar.');
    // Mesmos obrigatórios de qualquer cartão novo (o aviso grande na tela lista o que falta).
    assertNewCard({ ...d, clientName: d.clientId ? 'x' : d.clientName }, files.length);
    const environments = list(d.environments, 'os ambientes');
    const materials = list(d.materials, 'os materiais', 20);
    const designerId = String(d.designerId ?? '');
    const designer = designerId ? await this.prisma.teamMember.findUnique({ where: { id: designerId } }) : null;
    if (!designer) throw new BadRequestException('Escolha o projetista.');
    const sellerId = d.sellerId ? String(d.sellerId) : null;
    if (sellerId && !(await this.prisma.teamMember.findUnique({ where: { id: sellerId } }))) throw new BadRequestException('Vendedor não encontrado na equipe.');
    const budget = moneyOf(d.budget, 'Valor que o cliente quer investir');

    // Cliente: escolhido do cadastro ou novo (vira cliente do CRM).
    let client: { id: string; name: string; phone: string | null; city: string | null };
    if (d.clientId) {
      const c = await this.prisma.client.findUnique({ where: { id: String(d.clientId) }, select: { id: true, name: true, phone: true, city: true } });
      if (!c) throw new BadRequestException('Cliente não encontrado.');
      client = c;
    } else {
      const name = String(d.clientName ?? '').trim().slice(0, 120);
      if (!name) throw new BadRequestException('Informe o cliente.');
      const phone = phoneOf({ phone: d.phone ?? '' }) ?? null;
      const city = String(d.city ?? '').trim().slice(0, 80) || null;
      const same = await this.prisma.client.findMany({ where: { companyId: co, archived: false, name: { equals: name, mode: 'insensitive' } }, select: { id: true, name: true, phone: true, city: true } });
      client = same.find((c) => !phone || !c.phone || c.phone === phone)
        ?? (await this.prisma.client.create({ data: { companyId: co, name, phone, city, sellerId, source: 'Medição', createdById: me.id }, select: { id: true, name: true, phone: true, city: true } }));
    }

    const columns = await this.saleColumns();
    const column = this.columnFor(columns, designer);
    if (!column) throw new BadRequestException('Não achei a lista "Projeto de venda" no Quadro de projetos. Crie a coluna (em Colunas e equipe) e salve de novo.');

    const measures: { env: string; label: string; mm: number }[] = Array.isArray(d.measures) ? d.measures.slice(0, 500) : [];
    const lines = [
      `Medição feita por ${me.name} em ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`,
      `Ambientes: ${environments.join(', ')}.`,
      budget ? `Valor que o cliente quer investir: ${brl(Number(budget))}.` : '',
      d.notes ? `\nObservações: ${String(d.notes).slice(0, 4000)}` : '',
    ];
    if (measures.length) {
      lines.push('\nMedidas:');
      for (const env of [...new Set(measures.map((m) => String(m.env || 'Geral')))]) {
        lines.push(`${env}: ${measures.filter((m) => String(m.env || 'Geral') === env).map((m) => `${String(m.label || 'medida').slice(0, 60)} ${Math.round(Number(m.mm))} mm`).join('; ')}`);
      }
    }
    const card = await this.board.createCard({
      columnId: column.id, top: true,
      title: `${client.name} - ${environments.join(', ')}`.slice(0, 200),
      clientName: client.name, phone: client.phone, city: client.city,
      environments, materials: materials.join(', '), designerId: designer.id, sellerId, dueDate: d.dueDate, priority: d.priority,
      budgetValue: budget, description: lines.filter(Boolean).join('\n').slice(0, 20000),
    }, can(me, 'board.values'), me.id);
    await this.prisma.boardCard.update({ where: { id: card.id }, data: { clientId: client.id } });
    await this.board.addFiles(card.id, files.map((f) => ({ name: originalName(f), mime: f.mimetype || 'application/octet-stream', file: f })), me.id, true);
    await this.audit.log({ userId: me.id, action: 'salvar-medicao', entity: 'board-card', entityId: card.id, details: { cliente: client.name, ambientes: environments, arquivos: files.length } });
    return { cardId: card.id, title: card.title, column: column.name, designer: designer.name, clientId: client.id, notify: card.notify, notifyText: card.notifyText };
  }

  private saleColumns() {
    return this.prisma.boardColumn.findMany({ where: { archived: false, queue: false }, orderBy: { position: 'asc' }, select: { id: true, name: true, ownerIds: true } })
      .then((cols) => cols.filter((c) => /projetos?\s*(de\s*)?venda/.test(norm(c.name))));
  }

  /** Lista do projetista: a coluna em que ele é responsável, ou que tem o nome dele; senão a primeira "Projeto de venda". */
  private columnFor(cols: { id: string; name: string; ownerIds: string[] }[], who: { id: string; name: string }) {
    const first = norm(who.name).split(' ')[0];
    return cols.find((c) => c.ownerIds.includes(who.id))
      ?? cols.find((c) => new RegExp(`\\b${first.replace(/[^a-z0-9]/g, '')}\\b`).test(norm(c.name)))
      ?? cols.find((c) => !c.ownerIds.length) ?? cols[0] ?? null;
  }
}
