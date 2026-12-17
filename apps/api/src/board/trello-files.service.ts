import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { keepBuffer } from '../common/file-storage';
import { AuditService } from '../common/audit.service';
import { decrypt, encrypt } from '../dinabox/dinabox.service';

/** API do Trello (dá para trocar nos testes). */
const API = () => (process.env.TRELLO_API_URL ?? 'https://api.trello.com').replace(/\/$/, '');
/** Arquivo maior que isso continua como link do Trello (vídeos grandes). */
const MAX_BYTES = 100 * 1024 * 1024;
/** Só anexos enviados ao Trello (arquivo), não links para outros sites. */
const TRELLO_FILE = /^https:\/\/trello\.com\/1\/cards\/[0-9a-f]{24}\/attachments\/[0-9a-f]{24}\/download\/[^?#]+$/;
const where = { content: null, storagePath: null, url: { startsWith: 'https://trello.com/1/cards/' }, fetchError: null } as const;

/**
 * Baixa os anexos do Trello para dentro do sistema. O Trello só entrega o arquivo com a chave e o token da conta
 * (cabeçalho Authorization: OAuth oauth_consumer_key, oauth_token). A chave e o token são colados pelo administrador
 * na tela do sistema; o token fica criptografado no banco e nunca volta para a tela.
 */
@Injectable()
export class TrelloFilesService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async status() {
    const s = await this.prisma.trelloSettings.findUnique({ where: { id: 1 } });
    const trello = { url: { startsWith: 'https://trello.com/1/cards/' } };
    const sync = s ? { boardId: s.boardId, boardName: s.boardName, enabled: s.syncEnabled, minutes: s.syncMinutes, lastAt: s.lastSyncAt, last: s.lastSync } : null;
    const [pending, failed, done] = await Promise.all([
      this.prisma.boardAttachment.count({ where }),
      this.prisma.boardAttachment.count({ where: { ...trello, fetchError: { not: null } } }),
      this.prisma.boardAttachment.count({ where: { sourceUrl: { not: null } } }),
    ]);
    return { configured: !!s, apiKey: s ? `${s.apiKey.slice(0, 4)}…${s.apiKey.slice(-4)}` : null, memberName: s?.memberName ?? null, updatedAt: s?.updatedAt ?? null, pending, failed, done, sync };
  }

  async save(apiKey: string, token: string, userId: string) {
    apiKey = apiKey.trim();
    token = token.trim();
    if (!/^[0-9a-f]{32}$/i.test(apiKey)) throw new BadRequestException('A chave (API key) do Trello tem 32 letras e números. Confira se copiou inteira.');
    if (!/^[A-Za-z0-9]{32,}$/.test(token)) throw new BadRequestException('O token do Trello parece incompleto. Copie de novo a linha inteira.');
    // Confere na hora se o Trello aceita.
    const r = await this.call(`${API()}/1/members/me?fields=fullName,username`, apiKey, token);
    if (!r.ok) throw new BadRequestException(r.status === 401 ? 'O Trello recusou a chave/token (401). Gere o token de novo com a mesma chave.' : `O Trello respondeu ${r.status}.`);
    const me = (await r.json()) as { fullName?: string; username?: string };
    const memberName = me.fullName || me.username || null;
    await this.prisma.trelloSettings.upsert({
      where: { id: 1 },
      create: { id: 1, apiKey, tokenEnc: encrypt(token), memberName, updatedById: userId },
      update: { apiKey, tokenEnc: encrypt(token), memberName, updatedById: userId },
    });
    await this.audit.log({ userId, action: 'alterar-acesso-trello', entity: 'board', details: { conta: memberName } });
    return this.status();
  }

  async remove(userId: string) {
    await this.prisma.trelloSettings.deleteMany({});
    await this.audit.log({ userId, action: 'remover-acesso-trello', entity: 'board' });
    return this.status();
  }

  /** Tenta de novo os que deram erro. */
  async retry() {
    const r = await this.prisma.boardAttachment.updateMany({ where: { content: null, storagePath: null, fetchError: { not: null } }, data: { fetchError: null } });
    return { reset: r.count, ...(await this.status()) };
  }

  /** Baixa alguns anexos por vez (a tela chama de novo até acabar). */
  /** Chave e token salvos (o token sai do banco só aqui, para falar com o Trello). */
  async creds() {
    const s = await this.prisma.trelloSettings.findUnique({ where: { id: 1 } });
    if (!s) throw new BadRequestException('Cole a chave e o token do Trello antes.');
    try {
      return { s, apiKey: s.apiKey, token: decrypt(s.tokenEnc) };
    } catch {
      throw new BadRequestException('Não foi possível ler o token salvo do Trello (a chave do servidor mudou). Cole o token de novo.');
    }
  }

  /** GET na API do Trello já com a chave e o token. */
  async get<T>(path: string): Promise<T> {
    const { apiKey, token } = await this.creds();
    const r = await this.call(`${API()}${path}`, apiKey, token);
    if (r.status === 401) throw new BadRequestException('O Trello recusou a chave/token (401). Cole o token de novo.');
    if (!r.ok) throw new BadRequestException(`O Trello respondeu ${r.status} (${path.split('?')[0]}).`);
    return (await r.json()) as T;
  }

  async downloadBatch(limit: number, userId: string | null) {
    const { s, token } = await this.creds();
    const list = await this.prisma.boardAttachment.findMany({ where, orderBy: { createdAt: 'asc' }, take: Math.min(Math.max(limit, 1), 20), select: { id: true, url: true, fileName: true } });
    let ok = 0;
    const errors: { fileName: string; error: string }[] = [];
    for (const a of list) {
      const err = await this.fetchOne(a.id, a.url!, a.fileName, s.apiKey, token).catch((e: Error) => e.message || 'erro');
      if (err === null) ok++;
      else {
        errors.push({ fileName: a.fileName, error: err });
        await this.prisma.boardAttachment.update({ where: { id: a.id }, data: { fetchError: err.slice(0, 300) } });
        // Chave/token recusados: para tudo, não adianta tentar os outros.
        if (/recusou/.test(err)) {
          await this.prisma.boardAttachment.update({ where: { id: a.id }, data: { fetchError: null } });
          throw new BadRequestException(err);
        }
      }
    }
    if (ok) await this.audit.log({ userId, action: 'baixar-anexos-trello', entity: 'board', details: { baixados: ok, erros: errors.length } });
    return { downloaded: ok, errors, ...(await this.status()) };
  }

  private async fetchOne(id: string, url: string, fileName: string, apiKey: string, token: string): Promise<string | null> {
    if (!TRELLO_FILE.test(url)) return 'não é um arquivo enviado ao Trello (fica como link)';
    const r = await this.call(url.replace('https://trello.com', API()), apiKey, token);
    if (r.status === 401 || r.status === 403) return `O Trello recusou o acesso ao arquivo (${r.status}). Confira se a conta do token participa do quadro.`;
    if (r.status === 404) return 'o arquivo não existe mais no Trello';
    if (!r.ok) return `o Trello respondeu ${r.status}`;
    const len = Number(r.headers.get('content-length') ?? 0);
    if (len > MAX_BYTES) return `arquivo grande demais (${Math.round(len / 1048576)} MB): ficou como link`;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX_BYTES) return `arquivo grande demais (${Math.round(buf.length / 1048576)} MB): ficou como link`;
    const mimeType = (r.headers.get('content-type') ?? '').split(';')[0].trim() || null;
    const storagePath = await keepBuffer(buf, fileName);
    await this.prisma.boardAttachment.update({
      where: { id },
      data: { storagePath, sizeBytes: buf.length, mimeType, sourceUrl: url, url: null, fetchError: null },
    });
    return null;
  }

  private call(url: string, apiKey: string, token: string) {
    return fetch(url, {
      headers: { Authorization: `OAuth oauth_consumer_key="${apiKey}", oauth_token="${token}"`, Accept: '*/*' },
      redirect: 'follow',
      signal: AbortSignal.timeout(180_000),
    }).catch((e: Error) => {
      throw new BadRequestException(`Não foi possível falar com o Trello: ${e.message}`);
    });
  }
}
