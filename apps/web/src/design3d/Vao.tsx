import { type Parede } from '../../../api/src/design3d/engine';
import { MODELO_VAO, type ModeloVao, type Vao3D } from '../../../api/src/design3d/vaos';
import { Ic } from './icones';
import { Num } from './Num';

/** Porta ou janela em miniatura. */
export function MiniVao({ v }: { v: Pick<Vao3D, 'tipo' | 'modelo' | 'l' | 'a'> }) {
  const q = Math.min(46 / v.a, 58 / v.l), w = v.l * q, h = v.a * q, x = 35 - w / 2, y = 52 - h;
  return (
    <svg viewBox="0 0 70 58" aria-hidden>
      <rect x={x} y={y} width={w} height={h} strokeDasharray={v.modelo === 'vao' ? '3 2' : undefined} />
      {v.modelo === 'correr' && <line x1={35} x2={35} y1={y} y2={y + h} />}
      {v.modelo === 'giro' && (v.tipo === 'porta' ? <line className="px" x1={x + w - 4} x2={x + w - 7} y1={y + h * 0.52} y2={y + h * 0.52} /> : <rect x={x + 3} y={y + 3} width={w - 6} height={h - 6} />)}
    </svg>
  );
}

/** Medidas da porta ou janela escolhida. */
export function VaoProps({ v, ws, alt, trava, bate, muda, onDup, onApagar }: { v: Vao3D; ws: Parede[]; alt: number; trava: boolean; /** Outra porta ou janela no mesmo lugar. */ bate: boolean; muda: (q: Partial<Vao3D>, k?: string) => void; onDup: () => void; onApagar: () => void }) {
  const w = ws.find((x) => x.i === v.parede), fim = w ? Math.round((w.comp - v.s - v.l) * 10) / 10 : 0, porta = v.tipo === 'porta';
  const ruim = !w ? 'Está sem parede. Escolha uma parede.' : v.s < 0 || fim < -0.5 ? 'Passa do fim da parede, por isso não aparece no desenho.' : v.y + v.a > alt - 20 ? 'Mais alta que a parede, por isso não aparece no desenho.' : bate ? 'Está em cima de outra porta ou janela.' : null;
  return (
    <fieldset className="p3-form" disabled={trava}>
      <div className="p3-mt"><Ic n="porta" /><b>{porta ? 'Porta' : 'Janela'}</b></div>
      {ruim && <div className="alert warn small">{ruim}</div>}
      <div className="p3-tres">
        <label className="f">Largura<Num value={v.l} min={200} max={10000} onChange={(l) => muda({ l }, 'l')} /></label>
        <label className="f">Altura<Num value={v.a} min={200} max={6000} onChange={(a) => muda({ a }, 'a')} /></label>
        <label className="f">{porta ? 'Do chão' : 'Peitoril'}<Num value={v.y} min={0} max={5000} onChange={(y) => muda({ y }, 'y')} /></label>
      </div>
      <div className="p3-duas">
        <label className="f">Como é<select value={v.modelo} onChange={(e) => muda({ modelo: e.target.value as ModeloVao })}>{(Object.keys(MODELO_VAO) as ModeloVao[]).map((k) => <option key={k} value={k}>{MODELO_VAO[k]}</option>)}</select></label>
        {v.modelo === 'giro' && porta && <label className="f">Dobradiça<select value={v.lado} onChange={(e) => muda({ lado: e.target.value as 'e' | 'd' })}><option value="e">Esquerda</option><option value="d">Direita</option></select></label>}
      </div>
      <label className="f">Parede<select value={w ? v.parede : ''} onChange={(e) => muda({ parede: Number(e.target.value) })}>{!w && <option value="" disabled>Escolha…</option>}{ws.map((x) => <option key={x.i} value={x.i}>Parede {x.i + 1}</option>)}</select></label>
      {w && <div className="p3-duas">
        <label className="f">Da ponta esquerda<Num value={v.s} min={0} max={w.comp} onChange={(s) => muda({ s }, 's')} /></label>
        <label className="f">Da ponta direita<Num value={fim} min={0} max={w.comp} onChange={(x) => muda({ s: Math.max(0, Math.round((w.comp - v.l - x) * 10) / 10) }, 's')} /></label>
      </div>}
      <div className="p3-linha">
        {w && <button type="button" onClick={() => muda({ s: Math.round(((w.comp - v.l) / 2) * 10) / 10 })}><Ic n="lados" />No meio da parede</button>}
        <button type="button" onClick={onDup}><Ic n="copiar" />Duplicar</button>
        <button type="button" className="danger" onClick={onApagar}><Ic n="lixo" />Apagar</button>
      </div>
      <p className="muted small">Para levar com o mouse, aperte M e clique nela. Não vai para o corte.</p>
    </fieldset>
  );
}
