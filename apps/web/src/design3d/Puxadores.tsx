import { useEffect, useMemo, useRef, useState } from 'react';
import type { Prod3D } from '../../../api/src/design3d/engine';
import type { Acab3D } from '../../../api/src/design3d/formas';
import { adivinharPux, CORES_PUX, type CorPux, limparPuxador, LUGAR_PUX, type LugarPux, type ModeloPux, MODELOS_PUX, PUX_SISTEMA, type Puxador3D, SEM_PUX } from '../../../api/src/design3d/puxadores';
import { api } from '../api';
import { ErrorBox, Modal } from '../ui';
import { Cor } from './Acabamentos';
import { Ic } from './icones';
import { Num } from './Num';
import { encolher } from './texturas';

export const todosPux = (lib: Puxador3D[]) => [...lib, ...PUX_SISTEMA];
/** Puxador mesmo, e não o parafuso, a ponteira ou a porta que leva um. */
export const ehPux = (n: string) => /puxador/i.test(n) && !/parafus|ponteir|tampa|^\s*(porta|gaveta|frente|correr|lateral)\b/i.test(n);
const simples = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const medidaDe = (x: Puxador3D) => (x.inteiro ? 'ponta a ponta' : `${x.comp} mm`);

/** Desenho do puxador, ou a foto dele. */
export function FigPux({ x }: { x: Puxador3D }) {
  if (x.foto) return <Cor x={{ id: x.id, foto: x.foto, cor: '#ffffff', desenho: 'liso' } as Acab3D} />;
  const c = CORES_PUX[x.cor].cor, luz = 'rgba(255,255,255,.35)', t = Math.max(18, Math.min(50, x.comp / 5)), a = 32 - t / 2;
  return (
    <i className="p3-cor p3-pux-f"><svg viewBox="0 0 64 64" aria-hidden>
      {x.modelo === 'barra' && <><rect x={a + t * 0.16} y={32} width={4} height={9} fill={c} /><rect x={a + t * 0.84 - 4} y={32} width={4} height={9} fill={c} /><rect x={a} y={27} width={t} height={7} rx={3.5} fill={c} /><rect x={a + 2} y={28.4} width={t - 4} height={1.6} rx={0.8} fill={luz} /></>}
      {x.modelo === 'chato' && <><rect x={a + t * 0.12} y={32} width={5} height={9} fill={c} /><rect x={a + t * 0.88 - 5} y={32} width={5} height={9} fill={c} /><rect x={a} y={27} width={t} height={7} fill={c} /><rect x={a} y={27} width={t} height={1.6} fill={luz} /></>}
      {x.modelo === 'alca' && <path d={`M${a + 3} 42V32q0-6 6-6h${t - 18}q6 0 6 6v10`} fill="none" stroke={c} strokeWidth={5.5} />}
      {x.modelo === 'perfil' && <><rect x={7} y={26} width={50} height={9} fill={c} /><rect x={7} y={26} width={50} height={2.4} fill={luz} /></>}
      {x.modelo === 'botao' && <><circle cx={32} cy={32} r={11} fill={c} /><circle cx={28.5} cy={28.5} r={4} fill={luz} /></>}
      {x.modelo === 'concha' && <><path d="M14 40a18 18 0 0136 0z" fill={c} /><path d="M19 36a13 13 0 0114-9" fill="none" stroke={luz} strokeWidth={2} /></>}
    </svg></i>
  );
}

