import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox } from '../ui';

type Status = {
  pasta: string;
  local: { em: string | null; ok: boolean | null; arquivo: string | null; tamanho: number | null; erro: string | null; quantidade: number };
  nuvem: { configurada: boolean; em: string | null; ok: boolean | null; erro: string | null; bucket: string | null; usadoBytes: number | null; itens: number | null };
  avisos: string[];
};

const quando = (iso: string | null) => {
  if (!iso) return 'nunca';
  const d = new Date(iso);
  const dias = Math.floor((Date.now() - d.getTime()) / 86400000);
  const txt = d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return dias <= 0 ? `${txt} (há menos de 1 dia)` : dias === 1 ? `${txt} (há 1 dia)` : `${txt} (há ${dias} dias)`;
};
const tam = (b: number | null) => (b == null ? '—' : b >= 1e9 ? `${(b / 1e9).toFixed(2).replace('.', ',')} GB` : `${Math.max(0.1, b / 1e6).toFixed(1).replace('.', ',')} MB`);

/** Configurações › Cópia de segurança: mostra quando foi o último backup no servidor e na nuvem. */
export default function BackupStatusPage() {
  const { data, error, loading, reload } = useLoad<Status>(() => api.get('/backup/status'), []);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Cópia de segurança</h1>
          <p className="muted">Todo dia às 23:00 o servidor guarda uma cópia do banco e dos arquivos. Com a nuvem ligada, a cópia também vai para fora da fábrica: se o servidor quebrar, for roubado ou pegar vírus, nada se perde.</p>
        </div>
        <button onClick={reload} disabled={loading}>{loading ? 'Atualizando…' : '↻ Atualizar'}</button>
      </div>
      <ErrorBox error={error} />
      {data && (
        <>
          {data.avisos.length > 0 ? (
            <div className="alert warn">{data.avisos.map((a) => <div key={a}>⚠️ {a}</div>)}</div>
          ) : (
            <div className="alert ok">✅ Tudo certo: as duas cópias estão em dia.</div>
          )}
          <div className="bk-grid">
            <section className={`panel bk-card ${data.local.ok === false ? 'bad' : data.local.em ? 'good' : ''}`}>
              <div className="bk-ico" aria-hidden="true">🖥️</div>
              <h2>No servidor da fábrica</h2>
              <dl>
                <dt>Última cópia</dt><dd>{quando(data.local.em)}</dd>
                <dt>Tamanho do banco</dt><dd>{tam(data.local.tamanho)}</dd>
                <dt>Cópias guardadas</dt><dd>{data.local.quantidade} (últimos 30 dias)</dd>
                <dt>Pasta</dt><dd className="mono">{data.pasta}</dd>
              </dl>
              {data.local.erro && <p className="bk-err">{data.local.erro}</p>}
            </section>
            <section className={`panel bk-card ${!data.nuvem.configurada ? '' : data.nuvem.ok === false ? 'bad' : data.nuvem.em ? 'good' : ''}`}>
              <div className="bk-ico" aria-hidden="true">☁️</div>
              <h2>Na nuvem (Cloudflare R2)</h2>
              {data.nuvem.configurada ? (
                <dl>
                  <dt>Última cópia</dt><dd>{quando(data.nuvem.em)}</dd>
                  <dt>Espaço usado</dt><dd>{tam(data.nuvem.usadoBytes)}{data.nuvem.usadoBytes != null && ' de 10 GB grátis'}</dd>
                  <dt>Guarda</dt><dd>últimos 30 dias + 1 cópia por mês durante 13 meses</dd>
                  <dt>Bucket</dt><dd className="mono">{data.nuvem.bucket ?? '—'}</dd>
                </dl>
              ) : (
                <p className="muted">Ainda não ligada. O passo a passo está em <b>docs\COPIA-NA-NUVEM.md</b>: criar o espaço grátis na Cloudflare e rodar o <b>nuvem-configurar.ps1</b> no servidor uma vez.</p>
              )}
              {data.nuvem.erro && <p className="bk-err">{data.nuvem.erro}</p>}
            </section>
          </div>
          <section className="panel">
            <h2>Se o servidor quebrar</h2>
            <ol className="bk-steps">
              <li>Instale o sistema num computador novo (instalar.ps1).</li>
              <li>Rode o <b>nuvem-configurar.ps1 -SemEnviarAgora</b> com uma chave da Cloudflare (dá para criar outra a qualquer hora no painel da Cloudflare).</li>
              <li>Rode o <b>restaurar-da-nuvem.ps1 -AplicarNoBanco</b>: ele baixa o backup mais novo e as fotos/vídeos e coloca no sistema.</li>
            </ol>
            <p className="muted small">Para guardar: o login da Cloudflare é o que dá acesso às cópias. Sem ele, não dá para restaurar.</p>
          </section>
        </>
      )}
    </>
  );
}
