import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';

const AI_KEY = 'quote.ai';
const MAX_IMG = 6 * 1024 * 1024;
const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
/** Modelo de imagem do Google (Nano Banana 2). Pode trocar em Configurações sem mexer no código. */
export const DEFAULT_MODEL = 'gemini-3.1-flash-image';

type AiCfg = { key?: string; model?: string; limite?: number };
const USO_KEY = 'quote.ai.uso';
/** Limite de fotos por mês que o próprio sistema respeita (trava de gasto, além do alerta do Google). */
const LIMITE0 = 100;
const mesAtual = () => new Date().toISOString().slice(0, 7);

/** "data:image/png;base64,..." -> { mime, buf } */
export function fromDataUrl(v: unknown, what = 'Imagem') {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(v ?? ''));
  if (!m) throw new BadRequestException(`${what}: envie uma imagem PNG, JPG ou WEBP.`);
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAX_IMG) throw new BadRequestException(`${what}: vazia ou maior que 6 MB.`);
  return { mime: m[1], buf };
}

/**
 * Imagens do orçamento (vista 3D dos módulos, foto realista da IA) e a ligação com a IA de imagem do Google (Gemini).
 * A chave da IA fica no banco (AppSetting "quote.ai"), nunca volta para a tela nem vai para o código.
 */
@Injectable()
export class QuoteImagesService {
  private thumbs = new Map<string, { mime: string; buf: Buffer }>();
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async save(quoteId: string, kind: string, data: unknown, userId: string) {
    if (!(await this.prisma.quote.findUnique({ where: { id: quoteId }, select: { id: true } }))) throw new NotFoundException('Orçamento não encontrado.');
    const { mime, buf } = fromDataUrl(data);
    const img = await this.prisma.quoteImage.create({
      data: { quoteId, kind: kind === 'ia' ? 'ia' : '3d', mimeType: mime, content: new Uint8Array(buf), createdById: userId },
      select: { id: true, kind: true },
    });
    return img;
  }

  async get(id: string) {
    const img = await this.prisma.quoteImage.findUnique({ where: { id } });
    if (!img) throw new NotFoundException('Imagem não encontrada.');
    return { mime: img.mimeType, buf: Buffer.from(img.content) };
  }

