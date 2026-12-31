import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { comTamp, ehBalcao, guardarPuxadores, type LadoT, type Mat3D, matsDe, type Modulo3D, type Padroes3D, type Prod3D, type Projeto3D, REGRAS0, resolver, SALA0 } from '../../../api/src/design3d/engine';
import type { Puxador3D } from '../../../api/src/design3d/puxadores';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { ajustar, criar, deModelo, type Modelo, nomeChave, PRONTOS, type Pronto } from '../design3d/biblioteca';
import { acertarTamp, igualar } from '../design3d/Editor3D';
import { Guardar } from '../design3d/Guardar';
import { Ic } from '../design3d/icones';
import { baixar } from '../design3d/Imagem';
import { faltaFerr, Materiais } from '../design3d/Materiais';
import { Mini, Props } from '../design3d/Modulo';
import { Orcamento3D } from '../design3d/Orcamento3D';
import { DetalhePeca, ListaPecas } from '../design3d/pecas';
import { MaisPecas, PecaEdit } from '../design3d/PecaEdit';
import { type OndeVale, Puxadores, todosPux } from '../design3d/Puxadores';
import { ErrorBox, Loading, Modal } from '../ui';
import { arquivoPlugin, VERSAO } from './baixar';
import { coresDe, pecasDoModulo, pecasDosRodapes, type PecaSkp } from './geo';
import { type Cfg, comLugar, type Estado, type NoArquivo, noSketchUp, pedir, semLugar, type Trocado } from './ponte';
import '../design3d/estilo';
import './sketchup.css';

type Proj = { id: string; code: string; name: string; client: string | null; rev: number; data: Projeto3D; locked: string | null; projectId: string | null };
type Base = { mats: Mat3D[]; prods: Prod3D[]; modelos: Modelo[]; pad: Padroes3D; puxs: Puxador3D[] };
const cfgDe = ({ mods: _m, sala: _s, ...r }: Projeto3D): Cfg => r;
const simples = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const novoId = () => Math.random().toString(36).slice(2, 10);
/** O ambiente é o do SketchUp: aqui a altura da parede não limita nada. */
const SALA = { ...SALA0, alt: 6000 };

/** Tela que abre dentro do SketchUp. No navegador comum, mostra como instalar. */
export default function SketchUp() {
  const veio = new URLSearchParams(location.search).get('skp');
  const [ok, setOk] = useState(noSketchUp), [passou, setPassou] = useState(false);
  useEffect(() => {
    if (ok || !veio) return;
    const i = setInterval(() => noSketchUp() && setOk(true), 100), t = setTimeout(() => setPassou(true), 5000);
    return () => { clearInterval(i); clearTimeout(t); };
  }, [ok, veio]);
  if (!veio) return <Instalar />;
  if (!ok) return passou ? <div className="p3ui psk"><div className="psk-meio"><h1>O SketchUp não respondeu</h1><p>Feche esta janelinha e abra de novo pela barra Paracatu Madeiras. Se continuar, tire um print desta tela.</p><p className="muted small">Plugin {veio}, sistema {VERSAO}.</p></div></div> : <Loading show />;
  return <Dentro versao={veio} />;
}

export function BaixarPlugin() {
  return <button type="button" className="primary" onClick={() => { const u = URL.createObjectURL(arquivoPlugin(location.origin)); baixar(u, `paracatu_madeiras_${VERSAO}.rbz`); setTimeout(() => URL.revokeObjectURL(u), 10_000); }}><Ic n="cubo" />Baixar o plugin</button>;
}
function Instalar() {
  return (
    <div className="p3ui psk-inst">
      <Link to="/projetos-3d" className="btn"><Ic n="voltar" />Projetos 3D</Link>
      <h1>Plugin do SketchUp</h1>
      <p className="muted">Os módulos da empresa dentro do SketchUp de computador (plano Pro ou Studio).</p>
      <BaixarPlugin />
      <ol>
        <li>Clique em <b>Baixar o plugin</b>. Ele vem com o endereço <b>{location.origin}</b>.</li>
        <li>No SketchUp, abra <b>Extensões › Gerenciador de extensões</b>.</li>
        <li>Clique em <b>Instalar extensão</b> e escolha o arquivo <b>paracatu_madeiras_{VERSAO}.rbz</b>.</li>
        <li>O SketchUp avisa que ele não é identificado, porque é só nosso. Aceite.</li>
        <li>Aparece a barra <b>Paracatu Madeiras</b>. Clique na casinha e entre com o seu usuário do sistema.</li>
      </ol>
      <p className="muted small">Se a barra não aparecer, clique na engrenagem do Gerenciador de extensões e escolha Aprovar extensões não identificadas. Para mudar o endereço depois: Extensões › Paracatu Madeiras › Endereço do sistema.</p>
    </div>
  );
}

