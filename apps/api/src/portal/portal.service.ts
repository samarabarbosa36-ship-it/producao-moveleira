import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { promises as fsp } from 'fs';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { absPath, discardUploads, keepUpload, originalName } from '../common/file-storage';
import { BoardEventsService } from '../board/board-events.service';
import { BoardTimelineService } from '../board/timeline.service';
import { ProgressService } from '../projects/progress.service';
import { QuotesService } from '../quotes/quotes.service';
import { STATUSES, TYPES } from '../service/service.service';

export type PortalOpts = { fotos: boolean; pagamentos: boolean };
const DEFAULT_OPTS: PortalOpts = { fotos: true, pagamentos: false };
const optsOf = (v: Prisma.JsonValue | null | undefined): PortalOpts => ({ ...DEFAULT_OPTS, ...((v as Partial<PortalOpts>) ?? {}) });

/** O cliente escolhe só estes tipos ao abrir assistência pelo portal (pós-venda é agendado pela empresa). */
export const PORTAL_TYPES = ['AJUSTE', 'PECA_FALTANDO', 'PECA_DANIFICADA', 'DEFEITO', 'OUTRO'] as const;
const KIND_LABEL: Record<string, string> = { ENTREGA: 'Entrega', MONTAGEM: 'Montagem', ASSISTENCIA: 'Assistência', MEDICAO: 'Medição' };
const DOC_KINDS = ['CONTRATO', 'PROJETO', 'OUTRO'];
const MAX_PORTAL_FILE = 50 * 1024 * 1024;
const MAX_CASES_PER_DAY = 3;

const onlyDigits = (s: string) => s.replace(/\D/g, '');
/** CPF ou CNPJ com dígitos verificadores certos. */
export function validDoc(v: string) {
  const d = onlyDigits(v);
  const calc = (base: string, weights: number[]) => {
    const s = weights.reduce((a, w, i) => a + Number(base[i]) * w, 0) % 11;
    return s < 2 ? 0 : 11 - s;
  };
  if (d.length === 11 && !/^(\d)\1+$/.test(d)) {
    const w1 = [10, 9, 8, 7, 6, 5, 4, 3, 2];
    const w2 = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
    return calc(d, w1) === Number(d[9]) && calc(d, w2) === Number(d[10]);
  }
  if (d.length === 14 && !/^(\d)\1+$/.test(d)) {
    const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    return calc(d, w1) === Number(d[12]) && calc(d, w2) === Number(d[13]);
  }
  return false;
}
const fmtDoc = (v: string) => {
  const d = onlyDigits(v);
  return d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
};

/**
 * Portal do cliente: um link sem login por projeto (cartão do quadro). O cliente acompanha as etapas, vê as datas de
 * entrega e montagem, as fotos da montagem, assina o contrato/projeto pelo celular e abre assistência.
 * O link é um código aleatório de 32 caracteres; desligar ou gerar outro invalida o anterior.
 */