  /** Foto da chapa para o 3D: a do cadastro (Materiais) ou, para material do Dinabox, a miniatura que vem no projeto. */
  async materialPhoto(id: string): Promise<{ mime: string; buf: Buffer }> {
    if (!id.startsWith('dbx:')) {
      const img = await this.prisma.materialImage.findUnique({ where: { materialId: id } });
      if (!img) throw new NotFoundException('Material sem foto.');
      return { mime: img.mimeType, buf: Buffer.from(img.content) };
    }
    const dinaboxId = id.slice(4).split('|')[0];
    const mat = await this.prisma.material.findFirst({ where: { dinaboxId, image: { isNot: null } }, select: { id: true } });
    if (mat) return this.materialPhoto(mat.id);
    const hit = this.thumbs.get(dinaboxId);
    if (hit) return hit;
    const url = await this.thumbUrl(dinaboxId);
    if (!url) throw new NotFoundException('Material sem foto.');
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    const mime = r?.headers.get('content-type')?.split(';')[0] ?? '';
    if (!r?.ok || !TYPES.has(mime)) throw new NotFoundException('Não foi possível baixar a foto do Dinabox.');
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX_IMG) throw new NotFoundException('Foto do Dinabox grande demais.');
    const out = { mime, buf };
    if (this.thumbs.size > 300) this.thumbs.clear();
    this.thumbs.set(dinaboxId, out);
    return out;
  }

  private async thumbUrl(dinaboxId: string) {
    const imps = await this.prisma.dinaboxImport.findMany({ orderBy: { createdAt: 'desc' }, take: 150, select: { raw: true } });
    for (const imp of imps) {
      for (const m of ((imp.raw as any)?.woodwork ?? []) as any[]) {
        for (const p of (m?.parts ?? []) as any[]) {
          if (String(p?.material_id) !== dinaboxId || !p.material_thumbnail) continue;
          try {
            const u = new URL(String(p.material_thumbnail));
            if (u.protocol === 'https:' && (u.hostname === 'dinabox.app' || u.hostname.endsWith('.dinabox.app'))) return u.toString();
          } catch { /* endereço inválido */ }
        }
      }
    }
    return null;
  }

  // ---------- IA de imagem (Google Gemini) ----------

  private async aiCfg(): Promise<AiCfg> {
    const row = await this.prisma.appSetting.findUnique({ where: { key: AI_KEY } });
    return (row?.value as AiCfg | null) ?? {};
  }

  private async uso() {
    const row = await this.prisma.appSetting.findUnique({ where: { key: USO_KEY } });
    const v = (row?.value as { mes?: string; n?: number } | null) ?? {};
    return v.mes === mesAtual() ? v.n ?? 0 : 0;
  }

  async aiInfo() {
    const c = await this.aiCfg();
    return { configured: !!c.key, model: c.model || DEFAULT_MODEL, keyEnd: c.key ? c.key.slice(-4) : null, limite: c.limite ?? LIMITE0, usados: await this.uso() };
  }

  async saveAi(b: { key?: unknown; model?: unknown; removeKey?: unknown; limite?: unknown }, userId: string) {
    const cur = await this.aiCfg();
    const next: AiCfg = { ...cur };
    if (b.removeKey === true) delete next.key;
    const key = String(b.key ?? '').trim();
    if (key) {
      if (!/^[A-Za-z0-9_.\-]{20,300}$/.test(key)) throw new BadRequestException('Chave inválida: copie a chave inteira do Google AI Studio.');
      next.key = key;
    }
    if (b.model !== undefined) {
      const model = String(b.model ?? '').trim();
      if (model && !/^[a-z0-9.\-]{3,80}$/.test(model)) throw new BadRequestException('Nome do modelo inválido.');
      next.model = model || undefined;
    }
    if (b.limite !== undefined) {
      const n = Math.round(Number(b.limite));
      if (!Number.isFinite(n) || n < 0 || n > 100000) throw new BadRequestException('Limite por mês inválido.');
      next.limite = n;
    }
    await this.prisma.appSetting.upsert({ where: { key: AI_KEY }, create: { key: AI_KEY, value: next as Prisma.InputJsonValue }, update: { value: next as Prisma.InputJsonValue } });
    await this.audit.log({ userId, action: 'orcamento-ia-config', entity: 'setting', details: { key: key ? 'trocada' : b.removeKey ? 'removida' : 'mantida', model: next.model ?? DEFAULT_MODEL } });
    return this.aiInfo();
  }

  /**
   * Foto realista a partir da vista 3D (medidas e posição certas) e, se tiver, da foto do ambiente do cliente.
   * Devolve a imagem como data URL; quem chama decide se guarda no orçamento.
   */
  async realistic(b: { base?: unknown; foto?: unknown; pedido?: unknown; materiais?: unknown }, userId: string) {
    const c = await this.aiCfg();
    if (!c.key) throw new BadRequestException('A IA de imagem ainda não foi configurada. Um administrador precisa colar a chave do Google em Orçamentos › Configurações › IA de imagem.');
    const limite = c.limite ?? LIMITE0, usados = await this.uso();
    if (usados >= limite) throw new BadRequestException(`Limite de ${limite} fotos por IA neste mês atingido. Um administrador pode aumentar em Orçamentos › Configurações › IA de imagem.`);
    const base = fromDataUrl(b.base, 'Vista 3D');
    const foto = b.foto ? fromDataUrl(b.foto, 'Foto do ambiente') : null;
    const pedido = String(b.pedido ?? '').trim().slice(0, 1500);
    const materiais = String(b.materiais ?? '').trim().slice(0, 800);
    const text = [
      'You are rendering a photorealistic interior design image of custom-made furniture (Brazilian "móveis planejados") for a client proposal.',
      'IMAGE 1 is a simple 3D mockup of the furniture. Keep EXACTLY the same furniture: same modules, positions, proportions, number of doors, drawers and shelves, and the same camera angle. Do not add or remove furniture modules.',
      foto ? 'IMAGE 2 is a photo of the real room where the furniture will be installed. Place the furniture in this room, matching its walls, floor, lighting and perspective as well as possible.' : 'Create a clean, well-lit, modern room around the furniture (walls, floor, soft natural light).',
      materiais ? `Finishes (MDF): ${materiais}. Use the textures shown on the mockup as the color/wood reference.` : 'Use the textures shown on the mockup as the color/wood reference.',
      'Make it look like a professional interior photo: realistic materials, soft shadows, natural light, high detail. No text, no watermark, no people.',
      pedido ? `Extra instructions from the salesperson (Portuguese): ${pedido}` : '',
    ].filter(Boolean).join('\n');
    const parts: any[] = [{ text }, { inline_data: { mime_type: base.mime, data: base.buf.toString('base64') } }];
    if (foto) parts.push({ inline_data: { mime_type: foto.mime, data: foto.buf.toString('base64') } });
    const model = c.model || DEFAULT_MODEL;
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': c.key },
      body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '16:9' } } }),
      signal: AbortSignal.timeout(120_000),
    }).catch((e) => { throw new BadRequestException(`Não foi possível falar com a IA do Google (${(e as Error).message}). O servidor precisa de internet.`); });
    const j: any = await r.json().catch(() => null);
    if (!r.ok) {
      const msg = j?.error?.message ?? `erro ${r.status}`;
      throw new BadRequestException(r.status === 400 && /API key/i.test(msg) ? 'A chave da IA do Google é inválida. Confira em Orçamentos › Configurações › IA de imagem.' : `A IA do Google recusou: ${msg}`);
    }
    const out = (j?.candidates?.[0]?.content?.parts ?? []).find((p: any) => p?.inlineData?.data || p?.inline_data?.data);
    const d = out?.inlineData ?? out?.inline_data;
    if (!d?.data) throw new BadRequestException('A IA não devolveu imagem. Tente de novo ou mude o pedido.');
    const uso = { mes: mesAtual(), n: (await this.uso()) + 1 };
    await this.prisma.appSetting.upsert({ where: { key: USO_KEY }, create: { key: USO_KEY, value: uso }, update: { value: uso } });
    await this.audit.log({ userId, action: 'orcamento-ia-imagem', entity: 'quote', details: { model, foto: !!foto } });
    return { data: `data:${d.mimeType ?? d.mime_type ?? 'image/png'};base64,${d.data}` };
  }
}
