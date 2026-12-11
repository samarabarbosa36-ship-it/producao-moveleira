import { faceUp } from './faceUp';
import { useState } from 'react';
import { fmtMm } from './api';
import { cavaBox, cavasOf } from './cava';
import { camShapes } from './cam/draw';

/**
 * Desenho das usinagens das faces A (de cima) e B (de baixo).
 *
 * Hipótese de unidade (conferida nos 4 lotes reais, a confirmar numa peça na fábrica):
 * os valores x/y/d do JSON do Speedy estão em cm; aqui são multiplicados por 10.
 * Eixos, conferidos nos 4 lotes reais (faces A e B):
 * - furos (F) e contornos (C): x ao longo da LARGURA, y ao longo do COMPRIMENTO;
 * - rasgos (R): x1..x2 ao longo do COMPRIMENTO (rasgos de ponta a ponta), y ao longo da LARGURA (lado do rasgo,
 *   que vai de y a y + d, como o Lacut gera o G-code).
 * Operações que caem fora da peça são destacadas em vermelho. Contornos podem sair um pouco da peça
 * (entrada/saída da fresa), por isso têm tolerância maior.
 */
const CM = 10;

type Op = Record<string, any>;
interface Shape {
  kind: 'hole' | 'groove' | 'contour';
  op: Op;
  out: boolean;
  // coordenadas no desenho: X = comprimento, Y = largura (mm)
  cx?: number; cy?: number; r?: number;
  x1?: number; y1?: number; x2?: number; y2?: number; w?: number;
  points?: [number, number][];
}

export function shapesFor(ops: Op[], L: number, W: number): Shape[] {
  const inside = (X: number, Y: number, tol = 0.5) => X >= -tol && X <= L + tol && Y >= -tol && Y <= W + tol;
  const out: Shape[] = [];
  for (const op of ops) {
    const t = String(op.t ?? '');
    if (t.startsWith('F') && typeof op.x === 'number' && typeof op.y === 'number') {
      const cx = op.y * CM;
      const cy = op.x * CM;
      out.push({ kind: 'hole', op, cx, cy, r: Math.max(((op.d ?? 0) * CM) / 2, Math.max(L, W) / 160), out: !inside(cx, cy) });
    } else if (t.startsWith('R') && typeof op.x1 === 'number') {
      // y = lado do rasgo (o Lacut corta de y até y + d), então o centro fica em y + d/2.
      const Y = (op.y + (op.d ?? 0) / 2) * CM;
      const x1 = op.x1 * CM;
      const x2 = op.x2 * CM;
      out.push({ kind: 'groove', op, x1, x2, y1: Y, y2: Y, w: Math.max((op.d ?? 0) * CM, 1), out: !inside(x1, Y) || !inside(x2, Y) });
    } else if (t.startsWith('C') && Array.isArray(op.steps) && op.steps.length) {
      const points = op.steps.map((s: Op) => [s.y * CM, s.x * CM] as [number, number]);
      const tol = Math.max((op.d ?? 0) * CM, 5);
      out.push({ kind: 'contour', op, points, w: Math.max((op.d ?? 0) * CM, 1), out: points.some(([X, Y]: [number, number]) => !inside(X, Y, tol)) });
    }
  }
  return out;
}

/** Formas de usinagem de uma face, em mm no sistema da peça (X = comprimento, Y = largura). Usado no desenho da chapa. */
/** minR: raio mínimo do desenho do furo (no plano da chapa, furos de 3 mm ficariam invisíveis). */
/**
 * Tamanho do furo no desenho da chapa (pedido do Michael 10/12): três tamanhos bem diferentes, para ler no papel.
 * Até 6 mm (furo de 3/5 mm): bolinha pequena; até 25 mm (furo de 8/15/20 mm): média; acima (dobradiça 35 mm): grande.
 */
export function holeSizeClass(dMm: number): 'small' | 'medium' | 'large' {
  return dMm <= 6 ? 'small' : dMm < 25 ? 'medium' : 'large';
}
const HOLE_SCALE = { small: 1, medium: 1.9, large: 3 };

export function MachiningShapes({ machining, face, L, W, strokeMm, minR = 0, sized, ncPaths }: { machining: any; face: 'A' | 'B'; L: number; W: number; strokeMm: number; minR?: number; sized?: boolean; ncPaths?: number[][][] | null }) {
  const ops = machining && typeof machining === 'object' && Array.isArray(machining[face]) ? machining[face] : [];
  const cavas = face === 'A' ? cavasOf(machining) : [];
  const cam = face === 'A' ? camShapes(machining) : [];
  // Programa do Aspire: X = largura (lx), Y = comprimento (ly); no desenho X = comprimento, Y = largura.
  const nc = face === 'A' && Array.isArray(ncPaths) ? ncPaths : [];
  if (!ops.length && !cavas.length && !cam.length && !nc.length) return null;
  return (
    <>
      {nc.map((q, i) => <polyline key={`nc${i}`} points={q.map(([x, y]) => `${y},${x}`).join(' ')} strokeWidth={strokeMm * 1.5} className="mop aspire" />)}
      {cam.map((c, i) => <polyline key={`cam${i}`} points={c.points} strokeWidth={strokeMm} className="mop cam" />)}
      {cavas.map((c, i) => {
        const b = cavaBox(c, L, W);
        // Desenho: X = comprimento (ly), Y = largura (lx).
        return <rect key={`cava${i}`} x={b.y0} y={b.x0} width={b.y1 - b.y0} height={b.x1 - b.x0} className="mop cava" />;
      })}
      {shapesFor(ops, L, W).map((sh, i) => {
        const cls = sh.out ? 'mop out' : `mop ${sh.kind}`;
        if (sh.kind === 'hole') {
          if (!sized) return <circle key={i} cx={sh.cx} cy={sh.cy} r={Math.max(sh.r!, minR)} className={cls} />;
          const size = holeSizeClass((sh.op.d ?? 0) * CM);
          return <circle key={i} cx={sh.cx} cy={sh.cy} r={Math.max(((sh.op.d ?? 0) * CM) / 2, minR * HOLE_SCALE[size])} className={`${cls} h-${size}`} />;
        }
        if (sh.kind === 'groove') return <line key={i} x1={sh.x1} y1={sh.y1} x2={sh.x2} y2={sh.y2} strokeWidth={Math.max(sh.w!, strokeMm)} className={cls} />;
        return <polyline key={i} points={sh.points!.map((p) => p.join(',')).join(' ')} strokeWidth={strokeMm} className={cls} />;
      })}
    </>
  );
}

