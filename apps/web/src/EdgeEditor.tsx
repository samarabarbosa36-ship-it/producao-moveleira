import { useState } from 'react';
import { api, fmtMm } from './api';
import { ErrorBox } from './ui';
import { MachiningShapes } from './MachiningView';
import { faceUp } from './faceUp';

type Key = 'edgeTop' | 'edgeLeft' | 'edgeRight' | 'edgeBottom';
type Edges = Record<Key, string | null>;

/**
 * Peça deitada (comprimento na horizontal), igual à etiqueta e ao desenho das usinagens:
 * em cima e embaixo são os lados do COMPRIMENTO (Left/Right no Speedy), à esquerda e à direita os da LARGURA
 * (Bottom/Top no Speedy, que desenha a peça em pé).
 */
const SIDES: { key: Key; pos: 'top' | 'bottom' | 'left' | 'right'; name: string }[] = [
  { key: 'edgeLeft', pos: 'top', name: 'Comprimento (lado 1)' },
  { key: 'edgeRight', pos: 'bottom', name: 'Comprimento (lado 2)' },
  { key: 'edgeBottom', pos: 'left', name: 'Largura (lado 1)' },
  { key: 'edgeTop', pos: 'right', name: 'Largura (lado 2)' },
];

const pick = (p: any): Edges => ({ edgeTop: p.edgeTop ?? null, edgeLeft: p.edgeLeft ?? null, edgeRight: p.edgeRight ?? null, edgeBottom: p.edgeBottom ?? null });
const same = (a: Edges, b: Edges) => SIDES.every(({ key }) => (a[key] ?? '') === (b[key] ?? ''));

/** Desenho da peça para escolher, clicando em cada lado, onde vai fita. */
export default function EdgeEditor({ lotId, piece, canEdit, onSaved }: { lotId: string; piece: any; canEdit: boolean; onSaved: () => void }) {
  const saved = pick(piece);
  const [edges, setEdges] = useState<Edges>(saved);
  const options: string[] = piece.edgeOptions ?? [];
  // Começa com a fita que a peça já usa; senão a mais usada no lote.
  const [band, setBand] = useState<string>(SIDES.map(({ key }) => saved[key]).find(Boolean) ?? options[0] ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const speedy: Edges | null = piece.speedyEdges ?? null;

  const L = Number(piece.lengthMm);
  const W = Number(piece.widthMm);
  // Peça muito fina fica alta o bastante para dar para clicar nos lados.
  const H = Math.max(W, L * 0.18);
  const ky = H / W;
  const pad = Math.max(L, H) * 0.12;
  const f = Math.max(L, H) / 24;
  const t = pad * 0.22;
  const toggle = (k: Key) => {
    if (!canEdit) return;
    setOk(false);
    setEdges({ ...edges, [k]: edges[k] ? null : band.trim() || 'Fita' });
  };
  const save = async (value: Edges) => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/lots/${lotId}/pieces/${piece.id}/edges`, value);
      setEdges(value);
      setOk(true);
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const zone = (pos: string) => {
    switch (pos) {
      case 'top': return { x: 0, y: -pad, w: L, h: pad };
      case 'bottom': return { x: 0, y: H, w: L, h: pad };
      case 'left': return { x: -pad, y: 0, w: pad, h: H };
      default: return { x: L, y: 0, w: pad, h: H };
    }
  };
  const bar = (pos: string) => {
    switch (pos) {
      case 'top': return { x: 0, y: -t, w: L, h: t };
      case 'bottom': return { x: 0, y: H, w: L, h: t };
      case 'left': return { x: -t, y: 0, w: t, h: H };
      default: return { x: L, y: 0, w: t, h: H };
    }
  };
  const label = (pos: string, text: string) => {
    if (pos === 'top') return <text x={L / 2} y={-t - f * 0.5} textAnchor="middle" fontSize={f}>{text}</text>;
    if (pos === 'bottom') return <text x={L / 2} y={H + t + f * 1.2} textAnchor="middle" fontSize={f}>{text}</text>;
    const x = pos === 'left' ? -t - f * 0.5 : L + t + f * 0.5;
    return <text x={x} y={H / 2} textAnchor="middle" fontSize={f} transform={`rotate(-90 ${x} ${H / 2})`} dominantBaseline={pos === 'left' ? 'auto' : 'hanging'}>{text}</text>;
  };
  const up = faceUp(piece.machining);
  const dirty = !same(edges, saved);
  const changedFromSpeedy = speedy && !same(saved, speedy);

  return (
    <div className="edge-editor">
      <ErrorBox error={err} />
      {canEdit && (
        <div className="row small" style={{ alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <span>Fita para colocar:</span>
          <input list="edge-options" value={band} onChange={(e) => setBand(e.target.value)} placeholder="ex.: Branco 22x0,45" style={{ minWidth: 180 }} />
          <datalist id="edge-options">{options.map((o) => <option key={o} value={o} />)}</datalist>
          <span className="muted">Clique num lado do desenho para pôr ou tirar a fita.</span>
        </div>
      )}
      <svg viewBox={`${-pad * 1.3} ${-pad * 1.3} ${L + pad * 2.6} ${H + pad * 2.6}`} className="edge-svg" role="img" aria-label="Lados da peça com fita">
        <rect x={0} y={0} width={L} height={H} className="edge-piece" />
        {/* Fitas no sistema da face A. A face B vem do Speedy no sistema dela (comprimento ao contrário): espelha para
            os furos ficarem na ponta certa em relação às fitas. */}
        <g transform={up === 'B' ? `matrix(-1 0 0 ${ky} ${L} 0)` : `scale(1 ${ky})`} className="mach">
          <MachiningShapes machining={piece.machining} face={up} L={L} W={W} strokeMm={Math.max(L, W) / 250} minR={Math.max(L, W) / 140} />
        </g>
        <text x={L / 2} y={H / 2} textAnchor="middle" dominantBaseline="middle" fontSize={f * 1.1} className="edge-dim">
          {fmtMm(L)} × {fmtMm(W)} mm
        </text>
        {SIDES.map(({ key, pos, name }) => {
          const z = zone(pos);
          const b = bar(pos);
          const on = !!edges[key];
          return (
            <g key={key} className={`edge-side${on ? ' on' : ''}${canEdit ? ' clickable' : ''}`} onClick={() => toggle(key)}>
              <title>{`${name}: ${edges[key] ?? 'sem fita'}`}</title>
              <rect x={z.x} y={z.y} width={z.w} height={z.h} className="edge-hit" />
              <rect x={b.x} y={b.y} width={b.w} height={b.h} className="edge-bar" />
              {label(pos, on ? edges[key]! : pos === 'top' || pos === 'bottom' ? 'sem fita (comprimento)' : 'sem fita (largura)')}
            </g>
          );
        })}
      </svg>
      <div className="row small" style={{ gap: 8, alignItems: 'center' }}>
        {canEdit && <button className="primary" disabled={!dirty || busy} onClick={() => save(edges)}>Salvar fitas</button>}
        {canEdit && dirty && <button disabled={busy} onClick={() => { setEdges(saved); setOk(false); }}>Desfazer</button>}
        {canEdit && changedFromSpeedy && !dirty && <button disabled={busy} onClick={() => save(speedy!)}>Voltar às fitas do Speedy</button>}
        {ok && <span className="ok-text">Fitas salvas. O plano e as etiquetas já usam as novas.</span>}
        {changedFromSpeedy && !ok && <span className="muted">Fitas alteradas à mão (diferentes do arquivo do Speedy).</span>}
      </div>
    </div>
  );
}
