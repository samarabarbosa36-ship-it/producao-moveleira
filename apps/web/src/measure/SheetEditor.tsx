import { useEffect, useRef, useState } from 'react';
import { Ann, drawAnns, drawGrid, fmtMm, Pt, Sheet, uid, unit } from './sheet';
import { onReading, parseMeasure } from './laser';
import LaserBar from './LaserBar';

type Tool = 'cota' | 'caneta' | 'texto' | 'mao';
const TOOLS: [Tool, string, string][] = [
  ['cota', '📏', 'Cota'],
  ['caneta', '✏️', 'Desenhar'],
  ['texto', 'T', 'Texto'],
  ['mao', '👆', 'Escolher'],
];

function distSeg(p: Pt, a: Pt, b: Pt) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/**
 * Editor de uma folha: puxe uma cota com o dedo (de uma ponta à outra) e a medida da trena entra nela.
 * Sem trena, digite a medida no campo que aparece embaixo.
 */
export default function SheetEditor({ sheet, onChange, onClose, initialPending = null, onPendingUsed, last = null }: { sheet: Sheet; onChange: (s: Sheet) => void; onClose: () => void; initialPending?: number | null; onPendingUsed?: () => void; last?: number | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [bg, setBg] = useState<ImageBitmap | null>(null);
  const [tool, setTool] = useState<Tool>('cota');
  const [sel, setSel] = useState<string | null>(null);
  const [draft, setDraft] = useState<Ann | null>(null);
  const [pending, setPending] = useState<number | null>(initialPending);
  const [history, setHistory] = useState<Ann[][]>([]);
  const [mmText, setMmText] = useState('');
  const mmRef = useRef<HTMLInputElement>(null);
  const s = useRef(sheet);
  s.current = sheet;
  const u = unit(sheet);

  useEffect(() => {
    if (sheet.kind === 'foto' && sheet.blob) createImageBitmap(sheet.blob).then(setBg).catch(() => undefined);
  }, [sheet.blob, sheet.kind]);

  const selected = sheet.anns.find((a) => a.id === sel) ?? null;
  useEffect(() => {
    setMmText(selected?.t === 'cota' && selected.mm != null ? String(selected.mm) : '');
  }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps

  const setAnns = (anns: Ann[]) => {
    setHistory((h) => [...h.slice(-30), s.current.anns]);
    onChange({ ...s.current, anns });
  };
  const patch = (id: string, p: Partial<Ann>) => setAnns(s.current.anns.map((a) => (a.id === id ? ({ ...a, ...p } as Ann) : a)));

  // Medida da trena: vai para a cota escolhida; senão fica esperando a próxima cota.
  const selRef = useRef(sel);
  selRef.current = sel;
  useEffect(() => onReading((mm) => {
    const cur = s.current.anns.find((a) => a.id === selRef.current);
    if (cur?.t === 'cota') {
      patch(cur.id, { mm });
      setMmText(String(mm));
    } else setPending(mm);
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Desenho na tela.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.width = sheet.w;
    c.height = sheet.h;
    const g = c.getContext('2d')!;
    if (sheet.kind === 'foto') {
      g.fillStyle = '#222';
      g.fillRect(0, 0, sheet.w, sheet.h);
      if (bg) g.drawImage(bg, 0, 0, sheet.w, sheet.h);
    } else drawGrid(g, sheet.w, sheet.h);
    drawAnns(g, { ...sheet, anns: draft ? [...sheet.anns, draft] : sheet.anns });
    if (selected) {
      g.strokeStyle = '#16a34a';
      g.lineWidth = u * 0.35;
      g.setLineDash([u, u]);
      const pts: Pt[] = selected.t === 'cota' ? [selected.a, selected.b] : selected.t === 'texto' ? [selected.p] : selected.pts;
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      g.strokeRect(Math.min(...xs) - u * 3, Math.min(...ys) - u * 3, Math.max(...xs) - Math.min(...xs) + u * 6, Math.max(...ys) - Math.min(...ys) + u * 6);
      g.setLineDash([]);
    }
  }, [sheet, bg, draft, selected, u]);

  const pos = (e: React.PointerEvent): Pt => {
    const r = canvas.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * sheet.w, ((e.clientY - r.top) / r.height) * sheet.h];
  };
  const hit = (p: Pt) => {
    for (const a of [...sheet.anns].reverse()) {
      if (a.t === 'cota' && (distSeg(p, a.a, a.b) < u * 2.5 || Math.hypot(p[0] - (a.a[0] + a.b[0]) / 2, p[1] - (a.a[1] + a.b[1]) / 2) < u * 5)) return a.id;
      if (a.t === 'texto' && Math.hypot(p[0] - a.p[0], p[1] - a.p[1]) < u * 5) return a.id;
      if (a.t === 'caneta' && a.pts.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < u * 2)) return a.id;
    }
    return null;
  };

  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = pos(e);
    if (tool === 'mao') return setSel(hit(p));
    if (tool === 'texto') {
      const text = window.prompt('Texto (ex.: tomada, janela, ponto de água)')?.trim();
      if (text) setAnns([...sheet.anns, { id: uid(), t: 'texto', p, text: text.slice(0, 60) }]);
      return;
    }
    // Tocar numa cota já feita com a ferramenta Cota também escolhe ela (para trocar a medida).
    if (tool === 'cota') {
      const h = hit(p);
      if (h && sheet.anns.find((a) => a.id === h)?.t === 'cota') return setSel(h);
    }
    setSel(null);
    setDraft(tool === 'cota' ? { id: uid(), t: 'cota', a: p, b: p, mm: null, label: '' } : { id: uid(), t: 'caneta', pts: [p] });
  };
  const move = (e: React.PointerEvent) => {
    if (!draft) return;
    const p = pos(e);
    if (draft.t === 'cota') {
      // Perto de reto: endireita (parede na horizontal/vertical).
      const dx = Math.abs(p[0] - draft.a[0]);
      const dy = Math.abs(p[1] - draft.a[1]);
      const b: Pt = dy < dx * 0.08 ? [p[0], draft.a[1]] : dx < dy * 0.08 ? [draft.a[0], p[1]] : p;
      setDraft({ ...draft, b });
    } else if (draft.t === 'caneta') setDraft({ ...draft, pts: [...draft.pts, p] });
  };
  const up = () => {
    if (!draft) return;
    if (draft.t === 'cota') {
      if (Math.hypot(draft.b[0] - draft.a[0], draft.b[1] - draft.a[1]) > u * 3) {
        const n = sheet.anns.filter((a) => a.t === 'cota').length + 1;
        const c = { ...draft, mm: pending, label: `M${n}` };
        setAnns([...sheet.anns, c]);
        setPending(null);
        onPendingUsed?.();
        setSel(c.id);
        setMmText(c.mm != null ? String(c.mm) : '');
        if (c.mm == null) setTimeout(() => mmRef.current?.focus(), 50);
      }
    } else if (draft.t === 'caneta' && draft.pts.length > 2) setAnns([...sheet.anns, draft]);
    setDraft(null);
  };
  const undo = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory(history.slice(0, -1));
    onChange({ ...sheet, anns: prev });
    setSel(null);
  };
  const applyMm = (text: string) => {
    setMmText(text);
    if (selected?.t !== 'cota') return;
    const mm = text.trim() ? parseMeasure(text) : null;
    if (mm !== null || !text.trim()) onChange({ ...sheet, anns: sheet.anns.map((a) => (a.id === selected.id ? { ...a, mm } as Ann : a)) });
  };

  return (
    <div className="ms-editor">
      <div className="ms-ed-top">
        <input className="ms-ed-name" value={sheet.name} onChange={(e) => onChange({ ...sheet, name: e.target.value.slice(0, 60) })} aria-label="Nome da folha" />
        <button onClick={undo} disabled={!history.length} title="Desfazer">↶</button>
        <button className="primary" onClick={onClose}>Pronto</button>
      </div>
      <LaserBar last={last} compact />
      <div className="ms-tools">
        {TOOLS.map(([t, ico, label]) => (
          <button key={t} className={tool === t ? 'on' : ''} onClick={() => { setTool(t); if (t !== 'mao' && t !== 'cota') setSel(null); }}><span>{ico}</span>{label}</button>
        ))}
        {pending != null && <span className="ms-pending">Próxima cota: <b>{fmtMm(pending)} mm</b> <button className="link small" onClick={() => { setPending(null); onPendingUsed?.(); }}>tirar</button></span>}
      </div>
      <div className="ms-canvas-wrap">
        <canvas ref={canvas} className="ms-canvas" style={{ aspectRatio: `${sheet.w} / ${sheet.h}` }}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDraft(null)} />
      </div>
      {selected ? (
        <div className="ms-selbar">
          {selected.t === 'cota' && (
            <>
              <label>Nome<input value={selected.label} onChange={(e) => patch(selected.id, { label: e.target.value.slice(0, 40) })} placeholder="parede da pia" /></label>
              <label>Medida (mm)<input ref={mmRef} value={mmText} inputMode="decimal" placeholder="trena ou digite" onChange={(e) => applyMm(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { applyMm((e.target as HTMLInputElement).value); setSel(null); } }} /></label>
            </>
          )}
          {selected.t === 'texto' && <label>Texto<input value={selected.text} onChange={(e) => patch(selected.id, { text: e.target.value.slice(0, 60) })} /></label>}
          <button className="danger" onClick={() => { setAnns(sheet.anns.filter((a) => a.id !== selected.id)); setSel(null); }}>Apagar</button>
          <button onClick={() => setSel(null)}>OK</button>
        </div>
      ) : (
        <p className="muted small ms-hint">
          {tool === 'cota' ? 'Arraste o dedo de uma ponta à outra do que vai medir. Depois meça com a trena (ou digite).' : tool === 'caneta' ? 'Desenhe as paredes, portas e janelas à mão livre.' : tool === 'texto' ? 'Toque onde quer escrever.' : 'Toque numa cota ou texto para mudar ou apagar.'}
        </p>
      )}
    </div>
  );
}
