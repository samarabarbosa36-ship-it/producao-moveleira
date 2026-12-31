import { useEffect, useMemo, useState } from 'react';
import type { Prod3D } from '../../../api/src/design3d/engine';
import { adivinharPux, CORES_PUX, type CorPux, idPux, limparPuxador, LUGAR_PUX, type LugarPux, type ModeloPux, MODELOS_PUX, pousarPux, PUX_SISTEMA, puxDoId, type Puxador3D, SEM_PUX, TAMANHOS_PUX } from '../../../api/src/design3d/puxadores';
import { Ic } from '../design3d/icones';
import { Num } from '../design3d/Num';
import { ehPux, FigPux, FormPux, type OndeVale } from '../design3d/Puxadores';

type Frente = { l: number; a: number; abre: 'e' | 'd' | 'g'; chao: number };
const NOMES: Record<ModeloPux, string> = { barra: 'Barra', chato: 'Barra chata', alca: 'Alça', perfil: 'Perfil', botao: 'Bolinha', concha: 'Concha' };
const TIPOS = Object.keys(NOMES) as ModeloPux[];
const tamDe = (x: Puxador3D) => (x.modelo === 'perfil' ? (x.inteiro ? 0 : x.comp) : x.modelo === 'botao' ? x.comp : x.furos);

/** Frente com o puxador no lugar e no tamanho de verdade. */
function Previa({ x, f, pos, cor }: { x?: Puxador3D; f: Frente; pos?: LugarPux; cor: string }) {
  const q = x && pousarPux(x, f, pos), c = x ? CORES_PUX[x.cor].cor : '', e = x ? (x.modelo === 'botao' ? x.comp : x.modelo === 'concha' ? x.comp / 2 : x.modelo === 'perfil' ? 14 : x.esp) : 0, folga = Math.max(f.l, f.a) * 0.04;
  const y = q ? f.a - q.v : 0, fio = Math.max(f.l, f.a) / 160;
  return (
    <svg className="psk-previa" viewBox={`${-folga} ${-folga} ${f.l + 2 * folga} ${f.a + 2 * folga}`} role="img" aria-label={x ? `${x.nome} na frente` : 'Frente sem puxador'}>
      <rect width={f.l} height={f.a} rx={fio} fill={cor} stroke="currentColor" strokeOpacity={0.35} strokeWidth={fio} />
      {f.abre !== 'g' && <path d={f.abre === 'e' ? `M${f.l} 0L0 ${f.a / 2}L${f.l} ${f.a}` : `M0 0L${f.l} ${f.a / 2}L0 ${f.a}`} fill="none" stroke="currentColor" strokeOpacity={0.12} strokeWidth={fio} />}
      <g stroke="#000" strokeOpacity={0.55} strokeWidth={fio * 0.7}>{q && x && (x.modelo === 'botao' ? <circle cx={q.u} cy={y} r={e / 2} fill={c} /> : x.modelo === 'concha' ? <path d={`M${q.u - q.comp / 2} ${y + e / 2}a${q.comp / 2} ${e} 0 01${q.comp} 0z`} fill={c} />
        : x.modelo === 'perfil' ? <rect x={q.u - q.comp / 2} y={q.embaixo ? f.a - e : 0} width={q.comp} height={e} fill={c} />
          : <rect x={q.u - (q.deitado ? q.comp : e) / 2} y={y - (q.deitado ? e : q.comp) / 2} width={q.deitado ? q.comp : e} height={q.deitado ? e : q.comp} rx={x.modelo === 'barra' ? e / 2 : 0} fill={c} />)}</g>
    </svg>
  );
}

