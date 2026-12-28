import { useMemo } from 'react';
import { type Mat3D, matDa, type Peca3D, type Projeto3D, resolver } from '../../../api/src/design3d/engine';
import MachiningView from '../MachiningView';
import { Ic } from './icones';

export type Calc = ReturnType<typeof resolver>;
export const useCalc = (d: Projeto3D, mats: Mat3D[]) => useMemo(() => resolver(d, mats), [d, mats]);
const mm = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const LADO = { left: 'lado comprido', right: 'outro lado comprido', top: 'em cima', bottom: 'embaixo' } as const;
/** Fita em palavras curtas: frente, 4 lados ou nenhuma. */
export function fitaTxt(p: Peca3D) {
  const n = (Object.keys(LADO) as (keyof typeof LADO)[]).filter((k) => p.fita[k]);
  return n.length === 4 ? '4 lados' : !n.length ? 'sem fita' : n.length === 1 && n[0] === 'left' ? '1 lado comprido' : n.map((k) => LADO[k]).join(', ');
}
export const furosDe = (p: Peca3D) => p.A.length + p.B.length + p.C.length + p.D.length;

/** Lista das peças, igual à que vai para o corte. */
export function ListaPecas({ calc, mats, mod, peca, onPeca }: { calc: Calc; mats: Mat3D[]; mod: string | null; peca?: string; onPeca: (mod: string, ref: string) => void }) {
  const rs = mod ? calc.filter((r) => r.m.id === mod) : calc;
  return (
    <div className="p3-pecas">
      {rs.map((r) => (
        <div key={r.m.id}>
          <b className="p3-pecas-t">M{r.m.n} · {r.m.nome} <span className="muted small">{r.pecas.length} peças</span></b>
          {r.pecas.map((p) => (
            <button key={p.k} type="button" className={peca === p.k && mod === r.m.id ? 'on' : ''} onClick={() => onPeca(r.m.id, p.k)}>
              <span>{p.nome}{(r.m.aj?.[p.k] || p.k.startsWith('x.')) && <i title={p.k.startsWith('x.') ? 'Peça acrescentada' : 'Peça mudada à mão'}><Ic n="lapis" /></i>}</span><b>{mm(p.c)} × {mm(p.l)} × {p.e}</b>
              <small>{(matDa(p, r.mats, mats)?.nome ?? 'sem material')} · {fitaTxt(p)}{furosDe(p) ? ` · ${furosDe(p)} furos` : ''}</small>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Peça escolhida: medidas, fita e desenho dos furos (o mesmo desenho da tela do lote). */
export function DetalhePeca({ calc, mats, mod, peca }: { calc: Calc; mats: Mat3D[]; mod: string; peca: string }) {
  const r = calc.find((x) => x.m.id === mod), p = r?.pecas.find((x) => x.k === peca), mt = r && p && matDa(p, r.mats, mats);
  if (!r || !p) return null;
  return (
    <div className="p3-peca">
      <b>{p.nome}</b> <span className="muted small">M{r.m.n} · {p.ref}</span>
      <div className="p3-peca-m">{mm(p.c)} × {mm(p.l)} × {p.e} mm</div>
      <div className="small">{mt?.nome ?? 'Sem material'} · fita: {fitaTxt(p)}{p.fita.left || p.fita.right || p.fita.top || p.fita.bottom ? ` (${(p.matId ? mt : r.mats[p.fitaDe])?.nome ?? '?'})` : ''}</div>
      {p.obs && <div className="small">{p.fitaMao ? `Fitar o recorte do L à mão (${mm(p.fitaMao / 1000)} m).` : 'Furar a dobradiça entre as duas folhas na montagem.'}</div>}
      {furosDe(p) > 0 && <MachiningView key={mod + peca} piece={{ lengthMm: p.c, widthMm: p.l, machining: { A: p.A, B: p.B, C: p.C, D: p.D } }} />}
    </div>
  );
}