function Dentro({ versao }: { versao: string }) {
  const [base, setBase] = useState<Base | null>(null), [e, setE] = useState<Estado | null>(null), [err, setErr] = useState<string | null>(null), [n, setN] = useState(0);
  const [p, setP] = useState<Proj | null>(null), [perr, setPerr] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([api.get<{ mats: Mat3D[]; prods: Prod3D[] }>('/projetos-3d/base'), api.get<Modelo[]>('/projetos-3d/biblioteca'), api.get<{ p: Padroes3D }>('/projetos-3d/padroes'), api.get<Puxador3D[]>('/projetos-3d/puxadores')])
      .then(([b, modelos, { p: pad }, puxs]) => setBase({ ...b, modelos, pad, puxs })).catch((x) => setErr((x as Error).message));
    window.pmRecebe = (x) => { if (x.a === 'estado') { setE(x.e); setN((v) => v + 1); } else setErr(`O SketchUp não conseguiu fazer isso: ${x.txt}`); };
    pedir({ a: 'estado' });
    // Links para fora (Google, produção) abrem no navegador, não nesta janelinha.
    const fora = (ev: MouseEvent) => { const a = (ev.target as HTMLElement).closest?.('a[href]') as HTMLAnchorElement | null; if (a && (a.target === '_blank' || new URL(a.href).origin !== location.origin)) { ev.preventDefault(); pedir({ a: 'abrir', url: a.href }); } };
    document.addEventListener('click', fora, true);
    return () => { document.removeEventListener('click', fora, true); delete window.pmRecebe; };
  }, []);
  const id = e?.projeto?.id;
  useEffect(() => {
    setP(null); setPerr(null);
    if (!id) return;
    let vivo = true;
    api.get<Proj>(`/projetos-3d/${id}`).then((x) => vivo && setP(x)).catch((x) => vivo && setPerr((x as Error).message));
    return () => { vivo = false; };
  }, [id]);
  const antigo = versao !== VERSAO && <div className="alert warn small">Tem uma versão nova do plugin ({VERSAO}). Baixe no sistema, em Projeto 3D › Plugin do SketchUp, e instale por cima.</div>;
  if (!base || !e) return err ? <div className="p3ui psk"><ErrorBox error={err} /></div> : <Loading show />;
  if (!e.projeto || perr) return <div className="p3ui psk">{antigo}{perr && <div className="alert warn small">Não achei o projeto deste arquivo no sistema ({perr}). Os módulos continuam no desenho: crie um projeto novo para eles.</div>}<Comecar titulo={e.titulo} cfg={e.projeto?.cfg} base={base} /></div>;
  if (!p) return <Loading show />;
  return <div className="p3ui psk">{antigo}<ErrorBox error={err} /><Tela key={p.id} p0={p} base={base} e={e} n={n} arq={e.projeto} limpaErro={() => setErr(null)} /></div>;
}