/** Puxador em três toques: tipo, tamanho e cor. Os da empresa, com foto e preço, aparecem junto. */
export function EscolherPux({ lib, prods, pode, trava, frente, corFrente, alvo, escolhido, onEscolher, pos, onPos, onLista }: {
  lib: Puxador3D[]; prods: Prod3D[]; pode: boolean; trava: boolean; /** Frente mostrada no desenho. */ frente: Frente; corFrente: string; alvo: { modulo?: string; peca?: string };
  escolhido: (o: OndeVale) => string | undefined; onEscolher: (id: string | undefined, o: OndeVale) => void; pos?: LugarPux; onPos: (v: LugarPux) => void; onLista: (l: { lista: Puxador3D[]; id?: string; prods?: Prod3D[] }) => void;
}) {
  const [quer, setQuer] = useState<OndeVale>('projeto'), [ed, setEd] = useState<Partial<Puxador3D> | null>(null), [tipo, setTipo] = useState<ModeloPux | null>(null), [acha, setAcha] = useState('');
  useEffect(() => { setQuer(alvo.peca ? 'peca' : alvo.modulo ? 'modulo' : 'projeto'); }, [alvo.modulo, alvo.peca]);
  const vale: OndeVale = (quer === 'peca' && !alvo.peca) || (quer === 'modulo' && !alvo.modulo) ? 'projeto' : quer, id = escolhido(vale);
  const herda = vale === 'peca' ? escolhido('modulo') ?? escolhido('projeto') : vale === 'modulo' ? escolhido('projeto') : undefined, usa = id ?? herda;
  const todos = useMemo(() => [...lib, ...PUX_SISTEMA], [lib]), x = usa && usa !== SEM_PUX ? puxDoId(usa) ?? todos.find((q) => q.id === usa) : undefined;
  useEffect(() => { setTipo(null); }, [usa]);
  const t = tipo ?? x?.modelo ?? null, cor: CorPux = x?.cor ?? 'preto', nosso = !!x && lib.some((q) => q.id === x.id);
  // Trocar uma coisa mantém as outras: a cor e o tamanho mais perto.
  const monta = (m: ModeloPux, c: CorPux, tam?: number) => { const l = TAMANHOS_PUX[m], ref = tam ?? (x && x.modelo === m ? tamDe(x) : m === 'perfil' ? 0 : MODELOS_PUX[m].furos || MODELOS_PUX[m].comp); return idPux(m, c, l.includes(ref) ? ref : l.reduce((a, b) => (Math.abs(b - ref) < Math.abs(a - ref) ? b : a))); };
  const pega = (v: string | undefined) => onEscolher(v, vale);
  const f = acha.trim().toLowerCase(), daEmpresa = lib.filter((q) => !q.fora && (!t || f || q.modelo === t) && q.nome.toLowerCase().includes(f));
  const ligados = new Set(lib.filter((q) => !q.fora).map((q) => q.prod)), noEstoque = prods.filter((p) => ehPux(p.name) && !ligados.has(p.id));
  const doTipo = noEstoque.filter((p) => (f ? `${p.name} ${p.code}`.toLowerCase().includes(f) : !t || (adivinharPux(p.name).modelo ?? t) === t));
  const q = pos ?? LUGAR_PUX, gaveta = frente.abre === 'g';
  const lugar = (on: boolean, n: 'pe' | 'deitado' | 'topo' | 'meio', txt: string, v: Partial<LugarPux>) => <button type="button" disabled={trava} aria-pressed={on} className={on ? 'on' : ''} onClick={() => onPos({ ...q, ...v })}><Ic n={n} />{txt}</button>;
  return <>
    {(alvo.modulo || alvo.peca) && <div className="tabs" aria-label="Onde vale o puxador">{([['projeto', 'Projeto todo'], ['modulo', alvo.modulo && `Só o ${alvo.modulo}`], ['peca', alvo.peca && 'Só esta frente']] as const).map(([k, n]) => n && <button key={k} type="button" className={vale === k ? 'on' : ''} onClick={() => setQuer(k)}>{n}</button>)}</div>}
    <div className="psk-pux">
      <Previa x={x} f={frente} pos={pos} cor={corFrente} />
      <div>
        <b>{x ? x.nome : usa === SEM_PUX ? 'Sem puxador' : 'Nenhum escolhido'}</b>
        <small className="muted">{x ? (nosso ? (x.prod ? 'Do Estoque, com preço' : 'Da empresa, sem preço') : 'Só no desenho, sem preço') : 'Escolha o tipo abaixo'}</small>
        {vale !== 'projeto' && (id ? <button type="button" disabled={trava} onClick={() => pega(undefined)}><Ic n="normal" />{vale === 'peca' ? 'Voltar ao do módulo' : 'Voltar ao do projeto'}</button> : <small className="muted">{vale === 'peca' ? 'Igual ao módulo' : 'Igual ao projeto'}</small>)}
      </div>
    </div>
    <h3>Tipo</h3>
    <div className="psk-tipos">
      {TIPOS.map((m) => <button key={m} type="button" disabled={trava} aria-pressed={t === m} className={t === m ? 'on' : ''} onClick={() => { setTipo(m); pega(monta(m, cor)); }}><FigPux x={{ ...PUX_SISTEMA.find((o) => o.modelo === m)!, cor }} /><span>{NOMES[m]}</span></button>)}
      <button type="button" disabled={trava} aria-pressed={usa === SEM_PUX} className={usa === SEM_PUX ? 'on' : ''} onClick={() => pega(SEM_PUX)}><i className="p3-cor psk-nao"><Ic n="nao" /></i><span>Sem puxador</span></button>
    </div>
    {x && <>
      <h3>{x.modelo === 'botao' ? 'Diâmetro' : x.modelo === 'perfil' ? 'Comprimento' : 'Entre os furos'}</h3>
      <div className="p3-chips">{TAMANHOS_PUX[x.modelo].map((n) => <button key={n} type="button" disabled={trava} className={tamDe(x) === n ? 'on' : ''} onClick={() => pega(monta(x.modelo, x.cor, n))}>{n ? `${n} mm` : 'De ponta a ponta'}</button>)}</div>
      <h3>Cor</h3>
      <div className="psk-tintas">{(Object.keys(CORES_PUX) as CorPux[]).map((c) => <button key={c} type="button" disabled={trava} aria-pressed={x.cor === c} className={x.cor === c ? 'on' : ''} onClick={() => pega(monta(x.modelo, c))}><i style={{ background: `linear-gradient(135deg, rgb(255 255 255 / .45), transparent 55%) ${CORES_PUX[c].cor}` }} /><span>{CORES_PUX[c].nome}</span></button>)}</div>
      <h3>Lugar</h3>
      {x.modelo === 'perfil' ? <p className="muted">O perfil fica na borda de cima da frente. No aéreo, na borda de baixo.</p> : <>
        {x.modelo !== 'botao' && x.modelo !== 'concha' && !gaveta && <div className="p3-chips">{lugar(q.portas === 'pe', 'pe', 'Em pé', { portas: 'pe' })}{lugar(q.portas === 'deitado', 'deitado', 'Deitado', { portas: 'deitado' })}</div>}
        {gaveta && <div className="p3-chips">{lugar(q.gavetas === 'topo', 'topo', 'Perto do topo', { gavetas: 'topo' })}{lugar(q.gavetas === 'meio', 'meio', 'No meio', { gavetas: 'meio' })}</div>}
        <div className="p3-duas"><label className="f">{gaveta ? 'Do topo da gaveta (mm)' : 'Do lado da porta (mm)'}<Num value={q.borda} min={10} max={300} disabled={trava} onChange={(borda) => onPos({ ...q, borda })} /></label>{!gaveta && <label className="f">Da ponta da porta (mm)<Num value={q.ponta} min={10} max={1500} disabled={trava} onChange={(ponta) => onPos({ ...q, ponta })} /></label>}</div>
        <small className="muted">O lugar vale para o projeto todo.</small>
      </>}
    </>}
    <h3>Da empresa{t && !f ? `: ${NOMES[t].toLowerCase()}` : ''}</h3>
    <label className="p3-acha"><Ic n="busca" /><input type="search" value={acha} placeholder="Buscar nos puxadores da empresa" aria-label="Buscar puxador" onChange={(e) => setAcha(e.target.value)} /></label>
    {daEmpresa.length > 0 && <div className="psk-chapas">{daEmpresa.map((o) => <div key={o.id}><button type="button" disabled={trava} aria-pressed={id === o.id} className={id === o.id ? 'on' : ''} title={o.nome} onClick={() => pega(o.id)}><FigPux x={o} /><span>{o.nome}</span><small className="muted">{o.prod ? 'com preço' : 'sem preço'}</small></button>{pode && <button type="button" className="psk-lapis" title={`Mudar ${o.nome}`} aria-label={`Mudar ${o.nome}`} onClick={() => setEd(o)}><Ic n="lapis" /></button>}</div>)}</div>}
    {doTipo.length > 0 && <div className="psk-lista">{doTipo.slice(0, 40).map((p) => { const g = limparPuxador({ ...(x && x.modelo === t ? x : {}), modelo: t ?? 'barra', ...adivinharPux(p.name) }); return <button key={p.id} type="button" disabled={!pode || trava} title={pode ? 'Ligar o desenho a este produto' : 'Só o administrador liga o desenho ao produto'} onClick={() => { const { id: _i, link: _l, foto: _f, ...b } = g; setEd({ ...b, nome: p.name, prod: p.id }); }}><FigPux x={{ ...g, foto: undefined }} /><span>{p.name}<small className="muted">No Estoque, ainda sem desenho</small></span><Ic n="mais" /></button>; })}</div>}
    {!daEmpresa.length && !doTipo.length && <p className="muted">{f ? 'Nenhum puxador da empresa com esse nome.' : 'Nenhum puxador da empresa deste tipo.'}</p>}
    {pode && <button type="button" onClick={() => setEd({ nome: acha.trim(), ...(acha.trim() ? adivinharPux(acha) : {}) })}><Ic n="mais" />Cadastrar puxador novo</button>}
    {ed && <FormPux x={ed} prods={prods} onClose={() => setEd(null)} onSave={(l) => { setEd(null); onLista(l); if (l.id && !ed.id) pega(l.id); }} />}
  </>;
}
