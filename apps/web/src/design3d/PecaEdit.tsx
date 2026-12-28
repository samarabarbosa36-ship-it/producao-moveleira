import { useState } from 'react';
import { type Ajuste, conta, type Extra, LADO_NOME, ladosDe, type LadoM, type Mat3D, type Modulo3D, type Peca3D, RECUO_PRAT } from '../../../api/src/design3d/engine';
import { ajustar, nomeChave, PECAS } from './biblioteca';
import { Num } from './Num';
import type { Calc } from './pecas';
import { SelMat } from './SelMat';
import { Ic } from './icones';
import { SelPux } from './Puxadores';
import type { Puxador3D } from '../../../api/src/design3d/puxadores';

type Muda = (q: Partial<Modulo3D>, k?: string) => void;
type P = { m: Modulo3D; r: Calc[number]; mats: Mat3D[]; muda: Muda; trava: boolean; /** Puxadores da empresa. */ puxs?: Puxador3D[] };
const novoId = () => Math.random().toString(36).slice(2, 8);

/** Muda uma peça do módulo: chapa, fita, medida, lugar, ou tira. Os furos das vizinhas acompanham. */
export function PecaEdit({ m, r, mats, muda, trava, p, escolher, puxs = [] }: P & { p: Peca3D; escolher: (k: string | null) => void }) {
  if (p.k.startsWith('x.')) { const x = m.extras?.find((q) => `x.${q.id}` === p.k); return x ? <ExtraEdit key={x.id} {...{ m, r, mats, muda, trava, p, x, escolher }} /> : null; }
  if (p.grupo === 'moldura') return <p className="muted small">Acompanha a medida da frente. Para tirar, escolha frente lisa na aba Módulo.</p>;
  const a: Ajuste = m.aj?.[p.k] ?? {}, solta = p.conjunto != null || !!p.abre, lados = ladosDe(p);
  const set = (q: Partial<Ajuste>, k?: string) => muda(ajustar(m, p.k, q), k && p.k + k);
  const mais = (l: LadoM, v: number) => { const n = { ...a.mais, [l]: v || undefined }; set({ mais: Object.values(n).some(Boolean) ? n : undefined }); };
  const anda = (i: number, v: number) => { const n = [...(a.anda ?? [0, 0, 0])] as [number, number, number]; n[i] = v; set({ anda: n.some(Boolean) ? n : undefined }); };
  return (
    <fieldset className="p3-form p3-ed" disabled={trava}>
      <label className="f">Nome da peça<Texto value={p.nome} onChange={(nome) => set({ nome: nome || undefined })} /></label>
      <label className="f">Chapa<SelMat mats={mats} de={p.e} ate={p.e} value={a.mat && a.mat !== 'caixa' && a.mat !== 'frente' ? a.mat : ''} vazio="" disabled={trava} onChange={(mat) => set({ mat: mat || undefined })}
        fixas={p.grupo === 'fundo' ? [['', 'Igual ao fundo do projeto']] : [['', 'Normal do módulo'], ['caixa', 'Igual à caixa'], ['frente', 'Igual às frentes']]} atual={a.mat} /></label>
      {p.grupo === 'frente' && p.abre && !p.semMao && <SelPux nome="Puxador desta frente" lib={puxs} value={a.pux} vazio="Igual ao módulo" disabled={trava} onChange={(pux) => set({ pux })} />}
      <CorFita value={a.fitaMat} mats={mats} trava={trava} onChange={(fitaMat) => set({ fitaMat })} />
      <Fitas lados={lados} tem={(l) => p.fita[l.k]} onChange={(l, v) => set({ fita: { ...a.fita, [l]: v } })} />
      {!solta && <>
        <div><b className="p3-sub">Aumentar ou diminuir <small className="muted">mm em cada lado, use - para diminuir</small></b>
          <div className="p3-duas">{lados.map((l) => <label key={l.m} className="f">{LADO_NOME[l.m]}<Num value={a.mais?.[l.m] ?? 0} min={-3000} max={3000} disabled={trava} onChange={(v) => mais(l.m, v)} /></label>)}</div></div>
        <div><b className="p3-sub">Mudar de lugar <small className="muted">mm, use - para o outro lado</small></b>
          <div className="p3-tres">{['Para a direita', 'Para cima', 'Para a frente'].map((t, i) => <label key={t} className="f">{t}<Num value={a.anda?.[i] ?? 0} min={-6000} max={6000} disabled={trava} onChange={(v) => anda(i, v)} /></label>)}</div></div>
        {p.grupo !== 'fundo' && <label className="p3-ck"><input type="checkbox" checked={a.preso ?? !(p.k.startsWith('prat') && !m.pratFixa)} onChange={(e) => set({ preso: e.target.checked })} />Parafusada nas vizinhas (sai com os furos)</label>}
      </>}
      {p.k.startsWith('prat') && p.k !== 'pratVao' && <p className="muted small">O recuo de {m.recuoPrat ?? RECUO_PRAT} mm da frente muda na aba Módulo, em Montagem.</p>}
      <div className="p3-linha">
        {m.aj?.[p.k] && <button type="button" onClick={() => muda(ajustar(m, p.k, null))}><Ic n="normal" />Voltar ao normal</button>}
        <button type="button" className="danger" onClick={() => { muda(ajustar(m, p.k, { sem: true })); escolher(null); }}><Ic n="lixo" />Tirar esta peça</button>
      </div>
    </fieldset>
  );
}

