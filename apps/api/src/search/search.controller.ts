import { Controller, Get, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CompaniesService } from '../companies/companies';
import { AuthUser, CurrentUser } from '../common/decorators';
import { PrismaService } from '../common/prisma.service';

type Hit = { title: string; note: string; url: string; company?: { id: string; name: string } };
type Group = { key: string; label: string; items: Hit[] };

const LIMIT = 6;
const FROM = 'áàâãäéèêëíìîïóòôõöúùûüçñ';
const TO = 'aaaaaeeeeiiiiooooouuuucn';
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const join = (...x: (string | null | undefined | false)[]) => x.filter(Boolean).join(' · ');

/** Busca geral do topo: cada grupo só vem para quem pode abrir aquela tela. */
@Controller('busca')
export class SearchController {
  constructor(private readonly prisma: PrismaService, private readonly companies: CompaniesService) {}

  @Get()
  async search(@Query('q') raw: string | undefined, @CurrentUser() me: AuthUser): Promise<Group[]> {
    const words = plain(String(raw ?? '')).replace(/#/g, ' ').split(/\s+/).filter(Boolean).slice(0, 6);
    if (words.join('').length < 2 && !/^\d$/.test(words.join(''))) return [];
    const can = (p: string) => (me.permissions as string[]).includes(p);
    /** Todas as palavras precisam aparecer em algum dos campos, sem ligar para acento nem maiúscula. */
    const match = (...cols: string[]) => {
      const text = Prisma.raw(`translate(lower(concat_ws(' ', ${cols.join(', ')})), '${FROM}', '${TO}')`);
      return Prisma.join(words.map((w) => Prisma.sql`${text} LIKE ${`%${w.replace(/[\\%_]/g, '\\$&')}%`}`), ' AND ');
    };
    const companies = can('crm.view') ? await this.companies.mine(me) : [];
    const coIds = companies.map((c) => c.id);
    const company = (id: string) => companies.find((c) => c.id === id);
    const none = Promise.resolve([] as any[]);
    const db = this.prisma;
    const [cards, clients, quotes, projects, lots, materials, products, tools, cases, suppliers] = await Promise.all([
      can('board.view') ? db.$queryRaw<any[]>`
        SELECT c.id, c.number, c.title, k.name AS col, c."sourceCardId" IS NOT NULL AS copy, c.archived FROM "BoardCard" c JOIN "BoardColumn" k ON k.id = c."columnId"
        WHERE ${match('c.number', 'c.title', 'c."clientName"', 'c.city', 'c."dinaboxCode"', `array_to_string(c.environments, ' ')`)}
        ORDER BY (c.archived OR k.done OR k.lost OR c."sourceCardId" IS NOT NULL), c."updatedAt" DESC LIMIT ${LIMIT}` : none,
      coIds.length ? db.$queryRaw<any[]>`
        SELECT id, name, phone, city, "companyId" FROM "Client" WHERE NOT archived AND "companyId" IN (${Prisma.join(coIds)}) AND ${match('name', 'phone', 'phone2', 'email', 'document', 'city')}
        ORDER BY "updatedAt" DESC LIMIT ${LIMIT}` : none,
      coIds.length && can('board.values') ? db.$queryRaw<any[]>`
        SELECT id, number, "clientName", status::text AS status, "companyId" FROM "Quote" WHERE "companyId" IN (${Prisma.join(coIds)}) AND ${match('number', '"clientName"', 'city')}
        ORDER BY "updatedAt" DESC LIMIT ${LIMIT}` : none,
      can('projects.view') ? db.$queryRaw<any[]>`
        SELECT id, code, name, client FROM "Project" WHERE ${match('code', 'name', 'client')} ORDER BY "updatedAt" DESC LIMIT ${LIMIT}` : none,
      can('lots.view') ? db.$queryRaw<any[]>`
        SELECT l.id, l.code, l.name, l.client, p.name AS project FROM "Lot" l JOIN "Project" p ON p.id = l."projectId"
        WHERE l.status <> 'CANCELADO' AND ${match('l.code', 'l.name', 'l.client', 'p.name', 'p.code')} ORDER BY l."createdAt" DESC LIMIT ${LIMIT}` : none,
      can('materials.view') ? db.$queryRaw<any[]>`
        SELECT id, code, name, manufacturer, "thicknessMm"::float AS mm FROM "Material" WHERE active AND ${match('code', 'name', 'manufacturer', 'line', 'color')} ORDER BY name LIMIT ${LIMIT}` : none,
      can('stock.view') ? db.$queryRaw<any[]>`
        SELECT id, code, name, location, stock::float AS stock, unit FROM "Product" WHERE active AND kind = 'COMPRADO' AND ${match('code', 'name')} ORDER BY name LIMIT ${LIMIT}` : none,
      can('tools.view') ? db.$queryRaw<any[]>`
        SELECT t.id, t.number, t.name, t.location, (SELECT u."personName" FROM "ShopToolUse" u WHERE u."toolId" = t.id AND u.state = 'USANDO' LIMIT 1) AS person
        FROM "ShopTool" t WHERE t."retiredAt" IS NULL AND ${match('t.number', 't.name', 't.details')} ORDER BY t.name LIMIT ${LIMIT}` : none,
      can('service.view') ? db.$queryRaw<any[]>`
        SELECT id, number, title, "clientName", status FROM "ServiceCase" WHERE ${match('number', 'title', '"clientName"', 'city')} ORDER BY "updatedAt" DESC LIMIT ${LIMIT}` : none,
      can('purchases.view') ? db.$queryRaw<any[]>`
        SELECT id, name, city FROM "Supplier" WHERE active AND ${match('name', 'contact', 'document', 'city')} ORDER BY name LIMIT ${LIMIT}` : none,
    ]);
    const enc = encodeURIComponent;
    const groups: Group[] = [
      { key: 'cartoes', label: 'Projetos no quadro', items: cards.map((c) => ({ title: `#${c.number} ${c.title}`, note: join(c.col, c.copy && 'cópia da fila', c.archived && 'arquivado'), url: `/quadro?cartao=${c.id}` })) },
      { key: 'clientes', label: 'Clientes', items: clients.map((c) => ({ title: c.name, note: join(c.phone, c.city, companies.length > 1 && company(c.companyId)?.name), url: `/crm/clientes/${c.id}`, company: company(c.companyId) })) },
      { key: 'orcamentos', label: 'Orçamentos', items: quotes.map((q) => ({ title: `Orçamento ${q.number} · ${q.clientName}`, note: join(q.status.toLowerCase(), companies.length > 1 && company(q.companyId)?.name), url: `/orcamentos/${q.id}`, company: company(q.companyId) })) },
      { key: 'projetos', label: 'Projetos do Dinabox', items: projects.map((p) => ({ title: `${p.code} · ${p.name}`, note: p.client ?? '', url: `/projetos/${p.id}` })) },
      { key: 'lotes', label: 'Lotes', items: lots.map((l) => ({ title: `Lote ${l.code}${l.name ? ` · ${l.name}` : ''}`, note: join(l.project, l.client), url: `/lotes/${l.id}` })) },
      { key: 'materiais', label: 'Materiais', items: materials.map((m) => ({ title: m.name, note: join(m.code, `${m.mm} mm`, m.manufacturer), url: `/materiais?q=${enc(m.code)}` })) },
      { key: 'estoque', label: 'Estoque', items: products.map((p) => ({ title: p.name, note: join(p.code, `${p.stock.toLocaleString('pt-BR')} ${p.unit}`, p.location && `local ${p.location}`), url: `/estoque?q=${enc(p.code)}` })) },
      { key: 'ferramentas', label: 'Ferramentas', items: tools.map((t) => ({ title: t.name, note: t.person ? `com ${t.person}` : join('disponível', t.location), url: `/ferramentas?q=${enc(t.name)}` })) },
      { key: 'assistencia', label: 'Assistências', items: cases.map((s) => ({ title: `#${s.number} ${s.title}`, note: join(s.clientName, s.status.toLowerCase().replace(/_/g, ' ')), url: `/assistencia/${s.id}` })) },
      { key: 'fornecedores', label: 'Fornecedores', items: suppliers.map((s) => ({ title: s.name, note: s.city ?? '', url: `/fornecedores?q=${enc(s.name)}` })) },
    ];
    return groups.filter((g) => g.items.length);
  }
}
