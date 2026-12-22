import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtMm } from '../api';
import { useLoad } from '../hooks';
import { Modal } from '../ui';

type Mod = {
  mid: string; ref: string; name: string; qt: number; note: string | null; widthMm: number; heightMm: number; depthMm: number;
  preAssembly: boolean; pieces: number; materials: string[]; thumbnail: string | null; viewerUrl: string | null;
};
type Preview = {
  code: string; found: boolean; projectId?: string; name?: string; client?: string | null; author?: string | null; version?: number | null;
  importedAt?: string; note?: string | null; modules?: Mod[]; materials?: { name: string; thumbnail: string | null; pieces: number }[]; pieces?: number;
};

/** Desenho simples do módulo de frente (largura × altura), na proporção certa. */
function ModuleBox({ m }: { m: Mod }) {
  if (m.thumbnail) return <img src={m.thumbnail} alt={m.name} className="dbx-thumb" loading="lazy" />;
  const w = m.widthMm || 1, h = m.heightMm || 1;
  const k = 70 / Math.max(w, h);
  return (
    <svg viewBox="0 0 80 80" className="dbx-thumb" aria-hidden>
      {m.widthMm > 0 && m.heightMm > 0
        ? <rect x={40 - (w * k) / 2} y={75 - h * k} width={w * k} height={h * k} className="dbx-box" />
        : <text x="40" y="45" textAnchor="middle" className="dbx-box-t">itens</text>}
    </svg>
  );
}

/** Prévia do projeto do Dinabox no cartão: o que é, módulos com o 3D do Dinabox e materiais. */
export function DinaboxPreview({ cardId, code }: { cardId: string; code: string }) {
  const d = useLoad<Preview | null>(() => api.get(`/board/cards/${cardId}/dinabox`), [cardId, code]);
  const [view, setView] = useState<Mod | null>(null);
  if (!d.data) return null;
  const p = d.data;
  if (!p.found) {
    return (
      <section className="dbx-preview">
        <h3>Projeto no Dinabox</h3>
        <p className="muted small">O projeto {p.code} ainda não foi buscado no sistema. Busque em <Link to="/dinabox">Projetos Dinabox</Link> para ver aqui os módulos e o 3D.</p>
      </section>
    );
  }
  const mods = p.modules ?? [];
  return (
    <section className="dbx-preview">
      <div className="spread">
        <h3 style={{ margin: 0 }}>Projeto no Dinabox · {p.code}</h3>
        {p.projectId && <Link to={`/projetos/${p.projectId}`} className="small">abrir o projeto →</Link>}
      </div>
      <p className="small" style={{ margin: '4px 0 8px' }}>
        <b>{p.name}</b>{p.client ? ` · ${p.client}` : ''} · {mods.length} módulo(s) · {p.pieces} peça(s)
        {p.version != null && <span className="muted"> · versão {p.version}</span>}{p.author && <span className="muted"> · {p.author}</span>}
      </p>
      {p.note && <p className="small muted" style={{ margin: '0 0 8px' }}>{p.note}</p>}
      {!!p.materials?.length && (
        <div className="dbx-mats">
          {p.materials.map((m) => (
            <span key={m.name} className="dbx-mat" title={`${m.pieces} peça(s)`}>
              {m.thumbnail ? <img src={m.thumbnail} alt="" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /> : <i />}{m.name}
            </span>
          ))}
        </div>
      )}
      <div className="dbx-mods">
        {mods.map((m) => (
          <button key={m.mid} type="button" className="dbx-mod" onClick={() => m.viewerUrl && setView(m)} disabled={!m.viewerUrl} title={m.viewerUrl ? 'Ver o módulo em 3D (Dinabox)' : ''}>
            <ModuleBox m={m} />
            <span className="dbx-mod-name">{m.ref && <b>{m.ref}</b>} {m.name}{m.qt > 1 ? ` ×${m.qt}` : ''}</span>
            {m.widthMm > 0 && <span className="muted small">L {fmtMm(m.widthMm)} × A {fmtMm(m.heightMm)} × P {fmtMm(m.depthMm)}</span>}
            <span className="muted small">{m.pieces} peça(s){m.preAssembly ? ' · pré-montado' : ''}</span>
            {m.viewerUrl && <span className="dbx-3d">🧊 ver em 3D</span>}
          </button>
        ))}
      </div>
      {view && view.viewerUrl && (
        <Modal title={`${view.ref} ${view.name} · 3D do Dinabox`} onClose={() => setView(null)} wide
          actions={<><a className="btn" href={view.viewerUrl} target="_blank" rel="noreferrer">Abrir em outra aba</a><button onClick={() => setView(null)}>✕ Fechar</button></>}>
          <iframe src={view.viewerUrl} title="3D do Dinabox" className="dbx-frame" allow="fullscreen" />
          <p className="muted small" style={{ marginTop: 6 }}>Arraste para girar e use a roda do mouse para aproximar. Se a tela ficar em branco, o Dinabox pediu login: use “Abrir em outra aba”.</p>
        </Modal>
      )}
    </section>
  );
}
