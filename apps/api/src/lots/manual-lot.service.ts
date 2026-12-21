import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { ImportsService } from '../imports/imports.service';
import { ascii, toCsv } from '../dinabox/lot-csv';
import { validateMachining } from './machining-edit';
import { cleanHingeParams, hingeOps, mergeOps, missingHingeFields } from './presets';

const MAX_ROWS = 5000;

const num = (v: unknown, what: string, min: number, max: number) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw new BadRequestException(`${what}: valor inválido (entre ${min} e ${max}).`);
  return n;
};
const text = (v: unknown, max: number) => String(v ?? '').replace(/[;\r\n]/g, ' ').trim().slice(0, max);

/**
 * Lote manual: o gestor da CNC digita as peças (sem projeto no Dinabox). O sistema monta a mesma lista de corte
 * (modelo Lacut) que o Dinabox gera e abre a conferência da importação: dali em diante é o mesmo caminho de
 * todo lote (plano de corte, etiquetas, G-code). Usinagens padrão (dobradiças) entram na peça já na criação.
 */
@Injectable()
export class ManualLotService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly imports: ImportsService) {}

  /** Materiais cadastrados e fitas já usadas (para a tela escolher). */
  async options() {
    const [materials, presets, edges] = await Promise.all([
      this.prisma.material.findMany({ where: { active: true }, select: { id: true, name: true, thicknessMm: true, manufacturer: true }, orderBy: { name: 'asc' } }),
      this.presets(),
      this.prisma.$queryRaw<{ v: string }[]>`
        SELECT v FROM (
          SELECT "edgeLeft" AS v FROM "Piece" UNION ALL SELECT "edgeRight" FROM "Piece" UNION ALL SELECT "edgeTop" FROM "Piece" UNION ALL SELECT "edgeBottom" FROM "Piece"
        ) e WHERE v IS NOT NULL AND trim(v) <> '' GROUP BY v ORDER BY count(*) DESC LIMIT 60`,
    ]);
    return {
      nextCode: await this.nextCode(),
      materials: materials.map((m) => ({ ...m, thicknessMm: Number(m.thicknessMm) })),
      presets: presets.filter((p) => p.active),
      edges: edges.map((e) => e.v.trim()),
    };
  }

  /**
   * Próximo número de lote manual (Michael 21/12: "código crescente, o sistema mesmo já adiciona"): M001, M002...
   * Segue o maior número já usado em lotes manuais (M120 → M121) e nas conferências ainda abertas.
   */
  async nextCode(): Promise<string> {
    const [lots, pending] = await Promise.all([
      this.prisma.lot.findMany({ where: { origin: 'MANUAL' }, select: { code: true } }),
      this.prisma.import.findMany({ where: { origin: 'MANUAL', status: 'PREVIEW' }, select: { file: { select: { fileName: true } } } }),
    ]);
    const nums = [
      ...lots.map((l) => /^M(\d+)$/i.exec(l.code.trim())?.[1]),
      ...pending.map((i) => /^Lote M(\d+) - Manual\.csv$/i.exec(i.file.fileName)?.[1]),
    ].filter(Boolean).map(Number);
    const n = Math.max(0, ...nums) + 1;
    return `M${String(n).padStart(3, '0')}`;
  }

  // ---------- Biblioteca de usinagens padrão ----------

  async presets() {
    const rows = await this.prisma.machiningPreset.findMany({ orderBy: { name: 'asc' } });
    return rows.map((r) => {
      const params = cleanHingeParams(r.params);
      return { id: r.id, name: r.name, kind: r.kind, params, notes: r.notes, active: r.active, updatedAt: r.updatedAt, missing: missingHingeFields(params) };
    });
  }

  async savePreset(id: string | null, b: any, userId: string) {
    const name = text(b?.name, 80);
    if (!name) throw new BadRequestException('Dê um nome à usinagem padrão (ex.: Porta com 3 dobradiças).');
    const params = cleanHingeParams(b?.params);
    const data = { name, params: params as unknown as Prisma.InputJsonValue, notes: text(b?.notes, 500) || null, active: b?.active !== false, updatedById: userId };
    const other = await this.prisma.machiningPreset.findFirst({ where: { name, ...(id ? { id: { not: id } } : {}) } });
    if (other) throw new BadRequestException(`Já existe a usinagem padrão "${name}".`);
    const before = id ? await this.prisma.machiningPreset.findUnique({ where: { id } }) : null;
    if (id && !before) throw new NotFoundException('Usinagem padrão não encontrada.');
    const r = id ? await this.prisma.machiningPreset.update({ where: { id }, data }) : await this.prisma.machiningPreset.create({ data: { ...data, kind: 'DOBRADICA' } });
    await this.audit.log({ userId, action: id ? 'alterar' : 'criar', entity: 'machining-preset', entityId: r.id, details: { nome: name, antes: before?.params ?? null, depois: params } });
    return (await this.presets()).find((p) => p.id === r.id);
  }

  /** Mostra os furos que a usinagem padrão faria numa peça desse tamanho (mesma conta da criação do lote). */
  async previewPreset(id: string | null, b: any) {
    const params = id ? cleanHingeParams((await this.mustPreset(id)).params) : cleanHingeParams(b?.params);
    const L = num(b?.length, 'Comprimento', 1, 5000);
    const W = num(b?.width, 'Largura', 1, 5000);
    const T = num(b?.thickness, 'Espessura', 1, 100);
    const { face, ops } = hingeOps(params, L, W, T);
    return { face, machining: validateMachining(mergeOps(null, face, ops)) };
  }

  private async mustPreset(id: string) {
    const r = await this.prisma.machiningPreset.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Usinagem padrão não encontrada.');
    return r;
  }

  // ---------- Lote manual ----------

  async create(b: any, userId: string) {
    // O número é sempre o próximo da sequência (não é digitado), para os lotes manuais não ficarem bagunçados.
    const code = await this.nextCode();
    if (await this.prisma.lot.findFirst({ where: { code, status: { not: 'CANCELADO' } } })) throw new BadRequestException(`Já existe o lote ${code}.`);
    const name = text(b?.name, 120);
    if (!name) throw new BadRequestException('Dê um nome ao lote (ex.: Reposição portas cozinha).');
    const description = text(b?.description, 300);
    const client = text(b?.client, 120);
    const list = Array.isArray(b?.pieces) ? b.pieces : [];
    if (!list.length) throw new BadRequestException('Adicione pelo menos uma peça.');
    if (list.length > 500) throw new BadRequestException('Peças diferentes demais (máximo 500 linhas).');

    const materials = new Map((await this.prisma.material.findMany({ where: { active: true } })).map((m) => [m.id, m]));
    const presetIds = [...new Set(list.map((p: any) => p?.presetId).filter(Boolean))] as string[];
    const presets = new Map((await this.prisma.machiningPreset.findMany({ where: { id: { in: presetIds } } })).map((p) => [p.id, p]));

    type Row = { name: string; L: number; W: number; T: number; material: string; manufacturer: string; line: string; qty: number; note: string; rotate: boolean; edges: Record<string, string>; machining: Record<string, unknown> };
    const rows: Row[] = [];
    list.forEach((p: any, i: number) => {
      const where = `Linha ${i + 1}`;
      const pname = text(p?.name, 80);
      if (!pname) throw new BadRequestException(`${where}: escreva a identificação da peça (ex.: Lateral, Porta).`);
      const m = materials.get(String(p?.materialId ?? ''));
      if (!m) throw new BadRequestException(`${where} (${pname}): escolha o material (cadastrado em Materiais).`);
      const T = Number(m.thicknessMm);
      const L = num(p?.length, `${where} (${pname}) comprimento`, 1, 5000);
      const W = num(p?.width, `${where} (${pname}) largura`, 1, 5000);
      const qty = num(p?.quantity, `${where} (${pname}) quantidade`, 1, 1000);
      if (!Number.isInteger(qty)) throw new BadRequestException(`${where} (${pname}): quantidade deve ser um número inteiro.`);
      let machining: Record<string, unknown> = mergeOps(null, 'A', []);
      if (p?.presetId) {
        const pr = presets.get(String(p.presetId));
        if (!pr) throw new BadRequestException(`${where} (${pname}): usinagem padrão não encontrada.`);
        try {
          const { face, ops } = hingeOps(cleanHingeParams(pr.params), L, W, T);
          machining = mergeOps(machining, face, ops);
        } catch (e) {
          throw new BadRequestException(`${where} (${pname}), "${pr.name}": ${(e as Error).message}`);
        }
      }
      if (p?.machining) {
        for (const f of ['A', 'B', 'C', 'D', 'E', 'F']) {
          const extra = (p.machining as any)[f];
          if (Array.isArray(extra) && extra.length) machining = mergeOps(machining, f as 'A', extra);
        }
      }
      machining = validateMachining(machining);
      const edges: Record<string, string> = {};
      for (const side of ['top', 'left', 'right', 'bottom']) edges[side] = text(p?.edges?.[side], 60);
      rows.push({
        name: pname, L, W, T, material: `${m.name}`, manufacturer: m.line ?? '', line: m.manufacturer ?? '', qty, note: text(p?.note, 200),
        rotate: p?.rotate !== false, edges, machining,
      });
    });
    const total = rows.reduce((a, r) => a + r.qty, 0);
    if (total > MAX_ROWS) throw new BadRequestException(`Lote grande demais (${total} peças; máximo ${MAX_ROWS}).`);

    // Código de cada peça: mesma sequência dos lotes do Dinabox (a partir de 500001), uma por peça física.
    const codes = await this.prisma.$queryRaw<{ v: bigint }[]>`SELECT nextval('piece_code_seq') AS v FROM generate_series(1, ${total})`;
    let k = 0;
    const csvRows: string[][] = [];
    for (const r of rows) {
      const faces = ['A', 'B'].filter((f) => Array.isArray(r.machining[f]) && (r.machining[f] as unknown[]).length);
      for (let i = 0; i < r.qty; i++) {
        const pc = String(codes[k++].v);
        csvRows.push([
          pc, ascii(r.name), r.L.toFixed(3), r.W.toFixed(3), r.T.toFixed(1), ascii(r.material), '', '1', r.rotate ? '1' : '0', r.rotate ? '1' : '0',
          ascii(name), ascii(description), ascii(client || name), ascii(r.note), code, faces.length === 2 ? `b${pc}` : '', JSON.stringify(r.machining),
          ascii(r.edges.top) || ' ', ascii(r.edges.left) || ' ', ascii(r.edges.right) || ' ', ascii(r.edges.bottom) || ' ',
          '', 'A', '', ascii(r.manufacturer), ascii(r.line), '',
        ]);
      }
    }
    const file = `Lote ${code} - Manual.csv`;
    const imp = await this.imports.createPreview({ originalname: file, buffer: toCsv(csvRows) }, { origin: 'MANUAL' }, userId);
    await this.audit.log({ userId, action: 'criar-lote-manual', entity: 'import', entityId: imp.id, details: { lote: code, nome: name, linhas: rows.length, pecas: total } });
    return { importId: imp.id, pieces: total, code };
  }
}
