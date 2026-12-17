import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { fmtSize, useBlobUrl } from '../tickets/attachments';

type Source = 'quadro' | 'chamado' | 'posvenda' | 'agenda' | 'medicao';
export type Doc = {
  id: string; source: Source; fileName: string; mimeType: string | null; sizeBytes: number | null; createdAt: string; by: string | null;
  path: string | null; link: string | null; clientKey: string; clientName: string; context: string; to: string;
};
type Kind = 'foto' | 'video' | 'pdf' | 'audio' | 'outro';

const SOURCE_LABEL: Record<Source, string> = { quadro: 'Quadro de projetos', chamado: 'Chamados', posvenda: 'Pós-venda', agenda: 'Agenda', medicao: 'Medição' };
const KIND_LABEL: Record<Kind, string> = { foto: 'Fotos', video: 'Vídeos', pdf: 'PDFs', audio: 'Áudios', outro: 'Outros' };
const ICON: Record<Kind, string> = { foto: '🖼', video: '🎬', pdf: '📄', audio: '🎙', outro: '📎' };

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function kindOf(d: { mimeType: string | null; fileName: string }): Kind {
  const m = d.mimeType ?? '';
  const n = d.fileName.toLowerCase();
  if (m.startsWith('image/') || /\.(jpe?g|png|gif|webp|heic)$/.test(n)) return 'foto';
  if (m.startsWith('video/') || /\.(mp4|mov|webm|3gp|avi|mkv)$/.test(n)) return 'video';
  if (m === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (m.startsWith('audio/') || /\.(mp3|m4a|ogg|wav|opus)$/.test(n)) return 'audio';
  return 'outro';
}
const day = (s: string) => new Date(s).toLocaleDateString('pt-BR');
const VIEWABLE = /^image\/(jpeg|png|gif|webp)$/;

function Thumb({ d }: { d: Doc }) {
  const src = useBlobUrl(d.path && VIEWABLE.test(d.mimeType ?? '') ? d.path : null);
  return src ? <img src={src} alt="" /> : <span className="doc-ico">{ICON[kindOf(d)]}</span>;
}

/** Documentos dos projetos: todos os arquivos já enviados ao sistema, separados por cliente, com busca. */
export default function Documents() {
  const { can } = useAuth();
  const { data, error, loading } = useLoad<{ items: Doc[]; sources: Source[] }>(() => api.get('/documentos'), []);
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [kind, setKind] = useState<Kind | ''>('');
  const [source, setSource] = useState<Source | ''>('');
  const [err, setErr] = useState<string | null>(null);
  const sel = params.get('cliente');

  // Filtros de tipo/origem valem para tudo; a busca acha pelo cliente, nome do arquivo, cartão ou quem enviou.
  const filtered = useMemo(() => (data?.items ?? []).filter((d) => (!kind || kindOf(d) === kind) && (!source || d.source === source)), [data, kind, source]);
  const words = norm(q).split(/\s+/).filter(Boolean);
  const hit = (d: Doc) => {
    const text = norm(`${d.clientName} ${d.fileName} ${d.context} ${d.by ?? ''}`);
    return words.every((w) => text.includes(w));
  };
  const clients = useMemo(() => {
    const map = new Map<string, { key: string; name: string; count: number; last: string; size: number; hits: number }>();
    for (const d of filtered) {
      const c = map.get(d.clientKey) ?? { key: d.clientKey, name: d.clientName, count: 0, last: d.createdAt, size: 0, hits: 0 };
      c.count++;
      c.size += d.sizeBytes ?? 0;
      if (d.createdAt > c.last) c.last = d.createdAt;
      if (!words.length || hit(d)) c.hits++;
      map.set(d.clientKey, c);
    }
    return [...map.values()].filter((c) => c.hits > 0).sort((a, b) => (a.key === 'sem-cliente' ? 1 : b.key === 'sem-cliente' ? -1 : b.last.localeCompare(a.last)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, q]);

  const current = sel ? clients.find((c) => c.key === sel) ?? null : null;
  const files = useMemo(() => {
    if (!current) return [];
    const all = filtered.filter((d) => d.clientKey === current.key);
    // Se a busca é pelo nome do cliente, mostra tudo dele; senão, só os arquivos que batem.
    const byClient = words.length && words.every((w) => norm(current.name).includes(w));
    return byClient || !words.length ? all : all.filter(hit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, current, q]);

  useEffect(() => {
    // Abre direto o cliente quando a busca deixa só um.
    if (!sel && clients.length === 1 && words.length) pick(clients[0].key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clients.length, sel]);

  function pick(key: string | null) {
    const p = new URLSearchParams(params);
    if (key) p.set('cliente', key); else p.delete('cliente');
    setParams(p, { replace: true });
  }
  const open = (d: Doc) => {
    setErr(null);
    if (!d.path) return d.link && window.open(d.link, '_blank', 'noopener');
    api.openFile(d.path).catch((e) => setErr((e as Error).message));
  };
  const save = (d: Doc) => d.path && api.saveFile(d.path, d.fileName).catch((e) => setErr((e as Error).message));

  const groups = useMemo(() => {
    const g = new Map<string, Doc[]>();
    for (const d of files) g.set(d.context, [...(g.get(d.context) ?? []), d]);
    return [...g.entries()];
  }, [files]);

  return (
    <div className="docs-page">
      <div className="page-head">
        <div>
          <h1>Documentos dos projetos</h1>
          <p className="muted">Tudo o que já foi enviado ao sistema (quadro, chamados, pós-venda, agenda), separado por cliente.</p>
        </div>
        {can('board.manage') && <Link className="button primary" to="/medicao">📏 Nova medição</Link>}
      </div>
      <ErrorBox error={error || err} />
      <Loading show={loading && !data} />
      {data && (
        <>
          <div className="docs-bar">
            <input type="search" className="docs-search" placeholder="Buscar cliente, arquivo, projeto…" value={q} autoFocus
              onChange={(e) => { setQ(e.target.value); if (sel) pick(null); }} />
            <select value={kind} onChange={(e) => setKind(e.target.value as Kind | '')} aria-label="Tipo">
              <option value="">Todos os tipos</option>
              {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
            {data.sources.length > 1 && (
              <select value={source} onChange={(e) => setSource(e.target.value as Source | '')} aria-label="Origem">
                <option value="">Todas as origens</option>
                {data.sources.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
              </select>
            )}
            <span className="muted small">{filtered.length} arquivo(s) · {clients.length} cliente(s)</span>
          </div>
          <div className={`docs-two${current ? ' has-sel' : ''}`}>
            <div className="panel docs-clients">
              {clients.map((c) => (
                <button key={c.key} className={`docs-client${c.key === sel ? ' on' : ''}`} onClick={() => pick(c.key)}>
                  <span className="docs-client-name">{c.name}</span>
                  <span className="muted small">{words.length && c.hits !== c.count ? `${c.hits} de ${c.count}` : c.count} arquivo(s) · {fmtSize(c.size || 1)} · último {day(c.last)}</span>
                </button>
              ))}
              {!clients.length && <p className="muted" style={{ padding: 12 }}>{data.items.length ? 'Nada encontrado.' : 'Nenhum arquivo enviado ainda.'}</p>}
            </div>
            <div className="panel docs-files">
              {!current ? (
                <p className="muted">Escolha um cliente na lista para ver os arquivos dele.</p>
              ) : (
                <>
                  <div className="row" style={{ alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <button className="docs-back" onClick={() => pick(null)}>‹ Clientes</button>
                    <h2 style={{ margin: 0 }}>{current.name}</h2>
                    <span className="muted small">{files.length} arquivo(s)</span>
                  </div>
                  {groups.map(([ctx, list]) => (
                    <section key={ctx} className="docs-group">
                      <div className="docs-group-head"><Link to={list[0].to}>{ctx}</Link><span className="badge">{SOURCE_LABEL[list[0].source]}</span></div>
                      <div className="docs-grid">
                        {list.map((d) => (
                          <div key={`${d.source}-${d.id}`} className="docs-file">
                            <button className="docs-thumb" onClick={() => open(d)} title={d.path ? 'Abrir' : 'Abrir link'}><Thumb d={d} /></button>
                            <div className="docs-name" title={d.fileName}>{d.fileName}</div>
                            <div className="muted small">{day(d.createdAt)}{d.sizeBytes ? ` · ${fmtSize(d.sizeBytes)}` : ''}{d.by ? ` · ${d.by}` : ''}</div>
                            <div className="row" style={{ gap: 8 }}>
                              <button className="link small" onClick={() => open(d)}>{kindOf(d) === 'video' ? '▶ assistir' : d.path ? 'abrir' : 'abrir link'}</button>
                              {d.path && <button className="link small" onClick={() => save(d)}>baixar</button>}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  ))}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
