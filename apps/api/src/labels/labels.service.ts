import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { LabelType, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/decorators';
import { bool, num, str } from '../common/http';
import { faceUp } from '../cutting/face-up';
import { DEFAULT_PECA, DEFAULT_RETALHO, DEFAULT_VOLUME, DEFAULT_MODULO, DEFAULT_FERRAMENTA, LABEL_VARIABLES, validateElements } from './label-elements';

const TYPES = Object.values(LabelType);

/** 584 → "584"; 584.5 → "584,5". */
export function fmtMm(v: Prisma.Decimal | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const n = Math.round(Number(v) * 10) / 10;
  return String(n).replace('.', ',');
}

/** 0 → A, 25 → Z, 26 → AA. */
export function letter(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const today = () => new Date().toLocaleDateString('pt-BR');

@Injectable()
export class LabelsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  variables() {
    return Object.fromEntries(Object.entries(LABEL_VARIABLES).map(([t, list]) => [t, list.map(([key, label]) => ({ key, label }))]));
  }

  /** Cria os modelos padrão de 100 × 50 mm quando ainda não há nenhum modelo do tipo. */
  private async ensureDefaults() {
    const defaults: [LabelType, string, unknown][] = [
      ['PECA', 'Peça 100×50 (padrão)', DEFAULT_PECA],
      ['RETALHO', 'Retalho 100×50 (padrão)', DEFAULT_RETALHO],
      ['VOLUME', 'Volume 100×50 (padrão)', DEFAULT_VOLUME],
      ['MODULO', 'Módulo 100×50 (padrão)', DEFAULT_MODULO],
      ['FERRAMENTA', 'Ferramenta 100×50 (padrão)', DEFAULT_FERRAMENTA],
    ];
    for (const [type, name, elements] of defaults) {
      if ((await this.prisma.labelTemplate.count({ where: { type } })) === 0) {
        await this.prisma.labelTemplate
          .create({ data: { type, name, widthMm: 100, heightMm: 50, elements: elements as Prisma.InputJsonValue, isDefault: true } })
          .catch(() => undefined); // outro acesso simultâneo já criou
      }
    }
  }

  async listTemplates(type?: string) {
    await this.ensureDefaults();
    return this.prisma.labelTemplate.findMany({
      where: type && TYPES.includes(type as LabelType) ? { type: type as LabelType } : {},
      orderBy: [{ type: 'asc' }, { isDefault: 'desc' }, { name: 'asc' }],
    });
  }

  async getTemplate(id: string) {
    const t = await this.prisma.labelTemplate.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Modelo de etiqueta não encontrado.');
    return t;
  }

  private parse(body: any, partial: boolean, current?: { widthMm: number; heightMm: number }) {
    const data: Prisma.LabelTemplateUncheckedUpdateInput = {};
    const name = str(body, 'name', { required: !partial, max: 120 });
    if (name) data.name = name;
    if (body?.type !== undefined || !partial) {
      if (!TYPES.includes(body?.type)) throw new BadRequestException('Tipo de etiqueta inválido (PECA, RETALHO, VOLUME, MODULO ou FERRAMENTA).');
      data.type = body.type;
    }
    const w = num(body, 'widthMm', { required: !partial, min: 10 });
    const h = num(body, 'heightMm', { required: !partial, min: 10 });
    if ((w ?? 0) > 300 || (h ?? 0) > 300) throw new BadRequestException('Etiqueta de no máximo 300 × 300 mm.');
    if (w !== null) data.widthMm = w;
    if (h !== null) data.heightMm = h;
    if (body?.elements !== undefined || !partial) {
      data.elements = validateElements(body?.elements ?? [], w ?? current!.widthMm, h ?? current!.heightMm) as unknown as Prisma.InputJsonValue;
    }
    const d = bool(body, 'isDefault');
    if (d !== null) data.isDefault = d;
    return data;
  }

  private async save(id: string | null, data: Prisma.LabelTemplateUncheckedUpdateInput, me: AuthUser) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const t = id
          ? await tx.labelTemplate.update({ where: { id }, data })
          : await tx.labelTemplate.create({ data: data as Prisma.LabelTemplateUncheckedCreateInput });
        if (t.isDefault) await tx.labelTemplate.updateMany({ where: { type: t.type, id: { not: t.id } }, data: { isDefault: false } });
        await this.audit.log({ userId: me.id, action: id ? 'alterar_modelo_etiqueta' : 'criar_modelo_etiqueta', entity: 'label_template', entityId: t.id, details: { name: t.name, type: t.type } }, tx);
        return t;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BadRequestException('Já existe um modelo com esse nome para este tipo.');
      throw e;
    }
  }

  createTemplate(body: any, me: AuthUser) {
    return this.save(null, this.parse(body, false), me);
  }

  async updateTemplate(id: string, body: any, me: AuthUser) {
    const cur = await this.getTemplate(id);
    return this.save(id, this.parse(body, true, { widthMm: Number(cur.widthMm), heightMm: Number(cur.heightMm) }), me);
  }

  async deleteTemplate(id: string, me: AuthUser) {
    const t = await this.getTemplate(id);
    if ((await this.prisma.labelTemplate.count({ where: { type: t.type } })) <= 1) {
      throw new BadRequestException('Este é o único modelo deste tipo. Crie outro antes de excluir.');
    }
    await this.prisma.labelTemplate.delete({ where: { id } });
    if (t.isDefault) {
      const next = await this.prisma.labelTemplate.findFirst({ where: { type: t.type }, orderBy: { name: 'asc' } });
      if (next) await this.prisma.labelTemplate.update({ where: { id: next.id }, data: { isDefault: true } });
    }
    await this.audit.log({ userId: me.id, action: 'excluir_modelo_etiqueta', entity: 'label_template', entityId: id, details: { name: t.name, type: t.type } });
    return { ok: true };
  }

  /**
   * Dados das etiquetas de peças de um plano: uma etiqueta por peça colocada (cópias separadas),
   * na ordem das chapas e da numeração do desenho (de cima para baixo, da esquerda para a direita).
   */
  async pieceLabels(planId: string, sheetIndex?: number) {
    const plan = await this.prisma.cutPlan.findUnique({
      where: { id: planId },
      include: {
        lot: { select: { id: true, code: true, client: true, project: { select: { code: true, name: true } }, sourceLot: { select: { code: true } } } },
        sheets: {
          orderBy: { index: 'asc' },
          include: {
            material: { select: { code: true, name: true, thicknessMm: true } },
            placements: { orderBy: [{ yMm: 'asc' }, { xMm: 'asc' }, { id: 'asc' }], include: { piece: true } },
          },
        },
      },
    });
    if (!plan) throw new NotFoundException('Plano de corte não encontrado.');
    const date = today();
    const envLetter = await this.environmentLetters(plan.lot.id);
    const sheets = plan.sheets
      .filter((s) => !sheetIndex || s.index === sheetIndex)
      .map((s) => ({
        index: s.index,
        lengthMm: Number(s.lengthMm),
        widthMm: Number(s.widthMm),
        placements: s.placements.map((p) => ({ x: Number(p.xMm), y: Number(p.yMm), l: Number(p.lengthMm), w: Number(p.widthMm) })),
      }));
    const items: { key: string; vars: Record<string, string>; piece: unknown; sheet: { index: number; placement: number } }[] = [];
    for (const s of plan.sheets) {
      if (sheetIndex && s.index !== sheetIndex) continue;
      s.placements.forEach((pl, i) => {
        const p = pl.piece;
        const up = faceUp(p.machining);
        const vars: Record<string, string> = {
          CLIENTE: p.client ?? plan.lot.client ?? '',
          PROJETO_CODIGO: plan.lot.project.code,
          PROJETO_NOME: plan.lot.project.name,
          LOTE: plan.lot.code,
          TIPO_LOTE: plan.lot.sourceLot ? 'AVARIA' : 'PRODUÇÃO',
          REPOSICAO: plan.lot.sourceLot ? `REPOSIÇÃO lote ${plan.lot.sourceLot.code}` : '',
          LOTE_ORIGEM: plan.lot.sourceLot?.code ?? plan.lot.code,
          MODULO: p.moduleCode ?? '',
          MOVEL: p.furnitureName ?? '',
          NUM_MOVEL: p.furnitureNumber ?? '',
          AMBIENTE: p.environment ?? '',
          AMBIENTE_LETRA: envLetter.get((p.environment ?? '').trim()) ?? '',
          PECA_ID: p.externalId,
          PECA_CODIGO: p.pieceCode ?? '',
          PECA_NOME: p.name,
          COMPRIMENTO: fmtMm(p.lengthMm),
          LARGURA: fmtMm(p.widthMm),
          ESPESSURA: fmtMm(p.thicknessMm),
          MATERIAL: s.material.name,
          MATERIAL_CODIGO: s.material.code,
          OBS: p.notes ?? '',
          // Na etiqueta a peça fica deitada (comprimento na horizontal): em cima e embaixo são os lados do
          // comprimento. No Speedy, Left/Right são os lados do comprimento e Top/Bottom os da largura.
          FITA_SUP: p.edgeLeft ?? '',
          FITA_INF: p.edgeRight ?? '',
          FITA_ESQ: p.edgeBottom ?? '',
          FITA_DIR: p.edgeTop ?? '',
          FITA_COMP: edgeSummary(p.edgeLeft, p.edgeRight),
          FITA_LARG: edgeSummary(p.edgeBottom, p.edgeTop),
          QRCODE: p.qrcode || p.externalId,
          CHAPA: String(s.index),
          NUM: String(i + 1),
          INDICE: `${s.index}.${i + 1}`,
          TOTAL_CHAPAS: String(plan.sheets.length),
          COPIA: p.quantity > 1 ? `${pl.copy}/${p.quantity}` : '1/1',
          PLANO_VERSAO: String(plan.version),
          DATA: date,
          FACE_CIMA: up,
          VIRADA: up === 'B' ? 'VIRADA (face B p/ cima)' : '',
        };
        items.push({
          key: pl.id,
          vars,
          piece: {
            lengthMm: Number(p.lengthMm),
            widthMm: Number(p.widthMm),
            // top/bottom = lados do comprimento (Left/Right do Speedy); left/right = lados da largura.
            edges: { top: !!p.edgeLeft, bottom: !!p.edgeRight, left: !!p.edgeBottom, right: !!p.edgeTop },
          },
          sheet: { index: s.index, placement: i },
        });
      });
    }
    return { plan: { id: plan.id, version: plan.version, status: plan.status, lotCode: plan.lot.code }, sheets, items };
  }

  /**
   * Letra de cada ambiente do lote (A, B, C... depois AA, AB...), na ordem em que o ambiente aparece
   * pela primeira vez no CSV, para separar as peças por ambiente.
   */
  async environmentLetters(lotId: string): Promise<Map<string, string>> {
    const pieces = await this.prisma.piece.findMany({
      where: { lotId, environment: { not: null } },
      select: { environment: true, importRow: { select: { rowNumber: true } } },
    });
    const first = new Map<string, number>();
    for (const p of pieces) {
      const e = p.environment!.trim();
      if (!e) continue;
      const r = p.importRow.rowNumber;
      if (!first.has(e) || r < first.get(e)!) first.set(e, r);
    }
    const order = [...first.entries()].sort((a, b) => a[1] - b[1]).map(([e]) => e);
    return new Map(order.map((e, i) => [e, letter(i)]));
  }

  /** Dados das etiquetas de retalhos (por lista de ids ou por plano de origem). */
  async offcutLabels(q: { ids?: string; planId?: string }) {
    const ids = (q.ids ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!ids.length && !q.planId) throw new BadRequestException('Informe os retalhos (ids) ou o plano de origem.');
    const list = await this.prisma.offcut.findMany({
      where: ids.length ? { id: { in: ids } } : { sourcePlanId: q.planId },
      include: { material: { select: { code: true, name: true, thicknessMm: true } } },
      orderBy: { code: 'asc' },
    });
    const date = today();
    return {
      items: list.map((o) => ({
        key: o.id,
        vars: {
          CODIGO: o.code,
          MATERIAL: o.material.name,
          MATERIAL_CODIGO: o.material.code,
          ESPESSURA: fmtMm(o.material.thicknessMm),
          COMPRIMENTO: fmtMm(o.lengthMm),
          LARGURA: fmtMm(o.widthMm),
          LOTE: o.sourceLotCode ?? '',
          CHAPA: o.sourceSheet ? String(o.sourceSheet) : '',
          LOCAL: o.location ?? '',
          OBS: o.notes ?? '',
          DATA: date,
        },
        piece: { lengthMm: Number(o.lengthMm), widthMm: Number(o.widthMm), edges: { top: false, bottom: false, left: false, right: false } },
      })),
    };
  }

  /** Etiquetas das ferramentas do almoxarifado (?ids=a,b ou todas as que não estão baixadas). O LINK vai sem o endereço do site: a tela completa. */
  async toolLabels(q: { ids?: string }) {
    const ids = (q.ids ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const list = await this.prisma.shopTool.findMany({ where: ids.length ? { id: { in: ids } } : { retiredAt: null }, orderBy: { number: 'asc' } });
    const date = today();
    return {
      items: list.map((t) => ({
        key: t.id,
        vars: {
          NUMERO: String(t.number),
          CODIGO: toolCode(t.number),
          NOME: t.name,
          DETALHES: t.details ?? '',
          LOCAL: t.location ?? '',
          OBS: t.notes ?? '',
          LINK: `/ferramentas?abrir=${t.number}`,
          EMPRESA: 'PARACATU MADEIRAS',
          DATA: date,
        },
        piece: { lengthMm: 100, widthMm: 50, edges: { top: false, bottom: false, left: false, right: false } },
      })),
    };
  }
}

/** Número da ferramenta com 4 dígitos para o código de barras: 12 -> FER-0012. */
export const toolCode = (n: number) => `FER-${String(n).padStart(4, '0')}`;

/** "2 × Branco 22x0,45", "Branco 22x0,45" ou "" para os dois lados do comprimento (ou da largura). */
function edgeSummary(a: string | null, b: string | null) {
  const v = [a, b].map((x) => (x ?? '').trim()).filter(Boolean);
  if (v.length === 2 && v[0] === v[1]) return `2 × ${v[0]}`;
  return v.join(' + ');
}