export default function MachiningView({ piece }: { piece: any }) {
  const m = piece.machining && typeof piece.machining === 'object' ? piece.machining : {};
  const [face, setFace] = useState<'A' | 'B'>((Array.isArray(m.A) && m.A.length) || cavasOf(m).length || camShapes(m).length ? 'A' : 'B');
  const L = Number(piece.lengthMm);
  const W = Number(piece.widthMm);
  const count = (f: string) => (Array.isArray(m[f]) ? m[f].length : 0);
  const shapes = shapesFor(Array.isArray(m[face]) ? m[face] : [], L, W);
  const outCount = (['A', 'B'] as const).reduce((s, f) => s + shapesFor(Array.isArray(m[f]) ? m[f] : [], L, W).filter((x) => x.out).length, 0);
  const edges = ['C', 'D', 'E', 'F'].map((f) => [f, count(f)] as const).filter(([, n]) => n > 0);
  if (!(L > 0 && W > 0)) return null;
  const pad = Math.max(L, W) * 0.04;

  return (
    <div className="machining">
      <div className="row" style={{ marginBottom: 6 }}>
        <div className="tabs">
          {(['A', 'B'] as const).map((f) => (
            <button key={f} className={face === f ? 'on' : ''} onClick={() => setFace(f)}>
              Face {f} {f === 'A' ? '(de cima)' : '(de baixo)'} · {count(f)}
            </button>
          ))}
        </div>
        {edges.length > 0 && <span className="muted small">Laterais: {edges.map(([f, n]) => `${f}: ${n}`).join(' · ')} (ver tabela)</span>}
      </div>
      {faceUp(m) === 'B' && (
        <div className="alert info small">Usinagem só na face B: no plano de corte esta peça vai <b>VIRADA</b> (face B para cima).</div>
      )}
      {Array.isArray(m.A) && m.A.length > 0 && Array.isArray(m.B) && m.B.length > 0 && (
        <div className="alert warn small">Esta peça tem usinagem nas faces A e B. Na máquina vai a face A para cima; a face B não é feita pela CNC.</div>
      )}
      {outCount > 0 && (
        <div className="alert err small">{outCount} usinagem(ns) cai(em) fora da peça. Confira esta peça antes de produzir.</div>
      )}
      <svg viewBox={`${-pad} ${-pad} ${L + 2 * pad} ${W + 2 * pad}`} className="machining-svg" role="img" aria-label={`Usinagens da face ${face}`}>
        <rect x={0} y={0} width={L} height={W} className="piece-outline" />
        <circle cx={0} cy={0} r={pad * 0.25} className="origin" />
        {shapes.map((s, i) => {
          const cls = s.out ? 'op op-out' : `op op-${s.kind}`;
          const title = `${s.op.t} · x ${s.op.x ?? `${s.op.x1}–${s.op.x2}`} · y ${s.op.y} · z ${s.op.z} · d ${s.op.d}`;
          if (s.kind === 'hole') return <circle key={i} cx={s.cx} cy={s.cy} r={s.r} className={cls}><title>{title}</title></circle>;
          if (s.kind === 'groove') return <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} strokeWidth={s.w} className={cls}><title>{title}</title></line>;
          return <polyline key={i} points={s.points!.map((p) => p.join(',')).join(' ')} strokeWidth={s.w} className={cls}><title>{title}</title></polyline>;
        })}
        {face === 'A' && cavasOf(m).map((c, i) => {
          const b = cavaBox(c, L, W);
          return <rect key={`cava${i}`} x={b.y0} y={b.x0} width={b.y1 - b.y0} height={b.x1 - b.x0} className="op op-cava"><title>Puxador cava ({c.side})</title></rect>;
        })}
        {face === 'A' && camShapes(m).map((c, i) => <polyline key={`cam${i}`} points={c.points} className="op op-cam"><title>Desenho de usinagem</title></polyline>)}
      </svg>
      <p className="muted small">
        Comprimento {fmtMm(L)} mm na horizontal, largura {fmtMm(W)} mm na vertical, ponto azul = origem (0,0) do arquivo.
        Medidas do arquivo lidas em cm (× 10), hipótese a confirmar numa peça real. Face B desenhada como no arquivo, sem espelhar.
        Passe o mouse numa usinagem para ver os valores.
      </p>
    </div>
  );
}
