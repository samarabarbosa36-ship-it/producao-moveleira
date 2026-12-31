import { type FerrKey, type Mat3D, paredes, type Prod3D, type Projeto3D, type Regras3D, REGRAS0, type RodCfg, rodapes } from '../../../api/src/design3d/engine';
import { Num } from './Num';
import type { Acab3D } from '../../../api/src/design3d/formas';
import { SelAcab } from './Pedra';
import { FitasProjeto, SelMat } from './SelMat';
import { Ic } from './icones';
import type { Calc } from './pecas';

const fita = (n: string) => /\bfita\b/i.test(n);
export const FERR: { k: FerrKey; nome: string; serve: (n: string) => boolean; usa: (d: Projeto3D) => boolean }[] = [
  { k: 'dobradica', nome: 'Dobradiça', serve: (n) => /dobradi/i.test(n), usa: (d) => d.mods.some((m) => (m.tipo === 'portas' || m.tipo === 'aereo') && m.portas > 0 && m.canto !== 'L') },
  { k: 'dobCanto', nome: 'Dobradiça de canto', serve: (n) => /dobradi/i.test(n), usa: (d) => d.mods.some((m) => m.canto === 'L' && m.portas > 0) },
  { k: 'corredica', nome: 'Corrediça', serve: (n) => /corredi|telesc/i.test(n), usa: (d) => d.mods.some((m) => m.tipo === 'gavetas') },
  { k: 'rodape', nome: 'Madeira do rodapé (metro)', serve: (n) => /rodap|maci[cç]/i.test(n) && !fita(n), usa: (d) => rodapes(d).length > 0 },
  { k: 'fitaRodape', nome: 'Fita do rodapé (metro)', serve: fita, usa: () => false },
];
/** Ferragens que o projeto usa e que ninguém escolheu. */
export const faltaFerr = (d: Projeto3D, calc: Calc) => [...FERR.filter((f) => f.usa(d) && !d.ferr[f.k]).map((f) => f.nome.split(' (')[0].toLowerCase()),
  ...(calc.some((r) => r.ferr.some((f) => f.k === 'puxador' && !f.prod && (f.pux || !d.ferr.puxador))) ? ['puxador com preço'] : [])];

