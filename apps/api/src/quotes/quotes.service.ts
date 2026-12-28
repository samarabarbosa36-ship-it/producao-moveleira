import { limparPadroes } from '../design3d/engine';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, QuoteStatus } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';

const r2 = (n: number) => Math.round(n * 100) / 100;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const COMPANY_KEY = 'quote.company';
const DEFAULTS_KEY = 'quote.defaults';
const OPTIONS_KEY = 'quote.options';
const MAX_DOC = 2_000_000;
const MAX_OPTIONS = 3_000_000;

export type Company = { name: string; document: string; phone: string; email: string; address: string; city: string; instagram: string };
export type Defaults = { validityDays: number; deliveryDays: number | null; paymentTerms: string; notes: string };
const EMPTY_COMPANY: Company = { name: 'Paracatu Madeiras', document: '', phone: '', email: '', address: '', city: '', instagram: '' };
const EMPTY_DEFAULTS: Defaults = { validityDays: 15, deliveryDays: null, paymentTerms: '', notes: '' };

export type ItemInput = { title: string; description: string | null; quantity: number; unitPrice: number };
export type QuoteInput = {
  clientId?: string | null; dealId?: string | null; cardId?: string | null;
  clientName?: string; phone?: string | null; email?: string | null; city?: string | null; address?: string | null; sellerId?: string | null;
  dinaboxCodes?: string[]; validUntil?: string | null; deliveryDays?: number | null; paymentTerms?: string | null; discount?: number;
  notes?: string | null; internalNote?: string | null; items?: ItemInput[];
  doc?: Record<string, unknown> | null;
};

/** Confere o JSON do orçamento (jeito do app da MD): objeto com versões, sem passar do tamanho. */
/** Campos do orçamento que a tela do contrato pode gravar. */
export const CONTRACT_KEYS = ['doc', 'end', 'tend', 'obm', 'ob_rua', 'ob_num', 'ob_cond', 'ob_cid', 'ob_cep', 'rep', 'repdoc', 'ct'] as const;

