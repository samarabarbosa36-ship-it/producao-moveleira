import { mkdtempSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = mkdtempSync(join(tmpdir(), 'bk-'));
const bk = join(base, 'backups');
const nv = join(base, 'nuvem');
mkdirSync(bk);
process.env.BACKUP_DIR = bk;
process.env.NUVEM_DIR = nv;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { backupStatus } = require('../src/common/backup-status') as typeof import('../src/common/backup-status');

const DAY = 86400000;
const json = (p: string, o: unknown) => writeFileSync(p, `\uFEFF${JSON.stringify(o)}`); // o PowerShell às vezes grava com BOM

describe('Cópia de segurança (status)', () => {
  it('sem nada: avisa que não há backup e que a nuvem não foi ligada', () => {
    const s = backupStatus();
    expect(s.local.em).toBeNull();
    expect(s.avisos).toEqual(['Nenhum backup encontrado no servidor.', 'A cópia na nuvem ainda não foi ligada.']);
  });

  it('backup antigo sem arquivo de status: usa a data do .dump e avisa que passou de 2 dias', () => {
    const f = join(bk, 'producao_2026-12-01_2300.dump');
    writeFileSync(f, 'x'.repeat(2000));
    const t = new Date(Date.now() - 5 * DAY);
    utimesSync(f, t, t);
    const s = backupStatus();
    expect(s.local.arquivo).toBe('producao_2026-12-01_2300.dump');
    expect(s.local.quantidade).toBe(1);
    expect(s.avisos[0]).toMatch(/mais de 2 dias/);
  });

  it('tudo em dia: nenhum aviso; mostra o espaço usado na nuvem', () => {
    const agora = new Date().toISOString();
    json(join(bk, 'backup-status.json'), { ok: true, em: agora, arquivo: 'producao_hoje.dump', tamanho: 1234 });
    mkdirSync(nv, { recursive: true });
    json(join(nv, 'nuvem.json'), { bucket: 'paracatu-backup', limiteBanda: '' });
    json(join(bk, 'nuvem-status.json'), { ok: true, em: agora, bucket: 'paracatu-backup', nuvemBytes: 5_000_000, nuvemItens: 3, erro: '' });
    const s = backupStatus();
    expect(s.avisos).toEqual([]);
    expect(s.nuvem).toMatchObject({ configurada: true, ok: true, bucket: 'paracatu-backup', usadoBytes: 5_000_000 });
  });

  it('nuvem falhou: mostra o erro', () => {
    json(join(bk, 'nuvem-status.json'), { ok: false, em: new Date().toISOString(), erro: 'rclone copyto falhou (código 7)' });
    const s = backupStatus();
    expect(s.avisos).toEqual(['A última cópia na nuvem falhou: rclone copyto falhou (código 7)']);
  });

  it('nuvem ligada mas ainda não rodou', () => {
    writeFileSync(join(bk, 'nuvem-status.json'), 'não é json');
    const s = backupStatus();
    expect(s.avisos).toEqual(['A cópia na nuvem foi ligada, mas ainda não rodou.']);
  });
});