export function Materiais({ skp, verPux, d, base, empresa, trava, setD, regras }: { /** Dentro do SketchUp: o ambiente é o do SketchUp. */ skp?: boolean; /** Abre a biblioteca de puxadores. */ verPux: () => void; /** Pedras, pisos e tintas da empresa. */ empresa: Acab3D[]; /** Padrões de hoje da empresa. */ regras: Regras3D; d: Projeto3D; base: { mats: Mat3D[]; prods: Prod3D[] }; trava: boolean; setD: (d: Projeto3D) => void }) {
  const mat = (k: 'caixa' | 'frente' | 'fundo') => (v: string) => setD({ ...d, mats: { ...d.mats, [k]: v } });
  const R = d.regras ?? REGRAS0, rod = R.rod, mudaRod = (q: Partial<RodCfg>) => setD({ ...d, regras: { ...R, rod: { ...rod, ...q } } }), quadros = rodapes(d);
  const ws = paredes(d.sala), cor0 = ws[0] && d.tintas?.[ws[0].i];
  const pinta = (q: Record<number, string | undefined>) => { const { tintas, ...r } = d, n = Object.fromEntries(Object.entries({ ...tintas, ...q }).filter(([, c]) => c)) as Record<string, string>; setD(Object.keys(n).length ? { ...r, tintas: n } : r); };
  return (
    <div className="p3-form">
      {!skp && <><label className="f">Caixa (por dentro)<SelMat mats={base.mats} de={15} ate={18} value={d.mats.caixa} vazio="Escolha…" disabled={trava} onChange={mat('caixa')} /></label>
      <label className="f">Frentes (portas e gavetas)<SelMat mats={base.mats} de={15} ate={25} value={d.mats.frente} vazio="Escolha…" disabled={trava} onChange={mat('frente')} /></label>
      <label className="f">Fundo (6 mm)<SelMat mats={base.mats} de={6} ate={6} value={d.mats.fundo ?? ''} vazio="Igual à caixa" disabled={trava} onChange={mat('fundo')} /></label>
      <FitasProjeto v={d.mats} mats={base.mats} disabled={trava} onChange={(mats) => setD({ ...d, mats })} />
      <b>Ambiente</b>
      <label className="f">Piso<SelAcab empresa={empresa} tipos={['piso', 'pedra']} value={d.piso} vazio="Sem piso" disabled={trava} onChange={(piso) => { const { piso: _, ...r } = d; setD(piso ? { ...r, piso } : r); }} /></label>
      {ws.map((w) => <label key={w.i} className="f">Parede {w.i + 1}<SelAcab empresa={empresa} tipos={['tinta', 'piso', 'pedra']} value={d.tintas?.[w.i]} vazio="Sem tinta" disabled={trava} onChange={(c) => pinta({ [w.i]: c })} /></label>)}
      {ws.length > 1 && !!cor0 && ws.some((w) => d.tintas?.[w.i] !== cor0) && <button type="button" disabled={trava} onClick={() => pinta(Object.fromEntries(ws.map((w) => [w.i, cor0])))}><Ic n="balde" />Todas iguais à parede 1</button>}
      </>}
      <b>{skp ? 'O que pedir junto' : 'Ferragens e rodapé'}</b>
      {!skp && <div className="f">Puxador<button type="button" onClick={verPux}><Ic n="porta" />{d.pux === 'sem' ? 'Sem puxador' : [...(d.puxs ?? []), ...base.prods.map((p) => ({ id: p.id, nome: p.name }))].find((x) => x.id === (d.pux ?? d.ferr.puxador))?.nome ?? 'Escolher puxador'}</button></div>}
      {FERR.map((f) => {
        const xs = base.prods.filter((p) => f.serve(p.name) || p.id === d.ferr[f.k]);
        return <label key={f.k} className="f">{f.nome}<select value={d.ferr[f.k] ?? ''} disabled={trava} onChange={(e) => { const { [f.k]: _, ...r } = d.ferr; setD({ ...d, ferr: e.target.value ? { ...r, [f.k]: e.target.value } : r }); }}>
          <option value="">Não pedir</option>{xs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>;
      })}
      <p className="muted small">As listas vêm de Estoque › Materiais e do Cadastro de produtos.</p>
      <b>Quadros do rodapé</b>
      <div className="p3-duas">
        <label className="f">Recuo da frente<Num value={rod.recuo} max={300} disabled={trava} onChange={(recuo) => mudaRod({ recuo })} /></label>
        <label className="f">Comprimento máximo<Num value={rod.max} min={500} max={6000} disabled={trava} onChange={(max) => mudaRod({ max })} /></label>
      </div>
      <label className="p3-ck"><input type="checkbox" disabled={trava} checked={rod.junto} onChange={(e) => mudaRod({ junto: e.target.checked })} />Um quadro só para os balcões encostados</label>
      {quadros.map((q) => (
        <div key={q.mods[0]} className="p3-quadro">
          <b>{q.ns.map((n) => `M${n}`).join(' + ')}</b> <span>{[q.c, q.p, q.a].map((v) => v.toLocaleString('pt-BR')).join(' × ')} mm</span>
          <ul>{q.ripas.map((r) => <li key={r.nome}>{r.q}× {r.c.toLocaleString('pt-BR')} mm <span className="muted">{r.nome.toLowerCase()}</span></li>)}</ul>
          <small className="muted">{q.metros.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m de madeira de {rod.esp} mm, {q.fita.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m de fita</small>
        </div>
      ))}
      {!quadros.length && <p className="muted small">Nenhum: os balcões com altura de rodapé ganham o quadro sozinhos.</p>}
      {!trava && JSON.stringify(R) !== JSON.stringify(regras) && <div className="p3-quadro">
        <b>Padrões de fabricação</b>
        <p className="muted small">Este projeto usa folgas, gavetas, furos ou rodapé diferentes dos padrões de hoje da empresa.</p>
        <button type="button" onClick={() => setD({ ...d, regras })}><Ic n="normal" />Usar os padrões de hoje</button>
      </div>}
    </div>
  );
}
