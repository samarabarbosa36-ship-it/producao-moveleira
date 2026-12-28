import { type FerrKey, type Mat3D, type Prod3D, type Projeto3D, type Regras3D, REGRAS0, type RodCfg, rodapes } from '../../../api/src/design3d/engine';
import { Num } from './Num';
import { SelMat } from './SelMat';
import { Ic } from './icones';

const fita = (n: string) => /\bfita\b/i.test(n);
export const FERR: { k: FerrKey; nome: string; serve: (n: string) => boolean; usa: (d: Projeto3D) => boolean }[] = [
  { k: 'dobradica', nome: 'Dobradiça', serve: (n) => /dobradi/i.test(n), usa: (d) => d.mods.some((m) => (m.tipo === 'portas' || m.tipo === 'aereo') && m.portas > 0) },
  { k: 'corredica', nome: 'Corrediça', serve: (n) => /corredi|telesc/i.test(n), usa: (d) => d.mods.some((m) => m.tipo === 'gavetas') },
  { k: 'puxador', nome: 'Puxador', serve: (n) => /puxador|perfil|al[cç]a/i.test(n), usa: () => false },
  { k: 'rodape', nome: 'Madeira do rodapé (metro)', serve: (n) => /rodap|maci[cç]/i.test(n) && !fita(n), usa: (d) => rodapes(d).length > 0 },
  { k: 'fitaRodape', nome: 'Fita do rodapé (metro)', serve: fita, usa: () => false },
];
/** Ferragens que o projeto usa e que ninguém escolheu. */
export const faltaFerr = (d: Projeto3D) => FERR.filter((f) => f.usa(d) && !d.ferr[f.k]).map((f) => f.nome.split(' (')[0].toLowerCase());

export function Materiais({ d, base, trava, setD, regras }: { /** Padrões de hoje da empresa. */ regras: Regras3D; d: Projeto3D; base: { mats: Mat3D[]; prods: Prod3D[] }; trava: boolean; setD: (d: Projeto3D) => void }) {
  const mat = (k: 'caixa' | 'frente' | 'fundo') => (v: string) => setD({ ...d, mats: { ...d.mats, [k]: v } });
  const R = d.regras ?? REGRAS0, rod = R.rod, mudaRod = (q: Partial<RodCfg>) => setD({ ...d, regras: { ...R, rod: { ...rod, ...q } } }), quadros = rodapes(d);
  return (
    <div className="p3-form">
      <label className="f">Caixa (por dentro)<SelMat mats={base.mats} de={15} ate={18} value={d.mats.caixa} vazio="Escolha…" disabled={trava} onChange={mat('caixa')} /></label>
      <label className="f">Frentes (portas e gavetas)<SelMat mats={base.mats} de={15} ate={25} value={d.mats.frente} vazio="Escolha…" disabled={trava} onChange={mat('frente')} /></label>
      <label className="f">Fundo (6 mm)<SelMat mats={base.mats} de={6} ate={6} value={d.mats.fundo ?? ''} vazio="Igual à caixa" disabled={trava} onChange={mat('fundo')} /></label>
      <div className="p3-linha">
        <label className="p3-ck"><input type="checkbox" disabled={trava} checked={!!d.tampo} onChange={(e) => { const { tampo: _, ...r } = d; setD(e.target.checked ? { ...r, tampo: '#d9d6d0' } : r); }} />Mostrar tampo</label>
        {d.tampo && <input type="color" value={d.tampo} disabled={trava} aria-label="Cor do tampo" onChange={(e) => setD({ ...d, tampo: e.target.value })} />}
        <span className="muted small">só no desenho e na imagem, não vira peça</span>
      </div>
      <b>Ferragens e rodapé</b>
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
