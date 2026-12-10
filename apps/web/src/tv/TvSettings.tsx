import { useState } from 'react';
import { api, fmtDate } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox } from '../ui';

/** Configurações › Painel da TV: abrir o painel e (administrador) gerar o link que a TV usa sem login. */
export default function TvSettings({ admin }: { admin: boolean }) {
  const info = useLoad(() => (admin ? api.get<{ active: boolean; createdAt: string | null }>('/tv/chave') : Promise.resolve(null)), [admin]);
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const generate = async () => {
    if (info.data?.active && !window.confirm('Gerar um link novo? O link que está na TV para de funcionar.')) return;
    try {
      const r = await api.post<{ key: string }>('/tv/chave');
      setLink(`${window.location.origin}/tv?chave=${r.key}`);
      setCopied(false);
      info.reload();
    } catch (e) { setError((e as Error).message); }
  };
  const revoke = async () => {
    if (!window.confirm('Desligar o link da TV? A TV mostra "link inválido" até você gerar outro.')) return;
    try { await api.del('/tv/chave'); setLink(null); info.reload(); } catch (e) { setError((e as Error).message); }
  };
  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Painel da TV</h1>
          <p className="muted">Tela cheia para a TV da fábrica: o que foi cortado hoje, lotes em produção com o andamento de cada etapa, avarias, entregas e montagens do dia. Atualiza sozinho a cada minuto e não mostra valores.</p>
        </div>
        <a className="btn primary" href="/tv" target="_blank" rel="noreferrer">Abrir o painel</a>
      </div>
      <ErrorBox error={error ?? info.error} />
      <div className="lot-two">
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Como colocar na TV</h2>
          <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.7 }}>
            <li>Na TV (ou no computador ligado a ela), abra o navegador.</li>
            <li>Abra o <b>link da TV</b> (gerado ao lado pelo administrador). Ele não pede login e não vence.</li>
            <li>Dê <b>dois cliques</b> no painel (ou aperte F11) para ficar em tela cheia.</li>
            <li>Com muitos lotes, o painel troca de página sozinho a cada 15 segundos.</li>
          </ol>
          <p className="small muted" style={{ marginBottom: 0 }}>Logado no sistema, o botão "Abrir o painel" funciona sem link, mas o login vence em 12 horas: na TV use o link.</p>
        </div>
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Link da TV</h2>
          {!admin && <p className="muted" style={{ margin: 0 }}>Só o administrador gera o link da TV.</p>}
          {admin && info.data && (
            <>
              <p className="muted" style={{ marginTop: 0 }}>
                {info.data.active ? <>Link ativo, gerado em {fmtDate(info.data.createdAt)}. Por segurança o sistema não mostra de novo: se perdeu, gere outro.</> : 'Nenhum link gerado.'}
              </p>
              {link && (
                <div className="alert ok" style={{ wordBreak: 'break-all' }}>
                  <b>Link novo (copie agora):</b><br />{link}
                  <div className="row" style={{ gap: 8, marginTop: 8 }}>
                    <button className="btn" onClick={copy}>{copied ? 'Copiado ✓' : 'Copiar'}</button>
                    <a className="btn" href={link} target="_blank" rel="noreferrer">Testar</a>
                  </div>
                </div>
              )}
              <div className="row" style={{ gap: 8 }}>
                <button className="btn primary" onClick={generate}>{info.data.active ? 'Gerar link novo' : 'Gerar link da TV'}</button>
                {info.data.active && <button className="btn danger" onClick={revoke}>Desligar link</button>}
              </div>
              <p className="small muted" style={{ marginBottom: 0 }}>Quem tiver o link vê o painel da produção (sem valores). Gerar outro ou desligar faz o anterior parar na hora.</p>
            </>
          )}
        </div>
      </div>
    </>
  );
}