@Injectable()
export class PortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: BoardEventsService,
    private readonly timeline: BoardTimelineService,
    private readonly progress: ProgressService,
    private readonly quotes: QuotesService,
  ) {}

  // ---------- Dentro do sistema (cartão do quadro) ----------

  async admin(cardId: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, select: { id: true, portalToken: true, portalAt: true, portalOpts: true, portalSeenAt: true, phone: true, clientName: true, title: true } });
    if (!c) throw new NotFoundException('Cartão não encontrado.');
    const docs = await this.prisma.portalDocument.findMany({ where: { cardId }, orderBy: { createdAt: 'desc' }, select: { id: true, title: true, kind: true, needsSignature: true, fileName: true, sizeBytes: true, sha256: true, createdAt: true, viewedAt: true, signedAt: true, signerName: true, signerDoc: true, signerIp: true, signerAgent: true, cancelledAt: true, quoteId: true } });
    return { token: c.portalToken, since: c.portalAt, seenAt: c.portalSeenAt, opts: optsOf(c.portalOpts), phone: c.phone, clientName: c.clientName, title: c.title, docs };
  }

  async newLink(cardId: string, userId: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, select: { id: true, portalToken: true, sourceCardId: true } });
    if (!c) throw new NotFoundException('Cartão não encontrado.');
    if (c.sourceCardId) throw new BadRequestException('Abra o portal no cartão do projeto, não na cópia da fila.');
    const token = randomBytes(24).toString('base64url');
    await this.prisma.boardCard.update({ where: { id: cardId }, data: { portalToken: token, portalAt: new Date() } });
    await this.prisma.boardComment.create({ data: { cardId, userId, type: 'producao', text: c.portalToken ? 'Novo link do portal do cliente criado (o anterior parou de funcionar).' : 'Link do portal do cliente criado.' } });
    await this.audit.log({ userId, action: 'portal-link', entity: 'card', entityId: cardId, details: { novo: !!c.portalToken } });
    return this.admin(cardId);
  }

  async disable(cardId: string, userId: string) {
    await this.prisma.boardCard.update({ where: { id: cardId }, data: { portalToken: null } });
    await this.prisma.boardComment.create({ data: { cardId, userId, type: 'producao', text: 'Link do portal do cliente desligado.' } });
    await this.audit.log({ userId, action: 'portal-desligar', entity: 'card', entityId: cardId });
    return this.admin(cardId);
  }

  async setOpts(cardId: string, b: Partial<PortalOpts>, canValues: boolean, userId: string) {
    const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, select: { portalOpts: true } });
    if (!c) throw new NotFoundException('Cartão não encontrado.');
    const o = optsOf(c.portalOpts);
    if (typeof b.fotos === 'boolean') o.fotos = b.fotos;
    if (typeof b.pagamentos === 'boolean') {
      if (!canValues) throw new ForbiddenException('Só quem vê os valores do projeto pode mostrar os pagamentos ao cliente.');
      o.pagamentos = b.pagamentos;
    }
    await this.prisma.boardCard.update({ where: { id: cardId }, data: { portalOpts: o } });
    await this.audit.log({ userId, action: 'portal-opcoes', entity: 'card', entityId: cardId, details: o });
    return this.admin(cardId);
  }

  async addDocument(cardId: string, file: Express.Multer.File | undefined, b: { title: string; kind: string; needsSignature: boolean; quoteId: string | null }, userId: string) {
    try {
      if (!file) throw new BadRequestException('Escolha o arquivo PDF.');
      const name = originalName(file, 'documento.pdf');
      if (!/pdf/i.test(file.mimetype) && !/\.pdf$/i.test(name)) throw new BadRequestException('Mande o documento em PDF.');
      if (file.size > MAX_PORTAL_FILE) throw new BadRequestException('PDF muito grande (máximo 50 MB).');
      if (!DOC_KINDS.includes(b.kind)) throw new BadRequestException('Tipo de documento inválido.');
      const c = await this.prisma.boardCard.findUnique({ where: { id: cardId }, select: { id: true } });
      if (!c) throw new NotFoundException('Cartão não encontrado.');
      const buf = await fsp.readFile(file.path);
      if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new BadRequestException('O arquivo não é um PDF.');
      const sha256 = createHash('sha256').update(buf).digest('hex');
      const storagePath = await keepUpload(file, name);
      const d = await this.prisma.portalDocument.create({
        data: { cardId, title: b.title, kind: b.kind, needsSignature: b.needsSignature, fileName: name, mimeType: 'application/pdf', sizeBytes: file.size, storagePath, sha256, quoteId: b.quoteId, createdById: userId },
      });
      await this.prisma.boardComment.create({ data: { cardId, userId, type: 'producao', text: `"${b.title}" mandado ao portal do cliente${b.needsSignature ? ' para assinar' : ''}.` } });
      await this.audit.log({ userId, action: 'portal-documento', entity: 'card', entityId: cardId, details: { id: d.id, titulo: b.title, sha256 } });
      return this.admin(cardId);
    } finally {
      await discardUploads(file ? [file] : []);
    }
  }

  async cancelDocument(cardId: string, id: string, userId: string) {
    const d = await this.prisma.portalDocument.findFirst({ where: { id, cardId } });
    if (!d) throw new NotFoundException('Documento não encontrado.');
    if (d.signedAt) throw new BadRequestException('Documento já assinado pelo cliente: não pode ser retirado.');
    await this.prisma.portalDocument.update({ where: { id }, data: { cancelledAt: new Date() } });
    await this.audit.log({ userId, action: 'portal-documento-retirar', entity: 'card', entityId: cardId, details: { id, titulo: d.title } });
    return this.admin(cardId);
  }

  async documentFile(cardId: string, id: string) {
    const d = await this.prisma.portalDocument.findFirst({ where: { id, cardId } });
    if (!d) throw new NotFoundException('Documento não encontrado.');
    return d;
  }

  // ---------- Link público (sem login) ----------

  private async byToken(token: string) {
    if (!/^[A-Za-z0-9_-]{32}$/.test(token ?? '')) throw new NotFoundException('Link inválido ou desligado.');
    const c = await this.prisma.boardCard.findUnique({
      where: { portalToken: token },
      select: {
        id: true, number: true, title: true, clientName: true, environments: true, dueDate: true, soldAt: true, completedAt: true, cancelledAt: true, dinaboxCode: true,
        description: true, portalOpts: true, saleValue: true, clientId: true, client: { select: { companyId: true } }, column: { select: { done: true } },
        seller: { select: { name: true, phone: true } },
      },
    });
    if (!c || c.cancelledAt) throw new NotFoundException('Link inválido ou desligado.');
    return c;
  }

  async publicData(token: string) {
    const c = await this.byToken(token);
    const opts = optsOf(c.portalOpts);
    await this.prisma.boardCard.update({ where: { id: c.id }, data: { portalSeenAt: new Date() } });

    // Empresa: a do cliente no CRM, senão a do orçamento, senão os dados gerais.
    const q = await this.prisma.quote.findFirst({ where: { cardId: c.id }, orderBy: { updatedAt: 'desc' }, select: { companyId: true } });
    const cfg = await this.quotes.config(c.client?.companyId ?? q?.companyId ?? null);
    const o = (cfg.options ?? {}) as { logo?: string; logoLight?: string; cor?: string };

    // Etapas (mesma linha do tempo do cartão) e andamento da fábrica.
    let production: { current: string; overall: number } | null = null;
    if (c.dinaboxCode) {
      const p = await this.prisma.project.findUnique({ where: { code: c.dinaboxCode }, select: { id: true } });
      if (p) production = (await this.progress.progress(p.id).catch(() => null)) as { current: string; overall: number } | null;
    }
    const tl = (await this.timeline.build([{ ...c, column: c.column }], () => production)).get(c.id) ?? null;

    const events = await this.prisma.scheduleEvent.findMany({
      where: { cardId: c.id, status: { not: 'CANCELADO' }, kind: { in: ['MEDICAO', 'ENTREGA', 'MONTAGEM', 'ASSISTENCIA'] } },
      orderBy: { date: 'asc' },
      select: { id: true, kind: true, status: true, date: true, endDate: true, time: true, doneAt: true, files: opts.fotos ? { where: { mimeType: { startsWith: 'image/' } }, select: { id: true, createdAt: true }, orderBy: { createdAt: 'asc' } } : false },
    });
    const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
    const photos = opts.fotos
      ? events.filter((e) => ['ENTREGA', 'MONTAGEM'].includes(e.kind) && e.status === 'CONCLUIDO').flatMap((e) => (e.files ?? []).map((f) => ({ id: f.id, kind: KIND_LABEL[e.kind], date: day(e.date) })))
      : [];

    const docs = await this.prisma.portalDocument.findMany({
      where: { cardId: c.id, cancelledAt: null }, orderBy: { createdAt: 'desc' },
      select: { id: true, title: true, kind: true, needsSignature: true, createdAt: true, signedAt: true, signerName: true, sha256: true },
    });

    const cases = await this.prisma.serviceCase.findMany({
      where: { cardId: c.id, status: { not: 'CANCELADO' } }, orderBy: { createdAt: 'desc' }, take: 20,
      select: { number: true, type: true, title: true, status: true, createdAt: true, resolvedAt: true, events: { where: { status: { not: 'CANCELADO' } }, select: { date: true, time: true, status: true }, orderBy: { date: 'desc' }, take: 1 } },
    });

    const payments = opts.pagamentos
      ? (await this.prisma.cardPayment.findMany({ where: { cardId: c.id }, orderBy: { date: 'asc' }, select: { description: true, amount: true, date: true, receivedAt: true } }))
          .map((p) => ({ description: p.description, amount: Number(p.amount), date: day(p.date), paid: !!p.receivedAt }))
      : null;

    return {
      company: { name: cfg.company.name, phone: cfg.company.phone, email: cfg.company.email, instagram: cfg.company.instagram, city: cfg.company.city, logo: o.logo || null, color: o.cor || null },
      project: {
        number: c.number, title: c.title, clientName: c.clientName, environments: c.environments, dueDate: day(c.dueDate), done: !!c.completedAt,
        seller: c.seller ? { name: c.seller.name, phone: c.seller.phone } : null,
        production: production ? { overall: Math.round(production.overall), current: production.current } : null,
      },
      timeline: tl ? tl.steps.map((s) => ({ key: s.key, label: s.label, state: s.state, detail: s.detail, at: s.at })) : [],
      schedule: events.map((e) => ({ kind: KIND_LABEL[e.kind] ?? e.kind, status: e.status, date: day(e.date), endDate: day(e.endDate), time: e.time, doneAt: e.doneAt })),
      photos,
      documents: docs,
      service: { types: PORTAL_TYPES.map((t) => ({ key: t, label: TYPES[t] })), cases: cases.map((s) => ({ number: s.number, type: TYPES[s.type] ?? s.type, title: s.title, status: STATUSES[s.status] ?? s.status, open: !['RESOLVIDO', 'CANCELADO'].includes(s.status), createdAt: s.createdAt, visit: s.events[0] ? { date: day(s.events[0].date), time: s.events[0].time } : null })) },
      payments,
    };
  }

  async publicPhoto(token: string, fid: string) {
    const c = await this.byToken(token);
    if (!optsOf(c.portalOpts).fotos) throw new NotFoundException('Foto não encontrada.');
    const f = await this.prisma.scheduleFile.findFirst({ where: { id: fid, mimeType: { startsWith: 'image/' }, event: { cardId: c.id, kind: { in: ['ENTREGA', 'MONTAGEM'] }, status: 'CONCLUIDO' } } });
    if (!f) throw new NotFoundException('Foto não encontrada.');
    return f;
  }

  async publicDocument(token: string, id: string) {
    const c = await this.byToken(token);
    const d = await this.prisma.portalDocument.findFirst({ where: { id, cardId: c.id, cancelledAt: null } });
    if (!d) throw new NotFoundException('Documento não encontrado.');
    if (!d.viewedAt) await this.prisma.portalDocument.update({ where: { id }, data: { viewedAt: new Date() } });
    return d;
  }

  async sign(token: string, id: string, b: { name: string; doc: string; signature: string; accept: boolean; sha256: string }, meta: { ip: string; agent: string }) {
    const c = await this.byToken(token);
    const d = await this.prisma.portalDocument.findFirst({ where: { id, cardId: c.id, cancelledAt: null } });
    if (!d) throw new NotFoundException('Documento não encontrado.');
    if (!d.needsSignature) throw new BadRequestException('Este documento não pede assinatura.');
    if (d.signedAt) throw new BadRequestException('Este documento já foi assinado.');
    if (!b.accept) throw new BadRequestException('Marque que leu e concorda com o documento.');
    if (b.sha256 !== d.sha256) throw new BadRequestException('O documento mudou depois que você abriu. Recarregue a página e leia de novo.');
    const name = b.name.replace(/\s+/g, ' ').trim();
    if (name.length < 5 || !name.includes(' ')) throw new BadRequestException('Escreva o nome completo.');
    if (!validDoc(b.doc)) throw new BadRequestException('CPF ou CNPJ inválido.');
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(b.signature ?? '');
    if (!m) throw new BadRequestException('Faça a assinatura no quadro.');
    const png = Buffer.from(m[1], 'base64');
    if (png.length < 500 || png.length > 600_000) throw new BadRequestException('Faça a assinatura no quadro.');
    // Confere que o arquivo guardado é o mesmo que o cliente leu.
    const buf = await fsp.readFile(absPath(d.storagePath));
    if (createHash('sha256').update(buf).digest('hex') !== d.sha256) throw new BadRequestException('Arquivo do documento alterado no servidor. Avise a empresa.');
    const n = await this.prisma.portalDocument.updateMany({
      where: { id, signedAt: null },
      data: { signedAt: new Date(), signerName: name.slice(0, 120), signerDoc: fmtDoc(b.doc), signature: png, signerIp: meta.ip.slice(0, 80), signerAgent: meta.agent.slice(0, 300) },
    });
    if (n.count !== 1) throw new BadRequestException('Este documento já foi assinado.');
    await this.events.cardEvent(c.id, `✍️ ${name} assinou "${d.title}" pelo portal do cliente.`, null);
    await this.audit.log({ action: 'portal-assinatura', entity: 'card', entityId: c.id, details: { documento: d.id, titulo: d.title, sha256: d.sha256, ip: meta.ip } });
    return { ok: true };
  }

  async openCase(token: string, b: { type: string; title: string; description: string | null; phone: string | null }, files: Express.Multer.File[]) {
    try {
      const c = await this.byToken(token);
      if (!(PORTAL_TYPES as readonly string[]).includes(b.type)) throw new BadRequestException('Escolha o tipo do problema.');
      if (files.length > 5) throw new BadRequestException('Mande no máximo 5 fotos ou vídeos.');
      for (const f of files) {
        if (!/^(image|video)\//.test(f.mimetype)) throw new BadRequestException('Mande só fotos ou vídeos.');
        if (f.size > MAX_PORTAL_FILE) throw new BadRequestException('Cada foto ou vídeo pode ter no máximo 50 MB.');
      }
      const since = new Date(Date.now() - 24 * 3600 * 1000);
      const today = await this.prisma.serviceCase.count({ where: { cardId: c.id, source: 'Portal do cliente', createdAt: { gte: since } } });
      if (today >= MAX_CASES_PER_DAY) throw new BadRequestException('Você já abriu chamados hoje. Se precisar, fale com a empresa pelo WhatsApp.');
      const card = await this.prisma.boardCard.findUnique({ where: { id: c.id }, select: { phone: true, city: true, clientId: true, dinaboxCode: true, client: { select: { name: true, phone: true, address: true, city: true } } } });
      const project = card?.dinaboxCode ? await this.prisma.project.findUnique({ where: { code: card.dinaboxCode }, select: { id: true } }) : null;
      const s = await this.prisma.serviceCase.create({
        data: {
          type: b.type, title: b.title, description: b.description, source: 'Portal do cliente', cardId: c.id, projectId: project?.id ?? null, clientId: card?.clientId ?? null,
          clientName: card?.client?.name ?? c.clientName ?? c.title, phone: b.phone ?? card?.phone ?? card?.client?.phone ?? null, address: card?.client?.address ?? null, city: card?.city ?? card?.client?.city ?? null,
          notes: { create: { authorName: c.clientName ? `${c.clientName} (portal)` : 'Cliente (portal)', type: 'status', text: `Chamado aberto pelo cliente no portal: ${TYPES[b.type]}.` } },
        },
      });
      for (const f of files) {
        const fileName = originalName(f, f.mimetype.startsWith('video/') ? 'video.mp4' : 'foto.jpg');
        const storagePath = await keepUpload(f, fileName);
        await this.prisma.serviceFile.create({ data: { caseId: s.id, kind: f.mimetype.startsWith('video/') ? 'ARQUIVO' : 'FOTO', fileName, mimeType: f.mimetype, sizeBytes: f.size, storagePath, createdById: 'portal' } });
      }
      await this.events.cardEvent(c.id, `🛠️ O cliente abriu a assistência #${s.number} pelo portal (${TYPES[b.type].toLowerCase()}): ${b.title}`, null);
      await this.audit.log({ action: 'portal-assistencia', entity: 'serviceCase', entityId: s.id, details: { cartao: c.number, tipo: b.type, fotos: files.length } });
      return { number: s.number };
    } finally {
      await discardUploads(files);
    }
  }
}
