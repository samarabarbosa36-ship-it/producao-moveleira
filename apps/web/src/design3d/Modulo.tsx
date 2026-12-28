import { corrDe, ehBalcao, encaixa, folgaGav, type Mat3D, type Modulo3D, paredes, type Projeto3D, quadroDe, RECUO_PRAT, REGRAS0, SOLTO, vaoLivre } from '../../../api/src/design3d/engine';
import { virar } from './mover';
import { Num } from './Num';
import { SelMat } from './SelMat';
import { Ic } from './icones';

type NumK = 'l' | 'a' | 'p' | 's' | 'x' | 'y' | 'r' | 'rodape' | 'travLarg' | 'gavetas' | 'prateleiras' | 'portas' | 'divs' | 'folgaTopo' | 'folgaBaixo' | 'vaoTopo' | 'recuoPrat' | 'dobPonta' | 'folgaGaveta';
/** Medidas, lugar e montagem do módulo escolhido. */
export function Props({ m, d, mats, trava, avisos, muda, aberto, onAbrir, onDup, onApagar, onIgualar, onGuardar, onPecas, onPedra, so }: {
  /** Só o módulo, fora de um projeto (tela de padrões). */ so?: boolean;
  m: Modulo3D; d: Projeto3D; mats: Mat3D[]; trava: boolean; avisos: { nivel: string; txt: string }[]; muda: (q: Partial<Modulo3D>, k?: string) => void; aberto: boolean;
  onAbrir: () => void; /** Bancada em cima deste e dos encostados. */ onPedra?: () => void; onDup?: () => void; onApagar?: () => void; onIgualar?: () => void; /** Só para quem pode mudar a biblioteca. */ onGuardar?: () => void; onPecas: () => void;
}) {
  const ws = paredes(d.sala), w = ws.find((x) => x.i === m.parede), v = vaoLivre(m, d), solto = m.parede === SOLTO;
  const R = d.regras ?? REGRAS0, balcao = ehBalcao(m), caixa = balcao || m.tipo === 'aereo', portas = m.tipo === 'portas' || m.tipo === 'aereo';
  const num = (t: string, k: NumK, max = 6000, padrao = 0, min = 0) => <label className="f">{t}<Num value={m[k] ?? padrao} min={min} max={max} disabled={trava} onChange={(x) => muda({ [k]: ['gavetas', 'prateleiras', 'portas', 'divs'].includes(k) ? Math.round(x) : x })} /></label>;
  const lugarNovo = (i: number) => {
    if (i !== SOLTO) { muda({ parede: i, s: encaixa(m, i, 0, d) ?? 0, x: undefined, y: undefined, r: undefined }); return; }
    // Sai da parede e fica 1 metro para a frente, virado para o mesmo lado.
    const q = quadroDe(m, d.sala), o = q?.o ?? { x: 500, y: 500 }, f = q?.dentro ?? { x: 0, y: 1 }, r = q ? (Math.round((Math.atan2(q.dir.y, q.dir.x) * 180) / Math.PI * 10) / 10 + 360) % 360 : 0;
    muda({ parede: SOLTO, s: 0, x: Math.round(o.x + f.x * 1000), y: Math.round(o.y + f.y * 1000), r });
  };
  return (
    <fieldset className="p3-form" disabled={trava}>
      <div className="p3-mt"><b>M{m.n}</b><input value={m.nome} maxLength={60} onChange={(e) => muda({ nome: e.target.value }, 'nome')} aria-label="Nome do módulo" /></div>
      {avisos.map((a, i) => <div key={i} className={`alert small ${a.nivel === 'erro' ? 'err' : 'warn'}`}>{a.txt}</div>)}
      <div className="p3-tres">{num(m.tipo === 'rodape' ? 'Comprimento' : 'Largura', 'l')}{num('Altura', 'a')}{num(m.tipo === 'rodape' ? 'Largura' : 'Fundo', 'p')}</div>
      {caixa && !so && <div className="p3-linha">
        {v && Math.abs(v.l - m.l) > 0.5 && v.l >= 200 && v.l <= (m.tipo === 'aereo' ? 2700 : 1200) && <button type="button" onClick={() => muda({ s: v.s, l: v.l })} title="Largura igual ao espaço livre entre os vizinhos"><Ic n="lados" />Encher o vão ({v.l.toLocaleString('pt-BR')})</button>}
        {d.mods.some((o) => o.id !== m.id && (o.tipo === 'aereo') === (m.tipo === 'aereo') && (ehBalcao(o) || o.tipo === 'aereo')) && <button type="button" onClick={onIgualar} title="Copia as medidas e a montagem deste (sem a largura, as portas e as gavetas) para os outros do mesmo tipo">Igualar os outros a este</button>}
      </div>}
      {m.tipo === 'rodape' && <p className="muted small">Quadro de madeira maciça de {R.rod.esp} mm: frente, fundo, laterais e uma divisória a cada {R.rod.apoio} mm. As medidas estão na aba Materiais.</p>}
      {portas && <div className="p3-tres">
        {num('Portas', 'portas', 8)}{num('Prateleiras', 'prateleiras', 10)}{num('Divisórias', 'divs', 8)}
        {m.portas % 2 === 1 && <label className="f">Dobradiça<select value={m.lado} onChange={(e) => muda({ lado: e.target.value as 'e' | 'd' })}><option value="e">Esquerda</option><option value="d">Direita</option></select></label>}
      </div>}
      {m.tipo === 'gavetas' && <div className="p3-duas">
        {num('Gavetas', 'gavetas', 6)}
        <label className="f">Corrediça<select value={corrDe(m, R)?.id ?? ''} onChange={(e) => muda({ corr: e.target.value === 'tele' ? undefined : e.target.value, folgaGaveta: undefined })}>{!corrDe(m, R) && <option value="" disabled>Escolha…</option>}{R.corrs.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
      </div>}
      {!so && <div className="p3-duas">
        <label className="f">Lugar<select value={solto ? SOLTO : w ? m.parede : ''} onChange={(e) => lugarNovo(Number(e.target.value))}>{!w && !solto && <option value="" disabled>Sem parede</option>}{ws.map((x) => <option key={x.i} value={x.i}>Parede {x.i + 1}</option>)}<option value={SOLTO}>Solto (ilha)</option></select></label>
        {solto ? <label className="f">Virar<button type="button" onClick={() => muda(virar(m, (m.r ?? 0) + 90))}><Ic n="girar" />90°</button></label> : num('Distância do começo', 's', 30000)}
      </div>}
      {solto && !so && <div className="p3-tres">{num('Da esquerda', 'x', 1e5, 0, -1e5)}{num('Do fundo', 'y', 1e5, 0, -1e5)}<label className="f">Giro (graus)<Num value={m.r ?? 0} max={360} disabled={trava} onChange={(x) => muda(virar(m, x))} /></label></div>}
      {m.tipo !== 'rodape' && num(balcao ? 'Altura do rodapé' : 'Altura do chão até embaixo', 'rodape', balcao ? 400 : 4000)}
      {caixa && <details>
        <summary>Montagem</summary>
        <div className="p3-duas">
          <label className="f">Frentes<select value={m.provencal ? 'p' : 'l'} onChange={(e) => muda({ provencal: e.target.value === 'p' || undefined })}><option value="l">Lisas</option><option value="p">Provençais (moldura {R.moldura})</option></select></label>
          <label className="f">Fundo<select value={m.fundo} onChange={(e) => muda({ fundo: e.target.value as Modulo3D['fundo'] })}><option value="sem">Sem fundo</option><option value="encaixado">Encaixado no rasgo</option><option value="sobreposto">Por trás (sobreposto)</option></select></label>
          {num('Folga em cima da frente', 'folgaTopo', 60)}
          {num('Folga embaixo da frente', 'folgaBaixo', 60, R.folga, -60)}
          {portas && num('Dobradiça até a ponta', 'dobPonta', 300, R.dob.ponta, 50)}
          {portas && num('Recuo da prateleira', 'recuoPrat', 600, RECUO_PRAT)}
          {m.tipo === 'gavetas' && <label className="f">Lateral mais baixa que a frente<Num value={folgaGav(m, R)} min={54} max={400} disabled={trava} onChange={(x) => muda({ folgaGaveta: x })} /></label>}
          {num('Vão aberto em cima', 'vaoTopo', 2000)}
          {balcao && <label className="f">Travessa da frente<select value={m.travFrente} onChange={(e) => muda({ travFrente: e.target.value as 'pe' | 'deitada' })}><option value="pe">Em pé</option><option value="deitada">Deitada</option></select></label>}
          {balcao && num('Largura da travessa', 'travLarg', 500)}
        </div>
        {m.tipo === 'gavetas' && m.travFrente === 'pe' && <p className="muted small">A gaveta de cima fica mais baixa para passar por baixo da travessa.</p>}
        {balcao && <label className="p3-ck"><input type="checkbox" checked={m.travTras} onChange={(e) => muda({ travTras: e.target.checked })} />Travessa atrás</label>}
        {portas && <label className="p3-ck"><input type="checkbox" checked={!!m.pratFixa} onChange={(e) => muda({ pratFixa: e.target.checked || undefined })} />Prateleira parafusada</label>}
        {(balcao || m.rodape <= 400) && <label className="p3-ck"><input type="checkbox" checked={!m.semQuadro} onChange={(e) => muda({ semQuadro: e.target.checked ? undefined : true })} />Rodapé de madeira embaixo</label>}
        <label className="f">Caixa deste módulo<SelMat mats={mats} de={15} ate={18} value={m.matCaixa ?? ''} vazio="Igual ao projeto" disabled={trava} onChange={(x) => muda({ matCaixa: x || undefined })} /></label>
        <label className="f">Frente deste módulo<SelMat mats={mats} de={15} ate={25} value={m.matFrente ?? ''} vazio="Igual ao projeto" disabled={trava} onChange={(x) => muda({ matFrente: x || undefined })} /></label>
      </details>}
      <div className="p3-linha">
        {m.tipo !== 'rodape' && <button type="button" onClick={onPecas}><Ic n="lapis" />Mudar as peças</button>}
        {onGuardar && <button type="button" onClick={onGuardar} title="Guarda este módulo, do jeito que está, para usar em outros projetos"><Ic n="estrela" />Salvar na biblioteca</button>}
      </div>
      <div className="p3-linha">
        {caixa && <button type="button" onClick={onAbrir}><Ic n="porta" />{aberto ? 'Fechar' : 'Abrir'}</button>}
        {onPedra && <button type="button" onClick={onPedra} title="Bancada de 20 mm em cima deste e dos balcões encostados"><Ic n="pedra" />Pôr pedra em cima</button>}
        {onDup && <button type="button" onClick={onDup} title="Ctrl+D"><Ic n="copiar" />Duplicar</button>}
        {onApagar && <button type="button" className="danger" onClick={onApagar} title="Tecla Delete"><Ic n="lixo" />Tirar</button>}
      </div>
    </fieldset>
  );
}

/** Frente do módulo em miniatura. */
export function Mini({ m }: { m: Modulo3D }) {
  const k = Math.min(60 / 1000, 62 / m.l, 46 / m.a), w = m.l * k, h = Math.max(3, m.a * k), x = (70 - w) / 2, y = 6, vt = (m.vaoTopo ?? 0) * k, hf = h - vt;
  const portas = m.tipo === 'portas' || m.tipo === 'aereo' ? m.portas : 0, pw = w / Math.max(1, portas);
  return (
    <svg viewBox="0 0 70 58" aria-hidden>
      {ehBalcao(m) && <rect x={x + 1} y={y + h} width={w - 2} height={5} className="ro" />}
      <rect x={x} y={y} width={w} height={h} rx={0.6} />
      {vt > 0 && <line x1={x} x2={x + w} y1={y + vt} y2={y + vt} />}
      {m.tipo === 'gavetas' && Array.from({ length: m.gavetas }, (_, i) => { const t = y + vt + (hf * i) / m.gavetas; return <g key={i}><line x1={x} x2={x + w} y1={t} y2={t} /><line x1={35 - w / 8} x2={35 + w / 8} y1={t + 3} y2={t + 3} className="px" /></g>; })}
      {Array.from({ length: portas }, (_, i) => { const e = portas > 1 && (portas % 2 === 0 || i < portas - 1) ? i % 2 === 0 : m.lado === 'e', a = x + pw * i, q = e ? a + pw - 3 : a + 3, c = m.tipo === 'aereo' && h < 45 ? y + h - 13 : y + 4; return <g key={i}>{i > 0 && <line x1={a} x2={a} y1={y} y2={y + h} />}<line x1={q} x2={q} y1={c} y2={c + 9} className="px" /></g>; })}
      {!portas && (m.tipo === 'portas' || m.tipo === 'aereo') && Array.from({ length: m.prateleiras }, (_, i) => { const t = y + (h * (i + 1)) / (m.prateleiras + 1); return <line key={i} x1={x} x2={x + w} y1={t} y2={t} />; })}
    </svg>
  );
}
