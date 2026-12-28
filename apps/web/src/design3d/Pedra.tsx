import { type Acab3D, andar, type Bloco3D, girar90, medir, metros2, retangulo } from '../../../api/src/design3d/formas';
import { listar } from './Acabamentos';
import { acab, TIPOS } from './texturas';
import { Ic } from './icones';
import { Num } from './Num';

/** Lista de acabamentos para um campo; o que saiu da biblioteca continua aparecendo se estiver em uso. */
export function SelAcab({ empresa, value, onChange, vazio, tipos = ['pedra', 'piso', 'tinta'], disabled }: { empresa: Acab3D[]; value?: string; onChange: (v: string | undefined) => void; vazio: string; tipos?: Acab3D['tipo'][]; disabled?: boolean }) {
  const l = listar(empresa), fora = value && !l.some((x) => x.id === value && tipos.includes(x.tipo)) ? acab(value) : null;
  return <select value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || undefined)}>
    <option value="">{vazio}</option>{fora && <option value={fora.id}>{fora.nome}</option>}
    {TIPOS.filter(([k]) => tipos.includes(k)).map(([k, t]) => <optgroup key={k} label={t}>{l.filter((x) => x.tipo === k).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</optgroup>)}
  </select>;
}

/** Medidas da pedra (ou outra forma desenhada) escolhida. */
export function Pedra({ b, empresa, trava, muda, onDup, onApagar, erro }: { b: Bloco3D; empresa: Acab3D[]; trava: boolean; muda: (b: Bloco3D, k?: string) => void; onDup: () => void; onApagar: () => void; erro: (t: string) => void }) {
  const r = retangulo(b), x0 = Math.min(...b.pts.map((p) => p.x)), y0 = Math.min(...b.pts.map((p) => p.y));
  const ok = (n: Bloco3D | null) => (n ? muda(n) : erro('Essa medida não dá: passa do recorte ou some com a pedra.'));
  return (
    <fieldset className="p3-form" disabled={trava}>
      <div className="p3-mt"><Ic n="pedra" /><input value={b.nome} maxLength={60} aria-label="Nome da pedra" onChange={(e) => muda({ ...b, nome: e.target.value }, 'nome')} /></div>
      <label className="f">Acabamento<SelAcab empresa={empresa} value={b.cor} vazio="Sem acabamento" onChange={(cor) => muda({ ...b, cor })} /></label>
      <div className="p3-tres">
        {r && <><label className="f">Comprimento<Num value={r.l} min={1} max={20000} onChange={(v) => ok(medir(b, 'l', v))} /></label><label className="f">Largura<Num value={r.p} min={1} max={20000} onChange={(v) => ok(medir(b, 'p', v))} /></label></>}
        <label className="f">Espessura<Num value={b.alt} min={1} max={10000} onChange={(v) => muda({ ...b, alt: v })} /></label>
      </div>
      <div className="p3-tres">
        <label className="f">Do chão<Num value={b.y} min={0} max={9000} onChange={(y) => muda({ ...b, y })} /></label>
        <label className="f">Da esquerda<Num value={x0} min={-1e5} onChange={(x) => muda(andar(b, { x: x - x0, y: 0, z: 0 }))} /></label>
        <label className="f">Do fundo<Num value={y0} min={-1e5} onChange={(y) => muda(andar(b, { x: 0, y: 0, z: y - y0 }))} /></label>
      </div>
      <p className="p3-area"><b>{metros2(b).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m²</b>{b.furos?.length ? <span className="muted">já sem {b.furos.length > 1 ? `os ${b.furos.length} recortes` : 'o recorte'}</span> : null}</p>
      <div className="p3-linha">
        <button type="button" onClick={() => muda(girar90(b))}><Ic n="girar" />Virar 90°</button>
        <button type="button" onClick={onDup}><Ic n="copiar" />Duplicar</button>
        {b.furos?.length ? <button type="button" onClick={() => { const { furos: _, ...n } = b; muda(n); }}><Ic n="quadro" />Tirar recortes</button> : null}
        <button type="button" className="danger" onClick={onApagar}><Ic n="lixo" />Apagar</button>
      </div>
      <p className="muted small">Aparece só no desenho e na imagem. Não vai para o corte.</p>
    </fieldset>
  );
}
