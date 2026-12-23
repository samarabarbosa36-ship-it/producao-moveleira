import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { reserveForLot } from '../offcuts/reservations';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { CsvFormatError, readCsv, SupportedEncoding } from '../import/csv-reader';
import { FIELDS, FieldKey, ResolvedMapping, resolveMapping, SPEEDY_DEFAULT_MAPPING } from '../import/fields';
import { materialKey, RowInput, summarize, validateRows, ValidationContext } from '../import/validate';

const FIELD_KEYS = new Set<string>(FIELDS.map((f) => f.key));
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

type Tx = Prisma.TransactionClient | PrismaService;

/** Projeto do sistema para lote sem projeto (pedido do Michael 15/12). */
export const NO_PROJECT_CODE = 'SEM-PROJETO';

@Injectable()
export class ImportsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** Lê o arquivo, guarda o original e cria a importação em modo de prévia. */
  async createPreview(
    file: { originalname: string; buffer: Buffer },
    opts: { templateId?: string | null; delimiter?: string | null; encoding?: string | null; origin?: 'DINABOX' | 'MANUAL' | null; lotMeta?: Record<string, unknown> | null },
    userId: string,
  ) {
    if (!file?.buffer?.length) throw new BadRequestException('Envie um arquivo CSV.');
    if (file.buffer.length > MAX_FILE_BYTES) throw new BadRequestException('Arquivo maior que 20 MB.');
    if (opts.encoding && !['utf-8', 'windows-1252'].includes(opts.encoding)) {
      throw new BadRequestException('Codificação inválida (use utf-8 ou windows-1252).');
    }

    const template = opts.templateId
      ? await this.prisma.importTemplate.findUnique({ where: { id: opts.templateId } })
      : await this.prisma.importTemplate.findFirst({ where: { isDefault: true } });
    if (opts.templateId && !template) throw new NotFoundException('Modelo de importação não encontrado.');

    let csv;
    try {
      csv = readCsv(file.buffer, {
        delimiter: opts.delimiter || template?.delimiter || null,
        encoding: (opts.encoding || template?.encoding || null) as SupportedEncoding | null,
      });
    } catch (e) {
      if (e instanceof CsvFormatError) throw new BadRequestException(e.message);
      throw e;
    }
    const candidates = (template?.mapping as Record<FieldKey, string[]> | undefined) ?? SPEEDY_DEFAULT_MAPPING;
    const mapping = resolveMapping(candidates, csv.headers);
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const fileName = Buffer.from(file.originalname, 'latin1').toString('utf8'); // multer entrega o nome em latin1

    const sameFile = await this.prisma.import.findFirst({
      where: { file: { sha256 }, status: 'CONFIRMED' },
      include: { lot: { select: { code: true } } },
    });

    const imp = await this.prisma.$transaction(
      async (tx) => {
        const f = await tx.importFile.create({
          data: { fileName, sizeBytes: file.buffer.length, sha256, content: new Uint8Array(file.buffer) },
        });
        const imp = await tx.import.create({
          data: {
            fileId: f.id,
            templateId: template?.id ?? null,
            delimiter: csv.delimiter,
            encoding: csv.encoding,
            headers: csv.headers,
            mapping: mapping as Prisma.InputJsonValue,
            createdById: userId,
            origin: opts.origin ?? null,
            ...(opts.lotMeta ? { lotMeta: opts.lotMeta as Prisma.InputJsonValue } : {}),
          },
        });
        await tx.importRow.createMany({
          data: csv.rows.map((r) => ({ importId: imp.id, rowNumber: r.rowNumber, original: r.values })),
        });
        await this.audit.log(
          { userId, action: 'upload', entity: 'import', entityId: imp.id, details: { fileName, sha256, rows: csv.rows.length } },
          tx,
        );
        return imp;
      },
      { timeout: 60_000 },
    );
    return { id: imp.id, duplicateOfLot: sameFile?.lot?.code ?? null };
  }

  private async context(tx: Tx, importId: string): Promise<ValidationContext> {
    const [materials, aliases, existing] = await Promise.all([
      tx.material.findMany({ where: { active: true }, select: { id: true, name: true, thicknessMm: true } }),
      tx.materialAlias.findMany({ where: { material: { active: true } }, include: { material: { select: { id: true, thicknessMm: true } } } }),
      tx.piece.findMany({
        where: { lot: { status: { not: 'CANCELADO' }, importId: { not: importId } } },
        select: { externalId: true, lot: { select: { code: true } } },
      }),
    ]);
    const known = new Map<string, { id: string; thicknessMm: string }>();
    for (const m of materials) known.set(materialKey(m.name), { id: m.id, thicknessMm: m.thicknessMm.toString() });
    for (const a of aliases) known.set(materialKey(a.alias), { id: a.material.id, thicknessMm: a.material.thicknessMm.toString() });
    return {
      knownMaterials: known,
      existingExternalIds: new Map(existing.map((p) => [p.externalId, p.lot.code])),
    };
  }

  private async loadAndValidate(tx: Tx, importId: string) {
    const imp = await tx.import.findUnique({
      where: { id: importId },
      include: {
        file: { select: { fileName: true, sizeBytes: true, sha256: true } },
        createdBy: { select: { name: true } },
        lot: { select: { id: true, code: true } },
        template: { select: { id: true, name: true } },
      },
    });
    if (!imp) throw new NotFoundException('Importação não encontrada.');
    const rows = await tx.importRow.findMany({ where: { importId }, orderBy: { rowNumber: 'asc' } });
    const input: RowInput[] = rows.map((r) => ({
      rowNumber: r.rowNumber,
      original: r.original as Record<string, string>,
      overrides: r.overrides as Partial<Record<FieldKey, string>>,
      excluded: r.excluded,
    }));
    const ctx = await this.context(tx, importId);
    const validated = validateRows(input, imp.mapping as ResolvedMapping, ctx);
    return { imp, rows, validated, ctx };
  }

  async getPreview(importId: string) {
    const { imp, rows, validated } = await this.loadAndValidate(this.prisma, importId);
    return {
      import: {
        id: imp.id, status: imp.status, delimiter: imp.delimiter, encoding: imp.encoding,
        headers: imp.headers, mapping: imp.mapping, file: imp.file, createdBy: imp.createdBy,
        createdAt: imp.createdAt, lot: imp.lot, template: imp.template,
      },
      fields: FIELDS,
      summary: summarize(validated),
      rows: validated.map((v, i) => {
        const { machining, ...values } = v.values;
        return {
          id: rows[i].id,
          rowNumber: v.rowNumber,
          excluded: v.excluded,
          overrides: rows[i].overrides,
          values,
          machiningCount: countMachining(machining),
          issues: v.issues,
        };
      }),
    };
  }

  private async assertPreview(importId: string) {
    const imp = await this.prisma.import.findUnique({ where: { id: importId } });
    if (!imp) throw new NotFoundException('Importação não encontrada.');
    if (imp.status !== 'PREVIEW') throw new ConflictException('Esta importação já foi concluída ou cancelada.');
    return imp;
  }

  /** Reprocessa o arquivo original com outro delimitador/codificação (mantém o mesmo arquivo). */
  async reparse(importId: string, opts: { delimiter?: string | null; encoding?: string | null }, userId: string) {
    const imp = await this.assertPreview(importId);
    const file = await this.prisma.importFile.findUniqueOrThrow({ where: { id: imp.fileId } });
    let csv;
    try {
      csv = readCsv(Buffer.from(file.content), {
        delimiter: opts.delimiter || null,
        encoding: (opts.encoding || null) as SupportedEncoding | null,
      });
    } catch (e) {
      if (e instanceof CsvFormatError) throw new BadRequestException(e.message);
      throw e;
    }
    const template = imp.templateId ? await this.prisma.importTemplate.findUnique({ where: { id: imp.templateId } }) : null;
    const mapping = resolveMapping((template?.mapping as Record<FieldKey, string[]>) ?? SPEEDY_DEFAULT_MAPPING, csv.headers);
    await this.prisma.$transaction(async (tx) => {
      await tx.importRow.deleteMany({ where: { importId } });
      await tx.import.update({
        where: { id: importId },
        data: { delimiter: csv.delimiter, encoding: csv.encoding, headers: csv.headers, mapping: mapping as Prisma.InputJsonValue },
      });
      await tx.importRow.createMany({
        data: csv.rows.map((r) => ({ importId, rowNumber: r.rowNumber, original: r.values })),
      });
      await this.audit.log({ userId, action: 'reprocessar', entity: 'import', entityId: importId, details: opts }, tx);
    });
  }

  async setMapping(importId: string, mapping: unknown, userId: string) {
    const imp = await this.assertPreview(importId);
    if (!mapping || typeof mapping !== 'object') throw new BadRequestException('Mapeamento inválido.');
    const headers = new Set(imp.headers);
    const clean: ResolvedMapping = {};
    for (const [k, v] of Object.entries(mapping as Record<string, unknown>)) {
      if (!FIELD_KEYS.has(k)) throw new BadRequestException(`Campo desconhecido: ${k}.`);
      if (v !== null && (typeof v !== 'string' || !headers.has(v))) {
        throw new BadRequestException(`A coluna "${String(v)}" não existe no arquivo.`);
      }
      clean[k as FieldKey] = v as string | null;
    }
    await this.prisma.import.update({ where: { id: importId }, data: { mapping: clean as Prisma.InputJsonValue } });
    await this.audit.log({ userId, action: 'mapear_colunas', entity: 'import', entityId: importId, details: clean });
  }

  /** Correção de uma linha antes de confirmar. O valor original nunca é alterado. */
  async patchRow(importId: string, rowId: string, body: any, userId: string) {
    await this.assertPreview(importId);
    const row = await this.prisma.importRow.findFirst({ where: { id: rowId, importId } });
    if (!row) throw new NotFoundException('Linha não encontrada.');
    const data: Prisma.ImportRowUpdateInput = {};
    if (body?.overrides !== undefined) {
      if (typeof body.overrides !== 'object' || body.overrides === null) throw new BadRequestException('Correções inválidas.');
      const o: Record<string, string> = {};
      for (const [k, v] of Object.entries(body.overrides)) {
        if (!FIELD_KEYS.has(k) || k === 'machining') throw new BadRequestException(`Campo não pode ser corrigido: ${k}.`);
        if (v === null) continue; // null remove a correção e volta ao original
        if (typeof v !== 'string') throw new BadRequestException(`Valor inválido para ${k}.`);
        o[k] = v;
      }
      data.overrides = o;
    }
    if (body?.excluded !== undefined) {
      if (typeof body.excluded !== 'boolean') throw new BadRequestException('"excluded" deve ser verdadeiro/falso.');
      data.excluded = body.excluded;
    }
    await this.prisma.importRow.update({ where: { id: rowId }, data });
    await this.audit.log({
      userId, action: 'corrigir_linha', entity: 'import', entityId: importId,
      details: { linha: row.rowNumber, antes: { overrides: row.overrides, excluded: row.excluded }, depois: body },
    });
  }

  /** Confirma: cria o lote e as peças numa única transação. */
  async confirm(
    importId: string,
    body: { projectId?: string; projectIds?: string[]; noProject?: boolean; newProject?: { code?: string; name?: string; client?: string } },
    userId: string,
  ) {
    const result = await this.prisma.$transaction(
      async (tx) => {
        // Trava a importação: duas confirmações simultâneas não geram dois lotes.
        const locked = await tx.import.updateMany({ where: { id: importId, status: 'PREVIEW' }, data: { status: 'CONFIRMED', confirmedAt: new Date() } });
        if (locked.count !== 1) {
          const exists = await tx.import.findUnique({ where: { id: importId } });
          if (!exists) throw new NotFoundException('Importação não encontrada.');
          throw new ConflictException('Esta importação já foi concluída ou cancelada.');
        }
        const { imp, rows, validated, ctx } = await this.loadAndValidate(tx, importId);
        const summary = summarize(validated);
        if (!summary.canConfirm) {
          throw new BadRequestException(`Há ${summary.errorRows} linha(s) com erro. Corrija ou exclua antes de confirmar.`);
        }

        // Projetos do lote (Michael 15/12): um ou vários existentes, um novo, ou nenhum ("Sem projeto").
        const chosen = [...new Set([...(Array.isArray(body.projectIds) ? body.projectIds : []), ...(body.projectId ? [body.projectId] : [])].filter((x) => typeof x === 'string' && x))].slice(0, 50);
        const ids: string[] = [];
        for (const id of chosen) {
          const proj = await tx.project.findUnique({ where: { id } });
          if (!proj) throw new BadRequestException('Projeto não encontrado.');
          if (proj.cancelledAt) throw new BadRequestException(`O projeto ${proj.code} foi cancelado. Reative o projeto antes de criar o lote.`);
          ids.push(id);
        }
        const code = body.newProject?.code?.trim();
        const name = body.newProject?.name?.trim();
        if (code || name) {
          if (!code || !name) throw new BadRequestException('Para criar um projeto novo, informe código e nome.');
          if (await tx.project.findUnique({ where: { code } })) throw new BadRequestException(`Já existe um projeto com o código ${code}.`);
          const p = await tx.project.create({
            data: { code, name, client: body.newProject?.client?.trim() || summary.clients.join(', ') || null },
          });
          ids.push(p.id);
          await this.audit.log({ userId, action: 'criar', entity: 'project', entityId: p.id, details: { code, name, origem: 'importacao' } }, tx);
        }
        if (!ids.length) {
          if (!body.noProject) throw new BadRequestException('Escolha um projeto, crie um novo ou marque "Sem projeto".');
          // Lote sem projeto (ex.: reposição avulsa, peças de estoque): fica no projeto "Sem projeto" do sistema.
          const none = await tx.project.upsert({ where: { code: NO_PROJECT_CODE }, update: {}, create: { code: NO_PROJECT_CODE, name: 'Sem projeto', notes: 'Lotes criados sem projeto.' } });
          ids.push(none.id);
        }
        const projectId = ids[0];
        const meta = ((await tx.import.findUnique({ where: { id: importId }, select: { lotMeta: true } }))?.lotMeta ?? {}) as { name?: string | null; dueDate?: string | null; notes?: string | null; offcutIds?: string[] };

        const lot = await tx.lot.create({
          data: {
            code: summary.lotCodes[0],
            projectId,
            client: summary.clients.join(', ') || null,
            importId,
            status: 'IMPORTADO',
            origin: imp.origin,
            name: meta.name || null,
            dueDate: meta.dueDate ? new Date(`${meta.dueDate}T12:00:00`) : null,
            notes: meta.notes || null,
            projects: { create: ids.map((id) => ({ projectId: id })) },
          },
        });
        // Retalhos escolhidos na tela Criar lote: ficam reservados para este lote (só os que ainda estão livres).
        if (meta.offcutIds?.length) {
          const me = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, name: true } });
          await reserveForLot(tx, lot, meta.offcutIds, me, { auto: false, strict: false, note: 'Escolhido ao criar o lote' });
        }

        const pieces: Prisma.PieceCreateManyInput[] = [];
        validated.forEach((v, i) => {
          if (v.excluded) return;
          const val = v.values;
          pieces.push({
            lotId: lot.id,
            importRowId: rows[i].id,
            externalId: val.externalId!,
            pieceCode: val.pieceCode,
            moduleCode: val.moduleCode,
            furnitureNumber: val.furnitureNumber,
            groupCode: val.groupCode,
            qrcode: val.qrcode,
            name: val.name!,
            lengthMm: val.lengthMm!,
            widthMm: val.widthMm!,
            thicknessMm: val.thicknessMm!,
            quantity: val.quantity!,
            materialId: ctx.knownMaterials.get(materialKey(val.material!))?.id ?? null,
            materialRaw: val.material!,
            rotation90: val.rotation90,
            rotationFlag: val.rotationFlag,
            furnitureName: val.furnitureName,
            environment: val.environment,
            client: val.client,
            notes: val.notes,
            edgeTop: val.edgeTop,
            edgeLeft: val.edgeLeft,
            edgeRight: val.edgeRight,
            edgeBottom: val.edgeBottom,
            drillingB: val.drillingB,
            machining: (val.machining ?? undefined) as Prisma.InputJsonValue | undefined,
            manufacturer: val.manufacturer,
            productLine: val.productLine,
          });
        });
        await tx.piece.createMany({ data: pieces });
        await tx.lotEvent.create({
          data: {
            lotId: lot.id, userId, type: 'importacao', toStatus: 'IMPORTADO',
            note: `${pieces.length} peças importadas de ${imp.file.fileName}` +
              (summary.excludedRows ? ` (${summary.excludedRows} linha(s) excluída(s))` : ''),
          },
        });
        await this.audit.log(
          { userId, action: 'confirmar', entity: 'import', entityId: importId, details: { lotId: lot.id, lote: lot.code, pecas: pieces.length } },
          tx,
        );
        return { lotId: lot.id, pieces: pieces.length };
      },
      { timeout: 120_000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    return result;
  }

  async cancel(importId: string, userId: string) {
    const r = await this.prisma.import.updateMany({ where: { id: importId, status: 'PREVIEW' }, data: { status: 'CANCELLED' } });
    if (r.count !== 1) throw new ConflictException('Só é possível cancelar uma importação em prévia.');
    await this.audit.log({ userId, action: 'cancelar', entity: 'import', entityId: importId });
  }

  list() {
    return this.prisma.import.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true, status: true, createdAt: true, confirmedAt: true,
        file: { select: { fileName: true, sizeBytes: true } },
        createdBy: { select: { name: true } },
        lot: { select: { id: true, code: true } },
        _count: { select: { rows: true } },
      },
    });
  }
}

function countMachining(m: unknown): number {
  if (!m || typeof m !== 'object') return 0;
  return Object.values(m as Record<string, unknown>).reduce<number>((n, v) => n + (Array.isArray(v) ? v.length : 0), 0);
}
