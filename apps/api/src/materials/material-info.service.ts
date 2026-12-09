import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';

export const MAX_IMAGE = 5 * 1024 * 1024;
export const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

const s = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
/** Compara nomes sem acento, caixa ou espaços repetidos ("Poente 15mm" = "POENTE  15 mm"). */
export const norm = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, '').replace(/,/g, '.');
const thick = (v: unknown) => {
  const x = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(x) ? Math.round(x * 10) / 10 : 0;
};

/** Um material como vem nas peças de um projeto do Dinabox. */
export interface DinaboxMaterial {
  dinaboxId: string;
  name: string;
  thicknessMm: number;
  manufacturer: string;
  line: string;
  thumbnail: string;
}

/** Materiais diferentes (nome + espessura) usados nas peças de um ou mais projetos do Dinabox. */
export function dinaboxMaterials(projects: any[]): DinaboxMaterial[] {
  const out = new Map<string, DinaboxMaterial>();
  for (const raw of projects) {
    for (const m of Array.isArray(raw?.woodwork) ? raw.woodwork : []) {
      for (const p of Array.isArray(m?.parts) ? m.parts : []) {
        const name = s(p.material_name);
        if (!name) continue;
        const t = thick(p.thickness);
        const key = `${norm(name)}|${t}`;
        if (out.has(key)) continue;
        out.set(key, {
          dinaboxId: s(p.material_id), name, thicknessMm: t,
          // No Dinabox o fabricante é material_manufacturer (ex.: PLACAS DO BRASIL) e a linha é material_collection (ex.: VERSÁTEIS).
          manufacturer: s(p.material_manufacturer), line: s(p.material_collection), thumbnail: s(p.material_thumbnail),
        });
      }
    }
  }
  return [...out.values()];
}

@Injectable()
export class MaterialInfoService {
  private readonly log = new Logger('Materiais');
  constructor(private readonly prisma: PrismaService) {}

  async image(id: string) {
    const img = await this.prisma.materialImage.findUnique({ where: { materialId: id } });
    if (!img) throw new NotFoundException('Material sem foto.');
    return img;
  }

  async setImage(id: string, mime: string, buf: Buffer, source: 'enviada' | 'dinabox', sourceUrl: string | null = null) {
    if (!IMAGE_TYPES.has(mime)) throw new BadRequestException('Envie uma foto (JPG, PNG, WEBP ou GIF).');
    if (!buf.length || buf.length > MAX_IMAGE) throw new BadRequestException('Foto vazia ou maior que 5 MB.');
    if (!(await this.prisma.material.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Material não encontrado.');
    const data = { mimeType: mime, content: new Uint8Array(buf), source, sourceUrl };
    await this.prisma.$transaction([
      this.prisma.materialImage.upsert({ where: { materialId: id }, create: { materialId: id, ...data }, update: data }),
      this.prisma.material.update({ where: { id }, data: { imageAt: new Date() } }),
    ]);
  }

  async removeImage(id: string) {
    await this.prisma.$transaction([
      this.prisma.materialImage.deleteMany({ where: { materialId: id } }),
      this.prisma.material.update({ where: { id }, data: { imageAt: null } }),
    ]);
  }

  /** Baixa a miniatura do Dinabox. Qualquer falha (sem internet, link quebrado) só deixa o material sem foto. */
  async download(url: string): Promise<{ mime: string; buf: Buffer } | null> {
    if (!/^https:\/\//i.test(url)) return null;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      const mime = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (!res.ok || !IMAGE_TYPES.has(mime)) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length && buf.length <= MAX_IMAGE ? { mime, buf } : null;
    } catch {
      return null;
    }
  }

  /**
   * Completa os materiais cadastrados com o que o Dinabox informa: fabricante, linha e foto da chapa.
   * Só preenche o que está em branco (o que foi digitado aqui não muda) e nunca troca uma foto enviada à mão.
   * O material do Dinabox é achado pelo id do Dinabox, por um nome no CSV ("Poente 15mm") ou pelo nome + espessura.
   */
  async fillFromDinabox(list: DinaboxMaterial[], opts: { images?: boolean } = {}) {
    const result = { found: list.length, matched: 0, updated: 0, images: 0, notFound: [] as string[] };
    if (!list.length) return result;
    const materials = await this.prisma.material.findMany({
      select: { id: true, name: true, thicknessMm: true, manufacturer: true, line: true, dinaboxId: true, imageAt: true, aliases: { select: { alias: true } }, image: { select: { source: true, sourceUrl: true } } },
    });
    for (const d of list) {
      const csvName = norm(`${d.name} ${d.thicknessMm}mm`);
      const m =
        materials.find((x) => d.dinaboxId && x.dinaboxId === d.dinaboxId && Number(x.thicknessMm) === d.thicknessMm) ??
        materials.find((x) => x.aliases.some((a) => norm(a.alias) === csvName) || norm(x.name) === csvName) ??
        materials.find((x) => norm(x.name) === norm(d.name) && Number(x.thicknessMm) === d.thicknessMm);
      if (!m) {
        result.notFound.push(`${d.name} ${d.thicknessMm}mm`);
        continue;
      }
      result.matched++;
      const data: Record<string, string> = {};
      if (!s(m.manufacturer) && d.manufacturer) data.manufacturer = d.manufacturer;
      if (!s(m.line) && d.line) data.line = d.line;
      if (!m.dinaboxId && d.dinaboxId) data.dinaboxId = d.dinaboxId;
      if (Object.keys(data).length) {
        await this.prisma.material.update({ where: { id: m.id }, data });
        Object.assign(m, data);
        result.updated++;
      }
      const wantImage = opts.images !== false && d.thumbnail && m.image?.source !== 'enviada' && m.image?.sourceUrl !== d.thumbnail;
      if (wantImage) {
        const img = await this.download(d.thumbnail);
        if (img) {
          await this.setImage(m.id, img.mime, img.buf, 'dinabox', d.thumbnail);
          m.image = { source: 'dinabox', sourceUrl: d.thumbnail };
          result.images++;
        }
      }
    }
    return result;
  }

  /** Usa todos os projetos do Dinabox já importados (a versão mais nova de cada um). */
  async fillFromAllProjects() {
    const imports = await this.prisma.dinaboxImport.findMany({ orderBy: { createdAt: 'desc' }, distinct: ['projectId'], select: { raw: true } });
    return this.fillFromDinabox(dinaboxMaterials(imports.map((i) => i.raw)));
  }

  /**
   * Depois de importar um projeto do Dinabox: fabricante e linha na hora; as fotos baixam em segundo plano
   * para não atrasar a importação (nos testes automáticos não baixa nada da internet).
   */
  async afterImport(raw: any) {
    const list = dinaboxMaterials([raw]);
    await this.fillFromDinabox(list, { images: false });
    if (process.env.NODE_ENV === 'test') return;
    this.fillFromDinabox(list).catch((e) => this.log.warn(`Não baixei as fotos dos materiais do Dinabox: ${(e as Error).message}`));
  }
}
