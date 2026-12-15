import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { ncPreview, parseAspireNc } from './aspire-nc';
import { loadGcodeMachine } from './cut-plans.service';

/** Programa do Aspire (.nc) preso na peça: o G-code da chapa leva ele para a posição da peça. */
@Controller('lots')
export class AspireController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private async piece(lotId: string, pieceId: string) {
    const p = await this.prisma.piece.findFirst({ where: { id: pieceId, lotId }, include: { lot: { select: { status: true } }, nc: true } });
    if (!p) throw new NotFoundException('Peça não encontrada.');
    return p;
  }

  private async summary(fileName: string, content: string, T: number, W: number, L: number) {
    const parsed = parseAspireNc(content, T);
    const { machine } = await loadGcodeMachine(this.prisma);
    const tools = parsed.tools.map((n) => {
      const t = (machine.tools ?? []).find((x) => x.number === n);
      return { number: n, name: t?.name ?? null, diameterMm: t?.diameterMm ?? null, rpm: parsed.segments.find((s) => s.tool === n)?.rpm ?? null };
    });
    const warnings = [...parsed.warnings];
    for (const t of tools) if (!t.name) warnings.push(`A T${t.number} não está cadastrada com essa posição em Máquina e ferramentas: o G-code da chapa vai dar erro até cadastrar.`);
    for (const seg of ncPreview(parsed, T, 1e9)) {
      const t = (machine.tools ?? []).find((x) => x.number === seg.tool);
      const moves = seg.paths.some((q) => q.some(([x, y]) => Math.abs(x - q[0][0]) > 0.01 || Math.abs(y - q[0][1]) > 0.01));
      if (t && (t.type === 'BROCA' || t.shape === 'BROCA') && moves) {
        warnings.push(`O programa anda de lado cortando com a T${seg.tool}, mas a T${seg.tool} da máquina é "${t.name}" (broca): o G-code da chapa vai dar erro. Confira o número da ferramenta no Aspire.`);
      }
    }
    const b = parsed.cutBox;
    if (b && (b.x0 < -30 || b.y0 < -30 || b.x1 > W + 30 || b.y1 > L + 30)) {
      warnings.push(`Corta fora da peça (X ${Math.round(b.x0)} a ${Math.round(b.x1)}, Y ${Math.round(b.y0)} a ${Math.round(b.y1)}; peça ${W} × ${L}). Confira se a peça foi desenhada no Aspire com o canto de baixo à esquerda em X0 Y0, X = largura.`);
    }
    // Onde a ferramenta (raio cheio) passa da borda da peça: no G-code da chapa só sai com esse lado livre.
    const sides: string[] = [];
    const prev = ncPreview(parsed, T, 1e9);
    let out = { esquerda: 0, direita: 0, baixo: 0, cima: 0 };
    for (const seg of prev) {
      const r = (tools.find((t) => t.number === seg.tool)?.diameterMm ?? 0) / 2;
      for (const q of seg.paths) for (const [x, y] of q) {
        out = { esquerda: Math.max(out.esquerda, r - x), direita: Math.max(out.direita, x + r - W), baixo: Math.max(out.baixo, r - y), cima: Math.max(out.cima, y + r - L) };
      }
    }
    for (const [k, v] of Object.entries(out)) if (v > 0.5) sides.push(`${Math.round(v)} mm na ${k === 'baixo' ? 'borda de baixo' : k === 'cima' ? 'borda de cima' : `borda da ${k}`}`);
    if (sides.length) {
      warnings.push(`A ferramenta passa da peça (${sides.join(', ')}). No G-code da chapa o programa só sai se esse lado da peça estiver livre no plano (sem peça vizinha e sem a beira da chapa); senão ele é pulado com aviso.`);
    }
    return {
      fileName,
      errors: parsed.errors,
      warnings,
      tools,
      minZ: parsed.minZ,
      cutBox: b,
      preview: ncPreview(parsed, T).map((p) => ({ tool: p.tool, paths: p.paths.map((q) => q.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10])) })),
    };
  }

  @Get(':id/pieces/:pieceId/nc')
  @RequirePermissions('lots.view')
  async get(@Param('id') id: string, @Param('pieceId') pieceId: string) {
    const p = await this.piece(id, pieceId);
    if (!p.nc) return null;
    return { ...(await this.summary(p.nc.fileName, p.nc.content, Number(p.thicknessMm), Number(p.widthMm), Number(p.lengthMm))), createdAt: p.nc.createdAt };
  }

  /** Prender o .nc na peça (e, se pedir, nas peças iguais do lote: mesmo nome e mesmas medidas). */
  @Post(':id/pieces/:pieceId/nc')
  @RequirePermissions('cutplans.manage')
  async put(@Param('id') id: string, @Param('pieceId') pieceId: string, @Body() body: any, @CurrentUser() me: AuthUser) {
    const p = await this.piece(id, pieceId);
    if (p.lot.status === 'FINALIZADO' || p.lot.status === 'CANCELADO') throw new BadRequestException('O lote já foi encerrado.');
    const content = typeof body?.content === 'string' ? body.content : '';
    const fileName = String(body?.fileName ?? 'aspire.nc').slice(0, 200);
    if (!content.trim()) throw new BadRequestException('Arquivo vazio.');
    if (content.length > 4_000_000) throw new BadRequestException('Arquivo grande demais (máximo 4 MB).');
    const s = await this.summary(fileName, content, Number(p.thicknessMm), Number(p.widthMm), Number(p.lengthMm));
    if (s.errors.length) throw new BadRequestException(s.errors.join(' '));
    const targets = body?.same
      ? await this.prisma.piece.findMany({
          where: { lotId: id, name: p.name, lengthMm: p.lengthMm, widthMm: p.widthMm, thicknessMm: p.thicknessMm },
          select: { id: true, externalId: true },
        })
      : [{ id: p.id, externalId: p.externalId }];
    for (const t of targets) {
      await this.prisma.pieceNc.upsert({
        where: { pieceId: t.id },
        create: { pieceId: t.id, fileName, content, uploadedById: me.id },
        update: { fileName, content, uploadedById: me.id, createdAt: new Date() },
      });
    }
    await this.audit.log({ userId: me.id, action: 'programa_aspire', entity: 'piece', entityId: p.id, details: { arquivo: fileName, pecas: targets.map((t) => t.externalId), anterior: p.nc?.fileName ?? null } });
    return { ...s, pieces: targets.length };
  }

  @Delete(':id/pieces/:pieceId/nc')
  @RequirePermissions('cutplans.manage')
  async remove(@Param('id') id: string, @Param('pieceId') pieceId: string, @CurrentUser() me: AuthUser) {
    const p = await this.piece(id, pieceId);
    if (!p.nc) return { ok: true };
    await this.prisma.pieceNc.delete({ where: { pieceId } });
    await this.audit.log({ userId: me.id, action: 'tirar_programa_aspire', entity: 'piece', entityId: p.id, details: { arquivo: p.nc.fileName } });
    return { ok: true };
  }
}
