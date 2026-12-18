import { Controller, Get } from '@nestjs/common';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RequirePermissions } from './decorators';

const WIN = process.platform === 'win32';
/** Pasta onde o backup.ps1 grava os backups e os arquivos de status. */
export const BACKUP_DIR = resolve(process.env.BACKUP_DIR || (WIN ? 'C:\\ProducaoMoveleira\\backups' : join(process.cwd(), 'data', 'backups')));
/** Pasta da configuração da nuvem (nuvem-configurar.ps1). */
export const NUVEM_DIR = resolve(process.env.NUVEM_DIR || (WIN ? 'C:\\ProducaoMoveleira\\nuvem' : join(process.cwd(), 'data', 'nuvem')));
const DAY = 86400000;
/** Passou disso sem cópia nova = avisar (o backup roda todo dia às 23:00). */
export const BACKUP_MAX_DAYS = 2;

type Json = Record<string, unknown>;
const readJson = (p: string): Json | null => {
  try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) as Json; } catch { return null; }
};
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export interface BackupStatus {
  pasta: string;
  local: { em: string | null; ok: boolean | null; arquivo: string | null; tamanho: number | null; erro: string | null; quantidade: number };
  nuvem: { configurada: boolean; em: string | null; ok: boolean | null; erro: string | null; bucket: string | null; usadoBytes: number | null; itens: number | null };
  avisos: string[];
}

/** Lê o resultado dos últimos backups (gravado pelo backup.ps1). Não depende de banco. */
export function backupStatus(now = Date.now()): BackupStatus {
  const dumps = existsSync(BACKUP_DIR)
    ? readdirSync(BACKUP_DIR).filter((f) => /^producao_.*\.dump$/.test(f)).map((f) => ({ f, st: statSync(join(BACKUP_DIR, f)) })).sort((a, b) => b.st.mtimeMs - a.st.mtimeMs)
    : [];
  const ls = readJson(join(BACKUP_DIR, 'backup-status.json'));
  const newest = dumps[0];
  const local = {
    em: str(ls?.em) ?? (newest ? newest.st.mtime.toISOString() : null),
    ok: ls ? ls.ok === true : newest ? true : null,
    arquivo: str(ls?.arquivo) ?? newest?.f ?? null,
    tamanho: num(ls?.tamanho) ?? newest?.st.size ?? null,
    erro: str(ls?.erro),
    quantidade: dumps.length,
  };
  // Se o status diz erro mas há um backup mais novo que ele (rodado à mão), vale o backup.
  if (local.ok === false && newest && local.em && newest.st.mtimeMs > Date.parse(local.em)) {
    Object.assign(local, { ok: true, em: newest.st.mtime.toISOString(), arquivo: newest.f, tamanho: newest.st.size, erro: null });
  }
  const ns = readJson(join(BACKUP_DIR, 'nuvem-status.json'));
  const cfg = readJson(join(NUVEM_DIR, 'nuvem.json'));
  const nuvem = {
    configurada: !!cfg || !!ns,
    em: str(ns?.em),
    ok: ns ? ns.ok === true : null,
    erro: str(ns?.erro),
    bucket: str(ns?.bucket) ?? str(cfg?.bucket),
    usadoBytes: num(ns?.nuvemBytes),
    itens: num(ns?.nuvemItens),
  };
  const old = (iso: string | null) => !iso || now - Date.parse(iso) > BACKUP_MAX_DAYS * DAY;
  const avisos: string[] = [];
  if (!local.em) avisos.push('Nenhum backup encontrado no servidor.');
  else if (local.ok === false) avisos.push(`O último backup no servidor falhou: ${local.erro ?? 'sem detalhes'}`);
  else if (old(local.em)) avisos.push(`O último backup no servidor tem mais de ${BACKUP_MAX_DAYS} dias.`);
  if (!nuvem.configurada) avisos.push('A cópia na nuvem ainda não foi ligada.');
  else if (!nuvem.em) avisos.push('A cópia na nuvem foi ligada, mas ainda não rodou.');
  else if (nuvem.ok === false) avisos.push(`A última cópia na nuvem falhou: ${nuvem.erro ?? 'sem detalhes'}`);
  else if (old(nuvem.em)) avisos.push(`A última cópia na nuvem tem mais de ${BACKUP_MAX_DAYS} dias.`);
  return { pasta: BACKUP_DIR, local, nuvem, avisos };
}

@Controller('backup')
export class BackupController {
  @Get('status')
  @RequirePermissions('users.manage')
  status() {
    return backupStatus();
  }
}