const CAMPOS = { lado: ['h', 'd'], deitada: ['w', 'd'], frente: ['w', 'h'] } as const;
const NOME = { w: 'Largura', h: 'Altura', d: 'Profundidade', x: 'Da esquerda', y: 'De baixo', z: 'De trás' };
function ExtraEdit({ m, mats, muda, trava, p, x, escolher }: P & { p: Peca3D; x: Extra; escolher: (k: string | null) => void }) {
  const set = (q: Partial<Extra>, k?: string) => muda({ extras: m.extras!.map((o) => (o.id === x.id ? { ...o, ...q } : o)) }, k && x.id + k);
  const v = { L: m.l, A: m.a, P: m.p, E: p.e, R: m.rodape };
  const campo = (k: keyof typeof NOME) => <label key={k} className="f">{NOME[k]}<Conta value={x[k]} v={v} onChange={(t) => set({ [k]: t })} /></label>;
  return (
    <fieldset className="p3-form p3-ed" disabled={trava}>
      <label className="f">Nome da peça<Texto value={x.nome} onChange={(nome) => nome && set({ nome })} /></label>
      <div className="p3-duas">
        <label className="f">Posição<select value={x.ori} onChange={(e) => set({ ori: e.target.value as Extra['ori'] })}><option value="lado">Em pé, de lado</option><option value="deitada">Deitada</option><option value="frente">Em pé, de frente</option></select></label>
        <label className="f">Chapa<SelMat mats={mats} de={3} ate={40} value={['caixa', 'frente', 'fundo'].includes(x.mat) ? '' : x.mat} vazio="" disabled={trava} fixas={[['caixa', 'Igual à caixa'], ['frente', 'Igual às frentes'], ['fundo', 'Igual ao fundo']]} atual={x.mat} onChange={(mat) => set({ mat })} /></label>
      </div>
      <div><b className="p3-sub">Medida</b><div className="p3-duas">{CAMPOS[x.ori].map(campo)}</div></div>
      <div><b className="p3-sub">Lugar</b><div className="p3-tres">{(['x', 'y', 'z'] as const).map(campo)}</div></div>
      <p className="muted small">Pode ser número ou conta. L, A e P são a largura, a altura e a profundidade do módulo, R é a altura do chão até a caixa e E é a espessura da peça. Com conta, a peça acompanha quando o módulo muda de tamanho.</p>
      <CorFita value={x.fitaMat} mats={mats} trava={trava} onChange={(fitaMat) => set({ fitaMat })} />
      <Fitas lados={ladosDe(p)} tem={(l) => x.fita.includes(l.m)} onChange={(l, on) => set({ fita: on ? [...x.fita, l] : x.fita.filter((q) => q !== l) })} />
      <label className="p3-ck"><input type="checkbox" checked={x.preso} onChange={(e) => set({ preso: e.target.checked })} />Parafusada nas vizinhas (sai com os furos)</label>
      <label className="p3-ck"><input type="checkbox" checked={!!x.veio} onChange={(e) => set({ veio: e.target.checked || undefined })} />Virar o veio da madeira</label>
      <div className="p3-linha">
        <button type="button" onClick={() => { const id = novoId(); muda({ extras: [...m.extras!, { ...x, id }] }); escolher(`x.${id}`); }}><Ic n="copiar" />Copiar peça</button>
        <button type="button" className="danger" onClick={() => { const l = m.extras!.filter((o) => o.id !== x.id); muda({ extras: l.length ? l : undefined }); escolher(null); }}><Ic n="lixo" />Tirar esta peça</button>
      </div>
    </fieldset>
  );
}

