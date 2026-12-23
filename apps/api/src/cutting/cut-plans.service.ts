import { ncPreview, parseAspireNc } from './aspire-nc';
import { BadRequestException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { GrainDirection, LotStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/decorators';
import { bool, num, str } from '../common/http';
import { LOT_STATUS_LABELS } from '../lots/lot-status';
import { offcutsFromPlan } from '../offcuts/offcuts.service';
import { logOffcuts, OffcutTaken, releaseFromLot, reserveForLot, undoApprovedPlans } from '../offcuts/reservations';
import { makeZip } from '../common/zip';
import { GcodeMachine, gcodeFileName, generateSheetGcode, GcodeSettings, GcodeTool, needsOtherSide, settingsFrom } from './gcode';
import { sameCuts, simulateGcode } from './gcode-sim';
import { faceUp } from './face-up';
import { checkLayout, findSpot, layoutOffcuts, optimize, OptItem, OptOptions, OptSheet, OptSheetResult, placedParts, rectArea, Rect, Rotation, Strategy } from './optimizer';

/** Opções de organização que o Michael compara antes de escolher (ver optimizer.ts, Strategy). */
export const STRATEGIES: { key: Strategy; alt?: number; label: string; description: string }[] = [
  { key: 'min', label: 'Menos chapas', description: 'Usa o menor número de chapas possível.' },
  { key: 'min', alt: 2, label: 'Alternativa 2', description: 'Outro jeito de organizar, o segundo melhor em número de chapas.' },
  { key: 'min', alt: 3, label: 'Alternativa 3', description: 'Mais um jeito diferente de organizar.' },
  { key: 'offcuts', label: 'Retalhos maiores', description: 'Tenta o mesmo número de chapas, deixando as sobras maiores e mais inteiras.' },
  { key: 'strips', label: 'Fileiras organizadas', description: 'Peças em fileiras, parecidas juntas: mais fácil de tirar da mesa e separar. Pode usar mais chapa.' },
];

interface PreviewSheet {
  index: number;
  material: string;
  lengthMm: number;
  widthMm: number;
  marginMm: number;
  offcut: boolean;
  usedAreaMm2: number;
  placements: { x: number; y: number; length: number; width: number; outline?: [number, number][] }[];
  offcuts: Rect[];
}
import { pieceShape, turnPoint } from './shape';

/** Formato real da peça para o plano (null = retângulo). */
function shapeOf(p: { lengthMm: unknown; widthMm: unknown; thicknessMm: unknown; machining: unknown }) {
  return pieceShape(Number(p.lengthMm), Number(p.widthMm), Number(p.thicknessMm), p.machining);
}

/** Retângulos ocupados na chapa por uma posição salva (formato real, se a peça tiver). */
function occupied(o: { xMm: unknown; yMm: unknown; lengthMm: unknown; widthMm: unknown; rotated: boolean; turned: boolean }, piece: { lengthMm: unknown; widthMm: unknown; thicknessMm: unknown; machining: unknown }) {
  const r = { x: Number(o.xMm), y: Number(o.yMm), length: Number(o.lengthMm), width: Number(o.widthMm) };
  const sh = shapeOf(piece);
  if (!sh) return r;
  const L = Number(piece.lengthMm), W = Number(piece.widthMm);
  return {
    ...r,
    parts: placedParts(sh.parts, L, W, r.x, r.y, o.rotated, o.turned),
    poly: sh.polygon.map((q) => { const [a, b] = turnPoint(q, L, W, o.rotated, o.turned); return [r.x + a, r.y + b] as [number, number]; }),
  };
}

const SHAPE_PIECE = { lengthMm: true, widthMm: true, thicknessMm: true, machining: true } as const;

/** Status do lote em que um plano novo pode ser gerado. Depois de aprovado/liberado, o plano fica travado. */
export const CAN_GENERATE: LotStatus[] = ['IMPORTADO', 'EM_CONFERENCIA', 'AGUARDANDO_PLANO', 'PLANO_GERADO', 'COM_PENDENCIAS'];

export interface UnplacedEntry {
  pieceId: string;
  copy: number;
  reason: string;
}

/** Veio do material + bandeira de rotação do CSV → regra de rotação da peça. */
export function rotationFor(grain: GrainDirection, csvRotation: boolean | null): Rotation {
  if (grain === 'LENGTH') return 'none';
  if (grain === 'WIDTH') return 'forced';
  // Sem veio: gira livremente, a não ser que o CSV diga que a rotação não é permitida.
  return csvRotation === false ? 'none' : 'free';
}

/** Máquina padrão com as ferramentas, no formato do gerador de G-code. */
export async function loadGcodeMachine(prisma: PrismaService) {
  const machine = await prisma.machine.findFirst({
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    include: { tools: { where: { active: true } } },
  });
  if (!machine) throw new BadRequestException('Cadastre a máquina em Máquina e ferramentas.');
  const asTool = (t: { id: string; position: number | null; name: string; diameterMm: Prisma.Decimal; rpm: number | null; shape: string | null; feed: number | null; plunge: number | null; type?: string | null }): GcodeTool | null =>
    t.position ? { id: t.id, number: t.position, name: t.name, diameterMm: Number(t.diameterMm), rpm: t.rpm ?? 0, shape: t.shape, feed: t.feed, plunge: t.plunge, type: t.type ?? null } : null;
  const routerRow = machine.tools.find((t) => t.defaultFor === 'CORTE');
  const contourRow = machine.tools.find((t) => t.defaultFor === 'CONTORNO');
  const drills = machine.tools
    .filter((t) => t.type === 'BROCA')
    .map(asTool)
    .filter((t): t is GcodeTool => !!t && t.rpm > 0);
  const saved = (machine.machining as Record<string, unknown> | null)?.gcode;
  const settings = settingsFrom(saved, machine.axisYMm ? Number(machine.axisYMm) : null);
  const gm: GcodeMachine = {
    axisXMm: Number(machine.axisXMm ?? machine.sheetWidthMm),
    axisYMm: Number(machine.axisYMm ?? machine.sheetLengthMm),
    drills,
    router: routerRow ? asTool(routerRow) : null,
    contourTool: contourRow ? asTool(contourRow) : null,
    tools: machine.tools.map(asTool).filter((t): t is GcodeTool => !!t),
  };
  return { machine: gm, settings };
}

type Review = { send: { pieceId: string; notes?: string }[]; reviewedAt: string; reviewedById: string; reviewedByName: string };

function readReview(v: unknown): Review | null {
  return v && typeof v === 'object' && Array.isArray((v as Review).send) ? (v as Review) : null;
}

/** Quantos furos, rasgos e contornos a face tem. */
function faceOps(machining: unknown, face: 'A' | 'B') {
  const m = machining && typeof machining === 'object' ? (machining as Record<string, unknown>) : {};
  const ops = Array.isArray(m[face]) ? (m[face] as { t?: string }[]) : [];
  const n = (c: string) => ops.filter((o) => String(o.t ?? '').startsWith(c)).length;
  return { holes: n('F'), grooves: n('R'), contours: n('C') };
}

@Injectable()
export class CutPlansService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async list(lotId: string) {
    const plans = await this.prisma.cutPlan.findMany({
      where: { lotId },
      orderBy: { version: 'desc' },
      include: {
        createdBy: { select: { name: true } },
        approvedBy: { select: { name: true } },
        sheets: { select: { lengthMm: true, widthMm: true, marginMm: true, usedAreaMm2: true } },
      },
    });
    return plans.map(({ sheets, ...p }) => ({
      ...p,
      sheetCount: sheets.length,
      unplacedCount: Array.isArray(p.unplaced) ? p.unplaced.length : 0,
      utilization: utilization(sheets),
    }));
  }

  async get(planId: string) {
    const plan = await this.prisma.cutPlan.findUnique({
      where: { id: planId },
      include: {
        lot: { select: { id: true, code: true, status: true, client: true, project: { select: { code: true, name: true } } } },
        createdBy: { select: { name: true } },
        approvedBy: { select: { name: true } },
        sheets: {
          orderBy: { index: 'asc' },
          include: {
            material: { select: { id: true, code: true, name: true, grain: true, thicknessMm: true, glossySide: true } },
            offcut: { select: { id: true, code: true, status: true, location: true, takenFromLotId: true, usedBy: true, usedAt: true, usedNote: true } },
            checkedBy: { select: { id: true, name: true } },
            placements: {
              orderBy: [{ yMm: 'asc' }, { xMm: 'asc' }, { id: 'asc' }],
              include: {
                piece: {
                  select: {
                    id: true, externalId: true, pieceCode: true, name: true, lengthMm: true, widthMm: true,
                    moduleCode: true, furnitureName: true, edgeTop: true, edgeLeft: true, edgeRight: true, edgeBottom: true, machining: true, thicknessMm: true,
                    nc: { select: { content: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!plan) throw new NotFoundException('Plano de corte não encontrado.');
    const unplaced = (plan.unplaced as unknown as UnplacedEntry[]) ?? [];
    const pieces = await this.prisma.piece.findMany({
      where: { id: { in: unplaced.map((u) => u.pieceId) } },
      select: { id: true, externalId: true, pieceCode: true, name: true, lengthMm: true, widthMm: true, materialRaw: true },
    });
    const byId = new Map(pieces.map((p) => [p.id, p]));
    // Formato real: contorno (para o desenho) e retângulos ocupados (para mover peças na tela), no sistema da chapa.
    const sheets = plan.sheets.map((sh) => ({
      ...sh,
      placements: sh.placements.map((plRaw) => {
        // Programa do Aspire: só as linhas de corte (sistema da peça: X = largura, Y = comprimento) para o desenho.
        const { nc, ...pieceRest } = plRaw.piece;
        const ncPaths = nc ? ncPreview(parseAspireNc(nc.content, Number(plRaw.piece.thicknessMm)), Number(plRaw.piece.thicknessMm), 600)
          .flatMap((q) => q.paths.map((path) => path.map(([a, b]) => [Math.round(a * 10) / 10, Math.round(b * 10) / 10]))) : null;
        const pl = { ...plRaw, piece: { ...pieceRest, ncPaths } };
        const shape = shapeOf(pl.piece);
        if (!shape) return pl;
        const L = Number(pl.piece.lengthMm), W = Number(pl.piece.widthMm), x = Number(pl.xMm), y = Number(pl.yMm);
        return {
          ...pl,
          outline: shape.polygon.map((p) => {
            const [a, b] = turnPoint(p, L, W, pl.rotated, pl.turned);
            return [Math.round((x + a) * 10) / 10, Math.round((y + b) * 10) / 10];
          }),
          parts: placedParts(shape.parts, L, W, x, y, pl.rotated, pl.turned),
        };
      }),
    }));
    // Chapas mexidas desde que o otimizador gerou (para o botão "Redefinir chapa").
    const { original: origRaw, ...rest } = plan as typeof plan & { original?: unknown };
    const orig = origRaw as OriginalLayout | null | undefined;
    const origOf = new Map((orig?.placements ?? []).map((o) => [o.id, o]));
    const same = (a: number, b: number) => Math.abs(a - b) < 0.05;
    const changed = (sh: { id: string; placements: { id: string; xMm: unknown; yMm: unknown; rotated: boolean; turned: boolean }[] }) =>
      sh.placements.some((p) => {
        const o = origOf.get(p.id);
        return !o || o.sheetId !== sh.id || !same(o.x, Number(p.xMm)) || !same(o.y, Number(p.yMm)) || o.rotated !== p.rotated || o.turned !== p.turned;
      }) || (orig?.placements ?? []).some((o) => o.sheetId === sh.id && !sh.placements.some((p) => p.id === o.id));
    return {
      ...rest,
      hasOriginal: !!orig?.placements?.length,
      sheets: sheets.map((sh) => ({ ...sh, changed: orig ? changed(sh) : false })),
      utilization: utilization(plan.sheets),
      unplaced: unplaced.map((u) => ({ ...u, piece: byId.get(u.pieceId) ?? null })),
    };
  }

  /**
   * Opções de plano para o Michael comparar e escolher (nada é salvo): uma por estratégia do otimizador.
   * Cada opção traz os números e o desenho das chapas; "Usar esta" chama generate com a mesma estratégia,
   * que dá exatamente o mesmo plano (o otimizador não tem sorteio sem semente).
   */
  async options(lotId: string, body: any) {
    const out = [];
    for (const strategy of STRATEGIES) {
      const r = await this.compute(lotId, { ...body, strategy: strategy.key, alternative: strategy.alt ?? 1 });
      const area = r.sheets.reduce((s, sh) => s + Number(sh.lengthMm) * Number(sh.widthMm), 0);
      const used = r.sheets.reduce((s, sh) => s + Number(sh.usedAreaMm2), 0);
      const offcuts = r.sheets.flatMap((sh) => sh.offcuts as unknown as Rect[]);
      out.push({
        strategy: strategy.key,
        alternative: strategy.alt ?? 1,
        label: strategy.label,
        description: strategy.description,
        sheetCount: r.sheets.length,
        utilization: area ? used / area : 0,
        unplacedCount: r.unplaced.length,
        offcutCount: offcuts.length,
        offcutAreaM2: offcuts.reduce((s, o) => s + o.length * o.width, 0) / 1e6,
        largestOffcut: offcuts.sort((a, b) => b.length * b.width - a.length * a.width)[0] ?? null,
        sheets: r.preview,
      });
    }
    // Estratégias que deram o mesmo plano aparecem uma vez só.
    const seen = new Set<string>();
    return out.filter((o) => {
      const sig = JSON.stringify(o.sheets.map((sh) => sh.placements.map((p) => [p.x, p.y, p.length, p.width])));
      if (seen.has(sig)) return false;
      seen.add(sig);
      return true;
    });
  }

  async generate(lotId: string, body: any, me: AuthUser) {
    // Se outro lote reservar um dos retalhos enquanto este plano é calculado, calcula de novo sem ele.
    for (let attempt = 1; ; attempt++) {
      const { lot, sheets, unplaced, params, usedStock, notes } = await this.compute(lotId, body);
      try {
        return await this.save(lotId, lot, sheets, unplaced, params, usedStock, notes, me);
      } catch (e) {
        const lost = e instanceof OffcutTaken || (e as { code?: string })?.code === 'P2034';
        if (!lost || attempt >= 3) throw e;
      }
    }
  }

  private async compute(lotId: string, body: any) {
    const strategy = (STRATEGIES.find((x) => x.key === body?.strategy)?.key ?? 'min') as Strategy;
    const alternative = Math.min(3, Math.max(1, Math.floor(Number(body?.alternative) || 1)));
    const bodyMinL = num(body, 'minOffcutLengthMm', { min: 0 });
    const bodyMinW = num(body, 'minOffcutWidthMm', { min: 0 });
    const notes = str(body, 'notes', { max: 1000 });
    const useStock = bool(body, 'useOffcuts') === true;
    // Retalhos marcados na tela (além dos já reservados para o lote).
    const chosenIds: string[] = Array.isArray(body?.offcutIds) ? body.offcutIds.filter((x: unknown) => typeof x === 'string').slice(0, 200) : [];
    // Encaixe pelo formato real (peças em L, canto cortado). Ligado se não vier nada.
    const useShapes = bool(body, 'useShapes') !== false;

    const lot = await this.prisma.lot.findUnique({ where: { id: lotId } });
    if (!lot) throw new NotFoundException('Lote não encontrado.');
    if (!CAN_GENERATE.includes(lot.status)) {
      throw new BadRequestException(
        `Não é possível gerar plano com o lote em "${LOT_STATUS_LABELS[lot.status]}". Volte o lote para "Plano de corte gerado" ou "Aguardando plano" antes.`,
      );
    }

    const pieces = await this.prisma.piece.findMany({
      where: { lotId },
      select: {
        id: true, lengthMm: true, widthMm: true, thicknessMm: true, machining: true, quantity: true, rotation90: true, materialId: true,
        material: { include: { sheetFormats: { where: { active: true } } } },
      },
      orderBy: { importRow: { rowNumber: 'asc' } },
    });
    if (!pieces.length) throw new BadRequestException('O lote não tem peças.');

    const unplaced: UnplacedEntry[] = [];
    let shaped = 0;
    const realArea = new Map<string, number>();
    const groups = new Map<string, { material: NonNullable<(typeof pieces)[number]['material']>; items: OptItem[] }>();
    for (const p of pieces) {
      const copies = Array.from({ length: Math.max(1, p.quantity) }, (_, i) => i + 1);
      if (!p.material) {
        copies.forEach((copy) => unplaced.push({ pieceId: p.id, copy, reason: 'Peça sem material cadastrado.' }));
        continue;
      }
      if (!p.material.sheetFormats.length) {
        copies.forEach((copy) =>
          unplaced.push({ pieceId: p.id, copy, reason: `Material ${p.material!.code} sem tamanho de chapa cadastrado.` }),
        );
        continue;
      }
      const g = groups.get(p.material.id) ?? { material: p.material, items: [] };
      const rotation = rotationFor(p.material.grain, p.rotation90);
      const real = shapeOf(p);
      // Aproveitamento sempre pela área real da peça (o canto que sai de uma peça em L é sobra), com ou sem o encaixe.
      if (real) realArea.set(p.id, Number(p.lengthMm) * Number(p.widthMm) - real.removedArea);
      const shape = useShapes ? real : null;
      if (shape) shaped++;
      for (const copy of copies) {
        g.items.push({ key: `${p.id}#${copy}`, length: Number(p.lengthMm), width: Number(p.widthMm), rotation, ...(shape ? { parts: shape.parts, poly: shape.polygon } : {}) });
      }
      groups.set(p.material.id, g);
    }

    const machine = await this.prisma.machine.findFirst({
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      include: { tools: { where: { defaultFor: 'CORTE', active: true } } },
    });
    // A fresa de corte manda: espaço entre peças >= diâmetro dela e refilo >= raio, mesmo se o cadastro disser menos.
    const router = machine?.tools[0] ? Number(machine.tools[0].diameterMm) : 0;
    const machineMin = {
      margin: Math.max(machine ? Number(machine.marginMm) : 0, router / 2),
      kerf: Math.max(machine ? Number(machine.kerfMm) : 0, router),
    };
    // Sobra mínima: a que veio da tela; se não veio, a da máquina (sem isso toda tira de 28 mm virava retalho).
    const minOffcutLength = bodyMinL ?? (machine ? Number(machine.minOffcutLengthMm) : 0);
    const minOffcutWidth = bodyMinW ?? (machine ? Number(machine.minOffcutWidthMm) : 0);
    const params: Record<string, unknown> = { minOffcutLengthMm: minOffcutLength, minOffcutWidthMm: minOffcutWidth, useOffcuts: useStock, useShapes, strategy, alternative, shapedPieces: shaped, materials: [] as unknown[], chosenNotUsed: [] as string[] };
    // Sobra de chapa que ainda não foi cortada: a deste lote some quando o plano é refeito, e a de um plano que já foi
    // trocado por outro nunca vai existir. Nenhuma das duas serve de chapa.
    const uncut = await this.prisma.cutPlanSheet.findMany({
      where: { cutAt: null, plan: { offcuts: { some: {} }, OR: [{ lotId }, { status: 'SUBSTITUIDO' }] } }, select: { planId: true, index: true },
    });
    const ghosts = new Set(uncut.map((s) => `${s.planId}:${s.index}`));
    const real = (o: { sourcePlanId: string | null; sourceSheet: number | null }) => !ghosts.has(`${o.sourcePlanId}:${o.sourceSheet}`);
    const sheets: Prisma.CutPlanSheetCreateWithoutPlanInput[] = [];
    const usedStock: string[] = [];
    const preview: PreviewSheet[] = [];
    let index = 0;
    for (const { material, items: all } of groups.values()) {
      // Com mais de um tamanho cadastrado, usa a maior chapa.
      const fmt = [...material.sheetFormats].sort((a, b) => Number(b.lengthMm) * Number(b.widthMm) - Number(a.lengthMm) * Number(a.widthMm))[0];
      // Refilo e espaço entre peças nunca menores que os da máquina (fresa real da CNC). Material cadastrado com 0
      // (lote 77, 03/12) deixava peças encostadas e o G-code era recusado.
      const sheet = {
        length: Number(fmt.lengthMm), width: Number(fmt.widthMm),
        margin: Math.max(Number(material.marginMm), machineMin.margin),
        kerf: Math.max(Number(material.kerfMm), machineMin.kerf),
      };
      (params.materials as unknown[]).push({ materialId: material.id, code: material.code, grain: material.grain, ...sheet });
      const results: { r: OptSheetResult; sheet: OptSheet; offcutId?: string }[] = [];
      let items = all;
      // 1) Retalhos escolhidos para este lote (Michael 18/12), do maior para o menor: recebem peças primeiro.
      // 2) Se "usar retalhos do estoque" estiver ligado, os outros livres (não reservados para outro lote), do menor
      //    para o maior (como no Dinabox). Cada retalho vira uma chapa pequena, com o refilo e a fresa do material,
      //    e fica no plano só se couber peça. 3) O resto vai para chapas inteiras.
      // Os que o plano anterior deste lote reservou sozinho (reservedAuto) contam como livres para o plano novo.
      const available = (await this.prisma.offcut.findMany({
        where: { materialId: material.id, OR: [{ status: 'DISPONIVEL', reservedLotId: null }, { status: { in: ['DISPONIVEL', 'RESERVADO'] }, reservedLotId: lotId }] },
      })).filter(real);
      const chosen = available.filter((o) => (o.reservedLotId === lotId && !o.reservedAuto) || chosenIds.includes(o.id));
      chosen.sort((a, b) => Number(b.lengthMm) * Number(b.widthMm) - Number(a.lengthMm) * Number(a.widthMm));
      const others = useStock
        ? available.filter((o) => !chosen.includes(o))
          .sort((a, b) => Number(a.lengthMm) * Number(a.widthMm) - Number(b.lengthMm) * Number(b.widthMm))
        : [];
      for (const o of [...chosen, ...others]) {
        if (!items.length) break;
        const os = { length: Number(o.lengthMm), width: Number(o.widthMm), margin: sheet.margin, kerf: sheet.kerf };
        const best = fillOne(items, os, { minOffcutLength, minOffcutWidth, strategy });
        if (!best) continue;
        const keys = new Set(best.placements.map((pl) => pl.key));
        items = items.filter((it) => !keys.has(it.key));
        results.push({ r: best, sheet: os, offcutId: o.id });
        usedStock.push(o.code);
      }
      for (const o of chosen) if (!usedStock.includes(o.code)) (params.chosenNotUsed as string[]).push(o.code);
      const r = items.length ? optimize(items, sheet, { minOffcutLength, minOffcutWidth, strategy, alternative }) : { sheets: [], unplaced: [] };
      for (const u of r.unplaced) {
        const [pieceId, copy] = u.key.split('#');
        unplaced.push({ pieceId, copy: Number(copy), reason: u.reason });
      }
      results.push(...r.sheets.map((x) => ({ r: x, sheet })));
      for (const { r: s, sheet: sh, offcutId } of results) {
        const problems = checkLayout(s.placements, sh);
        if (problems.length) throw new InternalServerErrorException(`Falha interna no otimizador: ${problems[0]}`);
        index++;
        sheets.push({
          index,
          material: { connect: { id: material.id } },
          ...(offcutId ? { offcut: { connect: { id: offcutId } } } : {}),
          lengthMm: sh.length,
          widthMm: sh.width,
          marginMm: sh.margin,
          kerfMm: sh.kerf,
          usedAreaMm2: s.placements.reduce((t, pl) => t + (realArea.get(pl.key.split('#')[0]) ?? pl.length * pl.width), 0),
          offcuts: s.offcuts as unknown as Prisma.InputJsonValue,
          placements: {
            create: s.placements.map((pl) => {
              const [pieceId, copy] = pl.key.split('#');
              return {
                piece: { connect: { id: pieceId } },
                copy: Number(copy),
                xMm: pl.x, yMm: pl.y, lengthMm: pl.length, widthMm: pl.width, rotated: pl.rotated, turned: pl.turned,
              };
            }),
          },
        });
        preview.push({
          index,
          material: material.name,
          lengthMm: sh.length,
          widthMm: sh.width,
          marginMm: sh.margin,
          offcut: offcutId ? true : false,
          usedAreaMm2: Number(sheets[sheets.length - 1].usedAreaMm2),
          placements: s.placements.map((pl) => ({ x: pl.x, y: pl.y, length: pl.length, width: pl.width, ...(pl.poly ? { outline: pl.poly } : {}) })),
          offcuts: s.offcuts,
        });
      }
    }

    return { lot, sheets, unplaced, params, usedStock, notes, preview };
  }

  private async save(
    lotId: string, lot: { status: LotStatus }, sheets: Prisma.CutPlanSheetCreateWithoutPlanInput[], unplaced: UnplacedEntry[],
    params: Record<string, unknown>, usedStock: string[], notes: string | null | undefined, me: AuthUser,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.lot.findUnique({ where: { id: lotId } });
        if (!current || current.status !== lot.status) {
          throw new BadRequestException('O lote foi alterado por outro usuário. Recarregue a página.');
        }
        const last = await tx.cutPlan.findFirst({ where: { lotId }, orderBy: { version: 'desc' } });
        const version = (last?.version ?? 0) + 1;
        // Plano aprovado que está sendo refeito: devolve o que ele não chegou a cortar.
        await undoApprovedPlans(tx, current, me, `Plano de corte refeito (v${version})`);
        await tx.cutPlan.updateMany({ where: { lotId, status: { not: 'SUBSTITUIDO' } }, data: { status: 'SUBSTITUIDO' } });
        const plan = await tx.cutPlan.create({
          data: {
            lot: { connect: { id: lotId } },
            version,
            params: params as Prisma.InputJsonValue,
            unplaced: unplaced as unknown as Prisma.InputJsonValue,
            notes,
            createdBy: { connect: { id: me.id } },
          },
        });
        // Cria chapa por chapa (com as posições aninhadas) para manter a ordem dos índices.
        for (const s of sheets) await tx.cutPlanSheet.create({ data: { ...s, plan: { connect: { id: plan.id } } } });
        // Guarda o plano como saiu do otimizador, para "Redefinir chapa" depois de mover peças.
        const made = await tx.cutPlanSheet.findMany({ where: { planId: plan.id }, orderBy: { index: 'asc' }, include: { placements: true } });
        await tx.cutPlan.update({ where: { id: plan.id }, data: { original: snapshotOf(made) as unknown as Prisma.InputJsonValue } });

        // Os retalhos deste plano ficam reservados para o lote já agora; os que o plano anterior segurava ficam livres.
        const usedIds = made.flatMap((s) => (s.offcutId ? [s.offcutId] : []));
        await releaseFromLot(tx, current, me, `Plano v${version} não usa este retalho`, { reservedAuto: true, id: { notIn: usedIds } });
        await reserveForLot(tx, current, usedIds, me, { auto: true, strict: true, note: `Plano v${version} gerado` });
        await tx.offcut.updateMany({ where: { takenFromLotId: lotId }, data: { takenFromLotId: null } });

        if (lot.status !== 'PLANO_GERADO') {
          await tx.lot.update({ where: { id: lotId }, data: { status: 'PLANO_GERADO' } });
        }
        await tx.lotEvent.create({
          data: {
            lotId, userId: me.id, type: 'plano',
            fromStatus: lot.status, toStatus: 'PLANO_GERADO',
            note: `Plano de corte v${version} gerado: ${sheets.length} chapa(s)${usedStock.length ? ` (${usedStock.length} retalho(s) do estoque: ${usedStock.join(', ')})` : ''}${unplaced.length ? `, ${unplaced.length} peça(s) fora do plano` : ''}.`,
          },
        });
        await this.audit.log(
          { userId: me.id, action: 'gerar_plano', entity: 'cut_plan', entityId: plan.id, details: { lotId, version, chapas: sheets.length, foraDoPlano: unplaced.length, retalhosUsados: usedStock, params } },
          tx,
        );
        return { id: plan.id, version, sheetCount: sheets.length, unplacedCount: unplaced.length, offcutsUsed: usedStock.length };
      },
      { isolationLevel: 'Serializable', timeout: 60_000 },
    );
  }

  async approve(planId: string, body: any, me: AuthUser) {
    const acceptUnplaced = body?.acceptUnplaced === true;
    return this.prisma.$transaction(
      async (tx) => {
        const plan = await tx.cutPlan.findUnique({ where: { id: planId }, include: { lot: true } });
        if (!plan) throw new NotFoundException('Plano de corte não encontrado.');
        if (plan.status !== 'RASCUNHO') throw new BadRequestException('Só a versão mais recente, ainda não aprovada, pode ser aprovada.');
        const unplaced = Array.isArray(plan.unplaced) ? plan.unplaced.length : 0;
        if (unplaced && !acceptUnplaced) {
          throw new BadRequestException(`Há ${unplaced} peça(s) fora do plano. Confirme que elas serão cortadas por fora (ex.: de retalho) para aprovar.`);
        }
        if (plan.lot.status !== 'PLANO_GERADO') {
          throw new BadRequestException(`O lote está em "${LOT_STATUS_LABELS[plan.lot.status]}"; aprove quando estiver em "Plano de corte gerado".`);
        }
        // Michael 21/12: quem aprova tem que ter conferido todas as chapas (abrir cada uma e marcar "Conferi esta chapa").
        const allSheets = await tx.cutPlanSheet.findMany({
          where: { planId }, select: { index: true, checkedById: true, glossyUp: true, material: { select: { glossySide: true } } }, orderBy: { index: 'asc' },
        });
        const noGloss = allSheets.filter((s) => s.material.glossySide && s.glossyUp === null).map((s) => s.index);
        if (noGloss.length) {
          throw new BadRequestException(`Escolha se o lado brilhante fica para cima ou para baixo na chapa ${noGloss.slice(0, 12).join(', ')}${noGloss.length > 12 ? '…' : ''}.`);
        }
        const missing = allSheets.filter((s) => s.checkedById !== me.id).map((s) => s.index);
        if (missing.length) {
          const list = missing.length > 12 ? `${missing.slice(0, 12).join(', ')}…` : missing.join(', ');
          throw new BadRequestException(
            `Confira todas as chapas antes de aprovar. Falta${missing.length > 1 ? 'm' : ''} ${missing.length} de ${allSheets.length}: chapa${missing.length > 1 ? 's' : ''} ${list}.`,
          );
        }
        const r = await tx.cutPlan.updateMany({ where: { id: planId, status: 'RASCUNHO' }, data: { status: 'APROVADO', approvedById: me.id, approvedAt: new Date() } });
        if (r.count !== 1) throw new BadRequestException('O plano foi alterado por outro usuário. Recarregue a página.');
        const l = await tx.lot.updateMany({ where: { id: plan.lotId, status: 'PLANO_GERADO' }, data: { status: 'AGUARDANDO_LIBERACAO' } });
        if (l.count !== 1) throw new BadRequestException('O lote foi alterado por outro usuário. Recarregue a página.');
        await tx.lotEvent.create({
          data: { lotId: plan.lotId, userId: me.id, type: 'plano', fromStatus: 'PLANO_GERADO', toStatus: 'AGUARDANDO_LIBERACAO', note: `Plano de corte v${plan.version} aprovado${unplaced ? ` com ${unplaced} peça(s) fora do plano` : ''}.` },
        });
        // Retalhos do estoque usados como chapa: ficam reservados para o lote até a chapa ser cortada (aí viram USADO sozinhos).
        const fromStock = await tx.cutPlanSheet.findMany({
          where: { planId, offcutId: { not: null } },
          include: { offcut: { select: { code: true, sourceSheet: true, sourcePlan: { select: { status: true, sheets: { select: { index: true, cutAt: true } } } } } } },
        });
        for (const sh of fromStock) {
          const src = sh.offcut!.sourcePlan;
          if (src?.status === 'SUBSTITUIDO' && src.sheets.some((x) => x.index === sh.offcut!.sourceSheet && !x.cutAt)) {
            throw new BadRequestException(`O retalho ${sh.offcut!.code} (chapa ${sh.index}) ia sair de um plano que foi refeito, então ele não existe. Gere o plano de novo.`);
          }
        }
        const stockIds = fromStock.map((s) => s.offcutId!);
        try {
          await reserveForLot(tx, plan.lot, stockIds, me, { auto: true, strict: true, note: `Plano v${plan.version}` });
        } catch (e) {
          if (e instanceof OffcutTaken) throw new BadRequestException(`${e.message} Gere o plano de novo.`);
          throw e;
        }
        for (const sh of fromStock) await logOffcuts(tx, [sh.offcutId!], 'RESERVA', me.name, { lotCode: plan.lot.code, note: `Plano v${plan.version} aprovado: guardado até cortar a chapa ${sh.index}` });
        // Retalho reservado para o lote que não recebeu peça volta a ficar livre para outros lotes.
        await releaseFromLot(tx, plan.lot, me, `Plano v${plan.version} aprovado sem usar este retalho`, { id: { notIn: stockIds } });
        // Usinar do outro lado: o plano faz a face A; a face B vai para a aba. Se alguém conferiu no plano, vale
        // a escolha (peças tiradas ou acrescentadas); senão vão sozinhas as peças com usinagem nas faces A e B.
        const planPieces = await tx.piece.findMany({ where: { placements: { some: { sheet: { planId } } } }, select: { id: true, machining: true } });
        const review = readReview(plan.otherSide);
        const byId = new Map(planPieces.map((p) => [p.id, p]));
        const chosen = review
          ? review.send.filter((x) => byId.has(x.pieceId)).map((x) => ({ piece: byId.get(x.pieceId)!, notes: x.notes ?? null }))
          : planPieces.filter((p) => needsOtherSide(p.machining)).map((piece) => ({ piece, notes: null }));
        const otherSide = chosen.map(({ piece, notes }) => {
          const both = needsOtherSide(piece.machining);
          return { lotId: plan.lotId, pieceId: piece.id, face: both || faceUp(piece.machining) === 'A' ? 'B' : 'A', origin: both ? 'automatico' : 'manual', notes, createdById: me.id };
        });
        if (otherSide.length) {
          await tx.secondSide.createMany({ data: otherSide, skipDuplicates: true });
          // Quem conferiu escolheu mandar: uma peça cancelada antes volta para pendente.
          if (review) {
            for (const r of otherSide) {
              await tx.secondSide.updateMany({
                where: { pieceId: r.pieceId, face: r.face, status: 'CANCELADO' },
                data: { status: 'PENDENTE', notes: r.notes, createdById: me.id, createdAt: new Date(), doneAt: null, doneById: null },
              });
            }
          }
        }
        // Sobras aproveitáveis do plano entram no estoque de retalhos.
        const retalhos = await offcutsFromPlan(tx, planId, me.id);
        await this.audit.log({ userId: me.id, action: 'aprovar_plano', entity: 'cut_plan', entityId: planId, details: { lotId: plan.lotId, version: plan.version, foraDoPlano: unplaced, retalhos, outroLado: otherSide.length } }, tx);
        return { ok: true, offcuts: retalhos, otherSide: otherSide.length };
      },
      { isolationLevel: 'Serializable' },
    );
  }

  /**
   * Lado brilhante na mesa da CNC (Michael 22/12): { up: true | false | null, all?: true }.
   * all = vale para todas as chapas do mesmo material neste plano. Pode mudar também depois de aprovado
   * (a fábrica decide na hora de cortar), mas não em plano substituído.
   */
  async setGlossy(planId: string, index: number, body: any, me: AuthUser) {
    const up = body?.up;
    if (up !== true && up !== false && up !== null) throw new BadRequestException('Escolha "para cima" ou "para baixo".');
    const plan = await this.prisma.cutPlan.findUnique({ where: { id: planId }, select: { id: true, status: true, lotId: true } });
    if (!plan) throw new NotFoundException('Plano de corte não encontrado.');
    if (plan.status !== 'RASCUNHO' && plan.status !== 'APROVADO') throw new BadRequestException('Este plano foi substituído por uma versão mais nova.');
    const sheet = await this.prisma.cutPlanSheet.findUnique({
      where: { planId_index: { planId, index } }, select: { id: true, materialId: true, material: { select: { name: true, glossySide: true } } },
    });
    if (!sheet) throw new NotFoundException('Chapa não encontrada neste plano.');
    if (!sheet.material.glossySide) throw new BadRequestException(`O material ${sheet.material.name} não está marcado com lado brilhante (Materiais).`);
    const where = body?.all ? { planId, materialId: sheet.materialId } : { id: sheet.id };
    const r = await this.prisma.cutPlanSheet.updateMany({ where, data: { glossyUp: up } });
    const txt = up === null ? 'não escolhido' : up ? 'para cima' : 'para baixo';
    await this.audit.log({ userId: me.id, action: 'lado_brilhante', entity: 'cut_plan', entityId: planId, details: { chapa: index, todas: !!body?.all, brilhante: txt } });
    return { ok: true, updated: r.count };
  }

  /** Marca (ou desmarca) a chapa como conferida por quem vai aprovar. Só em plano ainda não aprovado. */
  async checkSheet(planId: string, index: number, body: any, me: AuthUser) {
    const checked = body?.checked !== false;
    const plan = await this.prisma.cutPlan.findUnique({ where: { id: planId }, select: { id: true, status: true, version: true, lot: { select: { status: true } } } });
    if (!plan) throw new NotFoundException('Plano de corte não encontrado.');
    if (plan.status !== 'RASCUNHO') throw new BadRequestException('Este plano já foi aprovado ou substituído.');
    const sheet = await this.prisma.cutPlanSheet.findUnique({
      where: { planId_index: { planId, index } }, select: { id: true, glossyUp: true, material: { select: { glossySide: true } } },
    });
    if (!sheet) throw new NotFoundException('Chapa não encontrada neste plano.');
    if (checked && sheet.material.glossySide && sheet.glossyUp === null) {
      throw new BadRequestException('Este material tem lado brilhante: escolha antes se o brilhante fica para cima ou para baixo na mesa da CNC.');
    }
    await this.prisma.cutPlanSheet.update({
      where: { id: sheet.id },
      data: checked ? { checkedAt: new Date(), checkedById: me.id } : { checkedAt: null, checkedById: null },
    });
    const sheets = await this.prisma.cutPlanSheet.findMany({ where: { planId }, select: { checkedById: true } });
    return { ok: true, checked, mine: sheets.filter((s) => s.checkedById === me.id).length, total: sheets.length };
  }

  /**
   * Ajuste manual de uma peça num plano ainda não aprovado: mover (x, y), girar 90° e/ou trocar de chapa
   * (sheetId de outra chapa do mesmo material, ou "new" para uma chapa nova). Sem x/y, o sistema procura
   * um lugar livre. Recusa sobreposição, distância menor que a fresa, fora do refilo e rotação contra o veio.
   */
  /**
   * Peças dos dois lados no plano: quais têm usinagem nas faces A e B (vão para "Usinar do outro lado" ao aprovar),
   * a escolha de quem conferiu e a lista das outras peças do plano, para acrescentar à mão.
   */
  async otherSide(planId: string) {
    const plan = await this.prisma.cutPlan.findUnique({ where: { id: planId }, select: { id: true, status: true, lotId: true, otherSide: true } });
    if (!plan) throw new NotFoundException('Plano de corte não encontrado.');
    const pieces = await this.prisma.piece.findMany({
      where: { placements: { some: { sheet: { planId } } } },
      select: { id: true, externalId: true, name: true, furnitureName: true, lengthMm: true, widthMm: true, thicknessMm: true, materialRaw: true, machining: true },
      orderBy: { externalId: 'asc' },
    });
    const review = readReview(plan.otherSide);
    const sent = new Map((review?.send ?? []).map((x) => [x.pieceId, x.notes ?? null]));
    const inList = await this.prisma.secondSide.findMany({
      where: { pieceId: { in: pieces.map((p) => p.id) }, status: { not: 'CANCELADO' } },
      select: { pieceId: true, status: true },
    });
    const listed = new Map(inList.map((r) => [r.pieceId, r.status]));
    const row = (p: (typeof pieces)[number]) => {
      const both = needsOtherSide(p.machining);
      const { machining, ...rest } = p;
      return {
        ...rest,
        both,
        ops: { A: faceOps(machining, 'A'), B: faceOps(machining, 'B') },
        send: review ? sent.has(p.id) : both,
        notes: sent.get(p.id) ?? null,
        inList: listed.get(p.id) ?? null,
      };
    };
    const rows = pieces.map(row);
    return {
      editable: plan.status === 'RASCUNHO',
      reviewed: review ? { at: review.reviewedAt, by: review.reviewedByName } : null,
      // Peças com A e B e as acrescentadas à mão.
      items: rows.filter((r) => r.both || r.send),
      // O resto do plano, só para buscar e acrescentar.
      others: rows.filter((r) => !r.both && !r.send).map(({ id, externalId, name, furnitureName }) => ({ id, externalId, name, furnitureName })),
      pending: rows.filter((r) => r.send).length,
      both: rows.filter((r) => r.both).length,
    };
  }

  /** Guarda a conferência feita no plano. As peças só entram na aba quando o plano é aprovado. */
  async saveOtherSide(planId: string, body: any, me: AuthUser) {
    const plan = await this.prisma.cutPlan.findUnique({ where: { id: planId }, select: { id: true, status: true, lotId: true } });
    if (!plan) throw new NotFoundException('Plano de corte não encontrado.');
    if (plan.status !== 'RASCUNHO') throw new BadRequestException('Este plano já foi aprovado; as peças já foram para "Usinar do outro lado".');
    const raw = Array.isArray(body?.send) ? body.send : null;
    if (!raw) throw new BadRequestException('Informe as peças a enviar.');
    const send = raw.map((x: any) => ({ pieceId: str(x, 'pieceId', { required: true })!, notes: str(x, 'notes', { max: 500 }) ?? undefined }));
    const ids = [...new Set(send.map((x: { pieceId: string }) => x.pieceId))] as string[];
    const found = await this.prisma.piece.count({ where: { id: { in: ids }, placements: { some: { sheet: { planId } } } } });
    if (found !== ids.length) throw new BadRequestException('Alguma peça escolhida não está neste plano.');
    const review: Review = { send, reviewedAt: new Date().toISOString(), reviewedById: me.id, reviewedByName: me.name };
    await this.prisma.cutPlan.update({ where: { id: planId }, data: { otherSide: review as unknown as Prisma.InputJsonValue } });
    await this.audit.log({ userId: me.id, action: 'conferir_outro_lado', entity: 'cut_plan', entityId: planId, details: { lotId: plan.lotId, pecas: ids.length } });
    return this.otherSide(planId);
  }

  /**
   * G-code de uma chapa no padrão do Lacut (ver gcode.ts). Só gera; não envia nada para a máquina.
   * O arquivo deve ser conferido no Simulate do NcStudio antes de cortar.
   */
  async gcode(planId: string, sheetIndex: number, override?: Partial<GcodeSettings>) {
    const sheet = await this.prisma.cutPlanSheet.findFirst({
      where: { planId, index: sheetIndex },
      include: {
        material: { select: { name: true, thicknessMm: true, glossySide: true } },
        offcut: { select: { code: true } },
        plan: { select: { version: true, status: true, lot: { select: { code: true } } } },
        placements: {
          orderBy: [{ yMm: 'asc' }, { xMm: 'asc' }, { id: 'asc' }],
          include: { piece: { select: { externalId: true, lengthMm: true, widthMm: true, thicknessMm: true, machining: true, nc: { select: { content: true } } } } },
        },
      },
    });
    if (!sheet) throw new NotFoundException('Chapa não encontrada neste plano.');
    const { machine: gm, settings: saved } = await loadGcodeMachine(this.prisma);
    const settings = { ...saved, ...(override ?? {}) };
    const result = generateSheetGcode(
      {
        marginMm: Number(sheet.marginMm),
        kerfMm: Number(sheet.kerfMm),
        placements: sheet.placements.map((pl, i) => ({
          label: `Peça ${sheet.index}.${i + 1} (${pl.piece.externalId})`,
          pieceLengthMm: Number(pl.piece.lengthMm),
          pieceWidthMm: Number(pl.piece.widthMm),
          thicknessMm: Number(pl.piece.thicknessMm),
          machining: pl.piece.machining,
          nc: pl.piece.nc?.content ?? null,
          xMm: Number(pl.xMm),
          yMm: Number(pl.yMm),
          rotated: pl.rotated,
          turned: pl.turned,
        })),
        offcuts: Array.isArray(sheet.offcuts) ? (sheet.offcuts as unknown as Rect[]) : [],
        lengthMm: Number(sheet.lengthMm),
        widthMm: Number(sheet.widthMm),
        thicknessMm: Number(sheet.material.thicknessMm) || undefined,
      },
      gm,
      settings,
    );
    // Aviso no começo do arquivo (aparece no NcStudio): de que lado fica o brilhante desta chapa.
    if (sheet.material.glossySide) {
      const g = sheet.glossyUp === null ? 'LADO BRILHANTE NAO ESCOLHIDO - CONFERIR NO PLANO' : `LADO BRILHANTE PARA ${sheet.glossyUp ? 'CIMA' : 'BAIXO'}`;
      result.lines.splice(result.lines[0] === '%' ? 1 : 0, 0, `(#### ${g} ####)`);
    }
    return {
      fileName: gcodeFileName(sheet.plan.lot.code, sheet.index, sheet.offcut ? `${sheet.offcut.code}_${sheet.material.name}` : sheet.material.name),
      sheet: { index: sheet.index, lengthMm: Number(sheet.lengthMm), widthMm: Number(sheet.widthMm), material: sheet.material.name, offcut: sheet.offcut?.code ?? null },
      planStatus: sheet.plan.status,
      // Sem conteúdo quando há erro: arquivo com erro não deve chegar à máquina.
      content: result.errors.length ? null : result.lines.join('\r\n') + '\r\n',
      errors: result.errors,
      warnings: result.warnings,
      stats: result.stats,
      settings,
    };
  }

  /**
   * Simulação do caminho da fresa de uma chapa: lê o próprio arquivo (o mesmo que vai para a máquina) e compara a
   * ordem de sempre ("mais próximo primeiro") com a ordem otimizada. Confere que as duas fazem os mesmos cortes.
   */
  async simulate(planId: string, sheetIndex: number, ver?: string) {
    const normal = await this.gcode(planId, sheetIndex, { optimizeOrder: 0 });
    const optimized = await this.gcode(planId, sheetIndex, { optimizeOrder: 1 });
    const active = (await loadGcodeMachine(this.prisma)).settings.optimizeOrder ? 'otimizada' : 'padrao';
    const show = ver === 'otimizada' || ver === 'padrao' ? ver : active;
    const lines = (r: { content: string | null }) => (r.content ? r.content.trimEnd().split('\r\n') : null);
    const a = lines(normal), b = lines(optimized);
    const simA = a ? simulateGcode(a) : null;
    const simB = b ? simulateGcode(b) : null;
    const check = a && b ? sameCuts(a, b) : { ok: false, why: 'arquivo com erro' };
    const pick = show === 'otimizada' ? simB : simA;
    return {
      sheet: normal.sheet,
      fileName: normal.fileName,
      errors: normal.errors,
      active,
      show,
      padrao: simA?.summary ?? null,
      otimizada: simB?.summary ?? null,
      sameCuts: check,
      moves: pick ? pick.moves.map((m) => [m.k, ...m.a.map((v) => Math.round(v * 10) / 10), ...m.b.map((v) => Math.round(v * 10) / 10), m.t, m.blk, m.line]) : [],
      blocks: pick?.summary.blocks.map((b) => ({ name: b.name, tool: b.tool })) ?? [],
    };
  }

  /** Todas as chapas do plano num ZIP. Chapas com erro ficam fora; o LEIA-ME.txt lista erros e avisos. */
  async gcodeZip(planId: string) {
    const plan = await this.prisma.cutPlan.findUnique({
      where: { id: planId },
      include: { lot: { select: { code: true } }, sheets: { select: { index: true }, orderBy: { index: 'asc' } } },
    });
    if (!plan) throw new NotFoundException('Plano de corte não encontrado.');
    const files: { name: string; data: Buffer }[] = [];
    const notes: string[] = [`Lote ${plan.lot.code} · plano v${plan.version} · ${plan.sheets.length} chapas`, ''];
    for (const { index } of plan.sheets) {
      const r = await this.gcode(planId, index);
      if (r.content) files.push({ name: r.fileName, data: Buffer.from(r.content, 'utf8') });
      if (r.errors.length) notes.push(`Chapa ${index}: NÃO GERADA`, ...r.errors.map((e) => `  - ${e}`), '');
      else if (r.warnings.length) notes.push(`Chapa ${index} (${r.fileName}): falta no arquivo`, ...r.warnings.map((w) => `  - ${w}`), '');
    }
    notes.push('Antes de cortar, confira cada arquivo no Simulate do NcStudio.');
    files.push({ name: 'LEIA-ME.txt', data: Buffer.from(notes.join('\r\n'), 'utf8') });
    const clean = (v: string) => v.replace(/[\\/:*?"<>|]+/g, '-');
    return { fileName: `Lote ${clean(plan.lot.code)} - plano v${plan.version} - G-code.zip`, data: makeZip(files) };
  }

  async movePlacement(planId: string, placementId: string, body: any, me: AuthUser) {
    const targetRaw = body?.sheetId as string | undefined;
    const wantRotated = typeof body?.rotated === 'boolean' ? (body.rotated as boolean) : undefined;
    const wantTurned = typeof body?.turned === 'boolean' ? (body.turned as boolean) : undefined;
    const x = num(body, 'xMm', { min: 0 });
    const y = num(body, 'yMm', { min: 0 });
    if ((x === null) !== (y === null)) throw new BadRequestException('Informe x e y juntos, ou nenhum dos dois.');

    return this.prisma.$transaction(
      async (tx) => {
        const plan = await tx.cutPlan.findUnique({ where: { id: planId }, include: { lot: true } });
        if (!plan) throw new NotFoundException('Plano de corte não encontrado.');
        if (plan.status !== 'RASCUNHO' || plan.lot.status !== 'PLANO_GERADO') {
          throw new BadRequestException('Só é possível mover peças em um plano aguardando aprovação, com o lote em "Plano de corte gerado".');
        }
        const pl = await tx.cutPlanPlacement.findUnique({
          where: { id: placementId },
          include: { sheet: { include: { material: true } }, piece: { select: { ...SHAPE_PIECE, rotation90: true, externalId: true } } },
        });
        if (!pl || pl.sheet.planId !== planId) throw new NotFoundException('Peça não encontrada neste plano.');
        const from = pl.sheet;
        const sheet = { length: Number(from.lengthMm), width: Number(from.widthMm), margin: Number(from.marginMm), kerf: Number(from.kerfMm) };

        // Chapa de destino.
        let target = from;
        let created = false;
        if (targetRaw === 'new') {
          const last = await tx.cutPlanSheet.findFirst({ where: { planId }, orderBy: { index: 'desc' } });
          // Saindo de um retalho, a chapa nova é uma chapa inteira do material (tamanho guardado nos parâmetros do plano).
          const full = from.offcutId
            ? ((plan.params as { materials?: { materialId: string; length: number; width: number }[] })?.materials ?? []).find((m) => m.materialId === from.materialId)
            : null;
          target = await tx.cutPlanSheet.create({
            data: {
              planId, index: (last?.index ?? 0) + 1, materialId: from.materialId,
              lengthMm: full ? full.length : from.lengthMm, widthMm: full ? full.width : from.widthMm, marginMm: from.marginMm, kerfMm: from.kerfMm, usedAreaMm2: 0, offcuts: [],
            },
            include: { material: true },
          });
          created = true;
        } else if (targetRaw && targetRaw !== from.id) {
          const t = await tx.cutPlanSheet.findUnique({ where: { id: targetRaw }, include: { material: true } });
          if (!t || t.planId !== planId) throw new BadRequestException('Chapa de destino não pertence a este plano.');
          if (t.materialId !== from.materialId) throw new BadRequestException('A chapa de destino é de outro material.');
          if (Number(t.lengthMm) !== sheet.length || Number(t.widthMm) !== sheet.width) throw new BadRequestException('A chapa de destino tem outro tamanho.');
          target = t;
        }

        // Rotação permitida pelo veio do material e pelo CSV.
        const rule = rotationFor(from.material.grain, pl.piece.rotation90);
        const rotated = wantRotated ?? pl.rotated;
        if (rule === 'none' && rotated) throw new BadRequestException('Esta peça não pode girar (veio do material ou CSV).');
        if (rule === 'forced' && !rotated) throw new BadRequestException('Esta peça precisa ficar girada (veio na largura).');
        const pieceL = Number(pl.piece.lengthMm);
        const pieceW = Number(pl.piece.widthMm);
        const dims = rotated ? { length: pieceW, width: pieceL } : { length: pieceL, width: pieceW };
        // Giro de 180° só muda algo em peça com formato real (peça em L etc.).
        const shape = shapeOf(pl.piece);
        const turned = shape ? (wantTurned ?? pl.turned) : false;

        const others = (await tx.cutPlanPlacement.findMany({ where: { sheetId: target.id, id: { not: pl.id } }, include: { piece: { select: SHAPE_PIECE } } }))
          .map((o) => occupied(o, o.piece));
        let pos: { x: number; y: number };
        if (x !== null && y !== null) {
          pos = { x, y };
        } else {
          const item = { key: pl.id, length: pieceL, width: pieceW, rotation: 'none' as const, ...(shape ? { parts: shape.parts } : {}) };
          const spot = findSpot(others, sheet, item, rotated, turned);
          if (!spot) throw new BadRequestException('Não há espaço livre para esta peça na chapa escolhida.');
          pos = spot;
        }
        const mine = shape
          ? occupied({ xMm: pos.x, yMm: pos.y, lengthMm: dims.length, widthMm: dims.width, rotated, turned }, pl.piece)
          : { ...pos, ...dims };
        const problems = checkLayout([...others, mine], sheet);
        if (problems.length) {
          throw new BadRequestException('Posição inválida: a peça sairia da área útil ou ficaria encostada/sobre outra peça (respeite a fresa e o refilo).');
        }

        await tx.cutPlanPlacement.update({
          where: { id: pl.id },
          data: { sheetId: target.id, xMm: pos.x, yMm: pos.y, lengthMm: dims.length, widthMm: dims.width, rotated, turned },
        });

        // Recalcula aproveitamento e sobras das chapas afetadas; remove a chapa de origem se ficou vazia.
        const params = (plan.params ?? {}) as { minOffcutLengthMm?: number; minOffcutWidthMm?: number };
        const opts = { minOffcutLength: params.minOffcutLengthMm || Infinity, minOffcutWidth: params.minOffcutWidthMm || Infinity };
        let removedIndex: number | null = null;
        for (const sid of new Set([from.id, target.id])) {
          const list = (await tx.cutPlanPlacement.findMany({ where: { sheetId: sid }, include: { piece: { select: SHAPE_PIECE } } })).map((o) => occupied(o, o.piece));
          if (!list.length && sid === from.id) {
            removedIndex = from.index;
            await tx.cutPlanSheet.delete({ where: { id: sid } });
            continue;
          }
          await tx.cutPlanSheet.update({
            where: { id: sid },
            data: {
              usedAreaMm2: list.reduce((s, r) => s + rectArea(r), 0),
              offcuts: layoutOffcuts(list, sheet, opts) as unknown as Prisma.InputJsonValue,
              // A chapa mudou: precisa ser conferida de novo antes de aprovar.
              checkedAt: null,
              checkedById: null,
            },
          });
        }
        if (removedIndex !== null) {
          // Renumera as chapas seguintes (em duas etapas por causa do índice único).
          const after = await tx.cutPlanSheet.findMany({ where: { planId, index: { gt: removedIndex } }, orderBy: { index: 'asc' } });
          for (const s of after) await tx.cutPlanSheet.update({ where: { id: s.id }, data: { index: -s.index } });
          for (const s of after) await tx.cutPlanSheet.update({ where: { id: s.id }, data: { index: s.index - 1 } });
        }

        await this.audit.log(
          {
            userId: me.id, action: 'mover_peca', entity: 'cut_plan', entityId: planId,
            details: {
              peca: pl.piece.externalId,
              de: { chapa: from.index, x: Number(pl.xMm), y: Number(pl.yMm), girada: pl.rotated, girada180: pl.turned },
              para: { chapa: created ? 'nova' : target.index, ...pos, girada: rotated, girada180: turned },
            },
          },
          tx,
        );
        return { ok: true, sheetId: removedIndex !== null && target.id === from.id ? null : target.id, ...pos, rotated, turned };
      },
      { isolationLevel: 'Serializable' },
    );
  }

  /**
   * Volta peças para onde o otimizador tinha posto (Michael 21/12: "redefinir a chapa para a original").
   * Com sheetId: as peças que eram dessa chapa voltam para ela, e as que vieram de outras chapas voltam para as delas.
   * Sem sheetId: o plano todo. Chapas que ficaram vazias somem; chapas apagadas ao mover voltam.
   */
  async resetLayout(planId: string, body: any, me: AuthUser) {
    const sheetId = typeof body?.sheetId === 'string' ? (body.sheetId as string) : null;
    return this.prisma.$transaction(
      async (tx) => {
        const plan = await tx.cutPlan.findUnique({ where: { id: planId }, include: { lot: true } });
        if (!plan) throw new NotFoundException('Plano de corte não encontrado.');
        if (plan.status !== 'RASCUNHO' || plan.lot.status !== 'PLANO_GERADO') {
          throw new BadRequestException('Só é possível redefinir um plano aguardando aprovação, com o lote em "Plano de corte gerado".');
        }
        const orig = plan.original as unknown as OriginalLayout | null;
        if (!orig?.placements?.length) {
          throw new BadRequestException('Este plano foi gerado antes de existir "Redefinir". Gere o plano de novo para poder voltar ao original depois.');
        }
        const now = await tx.cutPlanSheet.findMany({
          where: { planId }, orderBy: { index: 'asc' },
          include: { placements: { include: { piece: { select: { lengthMm: true, widthMm: true } } } } },
        });
        const sheetNow = new Map(now.map((s) => [s.id, s]));
        const where = new Map(now.flatMap((s) => s.placements.map((p) => [p.id, s.id] as const)));
        const pieceOf = new Map(now.flatMap((s) => s.placements.map((p) => [p.id, p.piece] as const)));
        if (sheetId && !sheetNow.has(sheetId)) throw new NotFoundException('Chapa não encontrada neste plano.');

        // Peças a voltar.
        const back = orig.placements.filter((o) => where.has(o.id) && (!sheetId || o.sheetId === sheetId || where.get(o.id) === sheetId));
        if (!back.length) return { ok: true, sheetId, moved: 0 };

        // Chapas originais que sumiram (ficaram vazias ao mover) voltam a existir.
        const idMap = new Map<string, string>();
        let next = Math.max(0, ...now.map((s) => s.index)) + 1;
        for (const sid of new Set(back.map((o) => o.sheetId))) {
          if (sheetNow.has(sid)) continue;
          const o = orig.sheets.find((x) => x.id === sid);
          if (!o) throw new BadRequestException('O plano original está incompleto. Gere o plano de novo.');
          const made = await tx.cutPlanSheet.create({
            data: {
              planId, index: next++, materialId: o.materialId, lengthMm: o.lengthMm, widthMm: o.widthMm, marginMm: o.marginMm, kerfMm: o.kerfMm,
              offcutId: o.offcutId, usedAreaMm2: 0, offcuts: [],
            },
          });
          idMap.set(sid, made.id);
        }

        const touched = new Set<string>();
        let moved = 0;
        for (const o of back) {
          const target = idMap.get(o.sheetId) ?? o.sheetId;
          const from = where.get(o.id)!;
          const pc = pieceOf.get(o.id)!;
          const L = Number(pc.lengthMm), W = Number(pc.widthMm);
          touched.add(from).add(target);
          const cur = sheetNow.get(from)!.placements.find((p) => p.id === o.id)!;
          const still = from === target && Math.abs(Number(cur.xMm) - o.x) < 0.0005 && Math.abs(Number(cur.yMm) - o.y) < 0.0005 && cur.rotated === o.rotated && cur.turned === o.turned;
          if (still) continue;
          moved++;
          await tx.cutPlanPlacement.update({
            where: { id: o.id },
            data: { sheetId: target, xMm: o.x, yMm: o.y, rotated: o.rotated, turned: o.turned, lengthMm: o.rotated ? W : L, widthMm: o.rotated ? L : W },
          });
        }

        // Confere e recalcula as chapas mexidas; apaga as que ficaram vazias.
        const params = (plan.params ?? {}) as { minOffcutLengthMm?: number; minOffcutWidthMm?: number };
        const opts = { minOffcutLength: params.minOffcutLengthMm || Infinity, minOffcutWidth: params.minOffcutWidthMm || Infinity };
        for (const sid of touched) {
          const sh = await tx.cutPlanSheet.findUnique({ where: { id: sid } });
          if (!sh) continue;
          const list = (await tx.cutPlanPlacement.findMany({ where: { sheetId: sid }, include: { piece: { select: SHAPE_PIECE } } })).map((o) => occupied(o, o.piece));
          if (!list.length) {
            await tx.cutPlanSheet.delete({ where: { id: sid } });
            continue;
          }
          const dims = { length: Number(sh.lengthMm), width: Number(sh.widthMm), margin: Number(sh.marginMm), kerf: Number(sh.kerfMm) };
          if (checkLayout(list, dims).length) {
            throw new BadRequestException(
              `Não dá para voltar só esta chapa: a chapa ${sh.index} também foi mexida e uma peça cairia em cima de outra. Use "Voltar o plano todo ao original".`,
            );
          }
          await tx.cutPlanSheet.update({
            where: { id: sid },
            data: { usedAreaMm2: list.reduce((t, r) => t + rectArea(r), 0), offcuts: layoutOffcuts(list, dims, opts) as unknown as Prisma.InputJsonValue, checkedAt: null, checkedById: null },
          });
        }

        // Numeração na ordem original (chapas novas, de "Nova chapa", depois), em duas etapas por causa do índice único.
        const origIndex = new Map(orig.sheets.map((s) => [idMap.get(s.id) ?? s.id, s.index]));
        const left = await tx.cutPlanSheet.findMany({ where: { planId }, orderBy: { index: 'asc' } });
        const order = [...left].sort((a, b) => (origIndex.get(a.id) ?? 1e9 + a.index) - (origIndex.get(b.id) ?? 1e9 + b.index));
        for (const s of left) await tx.cutPlanSheet.update({ where: { id: s.id }, data: { index: -s.index } });
        for (const [i, s] of order.entries()) await tx.cutPlanSheet.update({ where: { id: s.id }, data: { index: i + 1 } });

        if (idMap.size) {
          const fixed: OriginalLayout = {
            sheets: orig.sheets.map((s) => ({ ...s, id: idMap.get(s.id) ?? s.id })),
            placements: orig.placements.map((p) => ({ ...p, sheetId: idMap.get(p.sheetId) ?? p.sheetId })),
          };
          await tx.cutPlan.update({ where: { id: planId }, data: { original: fixed as unknown as Prisma.InputJsonValue } });
        }

        const result = sheetId ? (idMap.get(sheetId) ?? (left.some((s) => s.id === sheetId) ? sheetId : null)) : null;
        const idx = sheetId ? order.findIndex((s) => s.id === result) + 1 : null;
        await this.audit.log(
          { userId: me.id, action: 'redefinir_plano', entity: 'cut_plan', entityId: planId, details: { chapa: idx || 'todas', pecas: moved } },
          tx,
        );
        return { ok: true, sheetId: result, moved };
      },
      { isolationLevel: 'Serializable', timeout: 60_000 },
    );
  }
}

interface OriginalLayout {
  sheets: { id: string; index: number; materialId: string; lengthMm: number; widthMm: number; marginMm: number; kerfMm: number; offcutId: string | null }[];
  placements: { id: string; sheetId: string; x: number; y: number; rotated: boolean; turned: boolean }[];
}

function snapshotOf(sheets: { id: string; index: number; materialId: string; lengthMm: unknown; widthMm: unknown; marginMm: unknown; kerfMm: unknown; offcutId: string | null; placements: { id: string; xMm: unknown; yMm: unknown; rotated: boolean; turned: boolean }[] }[]): OriginalLayout {
  return {
    sheets: sheets.map((s) => ({
      id: s.id, index: s.index, materialId: s.materialId, lengthMm: Number(s.lengthMm), widthMm: Number(s.widthMm),
      marginMm: Number(s.marginMm), kerfMm: Number(s.kerfMm), offcutId: s.offcutId,
    })),
    placements: sheets.flatMap((s) => s.placements.map((p) => ({ id: p.id, sheetId: s.id, x: Number(p.xMm), y: Number(p.yMm), rotated: p.rotated, turned: p.turned }))),
  };
}

function utilization(sheets: { lengthMm: Prisma.Decimal; widthMm: Prisma.Decimal; marginMm: Prisma.Decimal; usedAreaMm2: Prisma.Decimal }[]) {
  const total = sheets.reduce((s, sh) => s + Number(sh.lengthMm) * Number(sh.widthMm), 0);
  const used = sheets.reduce((s, sh) => s + Number(sh.usedAreaMm2), 0);
  return total ? used / total : 0;
}

/**
 * Enche um retalho com as peças que couberem: usa o otimizador só com as peças que cabem nele e fica com a
 * chapa mais cheia que ele montar. null = nenhuma peça cabe.
 */
export function fillOne(items: OptItem[], sheet: OptSheet, opts: OptOptions): OptSheetResult | null {
  const L = sheet.length - 2 * sheet.margin;
  const W = sheet.width - 2 * sheet.margin;
  const fitsIn = (it: OptItem) =>
    (it.rotation !== 'forced' && it.length <= L + 1e-6 && it.width <= W + 1e-6) ||
    (it.rotation !== 'none' && it.width <= L + 1e-6 && it.length <= W + 1e-6);
  const candidates = items.filter(fitsIn);
  if (!candidates.length) return null;
  const r = optimize(candidates, sheet, opts);
  const best = [...r.sheets].sort((a, b) => b.usedArea - a.usedArea)[0];
  return best && best.placements.length ? best : null;
}