const LOOK_COLORS = ['hdr', 'bar', 'sec', 'tot', 'date', 'line'];
const LOOK_FONTS = ['inter', 'montserrat', 'raleway', 'marcellus', 'serif'];
/** Visual da empresa: só cores, letras conhecidas e imagens embutidas (o valor vai para o estilo da proposta). */
function checkLook(v: unknown) {
  if (v == null) return;
  if (typeof v !== 'object' || Array.isArray(v)) throw new BadRequestException('Visual da empresa inválido.');
  const l = v as Record<string, unknown>;
  const bad = LOOK_COLORS.some((k) => l[k] !== undefined && !/^#[0-9a-f]{6}$/i.test(String(l[k])))
    || ['font', 'title'].some((k) => l[k] !== undefined && !LOOK_FONTS.includes(String(l[k])));
  if (bad) throw new BadRequestException('Visual da empresa: cor ou letra inválida.');
  for (const k of ['banner', 'footer']) {
    if (l[k] != null && !(typeof l[k] === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(l[k] as string))) throw new BadRequestException('Cabeçalho e rodapé: envie uma imagem PNG ou JPG.');
  }
}

export function checkDoc(v: unknown, max = MAX_DOC): Record<string, unknown> | null {
  if (v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw new BadRequestException('Orçamento inválido.');
  if (JSON.stringify(v).length > max) throw new BadRequestException('Orçamento grande demais.');
  return v as Record<string, unknown>;
}

const include = {
  items: { orderBy: { position: 'asc' } },
  seller: { select: { id: true, name: true, phone: true } },
  createdBy: { select: { name: true } },
  client: { select: { id: true, number: true, name: true } },
  deal: { select: { id: true, number: true, title: true, stage: true } },
  card: { select: { id: true, number: true, title: true, saleValue: true } },
} satisfies Prisma.QuoteInclude;
type Row = Prisma.QuoteGetPayload<{ include: typeof include }>;

/**
 * Orçamentos: o vendedor monta a proposta (ambientes com descrição e valor), imprime/salva em PDF e marca se o cliente aprovou.
 * Nada de preço inventado: o valor é digitado; o Dinabox entra só como lista de módulos/materiais e um preço de referência.
 */
@Injectable()
export class QuotesService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private view(q: Row) {
    const items = q.items.map((i) => ({ id: i.id, position: i.position, title: i.title, description: i.description, quantity: Number(i.quantity), unitPrice: Number(i.unitPrice), total: r2(Number(i.quantity) * Number(i.unitPrice)) }));
    const subtotal = r2(items.reduce((a, i) => a + i.total, 0));
    const discount = Number(q.discount);
    const expired = q.status === 'ENVIADO' && !!q.validUntil && iso(q.validUntil) < new Date().toISOString().slice(0, 10);
    return {
      id: q.id, number: q.number, status: q.status, expired,
      client: q.client, deal: q.deal, card: q.card ? { id: q.card.id, number: q.card.number, title: q.card.title, saleValue: q.card.saleValue == null ? null : Number(q.card.saleValue) } : null,
      clientName: q.clientName, phone: q.phone, email: q.email, city: q.city, address: q.address, seller: q.seller,
      dinaboxCodes: q.dinaboxCodes, validUntil: q.validUntil ? iso(q.validUntil) : null, deliveryDays: q.deliveryDays, paymentTerms: q.paymentTerms,
      notes: q.notes, internalNote: q.internalNote, createdBy: q.createdBy.name, createdAt: q.createdAt, updatedAt: q.updatedAt, sentAt: q.sentAt,
      decidedAt: q.decidedAt, decisionNote: q.decisionNote, items, subtotal, discount, total: r2(subtotal - discount),
      doc: (q.doc as Record<string, unknown> | null) ?? null, mdId: ((q.doc as any)?.mdId as string | undefined) ?? null, proj: ((q.doc as any)?.proj as string | undefined) || null,
    };
  }

  // ---------- Configuração (dados da empresa no cabeçalho e textos padrão) ----------

  /**
   * Com empresa do CRM escolhida, o cabeçalho é o dela (se já foi preenchido; senão o geral com o nome dela).
   * Os textos padrão (validade, prazo, pagamento) são os mesmos para todas.
   */
  /** Custos cadastrados que a calculadora por módulos usa: chapas (Materiais) e itens comprados com custo (Estoque). */
  async precos() {
    const [mats, prods] = await Promise.all([
      this.prisma.material.findMany({
        where: { active: true },
        select: { id: true, name: true, manufacturer: true, thicknessMm: true, costPerSheet: true, pricing: true, sheetFormats: { where: { active: true }, select: { lengthMm: true, widthMm: true } } },
        orderBy: [{ name: 'asc' }, { thicknessMm: 'asc' }],
      }),
      this.prisma.product.findMany({
        where: { active: true, kind: 'COMPRADO', OR: [{ cost: { gt: 0 } }, { pricing: { not: Prisma.DbNull } }] },
        select: { id: true, code: true, name: true, unit: true, category: true, cost: true, pricing: true },
        orderBy: { name: 'asc' },
        take: 5000,
      }),
    ]);
    const [dbx, pad] = await Promise.all([this.precosDinabox(), this.prisma.appSetting.findUnique({ where: { key: 'design3d.padroes' } })]);
    return {
      // O rodapé do orçamento segue o mesmo padrão do Projeto 3D.
      rod: limparPadroes((pad?.value as { p?: unknown } | null)?.p).regras.rod,
      dinabox: dbx.info,
      materials: [...mats.map((m) => {
        const f = m.sheetFormats[0];
        return {
          id: m.id, name: m.name, manufacturer: m.manufacturer, thicknessMm: Number(m.thicknessMm),
          costPerSheet: m.costPerSheet == null ? null : Number(m.costPerSheet),
          pricing: (m.pricing ?? null) as Record<string, unknown> | null,
          sheetLengthMm: f ? Number(f.lengthMm) : 2750, sheetWidthMm: f ? Number(f.widthMm) : 1840,
        };
      }), ...dbx.materials],
      products: [...prods.map((p) => {
        // Preço para orçamento do produto (Estoque › Preços para orçamento) vale antes do custo da última entrada.
        const pr = (p.pricing ?? null) as { valor?: number | null; margem?: number | null; cor?: string; comp?: number } | null;
        return { id: p.id, code: p.code, name: p.name, unit: p.unit, category: p.category, cost: pr?.valor ?? Number(p.cost ?? 0), margem: pr?.margem ?? null, cor: pr?.cor ?? null, comp: pr?.comp ?? null };
      }).filter((p) => p.cost > 0), ...dbx.products],
    };
  }

  /**
   * Preços de custo que vêm nos projetos do Dinabox já buscados (o mais novo vale): chapa por m² (material_factory / material_m2),
   * fita por metro (edge_*_factory / perímetro) e cada ferragem/acessório (factory_price). Ids começam com "dbx" para não
   * misturar com o cadastro. Só os últimos 150 projetos buscados.
   */
  private async precosDinabox() {
    const imps = await this.prisma.dinaboxImport.findMany({ orderBy: { createdAt: 'desc' }, take: 150, select: { raw: true, createdAt: true, project: { select: { code: true } } } });
    const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const mats = new Map<string, { id: string; name: string; manufacturer: string | null; thicknessMm: number; costM2: number; w: number; l: number }>();
    const edges = new Map<string, { id: string; code: string; name: string; unit: string; category: string; cost: number }>();
    const inputs = new Map<string, { id: string; code: string; name: string; unit: string; category: string; cost: number }>();
    let last: { code: string; at: Date } | null = null;
    for (const imp of imps) {
      const raw = imp.raw as any;
      const mods = Array.isArray(raw?.woodwork) ? raw.woodwork : [];
      if (mods.length && !last) last = { code: imp.project.code, at: imp.createdAt };
      for (const m of mods) {
        for (const p of Array.isArray(m.parts) ? m.parts : []) {
          const m2 = n(p.material_m2), cost = n(p.material_factory);
          const key = `${p.material_id ?? p.material_name}|${n(p.thickness)}`;
          if (p.material_name && m2 > 0 && cost > 0 && !mats.has(key)) {
            mats.set(key, {
              id: `dbx:${key}`, name: `${String(p.material_name).trim()} ${n(p.thickness)}mm`, manufacturer: p.material_manufacturer ?? null, thicknessMm: n(p.thickness),
              costM2: cost / m2, w: n(p.material_width) || 1840, l: n(p.material_height) || 2750,
            });
          }
          for (const side of ['left', 'right', 'top', 'bottom']) {
            const per = n(p[`edge_${side}_perimeter`]), c = n(p[`edge_${side}_factory`]), nm = p[`edge_${side}`];
            if (!nm || per <= 0 || c <= 0) continue;
            const ek = `${nm}|${p[`edge_${side}_abs`] ?? ''}|${n(p.edge_thickness)}`;
            if (!edges.has(ek)) edges.set(ek, { id: `dbx-fita:${ek}`, code: 'DINABOX', name: `Fita ${String(nm).trim()} ${p[`edge_${side}_abs`] ?? ''}mm${n(p.edge_thickness) ? ` (${n(p.edge_thickness)} mm larg.)` : ''}`, unit: 'm', category: 'Dinabox · Fitas', cost: c / per });
          }
        }
        for (const i of Array.isArray(m.inputs) ? m.inputs : []) {
          const c = n(i.factory_price);
          const ik = String(i.uref || i.id || i.name || '');
          if (!ik || c <= 0 || inputs.has(ik)) continue;
          inputs.set(ik, { id: `dbx-in:${ik}`, code: i.uref || 'DINABOX', name: `${String(i.name ?? '').trim()}${i.dimensions ? ` (${String(i.dimensions).replace(/\s*\?\(.*\)$/, '').trim()})` : ''}`, unit: i.unit || 'un', category: `Dinabox · ${i.category_name ?? 'Ferragens'}`, cost: c });
        }
      }
    }
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return {
      info: last ? { projects: imps.length, lastCode: last.code, lastAt: last.at } : null,
      materials: [...mats.values()].sort((a, b) => a.name.localeCompare(b.name)).map((m) => ({
        id: m.id, name: m.name, manufacturer: m.manufacturer, thicknessMm: m.thicknessMm, source: 'dinabox' as const, costM2: r2(m.costM2),
        costPerSheet: r2((m.costM2 * m.w * m.l) / 1e6), sheetLengthMm: m.l, sheetWidthMm: m.w,
      })),
      products: [...edges.values(), ...[...inputs.values()].sort((a, b) => a.name.localeCompare(b.name))].map((x) => ({ ...x, cost: Math.round(x.cost * 10000) / 10000 })),
    };
  }

  async config(co: string | null = null) {
    const rows = await this.prisma.appSetting.findMany({ where: { key: { in: [COMPANY_KEY, DEFAULTS_KEY, OPTIONS_KEY] } } });
    const get = <T>(k: string, empty: T) => ({ ...empty, ...((rows.find((r) => r.key === k)?.value as object) ?? {}) }) as T;
    let company = get(COMPANY_KEY, EMPTY_COMPANY);
    if (co) {
      const c = await this.prisma.company.findUnique({ where: { id: co } });
      const own = (c?.quoteInfo as Partial<Company> | null) ?? null;
      company = own ? { ...EMPTY_COMPANY, ...own } : { ...company, name: c?.name ?? company.name };
    }
    let options = (rows.find((r) => r.key === OPTIONS_KEY)?.value as Record<string, unknown> | undefined) ?? null;
    if (co) options = ((await this.prisma.company.findUnique({ where: { id: co }, select: { quoteOptions: true } }))?.quoteOptions as Record<string, unknown> | null) ?? null;
    return { company, defaults: get(DEFAULTS_KEY, EMPTY_DEFAULTS), options };
  }

  /** Listas cadastradas, cor do cabeçalho e logo (por empresa do CRM). */
  async saveOptions(v: unknown, userId: string, co: string | null) {
    const o = checkDoc(v, MAX_OPTIONS) ?? {};
    for (const k of ['logo', 'logoLight'] as const) {
      const l = o[k];
      if (l != null && l !== '' && !(typeof l === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(l))) throw new BadRequestException('Logo: envie uma imagem PNG ou JPG.');
    }
    checkLook(o.look);
    if (co) await this.prisma.company.update({ where: { id: co }, data: { quoteOptions: o as Prisma.InputJsonValue } });
    else await this.prisma.appSetting.upsert({ where: { key: OPTIONS_KEY }, create: { key: OPTIONS_KEY, value: o as Prisma.InputJsonValue }, update: { value: o as Prisma.InputJsonValue } });
    await this.audit.log({ userId, action: 'orcamento-listas', entity: 'setting', details: { company: co } });
    return (await this.config(co)).options;
  }

  async saveConfig(b: { company?: Partial<Company>; defaults?: Partial<Defaults> }, userId: string, co: string | null = null) {
    const cur = await this.config(co);
    const txt = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
    if (b.company) {
      const c: Company = { ...cur.company };
      for (const k of Object.keys(EMPTY_COMPANY) as (keyof Company)[]) if (b.company[k] !== undefined) c[k] = txt(b.company[k], 200);
      if (!c.name) throw new BadRequestException('Escreva o nome da empresa.');
      if (co) await this.prisma.company.update({ where: { id: co }, data: { quoteInfo: c } });
      else await this.prisma.appSetting.upsert({ where: { key: COMPANY_KEY }, create: { key: COMPANY_KEY, value: c }, update: { value: c } });
    }
    if (b.defaults) {
      const d: Defaults = { ...cur.defaults };
      if (b.defaults.validityDays !== undefined) {
        const v = Math.trunc(Number(b.defaults.validityDays));
        if (!(v >= 1 && v <= 365)) throw new BadRequestException('Validade: de 1 a 365 dias.');
        d.validityDays = v;
      }
      if (b.defaults.deliveryDays !== undefined) {
        const v = b.defaults.deliveryDays == null || (b.defaults.deliveryDays as unknown) === '' ? null : Math.trunc(Number(b.defaults.deliveryDays));
        if (v != null && !(v >= 1 && v <= 730)) throw new BadRequestException('Prazo de entrega: de 1 a 730 dias.');
        d.deliveryDays = v;
      }
      if (b.defaults.paymentTerms !== undefined) d.paymentTerms = txt(b.defaults.paymentTerms, 1000);
      if (b.defaults.notes !== undefined) d.notes = txt(b.defaults.notes, 3000);
      await this.prisma.appSetting.upsert({ where: { key: DEFAULTS_KEY }, create: { key: DEFAULTS_KEY, value: d }, update: { value: d } });
    }
    await this.audit.log({ userId, action: 'orcamento-configurar', entity: 'setting', details: { company: !!b.company, defaults: !!b.defaults } });
    return this.config(co);
  }

  // ---------- Lista e leitura ----------

  async list(q: { status?: string; clientId?: string; cardId?: string; dealId?: string }, co: string | null = null) {
    const where: Prisma.QuoteWhereInput = co ? { companyId: co } : {};
    if (q.status && (Object.values(QuoteStatus) as string[]).includes(q.status)) where.status = q.status as QuoteStatus;
    if (q.clientId) where.clientId = q.clientId;
    if (q.cardId) where.cardId = q.cardId;
    if (q.dealId) where.dealId = q.dealId;
    const rows = await this.prisma.quote.findMany({ where, orderBy: { number: 'desc' }, take: 500, include });
    return rows.map((r) => ({ ...this.view(r), doc: undefined }));
  }

  async get(id: string) {
    const q = await this.prisma.quote.findUnique({ where: { id }, include });
    if (!q) throw new NotFoundException('Orçamento não encontrado.');
    return this.view(q);
  }

  // ---------- Criar / alterar ----------

  private checkItems(items: ItemInput[]) {
    if (items.length > 200) throw new BadRequestException('Itens demais no orçamento.');
    for (const i of items) {
      if (!i.title?.trim()) throw new BadRequestException('Cada item precisa de um nome (ex.: Cozinha).');
      if (!Number.isFinite(i.quantity) || i.quantity <= 0) throw new BadRequestException(`"${i.title}": quantidade inválida.`);
      if (!Number.isFinite(i.unitPrice) || i.unitPrice < 0) throw new BadRequestException(`"${i.title}": valor inválido.`);
    }
  }

  /** Dados do cliente que vêm do CRM, do cartão do quadro ou do atendimento escolhido (só preenche o que não foi digitado). */
  private async fill(b: QuoteInput) {
    const out: QuoteInput = { ...b };
    if (b.dealId) {
      const d = await this.prisma.deal.findUnique({ where: { id: b.dealId }, select: { clientId: true, sellerId: true, card: { select: { id: true } } } });
      if (!d) throw new BadRequestException('Atendimento não encontrado.');
      out.clientId = out.clientId ?? d.clientId;
      out.sellerId = out.sellerId ?? d.sellerId;
      out.cardId = out.cardId ?? d.card?.id ?? null;
    }
    if (out.cardId) {
      const c = await this.prisma.boardCard.findUnique({ where: { id: out.cardId }, select: { clientName: true, phone: true, city: true, sellerId: true, clientId: true, dealId: true, dinaboxCode: true } });
      if (!c) throw new BadRequestException('Projeto do quadro não encontrado.');
      out.clientId = out.clientId ?? c.clientId;
      out.dealId = out.dealId ?? c.dealId;
      out.clientName = out.clientName || c.clientName || undefined;
      out.phone = out.phone ?? c.phone;
      out.city = out.city ?? c.city;
      out.sellerId = out.sellerId ?? c.sellerId;
      if (!out.dinaboxCodes?.length && c.dinaboxCode) out.dinaboxCodes = c.dinaboxCode.split(/[,;\s]+/).filter(Boolean);
    }
    if (out.clientId) {
      const c = await this.prisma.client.findUnique({ where: { id: out.clientId } });
      if (!c) throw new BadRequestException('Cliente não encontrado.');
      out.clientName = out.clientName || c.name;
      out.phone = out.phone ?? c.phone;
      out.email = out.email ?? c.email;
      out.city = out.city ?? c.city;
      out.address = out.address ?? c.address;
      out.sellerId = out.sellerId ?? c.sellerId;
    }
    if (out.sellerId && !(await this.prisma.teamMember.findUnique({ where: { id: out.sellerId } }))) throw new BadRequestException('Vendedor não encontrado.');
    return out;
  }

  private phone(p: string | null | undefined) {
    if (!p) return null;
    let d = p.replace(/\D/g, '');
    if (d.length === 10 || d.length === 11) d = `55${d}`;
    if (d.length < 12 || d.length > 13) throw new BadRequestException('Telefone inválido: use DDD + número.');
    return d;
  }

  async create(b: QuoteInput, userId: string, co: string | null = null) {
    const f = await this.fill(b);
    const name = f.clientName?.trim();
    if (!name) throw new BadRequestException('Escolha o cliente ou escreva o nome.');
    const items = f.items ?? [];
    this.checkItems(items);
    const { defaults } = await this.config(co);
    const valid = f.validUntil ?? new Date(Date.now() + defaults.validityDays * 86400000).toISOString().slice(0, 10);
    const q = await this.prisma.quote.create({
      data: {
        companyId: co ?? (f.clientId ? (await this.prisma.client.findUnique({ where: { id: f.clientId }, select: { companyId: true } }))?.companyId ?? null : null),
        clientId: f.clientId ?? null, dealId: f.dealId ?? null, cardId: f.cardId ?? null, clientName: name, phone: this.phone(f.phone), email: f.email ?? null,
        city: f.city ?? null, address: f.address ?? null, sellerId: f.sellerId ?? null, dinaboxCodes: f.dinaboxCodes ?? [],
        validUntil: new Date(`${valid}T00:00:00Z`), deliveryDays: f.deliveryDays ?? defaults.deliveryDays, paymentTerms: f.paymentTerms ?? (defaults.paymentTerms || null),
        discount: new Prisma.Decimal(r2(f.discount ?? 0)), notes: f.notes ?? (defaults.notes || null), internalNote: f.internalNote ?? null, createdById: userId,
        ...(f.doc ? { doc: f.doc as Prisma.InputJsonValue } : {}),
        items: { create: items.map((i, k) => ({ position: k + 1, title: i.title.trim(), description: i.description?.trim() || null, quantity: new Prisma.Decimal(i.quantity), unitPrice: new Prisma.Decimal(r2(i.unitPrice)) })) },
      },
    });
    await this.audit.log({ userId, action: 'orcamento-criar', entity: 'quote', entityId: q.id, details: { number: q.number, client: name } });
    return this.get(q.id);
  }

  async update(id: string, b: QuoteInput, userId: string) {
    const cur = await this.prisma.quote.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Orçamento não encontrado.');
    if (cur.status === 'APROVADO' || cur.status === 'RECUSADO') throw new BadRequestException('Orçamento já decidido: faça uma cópia para mudar.');
    const data: Prisma.QuoteUpdateInput = {};
    if (b.clientName !== undefined) {
      if (!b.clientName?.trim()) throw new BadRequestException('Escreva o nome do cliente.');
      data.clientName = b.clientName.trim();
    }
    if (b.phone !== undefined) data.phone = this.phone(b.phone);
    for (const k of ['email', 'city', 'address', 'paymentTerms', 'notes', 'internalNote'] as const) if (b[k] !== undefined) data[k] = b[k]?.trim() || null;
    if (b.sellerId !== undefined) {
      if (b.sellerId && !(await this.prisma.teamMember.findUnique({ where: { id: b.sellerId } }))) throw new BadRequestException('Vendedor não encontrado.');
      data.seller = b.sellerId ? { connect: { id: b.sellerId } } : { disconnect: true };
    }
    if (b.validUntil !== undefined) data.validUntil = b.validUntil ? new Date(`${b.validUntil}T00:00:00Z`) : null;
    if (b.deliveryDays !== undefined) data.deliveryDays = b.deliveryDays;
    if (b.discount !== undefined) data.discount = new Prisma.Decimal(r2(b.discount));
    if (b.dinaboxCodes !== undefined) data.dinaboxCodes = b.dinaboxCodes;
    if (b.doc !== undefined) data.doc = b.doc === null ? Prisma.DbNull : (b.doc as Prisma.InputJsonValue);
    await this.prisma.$transaction(async (tx) => {
      if (b.items !== undefined) {
        this.checkItems(b.items);
        await tx.quoteItem.deleteMany({ where: { quoteId: id } });
        await tx.quoteItem.createMany({ data: b.items.map((i, k) => ({ quoteId: id, position: k + 1, title: i.title.trim(), description: i.description?.trim() || null, quantity: new Prisma.Decimal(i.quantity), unitPrice: new Prisma.Decimal(r2(i.unitPrice)) })) });
      }
      const saved = await tx.quote.update({ where: { id }, data, include: { items: true } });
      // Dentro da transação: se o desconto passar do total, nada é gravado.
      const sub = saved.items.reduce((a, i) => a + Number(i.quantity) * Number(i.unitPrice), 0);
      if (Number(saved.discount) > r2(sub)) throw new BadRequestException('O desconto é maior que o total.');
    });
    const q = await this.get(id);
    await this.audit.log({ userId, action: 'orcamento-alterar', entity: 'quote', entityId: id, details: { number: cur.number } });
    return q;
  }

  /**
   * Dados do contrato (CPF/CNPJ, endereços, cláusulas, testemunhas): o contrato costuma ser feito depois
   * que o cliente aprova, então grava em qualquer situação, mas só mexe nesses campos do orçamento.
   */
  async saveContract(id: string, patch: Record<string, unknown>, userId: string, init: Record<string, unknown> | null = null) {
    const cur = await this.prisma.quote.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Orçamento não encontrado.');
    // Orçamento antigo (sem o formato novo): começa pelo orçamento que a tela montou.
    const base = Array.isArray((cur.doc as Record<string, unknown> | null)?.vers) ? (cur.doc as Record<string, unknown>) : init;
    const doc = { ...(base ?? {}) };
    if (!Array.isArray(doc.vers)) throw new BadRequestException('Abra e salve o orçamento antes de fazer o contrato.');
    for (const k of CONTRACT_KEYS) if (k in patch) doc[k] = patch[k];
    checkDoc(doc);
    await this.prisma.quote.update({ where: { id }, data: { doc: doc as Prisma.InputJsonValue } });
    await this.audit.log({ userId, action: 'orcamento-contrato', entity: 'quote', entityId: id, details: { number: cur.number } });
    return { ok: true };
  }

  /** Cópia para nova versão (ex.: cliente pediu para tirar um ambiente). */
  async copy(id: string, userId: string) {
    const q = await this.prisma.quote.findUnique({ where: { id }, include: { items: true } });
    if (!q) throw new NotFoundException('Orçamento não encontrado.');
    const { defaults } = await this.config(q.companyId);
    const n = await this.prisma.quote.create({
      data: {
        companyId: q.companyId, clientId: q.clientId, dealId: q.dealId, cardId: q.cardId, clientName: q.clientName,
        ...(q.doc ? { doc: { ...(q.doc as object), mdId: undefined, ct: undefined } as Prisma.InputJsonValue } : {}), phone: q.phone, email: q.email, city: q.city, address: q.address,
        sellerId: q.sellerId, dinaboxCodes: q.dinaboxCodes, validUntil: new Date(Date.now() + defaults.validityDays * 86400000), deliveryDays: q.deliveryDays,
        paymentTerms: q.paymentTerms, discount: q.discount, notes: q.notes, internalNote: `Cópia do orçamento ${q.number}.${q.internalNote ? `\n${q.internalNote}` : ''}`, createdById: userId,
        items: { create: q.items.sort((a, b) => a.position - b.position).map((i) => ({ position: i.position, title: i.title, description: i.description, quantity: i.quantity, unitPrice: i.unitPrice })) },
      },
    });
    await this.audit.log({ userId, action: 'orcamento-copiar', entity: 'quote', entityId: n.id, details: { from: q.number, number: n.number } });
    return this.get(n.id);
  }

  // ---------- Situação ----------

  async send(id: string, userId: string) {
    const q = await this.get(id);
    if (q.status !== 'RASCUNHO' && q.status !== 'ENVIADO') throw new BadRequestException('Orçamento já decidido.');
    if (!q.items.length) throw new BadRequestException('Inclua pelo menos um item antes de enviar.');
    await this.prisma.quote.update({ where: { id }, data: { status: 'ENVIADO', sentAt: q.sentAt ?? new Date() } });
    await this.note(q, `Orçamento ${q.number} enviado ao cliente: ${brl(q.total)}.`, userId);
    if (q.deal && ['NOVO', 'CONTATO', 'VISITA', 'PROJETO'].includes(q.deal.stage)) {
      await this.prisma.deal.update({ where: { id: q.deal.id }, data: { stage: 'PROPOSTA', stageAt: new Date(), value: new Prisma.Decimal(q.total) } });
    } else if (q.deal) {
      await this.prisma.deal.update({ where: { id: q.deal.id }, data: { value: new Prisma.Decimal(q.total) } });
    }
    await this.audit.log({ userId, action: 'orcamento-enviar', entity: 'quote', entityId: id, details: { number: q.number } });
    return this.get(id);
  }

  /** Cliente aprovou ou recusou. Aprovado: o valor vai para o cartão do quadro (se estiver vazio) e para o atendimento do CRM. */
  async decide(id: string, b: { approved: boolean; note: string | null; setCardValue: boolean }, userId: string) {
    const q = await this.get(id);
    if (q.status === 'APROVADO' || q.status === 'RECUSADO') throw new BadRequestException('Orçamento já decidido.');
    if (!q.items.length) throw new BadRequestException('Orçamento sem itens.');
    if (!b.approved && !b.note?.trim()) throw new BadRequestException('Escreva o motivo da recusa.');
    await this.prisma.quote.update({ where: { id }, data: { status: b.approved ? 'APROVADO' : 'RECUSADO', decidedAt: new Date(), decisionNote: b.note?.trim() || null } });
    if (b.approved) {
      if (q.card && b.setCardValue) {
        await this.prisma.boardCard.update({ where: { id: q.card.id }, data: { saleValue: new Prisma.Decimal(q.total), ...(q.paymentTerms ? { paymentTerms: q.paymentTerms } : {}) } });
      }
      if (q.deal) await this.prisma.deal.update({ where: { id: q.deal.id }, data: { value: new Prisma.Decimal(q.total) } });
    }
    await this.note(q, b.approved ? `Orçamento ${q.number} APROVADO pelo cliente: ${brl(q.total)}.${b.approved && q.card && b.setCardValue ? ' Valor do contrato atualizado.' : ''}` : `Orçamento ${q.number} recusado: ${b.note?.trim()}`, userId);
    await this.audit.log({ userId, action: b.approved ? 'orcamento-aprovar' : 'orcamento-recusar', entity: 'quote', entityId: id, details: { number: q.number, total: q.total, note: b.note } });
    return this.get(id);
  }

  /** Anota no cartão do quadro e no histórico do cliente no CRM. */
  private async note(q: ReturnType<QuotesService['view']>, text: string, userId: string) {
    if (q.card) await this.prisma.boardComment.create({ data: { cardId: q.card.id, userId, type: 'orcamento', text } });
    if (q.client) await this.prisma.clientInteraction.create({ data: { clientId: q.client.id, dealId: q.deal?.id ?? null, type: 'SISTEMA', text, userId } });
  }

  // ---------- Dinabox: lista de módulos e materiais para a descrição ----------

  async dinabox(code: string) {
    const project = await this.prisma.project.findUnique({ where: { code }, select: { id: true, name: true } });
    const imp = project ? await this.prisma.dinaboxImport.findFirst({ where: { projectId: project.id }, orderBy: { createdAt: 'desc' } }) : null;
    if (!imp) throw new NotFoundException(`Projeto ${code} ainda não foi buscado no Dinabox. Busque em Projetos Dinabox primeiro.`);
    const raw = imp.raw as any;
    const mods = Array.isArray(raw?.woodwork) ? raw.woodwork : [];
    const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const materials = new Map<string, number>();
    const hardware = new Map<string, number>();
    let partsSale = 0;
    let hardwareSale = 0;
    for (const m of mods) {
      const qt = n(m.qt) || 1;
      for (const p of Array.isArray(m.parts) ? m.parts : []) {
        const cnt = (n(p.count) || 1) * qt;
        partsSale += n(p.sale_price) * cnt;
        const mat = [p.material_name, p.thickness ? `${n(p.thickness)} mm` : null].filter(Boolean).join(' ');
        if (p.material_name) materials.set(mat, (materials.get(mat) ?? 0) + cnt);
      }
      for (const i of Array.isArray(m.inputs) ? m.inputs : []) {
        const q = (n(i.qt) || 1) * qt;
        hardwareSale += n(i.sale_price) * q;
        if (i.name) hardware.set(String(i.name), (hardware.get(String(i.name)) ?? 0) + q);
      }
    }
    const fmt = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',');
    const modules = mods.map((m: any) => ({ ref: m.ref ?? '', name: m.name ?? '', qt: n(m.qt) || 1, width: n(m.width), height: n(m.height), depth: n(m.thickness) }));
    const lines = [
      ...modules.map((m: any) => `${m.qt > 1 ? `${m.qt}× ` : ''}${m.name}${m.ref ? ` (${m.ref})` : ''}${m.width || m.height || m.depth ? `: ${fmt(m.width)} × ${fmt(m.height)} × ${fmt(m.depth)} mm` : ''}`),
      materials.size ? `Materiais: ${[...materials.keys()].join(', ')}.` : '',
      hardware.size ? `Ferragens e acessórios: ${[...hardware.entries()].map(([k, v]) => `${v > 1 ? `${fmt(v)}× ` : ''}${k}`).join(', ')}.` : '',
    ].filter(Boolean);
    return {
      code, title: String(raw.project_description || project?.name || `Projeto ${code}`).trim(), customer: raw.project_customer_name ?? null,
      fetchedAt: imp.createdAt, modules, materials: [...materials.keys()], hardware: [...hardware.entries()].map(([name, qt]) => ({ name, qt })),
      description: lines.join('\n'),
      // Soma dos preços de venda que vêm nas tabelas do próprio Dinabox (só referência; o vendedor decide o valor).
      reference: { parts: r2(partsSale), hardware: r2(hardwareSale), total: r2(partsSale + hardwareSale) },
    };
  }
}