/** Arquivo do SketchUp ainda sem projeto no sistema. */
function Comecar({ titulo, cfg, base }: { titulo: string; cfg?: Cfg; base: Base }) {
  const [nome, setNome] = useState(titulo), [cliente, setCliente] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const cria = async () => {
    setBusy(true); setErr(null);
    try {
      const { id } = await api.post<{ id: string }>('/projetos-3d', { name: nome.trim(), client: cliente.trim() || null, copyOf: null }), p = await api.get<Proj>(`/projetos-3d/${id}`);
      pedir({ a: 'projeto', projeto: { id, code: p.code, cfg: cfg ?? { ...cfgDe(p.data), regras: p.data.regras ?? base.pad.regras } } });
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  };
  return (
    <form className="p3-form psk-meio" onSubmit={(ev) => { ev.preventDefault(); if (nome.trim() && !busy) void cria(); }}>
      <h1>Novo projeto</h1>
      <p className="muted">Este desenho ainda não está no sistema. Dê um nome para começar.</p>
      <label className="f">Nome do projeto<input value={nome} maxLength={120} autoFocus placeholder="Ex.: Cozinha" onChange={(ev) => setNome(ev.target.value)} /></label>
      <label className="f">Cliente<input value={cliente} maxLength={120} onChange={(ev) => setCliente(ev.target.value)} /></label>
      <ErrorBox error={err} />
      <button className="primary" disabled={busy || !nome.trim()}>{busy ? 'Criando…' : 'Começar'}</button>
    </form>
  );
}

type Aba = 'mods' | 'medidas' | 'pecas' | 'cores' | 'puxs';
function Tela({ p0, base, e, n, arq, limpaErro }: { p0: Proj; base: Base; e: Estado; n: number; arq: NoArquivo; limpaErro: () => void }) {
  const { can } = useAuth(), veValores = can('board.values') && can('crm.view'), podeLib = can('design3d.setup'), trava = p0.locked;
  const [modelos, setModelos] = useState(base.modelos), [puxs, setPuxs] = useState(base.puxs), [prods, setProds] = useState(base.prods), puxR = useRef(puxs);
  puxR.current = puxs;
  const [aba, setAba] = useState<Aba>('mods'), [acha, setAcha] = useState(''), [ref, setRef] = useState<string | null>(null), [dica, setDica] = useState<string | null>(null);
  const [janela, setJanela] = useState<'orcamento' | 'produzir' | 'guardar' | null>(null), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null);
  // O desenho do SketchUp é quem manda. O que a pessoa muda aqui aparece na hora e o SketchUp confirma em seguida.
  const lido = useMemo<Projeto3D>(() => ({ ...arq.cfg, sala: SALA, mods: e.mods.map(comLugar) }), [e, arq]);
  const [d, setD0] = useState(lido), dr = useRef(d), eR = useRef(e);
  eR.current = e;
  const poe = (x: Projeto3D) => { dr.current = x; setD0(x); };
  useEffect(() => { poe(lido); }, [n]); // eslint-disable-line react-hooks/exhaustive-deps
  const dv = useMemo(() => guardarPuxadores(d, todosPux(puxs)), [d, puxs]), calc = useMemo(() => resolver(dv, base.mats), [dv, base.mats]);
  const cur = d.mods.find((m) => m.id === e.sel[0]), rCur = calc.find((r) => r.m.id === cur?.id), pecaK = ref ?? e.peca, peca = rCur?.pecas.find((q) => q.k === pecaK);
  const tortos = new Set(e.mods.filter((x) => x.torto).map((x) => x.m.id)), baixos = new Set(e.mods.filter((x) => x.z < -1).map((x) => x.m.id));
  const avisos = calc.flatMap((r) => [
    ...(tortos.has(r.m.id) ? [{ mod: r.m.id, n: r.m.n, nivel: 'erro', txt: 'Foi esticado, tombado ou espelhado no SketchUp. A peça é cortada pela medida daqui.' }] : []),
    ...(baixos.has(r.m.id) ? [{ mod: r.m.id, n: r.m.n, nivel: 'aviso', txt: 'Está abaixo do chão (o chão é a altura zero do SketchUp).' }] : []),
    ...r.avisos.map((a) => ({ ...a, mod: r.m.id, n: r.m.n }))]);
  const erros = avisos.filter((a) => a.nivel === 'erro'), nPecas = calc.reduce((s, r) => s + r.pecas.length, 0), semMat = !d.mats.caixa || !d.mats.frente;
  const selK = e.sel.join();
  useEffect(() => { setRef(null); if (e.sel.length) setAba((a) => (a === 'mods' ? 'medidas' : a)); }, [selK]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (e.peca) { setRef(null); setAba((a) => (a === 'medidas' ? 'pecas' : a)); } }, [e.peca]);
  useEffect(() => { setDica(null); }, [e.mods.length]);
  useEffect(() => { if (!dica) return; const t = setTimeout(() => setDica(null), 6000); return () => clearTimeout(t); }, [dica]);

  // Um pedido de desenho por vez, na ordem em que a pessoa mudou.
  const fila = useRef<Promise<void>>(Promise.resolve());
  const desenhar = (pecas: PecaSkp[], f: (cores: Awaited<ReturnType<typeof coresDe>>) => void) => {
    fila.current = fila.current.then(async () => f(await coresDe(pecas, base.mats, new Set(eR.current.cores)))).catch((x) => setErr((x as Error).message));
  };
  /** Muda o projeto e redesenha só os módulos que ficaram diferentes. */
  const mudar = useCallback((n0: Projeto3D, nomeOp = 'Mudar módulo') => {
    if (trava) return;
    limpaErro();
    const lib = todosPux(puxR.current), velho = guardarPuxadores(dr.current, lib), novo = guardarPuxadores(acertarTamp(n0, base.mats), lib);
    const mods = novo.mods.flatMap((m): Trocado[] => {
      const a = velho.mods.find((x) => x.id === m.id);
      if (!a) return [];
      const pecas = pecasDoModulo(m, novo, base.mats), sobe = Math.round((m.rodape - a.rodape) * 10) / 10;
      return JSON.stringify(semLugar(a)) !== JSON.stringify(semLugar(m)) || JSON.stringify(pecas) !== JSON.stringify(pecasDoModulo(a, velho, base.mats)) ? [{ id: m.id, m: semLugar(m), pecas, ...(sobe ? { sobe } : {}) }] : [];
    });
    const projeto = JSON.stringify(cfgDe(novo)) !== JSON.stringify(arq.cfg) ? { ...arq, cfg: cfgDe(novo) } : undefined;
    poe(novo);
    if (mods.length) desenhar(mods.flatMap((x) => x.pecas), (cores) => pedir({ a: 'trocar', nome: nomeOp, mods, cores, ...(projeto ? { projeto } : {}) }));
    else if (projeto) pedir({ a: 'projeto', projeto });
  }, [arq, trava, base.mats]); // eslint-disable-line react-hooks/exhaustive-deps
  const trocaMod = (id: string, m: Modulo3D, t?: string) => mudar({ ...dr.current, mods: dr.current.mods.map((x) => (x.id === id ? m : x)) }, t);
  const muda = (q: Partial<Modulo3D>) => { const m = dr.current.mods.find((x) => x.id === cur?.id); if (m) trocaMod(m.id, { ...m, ...q }); };
  const colocar = (x: Pronto) => {
    if (trava) return;
    const nn = Math.max(0, ...d.mods.map((m) => m.n)) + 1, m = semLugar({ ...criar(x, nn, base.pad), id: novoId(), n: nn }), D = guardarPuxadores({ ...d, mods: [...d.mods, m] }, todosPux(puxs)), pecas = pecasDoModulo(m, D, base.mats);
    desenhar(pecas, (cores) => pedir({ a: 'colocar', nome: m.nome, m, pecas, cores }));
    setDica('Agora clique no lugar, no desenho do SketchUp.');
  };
  const endireitar = (id: string) => { const l = e.mods.find((x) => x.m.id === id), m = d.mods.find((x) => x.id === id); if (!l || !m) return; const pecas = pecasDoModulo(m, dv, base.mats); desenhar(pecas, (cores) => pedir({ a: 'trocar', nome: 'Endireitar módulo', cores, mods: [{ id, m: semLugar(m), pecas, reto: l.r }] })); };

  // Rodapé: um quadro só para os balcões encostados, refeito quando eles mudam de lugar.
  const rod = useMemo(() => pecasDosRodapes(dv, base.mats), [dv, base.mats]), rodK = useMemo(() => { let h = 7; for (const c of JSON.stringify(rod)) h = (h * 31 + c.charCodeAt(0)) | 0; return `${rod.length}.${h}`; }, [rod]);
  useEffect(() => {
    const t = setTimeout(() => desenhar(rod, (cores) => pedir({ a: 'rodapes', k: rodK, pecas: rod, cores })), 500);
    return () => clearTimeout(t);
  }, [rodK, n]); // eslint-disable-line react-hooks/exhaustive-deps

  // Guarda no sistema sozinho.
  const agora = JSON.stringify(dv), salvo = useRef(''), rev = useRef(p0.rev), indo = useRef<Promise<boolean>>(Promise.resolve(true));
  const [estadoS, setEstadoS] = useState<'salvo' | 'salvando' | 'outro' | 'erro'>('salvo');
  const salvar = (forca = false): Promise<boolean> => {
    const corpo = JSON.stringify(dvR.current), r = indo.current.then(async () => {
      if (trava) return false;
      if (corpo === salvo.current && !forca) return true;
      setEstadoS('salvando');
      try {
        if (forca) rev.current = (await api.get<Proj>(`/projetos-3d/${p0.id}`)).rev;
        rev.current = (await api.put<{ rev: number }>(`/projetos-3d/${p0.id}`, { rev: rev.current, name: p0.name, client: p0.client, data: JSON.parse(corpo) })).rev;
        salvo.current = corpo;
        setEstadoS('salvo'); setErr(null);
        return true;
      } catch (x) {
        if (x instanceof ApiError && x.status === 409) setEstadoS('outro'); else { setEstadoS('erro'); setErr((x as Error).message); }
        return false;
      }
    });
    indo.current = r;
    return r;
  };
  const dvR = useRef(dv);
  dvR.current = dv;
  useEffect(() => { if (trava || estadoS === 'outro') return; const t = setTimeout(() => void salvar(), 2000); return () => clearTimeout(t); }, [agora]); // eslint-disable-line react-hooks/exhaustive-deps
  const produzir = async () => {
    setBusy('Gerando as peças…'); setErr(null);
    try {
      if (!await salvar()) return;
      const r = await api.post<{ projectId: string }>(`/projetos-3d/${p0.id}/produzir`, { rev: rev.current });
      setJanela(null); setDica('Mandado para a produção.');
      pedir({ a: 'abrir', url: `${location.origin}/dinabox/${r.projectId}` });
    } catch (x) { setErr((x as Error).message); } finally { setBusy(null); }
  };

  const frenteSel = peca?.grupo === 'frente' && peca.abre && !peca.semMao ? peca.k : undefined;
  const usarPux = (id: string | undefined, o: OndeVale) => {
    const D = dr.current, m = D.mods.find((x) => x.id === cur?.id);
    if (o === 'projeto') { const { pux: _, ...r } = D, { puxador: _p, ...ferr } = D.ferr; mudar(id ? { ...r, ferr, pux: id } : r, 'Trocar puxador'); }
    else if (m) trocaMod(m.id, { ...m, ...(o === 'modulo' ? { pux: id } : ajustar(m, frenteSel!, { pux: id })) }, 'Trocar puxador');
  };
  const prontos = useMemo(() => [...modelos.map(deModelo), ...PRONTOS.filter((x) => !base.pad.ocultos.includes(x.k))], [modelos, base]);
  const achados = prontos.filter((x) => simples(`${x.nome} ${x.grupo}`).includes(simples(acha.trim())));
  const vazio = <p className="muted">Clique num módulo do desenho para mudar as medidas dele.</p>;
  return <>
    <header className="psk-topo">
      <div><b>{p0.name}</b><small className="muted">{p0.code} · {trava ? 'travado' : { salvo: 'salvo', salvando: 'salvando…', outro: 'parado', erro: 'não salvou' }[estadoS]}</small></div>
      {veValores && <button type="button" disabled={!d.mods.length} onClick={() => setJanela('orcamento')}>Orçamento</button>}
      <button type="button" className="primary" disabled={!!trava || !!busy || !d.mods.length} onClick={() => setJanela('produzir')}>Produção</button>
    </header>
    {trava && <div className="alert info small">{trava} O que você mudar no desenho não vai para o sistema.</div>}
    {estadoS === 'outro' && <div className="alert warn small">Este projeto foi mudado em outro lugar. <button type="button" className="link" onClick={() => void salvar(true)}>Gravar o que está neste SketchUp</button></div>}
    <ErrorBox error={err} />
    <nav className="tabs">{([['mods', 'Módulos'], ['medidas', 'Medidas'], ['pecas', 'Peças'], ['cores', 'Materiais'], ['puxs', 'Puxador']] as [Aba, string][]).map(([k, t]) => <button key={k} type="button" className={aba === k ? 'on' : ''} onClick={() => setAba(k)}>{t}</button>)}</nav>
    <main className="psk-corpo">
      {semMat && aba !== 'cores' && <button type="button" className="psk-aviso" onClick={() => setAba('cores')}><Ic n="aviso" />Escolha os materiais do projeto</button>}
      {aba === 'mods' && <>
        <label className="p3-acha"><Ic n="busca" /><input type="search" value={acha} placeholder="Buscar módulo" aria-label="Buscar módulo" onChange={(ev) => setAcha(ev.target.value)} /></label>
        {!achados.length && <p className="muted small">Nenhum módulo com esse nome.</p>}
        {[...new Set(achados.map((x) => x.grupo))].map((gr) => <details key={gr + !!acha} className="p3-grupo" open={!!acha || gr !== 'Outros'}><summary>{gr}</summary><div className="p3-grade psk-grade">
          {achados.filter((x) => x.grupo === gr).map((x) => <div key={x.k}><button type="button" disabled={!!trava} onClick={() => colocar(x)} title="Clique aqui e depois no lugar, no desenho"><Mini m={criar(x, 1, base.pad)} /><span>{x.nome}</span><small className="muted">{x.m.l ?? criar(x, 1, base.pad).l} mm</small></button></div>)}
        </div></details>)}
        {d.mods.length > 0 && <><b className="p3-t">No desenho</b><div className="p3-mods">{[...d.mods].sort((a, b) => a.n - b.n).map((m) => { const av = avisos.filter((a) => a.mod === m.id); return <button key={m.id} type="button" className={e.sel.includes(m.id) ? 'on' : ''} onClick={() => pedir({ a: 'escolher', ids: [m.id] })}><b>M{m.n}</b><span>{m.nome}</span><small>{m.l}</small>{av.length > 0 && <i className={av.some((a) => a.nivel === 'erro') ? 'erro' : ''} title={av.map((a) => a.txt).join('\n')}>!</i>}</button>; })}</div></>}
      </>}
      {aba === 'medidas' && (!cur ? vazio : e.sel.length > 1 ? <div className="p3-form"><b>{e.sel.length} módulos escolhidos</b><p className="muted">Escolha um só para mudar as medidas.</p></div> : <>
        {tortos.has(cur.id) && <button type="button" onClick={() => endireitar(cur.id)}><Ic n="normal" />Endireitar e voltar à medida certa</button>}
        <Props so key={cur.id} puxs={puxs} m={cur} d={d} mats={base.mats} trava={!!trava} avisos={avisos.filter((a) => a.mod === cur.id)} muda={muda} aberto={false} semAbrir
          onPecas={() => setAba('pecas')} onGuardar={podeLib ? () => setJanela('guardar') : undefined} onApagar={() => pedir({ a: 'apagar', ids: [cur.id] })}
          onTamp={(l: LadoT[], chao: boolean) => trocaMod(cur.id, comTamp(cur, l, chao, matsDe(cur, d, base.mats).frente?.esp ?? 15), 'Tamponamento')} />
        {d.mods.some((m) => m.id !== cur.id && ((ehBalcao(m) && ehBalcao(cur)) || (m.tipo === 'aereo' && cur.tipo === 'aereo'))) && !trava && <button type="button" onClick={() => mudar({ ...d, mods: d.mods.map((m) => (m.id !== cur.id && ((ehBalcao(m) && ehBalcao(cur)) || (m.tipo === 'aereo' && cur.tipo === 'aereo')) ? igualar(m, cur, d.regras ?? REGRAS0) : m)) }, 'Igualar módulos')} title="Copia as medidas e a montagem (sem a largura) para os outros do mesmo tipo">Igualar os outros a este</button>}
      </>)}
      {aba === 'pecas' && <>
        {cur && peca && rCur && <><DetalhePeca calc={calc} mats={base.mats} mod={cur.id} peca={peca.k} /><PecaEdit key={cur.id + peca.k} puxs={puxs} m={cur} r={rCur} mats={base.mats} muda={muda} trava={!!trava} p={peca} escolher={(k) => setRef(k)} /></>}
        {cur && !rCur?.pecas.length && !trava && Object.keys(cur.aj ?? {}).map((k) => <button key={k} type="button" onClick={() => muda(ajustar(cur, k, null))}><Ic n="normal" />{nomeChave(k)}: voltar ao normal</button>)}
        {cur && <MaisPecas m={cur} muda={muda} trava={!!trava} escolher={(k) => setRef(k)} />}
        {nPecas > 0 ? <ListaPecas calc={calc} mats={base.mats} mod={cur?.id ?? null} peca={peca?.k} onPeca={(mod, k) => { if (mod !== cur?.id) pedir({ a: 'escolher', ids: [mod] }); setTimeout(() => setRef(k), mod !== cur?.id ? 300 : 0); }} /> : <p className="muted">Nenhuma peça ainda.</p>}
      </>}
      {aba === 'cores' && <Materiais skp verPux={() => setAba('puxs')} d={dv} base={{ ...base, prods }} empresa={[]} trava={!!trava} setD={(x) => mudar(x, 'Trocar material')} regras={base.pad.regras} />}
      {aba === 'puxs' && <Puxadores lib={puxs} prods={prods} pode={podeLib} trava={!!trava} pos={d.puxPos} onPos={(puxPos) => mudar({ ...dr.current, puxPos }, 'Lugar do puxador')}
        onLista={(l) => { puxR.current = l.lista; setPuxs(l.lista); if (l.prods) setProds(l.prods); }} alvo={cur ? { modulo: `M${cur.n}`, peca: frenteSel } : undefined}
        escolhido={(o) => (o === 'projeto' ? d.pux : o === 'modulo' ? cur?.pux : cur?.aj?.[frenteSel ?? '']?.pux)} onEscolher={usarPux} />}
    </main>
    <footer className="psk-pe"><span><b>{d.mods.length}</b> {d.mods.length === 1 ? 'módulo' : 'módulos'}, <b>{nPecas}</b> peças</span>{(busy || dica) ? <span>{busy ?? dica}</span> : erros.length > 0 && <button type="button" className="link erro" onClick={() => { pedir({ a: 'escolher', ids: [erros[0].mod] }); setAba('medidas'); }}>{erros.length} para corrigir</button>}</footer>
    {janela === 'orcamento' && <Orcamento3D d={dv} lib={puxs} calc={calc} mats={base.mats} onClose={() => setJanela(null)} />}
    {janela === 'guardar' && cur && <Guardar m={cur} modelos={modelos} onClose={() => setJanela(null)} onSave={(l, nome) => { setModelos(l); setJanela(null); setDica(`"${nome}" está na biblioteca.`); }} />}
    {janela === 'produzir' && <Modal title="Mandar para a produção" onClose={() => setJanela(null)} actions={<><button onClick={() => setJanela(null)}>Cancelar</button><button className="primary" disabled={!!busy || erros.length > 0 || semMat} onClick={() => void produzir()}>{busy ?? 'Gerar as peças'}</button></>}>
      {semMat ? <div className="alert err">Escolha os materiais do projeto antes de mandar.</div> : erros.length > 0 ? <><div className="alert err">Corrija antes de mandar:</div><ul>{erros.map((a, i) => <li key={i}><button className="link" onClick={() => { pedir({ a: 'escolher', ids: [a.mod] }); setAba('medidas'); setJanela(null); }}>M{a.n}</button>: {a.txt}</li>)}</ul></> : <>
        <p>Vão <b>{d.mods.length} módulos</b> e <b>{nPecas} peças</b> para o projeto <b>{p0.code}</b>. No sistema você manda para a aprovação e depois cria o lote.</p>
        <p className="muted small">Só vão os módulos deste plugin. O que foi desenhado à mão ou com o Dinabox não entra.</p>
        {avisos.length > 0 && <div className="alert warn">{avisos.map((a) => `M${a.n}: ${a.txt}`).join(' ')}</div>}
        {faltaFerr(dv, calc).length > 0 && <div className="alert warn">Sem {faltaFerr(dv, calc).join(', ')}: não entra na lista do que pedir.</div>}
      </>}
      <ErrorBox error={err} />
    </Modal>}
  </>;
}