/** Lista curta de puxadores, para o painel do módulo, da peça e dos padrões. */
export function SelPux({ lib, value, vazio, nome = 'Puxador', disabled, onChange }: { lib: Puxador3D[]; value?: string; vazio: string; nome?: string; disabled?: boolean; onChange: (v: string | undefined) => void }) {
  const l = lib.filter((x) => !x.fora || x.id === value);
  return <label className="f">{nome}<select value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || undefined)}>
    <option value="">{vazio}</option><option value={SEM_PUX}>Sem puxador</option>
    {l.length > 0 && <optgroup label="Da empresa">{l.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</optgroup>}
    <optgroup label="Modelos do sistema">{PUX_SISTEMA.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</optgroup>
  </select></label>;
}
/** Onde o puxador fica na porta e na gaveta. */
export function OndePux({ v = LUGAR_PUX, trava, onChange }: { v?: LugarPux; trava?: boolean; onChange: (v: LugarPux) => void }) {
  const n = (k: 'borda' | 'ponta', t: string, max: number) => <label className="f">{t}<Num value={v[k]} min={10} max={max} disabled={trava} onChange={(x) => onChange({ ...v, [k]: x })} /></label>;
  return <>
    <div className="p3-duas">
      <label className="f">Nas portas<select value={v.portas} disabled={trava} onChange={(e) => onChange({ ...v, portas: e.target.value as LugarPux['portas'] })}><option value="pe">Em pé</option><option value="deitado">Deitado</option></select></label>
      <label className="f">Nas gavetas<select value={v.gavetas} disabled={trava} onChange={(e) => onChange({ ...v, gavetas: e.target.value as LugarPux['gavetas'] })}><option value="topo">Perto do topo</option><option value="meio">No meio</option></select></label>
    </div>
    <div className="p3-duas">{n('borda', 'Distância do lado (mm)', 300)}{n('ponta', 'Distância da ponta (mm)', 1500)}</div>
  </>;
}

export type OndeVale = 'projeto' | 'modulo' | 'peca';
type Listas = { lista: Puxador3D[]; id?: string; prods?: Prod3D[] };
export function Puxadores({ lib, prods, pode, trava, onLista, alvo, escolhido, onEscolher, pos, onPos }: {
  lib: Puxador3D[]; prods: Prod3D[]; /** Pode mudar a biblioteca. */ pode: boolean; trava?: boolean; onLista: (l: Listas) => void;
  /** Módulo e frente escolhidos no desenho. */ alvo?: { modulo?: string; peca?: string }; escolhido?: (o: OndeVale) => string | undefined; onEscolher?: (id: string | undefined, o: OndeVale) => void;
  pos?: LugarPux; onPos?: (v: LugarPux) => void;
}) {
  const [acha, setAcha] = useState(''), [ed, setEd] = useState<Partial<Puxador3D> | null>(null), [quer, setQuer] = useState<OndeVale>('projeto');
  // Escolheu uma porta ou um módulo no desenho: é para ele que a escolha vale, até a pessoa mudar.
  useEffect(() => { setQuer(alvo?.peca ? 'peca' : alvo?.modulo ? 'modulo' : 'projeto'); }, [alvo?.modulo, alvo?.peca]);
  const vale: OndeVale = (quer === 'peca' && !alvo?.peca) || (quer === 'modulo' && !alvo?.modulo) ? 'projeto' : quer, on = escolhido?.(vale);
  const f = simples(acha.trim()), bate = (n: string) => f.split(/\s+/).every((p) => simples(n).includes(p));
  const nossos = useMemo(() => lib.filter((x) => !x.fora), [lib]), ligados = new Set(nossos.map((x) => x.prod));
  const sem = pode ? prods.filter((p) => ehPux(p.name) && !ligados.has(p.id) && bate(`${p.name} ${p.code}`)) : [];
  const cartao = (x: Puxador3D, sis = false) => (
    <div key={x.id}>
      <button type="button" className={on === x.id ? 'on' : ''} aria-pressed={onEscolher ? on === x.id : undefined} disabled={trava || (!onEscolher && (sis || !pode))} title={`${x.nome}, ${medidaDe(x)}${x.prod || sis ? '' : '. Sem preço no Estoque'}`} onClick={() => (onEscolher ? onEscolher(x.id, vale) : setEd(x))}><FigPux x={x} /><span>{x.nome}</span><small className="muted">{medidaDe(x)}</small></button>
      {pode && !sis && <button type="button" className="p3-x" title={`Mudar ${x.nome}`} aria-label={`Mudar ${x.nome}`} onClick={() => setEd(x)}><Ic n="lapis" /></button>}
      {!sis && !x.prod && <i className="p3-semp">sem preço</i>}
    </div>
  );
  const a = nossos.filter((x) => bate(`${x.nome} ${CORES_PUX[x.cor].nome} ${x.comp}`)), b = PUX_SISTEMA.filter((x) => bate(x.nome));
  return (
    <div className="p3-acabs">
      <label className="p3-acha"><Ic n="busca" /><input type="search" value={acha} placeholder="Buscar puxador" aria-label="Buscar puxador" onChange={(e) => setAcha(e.target.value)} /></label>
      {pode && <button type="button" onClick={() => setEd(acha.trim() ? { nome: acha.trim(), ...adivinharPux(acha) } : {})}><Ic n="busca" />Buscar na internet</button>}
      {onEscolher && (alvo?.modulo || alvo?.peca) && <div className="tabs" aria-label="Onde vale a escolha">{([['projeto', 'Projeto todo'], ['modulo', alvo.modulo], ['peca', alvo.peca && 'Esta frente']] as const).map(([k, t]) => t && <button key={k} type="button" className={vale === k ? 'on' : ''} onClick={() => setQuer(k)}>{t}</button>)}</div>}
      {onEscolher && <div className="p3-chips">
        {vale !== 'projeto' && <button type="button" disabled={trava} className={!on ? 'on' : ''} onClick={() => onEscolher(undefined, vale)}>{vale === 'peca' ? 'Igual ao módulo' : 'Igual ao projeto'}</button>}
        <button type="button" disabled={trava} className={on === SEM_PUX ? 'on' : ''} onClick={() => onEscolher(SEM_PUX, vale)}>Sem puxador</button>
      </div>}
      {a.length > 0 && <><b className="p3-t">Da empresa</b><div className="p3-cores p3-puxs">{a.map((x) => cartao(x))}</div></>}
      {b.length > 0 && <><b className="p3-t">Modelos do sistema</b><div className="p3-cores p3-puxs">{b.map((x) => cartao(x, true))}</div></>}
      {sem.length > 0 && <details open={!!f || !a.length}><summary>No Estoque, falta o desenho ({sem.length})</summary><div className="p3-mods">{sem.slice(0, 60).map((p) => <button key={p.id} type="button" onClick={() => setEd({ nome: p.name, prod: p.id, ...adivinharPux(p.name) })} title="Escolher o modelo e a foto dele"><Ic n="mais" /><span>{p.name}</span><small>{p.code}</small></button>)}</div></details>}
      {!a.length && !b.length && !sem.length && <p className="muted small">Nenhum puxador com esse nome.{pode ? ' Use Buscar na internet para trazer um novo.' : ''}</p>}
      {onPos && <><b className="p3-t">Lugar do puxador</b><OndePux v={pos} trava={trava} onChange={onPos} /></>}
      {ed && <FormPux x={ed} prods={prods} onClose={() => setEd(null)} onSave={(l) => { setEd(null); onLista(l); if (l.id && !ed.id) onEscolher?.(l.id, vale); }} />}
    </div>
  );
}

const procurar = (q: string) => [
  ['Google Imagens', `https://www.google.com/search?udm=2&q=${encodeURIComponent(q)}`],
  ['Google Shopping', `https://www.google.com/search?udm=28&q=${encodeURIComponent(q)}`],
  ['Mercado Livre', `https://lista.mercadolivre.com.br/${encodeURIComponent(q.replace(/\s+/g, '-'))}`],
] as const;
type Preco = 'novo' | 'estoque' | 'nenhum';
export function FormPux({ x, prods, onClose, onSave }: { x: Partial<Puxador3D>; prods: Prod3D[]; onClose: () => void; onSave: (l: Listas) => void }) {
  const [v, setV] = useState<Puxador3D>(() => ({ ...limparPuxador(x), nome: x.nome ?? '', foto: x.foto }));
  const [q, setQ] = useState(x.id || x.prod ? x.nome ?? '' : x.nome ? (ehPux(x.nome) ? x.nome : `puxador ${x.nome}`) : 'puxador '), [link, setLink] = useState(x.link ?? ''), [lendo, setLendo] = useState(false), [aviso, setAviso] = useState<string | null>(null);
  const [foto, setFoto] = useState<{ b: Blob; u: string } | null>(null), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), arq = useRef<HTMLInputElement>(null);
  const [preco, setPreco] = useState<Preco>(x.prod ? 'estoque' : x.id ? 'nenhum' : 'novo'), [custo, setCusto] = useState(''), [margem, setMargem] = useState(''), [ref, setRef] = useState(''), [un, setUn] = useState<'un' | 'm'>('un');
  const muda = (n: Partial<Puxador3D>) => setV((o) => ({ ...o, ...n })), temFoto = !!foto || !!v.foto;
  // Trocou o modelo: medidas de um puxador comum desse modelo.
  const modelo = (m: ModeloPux) => { const { nome: _, ...b } = MODELOS_PUX[m]; muda({ modelo: m, ...b, inteiro: m === 'perfil' || undefined }); };
  useEffect(() => () => { if (foto) URL.revokeObjectURL(foto.u); }, [foto]);
  const pega = async (f?: File | null) => { if (!f) return; setErr(null); try { const { b } = await encolher(f); setFoto({ b, u: URL.createObjectURL(b) }); } catch (e) { setErr((e as Error).message); } };
  const ler = async (u: string) => {
    const t = u.trim();
    if (!/^https?:\/\//i.test(t)) { setErr('Cole o endereço completo da página do puxador, começando com https://'); return; }
    setLendo(true); setErr(null); setAviso(null);
    try {
      const r = await api.post<{ nome: string; preco: number | null; loja: string; link: string; foto: string | null; bloqueou?: boolean }>('/projetos-3d/puxadores/link', { link: t }), d = adivinharPux(r.nome);
      setV((o) => ({ ...o, ...(d.modelo && d.modelo !== o.modelo ? MODELOS_PUX[d.modelo] : {}), ...d, nome: r.nome.slice(0, 100) || o.nome, link: r.link }));
      if (r.foto) { const [cab, dados] = r.foto.split(','), bin = Uint8Array.from(atob(dados), (c) => c.charCodeAt(0)); await pega(new File([bin], 'foto', { type: cab.slice(5).split(';')[0] })); }
      if (r.preco != null) setCusto(r.preco.toLocaleString('pt-BR', { minimumFractionDigits: 2, useGrouping: false }));
      setAviso(r.bloqueou ? `${r.loja} não deixou ler a página: só o nome veio, tirado do endereço. ${foto || v.foto ? 'Confira o nome' : 'Copie a foto na loja e cole aqui com Ctrl+V'} e escreva o preço de uma peça abaixo.` : `Veio de ${r.loja}. Confira o nome, a medida${r.preco != null ? ' e o preço' : ''}.${r.foto ? '' : ' A foto não veio: copie na loja e cole aqui com Ctrl+V.'}${r.preco != null ? '' : ' O preço não veio: escreva abaixo.'}`);
    } catch (e) { setErr((e as Error).message); } finally { setLendo(false); }
  };
  const ultimo = useRef(ler); ultimo.current = ler;
  useEffect(() => {
    const cola = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].find((o) => o.type.startsWith('image/')), t = e.clipboardData?.getData('text') ?? '';
      if (f) { e.preventDefault(); void pega(f); } else if (/^\s*https?:\/\/\S+\s*$/i.test(t)) { e.preventDefault(); setLink(t.trim()); void ultimo.current(t); }
    };
    window.addEventListener('paste', cola);
    return () => window.removeEventListener('paste', cola);
  }, []);
  const reais = (t: string) => { const n = Number((/,/.test(t) ? t.replace(/\./g, '') : t).replace(',', '.').replace(/[^\d.]/g, '')); return Number.isFinite(n) ? n : 0; };
  const falta = !v.nome.trim() ? 'Escreva o nome.' : preco === 'novo' && !reais(custo) ? 'Escreva o preço.' : preco === 'estoque' && !v.prod ? 'Escolha o produto do Estoque.' : null;
  const salvar = async () => {
    setBusy(true); setErr(null);
    try {
      const f = new FormData(), { prod, un: _u, foto: _f, ...r } = v;
      f.append('dados', JSON.stringify({ ...r, id: v.id || undefined, ...(preco === 'estoque' ? { prod } : {}), semFoto: !temFoto,
        ...(preco === 'novo' ? { novo: { code: ref.trim() || `PUX-${Date.now().toString(36).toUpperCase()}`, name: v.nome.trim(), unit: un, cost: reais(custo), margem: margem.trim() ? reais(margem) : null } } : {}) }));
      if (foto) f.append('file', foto.b, 'foto.jpg');
      const s = await api.upload<{ id: string; lista: Puxador3D[] }>('/projetos-3d/puxadores', f);
      onSave({ ...s, ...(preco === 'novo' ? { prods: (await api.get<{ prods: Prod3D[] }>('/projetos-3d/base')).prods } : {}) });
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const apagar = async () => {
    if (!confirm(`Tirar "${v.nome}" da biblioteca de todos? Os projetos que já usam não mudam, e o produto continua no Estoque.`)) return;
    setBusy(true);
    try { onSave({ lista: await api.del<Puxador3D[]>(`/projetos-3d/puxadores/${v.id}`) }); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const redondo = v.modelo === 'botao', perfil = v.modelo === 'perfil', deEstoque = prods.filter((p) => ehPux(p.name) || p.id === v.prod);
  return (
    <Modal title={v.id ? 'Mudar puxador' : 'Novo puxador'} onClose={onClose}
      actions={<>{v.id && <button className="danger" disabled={busy} onClick={() => void apagar()}><Ic n="lixo" />Tirar</button>}<button onClick={onClose}>Cancelar</button><button className="primary" disabled={busy || lendo || !!falta} title={falta ?? undefined} onClick={() => void salvar()}>{busy ? 'Salvando…' : 'Salvar na biblioteca'}</button></>}>
      <div className="p3-form p3-acab-f">
        <ErrorBox error={err} />
        <details className="p3-quadro" open={!x.id && !x.prod && !x.modelo}>
          <summary>Procurar na internet</summary>
          <b>1. Ache o puxador</b>
          <input value={q} maxLength={120} aria-label="O que procurar" onChange={(e) => setQ(e.target.value)} />
          <div className="p3-linha">{procurar(q.trim() || 'puxador').map(([t, u]) => <a key={t} className="btn" href={u} target="_blank" rel="noopener noreferrer"><Ic n="busca" />{t}</a>)}</div>
          <b>2. Cole o endereço da página dele</b>
          <div className="p3-pux-l"><input value={link} maxLength={2000} placeholder="https://..." inputMode="url" aria-label="Endereço da página do puxador" onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void ler(link); } }} /><button type="button" disabled={lendo || !link.trim()} onClick={() => void ler(link)}>{lendo ? 'Lendo…' : 'Trazer dados'}</button></div>
          <small className="muted">O sistema tenta trazer o nome, a foto e o preço. Algumas lojas não deixam: aí copie a foto e cole aqui com Ctrl+V.</small>
        </details>
        {aviso && <div className="alert info">{aviso}</div>}
        <div className="p3-acab-t">
          {foto ? <i className="p3-cor p3-pux-foto" style={{ backgroundImage: `url(${foto.u})` }} /> : <FigPux x={v} />}
          <div>
            <label className="f">Nome<input value={v.nome} maxLength={100} placeholder="Ex.: Puxador barra 160 mm preto" onChange={(e) => muda({ nome: e.target.value })} /></label>
            <div className="p3-linha">
              <input ref={arq} type="file" accept="image/*" hidden onChange={(e) => { void pega(e.target.files?.[0]); e.target.value = ''; }} />
              <button type="button" onClick={() => arq.current?.click()}><Ic n="foto" />{temFoto ? 'Trocar foto' : 'Pôr foto'}</button>
              {temFoto && <button type="button" onClick={() => { setFoto(null); muda({ foto: undefined }); }}>Tirar foto</button>}
            </div>
          </div>
        </div>
        <b>Como ele aparece no desenho</b>
        <div className="p3-cores p3-puxs">{(Object.keys(MODELOS_PUX) as ModeloPux[]).map((m) => <div key={m}><button type="button" className={v.modelo === m ? 'on' : ''} aria-pressed={v.modelo === m} onClick={() => modelo(m)}><FigPux x={{ ...PUX_SISTEMA.find((o) => o.modelo === m)!, cor: v.cor }} /><span>{MODELOS_PUX[m].nome}</span></button></div>)}</div>
        <div className="p3-tres">
          <label className="f">Cor<select value={v.cor} onChange={(e) => muda({ cor: e.target.value as CorPux })}>{(Object.keys(CORES_PUX) as CorPux[]).map((c) => <option key={c} value={c}>{CORES_PUX[c].nome}</option>)}</select></label>
          {!v.inteiro && <label className="f">{redondo ? 'Diâmetro' : 'Comprimento'} (mm)<Num value={v.comp} min={10} max={3000} onChange={(comp) => muda({ comp, furos: Math.min(v.furos, comp) })} /></label>}
          {!redondo && !perfil && <label className="f">Entre os furos (mm)<Num value={v.furos} max={v.comp} onChange={(furos) => muda({ furos })} /></label>}
          <label className="f">Sai da porta (mm)<Num value={v.sai} min={5} max={80} onChange={(sai) => muda({ sai })} /></label>
          {!redondo && <label className="f">Grossura (mm)<Num value={v.esp} min={1} max={60} onChange={(esp) => muda({ esp })} /></label>}
        </div>
        {perfil && <label className="p3-ck"><input type="checkbox" checked={!!v.inteiro} onChange={(e) => muda({ inteiro: e.target.checked || undefined })} />De ponta a ponta da porta</label>}
        <b>Preço</b>
        <div className="p3-chips">{([['novo', 'Cadastrar com preço'], ['estoque', 'Já está no Estoque'], ['nenhum', 'Sem preço por enquanto']] as const).map(([k, t]) => <button key={k} type="button" className={preco === k ? 'on' : ''} aria-pressed={preco === k} onClick={() => setPreco(k)}>{t}</button>)}</div>
        {preco === 'novo' && <>
          <div className="p3-tres">
            <label className="f">Custo (R$)<input inputMode="decimal" value={custo} placeholder="0,00" onChange={(e) => setCusto(e.target.value)} /></label>
            <label className="f">Margem (%)<input inputMode="decimal" value={margem} placeholder="fator de venda" onChange={(e) => setMargem(e.target.value)} /></label>
            <label className="f">Comprado por<select value={un} onChange={(e) => setUn(e.target.value as 'un' | 'm')}><option value="un">Unidade</option><option value="m">Metro</option></select></label>
          </div>
          <label className="f">Referência (se vazio, o sistema cria)<input value={ref} maxLength={40} onChange={(e) => setRef(e.target.value)} /></label>
          <p className="muted small">Entra no Estoque com saldo zero, no grupo Puxadores. O orçamento e a lista de compras já usam.</p>
        </>}
        {preco === 'estoque' && <label className="f">Produto do Estoque<select value={v.prod ?? ''} onChange={(e) => muda({ prod: e.target.value || undefined })}><option value="" disabled>Escolha…</option>{deEstoque.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}</select></label>}
        {preco === 'nenhum' && <p className="muted small">Aparece no desenho, mas não entra no preço nem na lista do que pedir até você ligar a um produto.</p>}
      </div>
    </Modal>
  );
}
