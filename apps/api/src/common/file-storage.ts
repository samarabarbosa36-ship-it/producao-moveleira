import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { createReadStream, existsSync, mkdirSync, promises as fsp } from 'fs';
import { diskStorage } from 'multer';
import { extname, isAbsolute, join, normalize, resolve, sep } from 'path';

/**
 * Arquivos enviados (fotos, vídeos, áudios, PDFs) ficam numa pasta do servidor, não dentro do banco.
 * Assim vídeos de vários GB não pesam no banco nem na memória do sistema, e o backup copia só o que mudou.
 * Arquivos antigos (enviados antes desta versão) continuam no banco e abrem normalmente.
 */
export const FILES_DIR = resolve(
  process.env.FILES_DIR || (process.platform === 'win32' ? 'C:\\ProducaoMoveleira\\arquivos' : join(process.cwd(), 'data', 'arquivos')),
);
const TMP_DIR = join(FILES_DIR, 'tmp');

/** Tamanho máximo de cada arquivo enviado (padrão 2000 MB; muda com UPLOAD_MAX_MB no .env). */
export const MAX_UPLOAD_MB = Math.max(1, Math.min(2000, Number(process.env.UPLOAD_MAX_MB) || 2000));
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

function ensureDir(d: string) {
  if (!existsSync(d)) mkdirSync(d, { recursive: true });
}

/** Opções do multer: grava direto no disco (pasta tmp) em vez de segurar o arquivo na memória. */
export function diskUpload(maxFiles = 10) {
  return {
    storage: diskStorage({
      destination: (_req: any, _f: any, cb: (e: Error | null, d: string) => void) => {
        try {
          ensureDir(TMP_DIR);
          cb(null, TMP_DIR);
        } catch (e) {
          cb(e as Error, TMP_DIR);
        }
      },
      filename: (_req: any, _f: any, cb: (e: Error | null, n: string) => void) => cb(null, `${randomUUID()}.part`),
    }),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: maxFiles },
  };
}

/** Nome que o usuário deu ao arquivo (multer entrega em latin1; o navegador manda UTF-8). */
export function originalName(f: Express.Multer.File, fallback = 'arquivo') {
  const n = Buffer.from(f.originalname ?? '', 'latin1').toString('utf8');
  return (n || fallback).replace(/[\r\n"\\/]/g, '_').slice(0, 200);
}

function newRelPath(name: string) {
  const now = new Date();
  const ext = extname(name).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
  return `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${randomUUID()}${ext}`;
}

/** Caminho absoluto de um arquivo guardado, sem deixar sair da pasta de arquivos. */
export function absPath(rel: string) {
  const p = normalize(join(FILES_DIR, rel));
  if (isAbsolute(rel) || !p.startsWith(FILES_DIR + sep)) throw new BadRequestException('Caminho de arquivo inválido.');
  return p;
}

/** Move o arquivo recebido (pasta tmp) para o lugar definitivo. Devolve o caminho relativo a guardar no banco. */
export async function keepUpload(f: Express.Multer.File, name = originalName(f)): Promise<string> {
  if (!f.path) {
    if (f.buffer) return keepBuffer(f.buffer, name);
    throw new BadRequestException('Arquivo não recebido.');
  }
  const rel = newRelPath(name);
  const dest = absPath(rel);
  ensureDir(join(dest, '..'));
  try {
    await fsp.rename(f.path, dest);
  } catch {
    // Pasta em outro disco: copia e apaga o temporário.
    await fsp.copyFile(f.path, dest);
    await fsp.unlink(f.path).catch(() => undefined);
  }
  return rel;
}

/** Grava bytes já em memória (ex.: anexo baixado do Trello). */
export async function keepBuffer(buf: Buffer | Uint8Array, name: string): Promise<string> {
  const rel = newRelPath(name);
  const dest = absPath(rel);
  ensureDir(join(dest, '..'));
  await fsp.writeFile(dest, buf);
  return rel;
}

/** Apaga temporários de um envio que não foi aceito (erro de validação, permissão...). */
export async function discardUploads(files?: Express.Multer.File[] | null) {
  await Promise.all((files ?? []).map((f) => (f.path ? fsp.unlink(f.path).catch(() => undefined) : undefined)));
}

/** Apaga o arquivo do disco (quando o anexo é apagado no sistema). */
export async function removeStored(rel?: string | null) {
  if (!rel) return;
  try {
    await fsp.unlink(absPath(rel));
  } catch {
    /* já não existe */
  }
}

/** Temporários de envios interrompidos (internet caiu no meio) somem depois de um dia. */
export async function cleanTmp(maxAgeMs = 24 * 3600 * 1000) {
  try {
    const names = await fsp.readdir(TMP_DIR);
    const now = Date.now();
    for (const n of names) {
      const p = join(TMP_DIR, n);
      const st = await fsp.stat(p).catch(() => null);
      if (st && now - st.mtimeMs > maxAgeMs) await fsp.unlink(p).catch(() => undefined);
    }
  } catch {
    /* pasta ainda não existe */
  }
}

// Tipos que o navegador pode abrir direto. SVG/HTML ficam de fora (podem conter script).
const INLINE = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'video/mp4', 'video/webm', 'video/quicktime', 'video/ogg', 'video/3gpp',
  'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/wav', 'audio/x-m4a', 'audio/aac',
  'application/pdf',
]);
export const canInline = (mime?: string | null) => INLINE.has((mime ?? '').split(';')[0].trim().toLowerCase());

export interface StoredFile {
  fileName: string;
  mimeType: string | null;
  storagePath?: string | null;
  content?: Uint8Array | Buffer | null;
}

/**
 * Envia o arquivo ao navegador. Do disco, aceita pedaços (Range): o vídeo começa a tocar
 * sem baixar tudo e dá para pular para o meio. Do banco (arquivos antigos), manda inteiro.
 */
export function sendStored(req: any, res: any, f: StoredFile, opts: { inline?: boolean } = {}) {
  const mime = (f.mimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  const inline = (opts.inline ?? canInline(mime)) && req?.query?.baixar === undefined;
  res.setHeader('Content-Type', inline ? mime : 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  if (f.storagePath) {
    const p = absPath(f.storagePath);
    if (!existsSync(p)) {
      res.status(404).json({ statusCode: 404, message: 'Arquivo não encontrado na pasta do servidor.' });
      return;
    }
    // sendFile cuida de Range/206, ETag e tamanho; o Content-Type acima é mantido.
    res.sendFile(p, { headers: { 'Content-Type': inline ? mime : 'application/octet-stream' }, dotfiles: 'allow' });
    return;
  }
  if (!f.content) {
    res.status(404).json({ statusCode: 404, message: 'Arquivo sem conteúdo.' });
    return;
  }
  res.end(Buffer.from(f.content));
}

/** Para testes e diagnóstico: lê o arquivo guardado. */
export const openStored = (rel: string) => createReadStream(absPath(rel));