function CorFita({ value, mats, trava, onChange }: { value?: string; mats: Mat3D[]; trava: boolean; onChange: (v: string | undefined) => void }) {
  return <label className="f">Cor da fita<SelMat mats={mats} de={15} ate={25} value={value && !['caixa', 'frente'].includes(value) ? value : ''} atual={value} vazio="" disabled={trava} fixas={[['', 'Normal do projeto'], ['caixa', 'Igual à caixa'], ['frente', 'Igual às frentes']]} onChange={(v) => onChange(v || undefined)} /></label>;
}
function Fitas({ lados, tem, onChange }: { lados: ReturnType<typeof ladosDe>; tem: (l: ReturnType<typeof ladosDe>[number]) => boolean; onChange: (l: LadoM, v: boolean) => void }) {
  return <div><b className="p3-sub">Fita nos lados</b><div className="p3-fitas">{lados.map((l) => <button key={l.m} type="button" className={tem(l) ? 'on' : ''} aria-pressed={tem(l)} onClick={() => onChange(l.m, !tem(l))}>{LADO_NOME[l.m]}</button>)}</div></div>;
}
function Texto({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [t, setT] = useState<string | null>(null);
  const ok = () => { if (t != null && t.trim() !== value) onChange(t.trim()); setT(null); };
  return <input value={t ?? value} maxLength={60} onChange={(e) => setT(e.target.value)} onBlur={ok} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } }} />;
}
/** Campo que aceita conta (L/2-E) e mostra o resultado embaixo. Conta errada não é gravada. */
function Conta({ value, v, onChange }: { value: string; v: { L: number; A: number; P: number; E: number }; onChange: (t: string) => void }) {
  const [t, setT] = useState<string | null>(null);
  const agora = t ?? value, n = conta(agora, v), num = /^-?[\d.,]+$/.test(agora.trim());
  const ok = () => { if (t != null && n != null && t !== value) onChange(t.trim()); if (n != null) setT(null); };
  return <><input value={agora} maxLength={60} className={n == null ? 'p3-ruim' : ''} onChange={(e) => setT(e.target.value.toUpperCase())} onBlur={ok} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } }} />
    <small className={n == null ? 'p3-ruim-t' : ''}>{n == null ? 'conta errada' : num ? '' : `= ${(Math.round(n * 10) / 10).toLocaleString('pt-BR')} mm`}</small></>;
}

/** Acrescentar peça e trazer de volta as que foram tiradas. */
export function MaisPecas({ m, muda, trava, escolher }: Pick<P, 'm' | 'muda' | 'trava'> & { escolher: (k: string) => void }) {
  const tiradas = Object.entries(m.aj ?? {}).filter(([, a]) => a.sem).map(([k]) => k);
  if (m.tipo === 'rodape' || trava) return null;
  return (
    <div className="p3-mais">
      <select value="" aria-label="Colocar mais uma peça neste módulo" onChange={(e) => { const x = PECAS[Number(e.target.value)].x, id = novoId(); muda({ extras: [...(m.extras ?? []), { ...structuredClone(x), id }] }); escolher(`x.${id}`); }}>
        <option value="" disabled>+ Colocar peça…</option>{PECAS.map((x, i) => <option key={x.t} value={i}>{x.t}</option>)}
      </select>
      {tiradas.map((k) => <button key={k} type="button" className="small" title="Trazer a peça de volta" onClick={() => muda(ajustar(m, k, { sem: undefined }))}><Ic n="normal" />{nomeChave(k)}</button>)}
    </div>
  );
}
