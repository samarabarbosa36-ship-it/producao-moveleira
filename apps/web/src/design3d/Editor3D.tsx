import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { encaixa, type FerrKey, GAVETA_FOLGA0, type Mat3D, type Modulo3D, paredes, type Prod3D, type Projeto3D, vaoLivre } from '../../../api/src/design3d/engine';
import { api, ApiError } from '../api';
import { usePhone } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { criar, PRONTOS, type Pronto } from './biblioteca';
import { baixar, Imagem } from './Imagem';
import { Num } from './Num';
import { Paredes } from './Paredes';
import { DetalhePeca, ListaPecas, useCalc } from './pecas';
import { criarPalco, type Palco } from './scene';
import './design3d.css';

/**
 * Projeto 3D próprio: monta o ambiente com os balcões da biblioteca e já vê as peças que vão para o corte.
 * As contas são do mesmo arquivo que o servidor usa (engine.ts).
 */
type Proj = { id: string; code: string; name: string; client: string | null; rev: number; data: Projeto3D; locked: string | null; projectId: string | null; sentRev: number | null };
type Base = { mats: Mat3D[]; prods: Prod3D[] };
const ULTIMOS = 'p3d.ultimos'; // materiais e ferragens do último projeto, para o próximo já vir preenchido

export default function Editor3D() {
  const { id } = useParams();
  const [p, setP] = useState<Proj | null>(null);
  const [base, setBase] = useState<Base | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    setP(null);
    Promise.all([api.get<Proj>(`/projetos-3d/${id}`), api.get<Base>('/projetos-3d/base')])
      .then(([a, b]) => { if (vivo) { setP(a); setBase(b); } }).catch((e) => vivo && setErr((e as Error).message));
    return () => { vivo = false; };
  }, [id]);
  if (err) return <ErrorBox error={err} />;
  if (!p || !base) return <Loading show />;
  return <Tela key={p.id} p0={p} base={base} />;
}

function comPadrao(d0: Projeto3D, base: Base): Projeto3D {
  if (d0.mods.length || d0.mats.caixa || d0.mats.frente) return d0;
  const d = { ...d0, tampo: '#d9d6d0' };
  try {
    const u = JSON.parse(localStorage.getItem(ULTIMOS) ?? 'null');
    const tem = (i?: string) => (i && base.mats.some((m) => m.id === i) ? i : '');
    if (u) return { ...d, mats: { caixa: tem(u.mats?.caixa), frente: tem(u.mats?.frente), ...(tem(u.mats?.fundo) ? { fundo: u.mats.fundo } : {}) }, ferr: Object.fromEntries(Object.entries(u.ferr ?? {}).filter(([, v]) => base.prods.some((x) => x.id === v))) };
  } catch { /* primeiro projeto neste computador */ }
  return d;
}

type Sel = { mod: string; ref?: string } | null;
type Aba = 'modulo' | 'pecas' | 'materiais';
function Tela({ p0, base }: { p0: Proj; base: Base }) {
  const nav = useNavigate(), fone = usePhone();
  const inicial = useMemo(() => comPadrao(p0.data, base), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [d, setD0] = useState(inicial);
  const [nome, setNome] = useState(p0.name), [cliente, setCliente] = useState(p0.client ?? '');
  const [salvo, setSalvo] = useState(() => JSON.stringify([p0.data, p0.name, p0.client ?? '']));
  const [sel, setSel] = useState<Sel>(null);
  const [aba, setAba] = useState<Aba>('modulo');
  const [todos, setTodos] = useState(false), [abertos, setAbertos] = useState<string[]>([]), [explodir, setExplodir] = useState(false);
  const [janela, setJanela] = useState<'paredes' | 'imagem' | 'produzir' | null>(p0.rev === 1 && !p0.data.mods.length && !p0.locked ? 'paredes' : null);
  const [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState<string | null>(null), [dica, setDica] = useState<string | null>(null);
  const [cheia, setCheia] = useState(false);
  const trava = p0.locked;

  // Desfazer e refazer (mudanças seguidas no mesmo campo contam como uma)
  const hist = useRef<{ antes: Projeto3D[]; depois: Projeto3D[]; k: string; t: number }>({ antes: [], depois: [], k: '', t: 0 });
  const dr = useRef(d);
  const setD = useCallback((n: Projeto3D, k = '') => {
    if (trava) return;
    const h = hist.current, t = Date.now();
    if (!k || k !== h.k || t - h.t > 1500) h.antes = [...h.antes.slice(-60), dr.current];
    h.depois = []; h.k = k; h.t = t;
    dr.current = n;
    setD0(n);
  }, [trava]);
  const voltar = (q: 'antes' | 'depois') => {
    const h = hist.current, v = h[q].at(-1);
    if (!v || trava) return;
    h[q] = h[q].slice(0, -1);
    h[q === 'antes' ? 'depois' : 'antes'].push(dr.current);
    h.k = '';
    dr.current = v;
    setD0(v);
  };

  const agora = JSON.stringify([d, nome, cliente]);
  const sujo = !trava && agora !== salvo;
  const calc = useCalc(d, base.mats);
  const cur = d.mods.find((m) => m.id === sel?.mod) ?? null;
  const avisos = calc.flatMap((r) => r.avisos.map((a) => ({ ...a, mod: r.m.id, n: r.m.n })));
  const erros = avisos.filter((a) => a.nivel === 'erro');
  const semMat = !d.mats.caixa || !d.mats.frente;
  const nPecas = calc.reduce((s, r) => s + r.pecas.length, 0);

  // ---------- Palco ----------
  const host = useRef<HTMLDivElement>(null), palco = useRef<Palco | null>(null);
  useEffect(() => {
    const s = criarPalco(host.current!);
    palco.current = s;
    s.ver(dr.current.sala);
    return () => { s.fim(); palco.current = null; };
  }, []);
  const vista = { aberto: todos, abertos, explodir: explodir ? 0.35 : 0, puxador: !!d.ferr.puxador, tampo: d.tampo, so: explodir ? sel?.mod : undefined };
  useEffect(() => { palco.current?.mostrar(d, base.mats, vista); }, [d, todos, abertos, explodir, explodir && sel?.mod]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { palco.current?.destacar(sel); }, [sel]);
  useEffect(() => { if (!dica) return; const t = setTimeout(() => setDica(null), 6000); return () => clearTimeout(t); }, [dica]);
  useEffect(() => { if (sel && !d.mods.some((m) => m.id === sel.mod)) setSel(null); }, [d, sel]);

  /** Lugar para o módulo perto de um ponto do chão: a parede mais próxima, encostado no vizinho. */
  const lugarPerto = (m: Modulo3D, q: { x: number; y: number }, pega: number | null) => {
    const D = dr.current;
    const ws = paredes(D.sala).map((w) => {
      const u = (q.x - w.a.x) * w.dir.x + (q.y - w.a.y) * w.dir.y, v = (q.x - w.a.x) * w.dentro.x + (q.y - w.a.y) * w.dentro.y;
      const fora = Math.max(0, -u, u - w.comp);
      return { w, u, dist: Math.hypot(fora, v) + (v < -300 ? 1500 : 0) };
    }).sort((a, b) => a.dist - b.dist);
    for (const x of ws.slice(0, 3)) {
      const s = encaixa(m, x.w.i, x.u - (pega != null && x.w.i === m.parede ? pega : m.l / 2), D);
      if (s != null) return { parede: x.w.i, s };
    }
    return null;
  };
  const colocar = (p: Pronto, q?: { x: number; y: number } | null) => {
    const D = dr.current, n = Math.max(0, ...D.mods.map((m) => m.n)) + 1, m = criar(p, n);
    // Mesmas alturas do último balcão colocado, para a cozinha sair alinhada.
    const ref = D.mods.at(-1);
    if (ref) Object.assign(m, { a: ref.a, p: m.tipo === 'gavetas' ? Math.max(ref.p, 460) : ref.p, rodape: ref.rodape, folgaTopo: ref.folgaTopo });
    por(m, q);
  };
  const por = (m: Modulo3D, q?: { x: number; y: number } | null) => {
    const D = dr.current;
    let l = q ? lugarPerto(m, q, null) : null;
    // Sem lugar escolhido: continua na parede do último balcão; senão começa pela maior parede (no empate, a do fundo).
    const ult = D.mods.at(-1)?.parede, ordem = paredes(D.sala).sort((a, b) => Number(b.i === ult) - Number(a.i === ult) || Math.round(b.comp - a.comp) || a.a.y + a.b.y - b.a.y - b.b.y);
    if (!l) for (const w of ordem) { const s = encaixa(m, w.i, 0, D); if (s != null) { l = { parede: w.i, s }; break; } }
    if (!l) { setDica('Não há espaço livre nas paredes para este balcão. Diminua a largura ou aumente a parede.'); return; }
    setD({ ...D, mods: [...D.mods, { ...m, ...l }] });
    setSel({ mod: m.id });
    setAba(semMat ? 'materiais' : 'modulo');
    setDica(semMat ? 'Escolha ao lado o material da caixa e das frentes.' : `M${m.n} colocado. Arraste no desenho para mudar de lugar.`);
  };

  const drag = useRef<{ id: string; pega: number; x: number; y: number; mexeu: boolean; l: { parede: number; s: number } | null; ref?: string } | null>(null);
  const desce = (e: React.PointerEvent) => {
    if (e.button !== 0 || !palco.current) return;
    const h = palco.current.pegar(e.clientX, e.clientY);
    drag.current = { id: '', pega: 0, x: e.clientX, y: e.clientY, mexeu: false, l: null };
    if (!h) return;
    const m = dr.current.mods.find((x) => x.id === h.mod), w = m && paredes(dr.current.sala).find((x) => x.i === m.parede), c = palco.current.chao(e.clientX, e.clientY);
    // No celular, arrastar gira o desenho; o módulo só anda depois de escolhido.
    const anda = m && w && !trava && (e.pointerType !== 'touch' || sel?.mod === m.id);
    drag.current = { ...drag.current, id: h.mod, ref: h.ref, pega: w && c ? (c.x - w.a.x) * w.dir.x + (c.y - w.a.y) * w.dir.y - m!.s : 0, mexeu: !anda };
    if (anda) { palco.current.ctl.enabled = false; (e.target as HTMLElement).setPointerCapture?.(e.pointerId); }
  };
  const move = (e: React.PointerEvent) => {
    const g = drag.current;
    if (!g) return;
    const longe = Math.hypot(e.clientX - g.x, e.clientY - g.y) > 6;
    if (!g.id || palco.current?.ctl.enabled) { if (longe) g.id = '-'; return; }
    if (!g.mexeu && !longe) return;
    g.mexeu = true;
    const m = dr.current.mods.find((x) => x.id === g.id), c = palco.current!.chao(e.clientX, e.clientY), l = m && c && lugarPerto(m, c, g.pega);
    if (m && l) { g.l = l; palco.current!.mover(m.id, l, dr.current.sala); }
  };
  const solta = () => {
    const g = drag.current;
    drag.current = null;
    if (palco.current) palco.current.ctl.enabled = true;
    if (!g || g.id === '-') return;
    if (!g.id) { setSel(null); return; }
    if (g.l) { setD({ ...dr.current, mods: dr.current.mods.map((m) => (m.id === g.id ? { ...m, ...g.l! } : m)) }); setSel({ mod: g.id }); setAba((a) => (a === 'materiais' ? 'modulo' : a)); return; }
    // Clique: escolhe o módulo; na aba Peças, escolhe a peça.
    setSel(aba === 'pecas' ? { mod: g.id, ref: g.ref } : { mod: g.id });
    if (aba === 'materiais') setAba('modulo');
  };

  // ---------- Ações ----------
  const muda = (q: Partial<Modulo3D>, k?: string) => {
    if (!cur) return;
    let m = { ...cur, ...q };
    // Mudou a largura: continua encostado no canto da direita, se já estava.
    if (q.l != null && q.s == null) {
      const w = paredes(d.sala).find((x) => x.i === m.parede), v = vaoLivre(cur, d);
      if (w && v && m.s + m.l > v.s + v.l + 0.5 && m.l <= v.l) m = { ...m, s: Math.round((v.s + v.l - m.l) * 10) / 10 };
    }
    setD({ ...d, mods: d.mods.map((x) => (x.id === cur.id ? m : x)) }, k && cur.id + k);
  };
  const apagar = () => { if (cur) { setD({ ...d, mods: d.mods.filter((m) => m.id !== cur.id) }); setSel(null); } };
  const duplicar = () => {
    if (!cur) return;
    const n = Math.max(...d.mods.map((m) => m.n)) + 1, w = paredes(d.sala).find((x) => x.i === cur.parede), u = cur.s + cur.l * 1.5;
    por({ ...cur, id: Math.random().toString(36).slice(2, 10), n }, w && { x: w.a.x + w.dir.x * u, y: w.a.y + w.dir.y * u });
  };
  // Salva sozinho pouco depois da última mudança (e ao sair da tela). Um de cada vez, sempre por cima da própria versão.
  const revR = useRef(p0.rev), salvoR = useRef(salvo), fila = useRef<Promise<unknown>>(Promise.resolve());
  const [conflito, setConflito] = useState(false);
  const salvar = (): Promise<number | null> => {
    const n = nome.trim() || p0.name, foto = JSON.stringify([d, nome, cliente]), corpo = { name: n, client: cliente.trim() || null, data: d };
    const r = fila.current.then(async () => {
      if (trava || foto === salvoR.current) return revR.current;
      try {
        revR.current = (await api.put<{ rev: number }>(`/projetos-3d/${p0.id}`, { rev: revR.current, ...corpo })).rev;
        salvoR.current = foto;
        setSalvo(foto); setErr(null);
        localStorage.setItem(ULTIMOS, JSON.stringify({ mats: d.mats, ferr: d.ferr }));
        return revR.current;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) setConflito(true);
        setErr((e as Error).message);
        return null;
      }
    });
    fila.current = r;
    return r;
  };
  const sai = useRef(salvar);
  sai.current = salvar;
  useEffect(() => {
    if (!sujo || conflito) return;
    const t = setTimeout(() => void sai.current(), 2500);
    return () => clearTimeout(t);
  }, [agora, sujo, conflito]);
  useEffect(() => () => { void sai.current(); }, []);
  const produzir = async () => {
    setBusy('Gerando as peças…');
    const r = await salvar();
    if (r == null) { setBusy(null); return; }
    try {
      const x = await api.post<{ projectId: string }>(`/projetos-3d/${p0.id}/produzir`, { rev: r });
      nav(`/dinabox/${x.projectId}`);
    } catch (e) { setErr((e as Error).message); setJanela(null); } finally { setBusy(null); }
  };
  const blender = async () => {
    setBusy('Fazendo o arquivo…'); setErr(null);
    try {
      const { arquivoGlb } = await import('./scene');
      const u = URL.createObjectURL(await arquivoGlb(d, base.mats, { aberto: todos, puxador: !!d.ferr.puxador }));
      baixar(u, `${p0.code} ${nome}.glb`);
      setTimeout(() => URL.revokeObjectURL(u), 10_000);
    } catch (e) { setErr(`Não deu para fazer o arquivo. ${(e as Error).message}`); } finally { setBusy(null); }
  };

  // Fechar a aba antes de salvar: avisa.
  useEffect(() => {
    if (!sujo) return;
    const f = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', f);
    return () => window.removeEventListener('beforeunload', f);
  }, [sujo]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const c = e.ctrlKey || e.metaKey, t = e.key.toLowerCase();
      if (c && t === 's') { e.preventDefault(); void salvar(); return; }
      if (janela || (e.target as HTMLElement)?.closest?.('input,select,textarea')) return;
      if (c && t === 'z') { e.preventDefault(); voltar(e.shiftKey ? 'depois' : 'antes'); }
      else if (c && t === 'y') { e.preventDefault(); voltar('depois'); }
      else if (c && t === 'd') { e.preventDefault(); duplicar(); }
      else if (e.key === 'Delete') apagar();
      else if (e.key === 'Escape') { if (sel) setSel(null); else setCheia(false); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const ws = paredes(d.sala);
  return (
    <div className={cheia ? 'p3 cheia' : 'p3'}>
      <div className="p3-topo">
        <Link to="/projetos-3d" className="btn">← Voltar</Link>
        <span className="p3-cod">{p0.code}</span>
        <input className="p3-nome" value={nome} disabled={!!trava} maxLength={120} onChange={(e) => setNome(e.target.value)} aria-label="Nome do projeto" placeholder="Nome do projeto" />
        <input className="p3-cli" value={cliente} disabled={!!trava} maxLength={120} onChange={(e) => setCliente(e.target.value)} aria-label="Cliente" placeholder="Cliente" />
        <span className="p3-esp" />
        {!trava && <><button onClick={() => voltar('antes')} disabled={!hist.current.antes.length} title="Desfazer (Ctrl+Z)" aria-label="Desfazer">↶</button>
          <button onClick={() => voltar('depois')} disabled={!hist.current.depois.length} title="Refazer (Ctrl+Y)" aria-label="Refazer">↷</button>
          <button className={sujo ? 'primary' : ''} disabled={!sujo || conflito} onClick={() => void salvar()} title="Salva sozinho; use para salvar agora (Ctrl+S)">{sujo ? '💾 Salvar' : '✓ Salvo'}</button></>}
        <button className="ok-solid" disabled={!!busy || !d.mods.length || !!trava} onClick={() => setJanela('produzir')}>🏭 Mandar para a produção</button>
      </div>
      {trava && <div className="alert info">{trava} {p0.projectId && <Link to={`/dinabox/${p0.projectId}`}>Ver na produção</Link>}</div>}
      <ErrorBox error={err} />
      <div className="p3-corpo">
        <aside className="p3-lib">
          <button className="primary" disabled={!!trava} onClick={() => setJanela('paredes')}>📐 Paredes</button>
          <b>Balcões</b>
          <div className="p3-grade">
            {PRONTOS.map((x) => (
              <button key={x.k} disabled={!!trava} draggable={!trava} onDragStart={(e) => { e.dataTransfer.setData('text/x-p3', x.k); e.dataTransfer.effectAllowed = 'copy'; }} onClick={() => colocar(x)} title="Clique para colocar ou arraste para a parede">
                <Mini m={criar(x, 1)} /><span>{x.nome}</span><small className="muted">{x.m.l} mm</small>
              </button>
            ))}
          </div>
          {d.mods.length > 0 && <>
            <b>No projeto</b>
            <div className="p3-mods">
              {calc.map(({ m, avisos: av }) => <button key={m.id} className={sel?.mod === m.id ? 'on' : ''} onClick={() => { setSel({ mod: m.id }); setAba((a) => (a === 'materiais' ? 'modulo' : a)); }}>
                <b>M{m.n}</b><span>{m.nome}</span><small>{m.l}</small>{av.length > 0 && <i className={av.some((a) => a.nivel === 'erro') ? 'erro' : ''} title={av.map((a) => a.txt).join('\n')}>!</i>}</button>)}
            </div></>}
        </aside>

        <div className="p3-palco" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
          onDrop={(e) => { e.preventDefault(); const x = PRONTOS.find((q) => q.k === e.dataTransfer.getData('text/x-p3')); if (x) colocar(x, palco.current?.chao(e.clientX, e.clientY)); }}>
          <div ref={host} className="p3-tela" onPointerDown={desce} onPointerMove={move} onPointerUp={solta} onPointerCancel={solta} />
          <div className="p3-vistas">
            <button onClick={() => palco.current?.ver(d.sala)}>🏠 Tudo</button>
            <button onClick={() => palco.current?.ver(d.sala, 'cima')}>⬇ De cima</button>
            {ws.length > 0 && <select value="" aria-label="Ver uma parede de frente" onChange={(e) => palco.current?.ver(d.sala, Number(e.target.value))}><option value="" disabled>De frente…</option>{ws.map((w) => <option key={w.i} value={w.i}>Parede {w.i + 1}</option>)}</select>}
            {cur && <button onClick={() => palco.current?.perto(cur.id)}>🔍 M{cur.n}</button>}
            <button className="p3-cheia" onClick={() => setCheia(!cheia)}>⛶ {cheia ? 'Sair da tela cheia' : 'Tela cheia'}</button>
          </div>
          <div className="p3-modo">
            <button className={todos ? 'on' : ''} onClick={() => { setTodos(!todos); setAbertos([]); setExplodir(false); }}>🚪 {todos ? 'Fechar' : 'Abrir'} portas</button>
            <button className={explodir ? 'on' : ''} onClick={() => { setExplodir(!explodir); setTodos(false); setAbertos([]); }}>💥 Separar peças</button>
            <button disabled={!d.mods.length} onClick={() => setJanela('imagem')}>📷 Imagem</button>
            <button disabled={!d.mods.length || !!busy} onClick={blender} title="Arquivo 3D (.glb) para abrir no Blender">🧊 Blender</button>
          </div>
          {(busy || dica) && <div className="p3-dica" onClick={() => setDica(null)}>{busy ?? dica}</div>}
          <div className="p3-conta"><span><b>{d.mods.length}</b> módulos</span><span><b>{nPecas}</b> peças</span>
            {semMat && d.mods.length > 0 ? <button className="erro" onClick={() => setAba('materiais')}>⚠ Escolha os materiais</button>
              : avisos.length > 0 && <button className={erros.length ? 'erro' : ''} onClick={() => { const a = erros[0] ?? avisos[0]; setSel({ mod: a.mod }); setAba('modulo'); }}>⚠ {erros.length ? `${erros.length} para corrigir` : `${avisos.length} ${avisos.length > 1 ? 'avisos' : 'aviso'}`}</button>}</div>
        </div>

        <aside className="p3-lado">
          <div className="tabs">
            {([['modulo', 'Módulo'], ['pecas', `Peças (${cur ? calc.find((r) => r.m.id === cur.id)?.pecas.length ?? 0 : nPecas})`], ['materiais', 'Materiais']] as [Aba, string][]).map(([k, t]) => <button key={k} className={aba === k ? 'on' : ''} onClick={() => { setAba(k); if (k !== 'pecas' && sel?.ref) setSel({ mod: sel.mod }); }}>{t}</button>)}
          </div>
          {aba === 'modulo' && (cur
            ? <Props m={cur} d={d} base={base} trava={!!trava} avisos={avisos.filter((a) => a.mod === cur.id)} muda={muda} aberto={todos || abertos.includes(cur.id)}
                onAbrir={() => { setExplodir(false); if (todos) { setTodos(false); setAbertos(d.mods.filter((m) => m.id !== cur.id).map((m) => m.id)); } else setAbertos(abertos.includes(cur.id) ? abertos.filter((x) => x !== cur.id) : [...abertos, cur.id]); }}
                onDup={duplicar} onApagar={apagar} onIgualar={() => setD({ ...d, mods: d.mods.map((m) => ({ ...m, a: cur.a, rodape: cur.rodape, p: m.tipo === 'gavetas' ? Math.max(cur.p, 460) : cur.p, folgaTopo: cur.folgaTopo })) })} />
            : <p className="muted">{fone ? 'Toque num balcão do desenho para ver as medidas. Com ele escolhido, arraste para mudar de lugar.' : 'Clique num balcão do desenho para mudar as medidas, ou arraste para mudar de lugar. Para girar a vista, arraste no vazio.'}</p>)}
          {aba === 'pecas' && <>
            {sel?.ref && <DetalhePeca calc={calc} mod={sel.mod} peca={sel.ref} />}
            {!sel?.ref && nPecas > 0 && <p className="muted small">Clique numa peça, aqui ou no desenho, para ver as medidas e os furos.</p>}
            {cur && <button className="link small" onClick={() => setSel(null)}>ver as peças de todos os módulos</button>}
            <ListaPecas calc={calc} mod={sel?.mod ?? null} peca={sel?.ref} onPeca={(mod, ref) => setSel({ mod, ref })} />
            {!nPecas && <p className="muted">Nenhuma peça ainda. Coloque um balcão{erros.length ? ' e corrija os avisos' : ''}.</p>}
          </>}
          {aba === 'materiais' && <Materiais d={d} base={base} trava={!!trava} setD={setD} />}
        </aside>
      </div>

      {janela === 'paredes' && <Paredes d={d} novo={p0.rev === 1 && !d.mods.length && d.sala === inicial.sala} onClose={() => setJanela(null)} onSave={(n) => { setD(n); setJanela(null); palco.current?.ver(n.sala); setDica('Ambiente criado. Agora coloque os balcões.'); }} />}
      {janela === 'imagem' && palco.current && <Imagem d={d} mats={base.mats} palco={palco.current} vista={vista} nome={`${p0.code} ${nome}`} onClose={() => setJanela(null)} />}
      {janela === 'produzir' && (
        <Modal title="Mandar para a produção" onClose={() => setJanela(null)} actions={<><button onClick={() => setJanela(null)}>Cancelar</button><button className="ok-solid" disabled={!!busy || erros.length > 0} onClick={produzir}>{busy ?? '✓ Gerar as peças'}</button></>}>
          {erros.length > 0 ? <>
            <div className="alert err">Corrija antes de mandar:</div>
            <ul>{erros.map((a, i) => <li key={i}><button className="link" onClick={() => { setSel({ mod: a.mod }); setAba('modulo'); setJanela(null); }}>M{a.n}</button>: {a.txt}</li>)}</ul>
          </> : <>
            <p>Vão <b>{d.mods.length} módulos</b> e <b>{nPecas} peças</b>, com fitas e furos, para a tela do projeto <b>{p0.code}</b>. Lá você manda para a aprovação dos chefes e depois cria o lote, igual aos projetos do Dinabox.</p>
            {avisos.length > 0 && <div className="alert warn">{avisos.map((a) => `M${a.n}: ${a.txt}`).join(' ')}</div>}
            {faltaFerr(d).length > 0 && <div className="alert warn">Sem {faltaFerr(d).join(', ')} no projeto: não vão entrar na lista do que pedir. Escolha na aba Materiais se quiser.</div>}
            <p className="muted small">Enquanto ninguém aprovou, dá para mudar o projeto e mandar de novo.</p>
          </>}
          <ErrorBox error={err} />
        </Modal>
      )}
    </div>
  );
}

const FERR: { k: FerrKey; nome: string; re: RegExp; usa: (d: Projeto3D) => boolean }[] = [
  { k: 'dobradica', nome: 'Dobradiça', re: /dobradi/i, usa: (d) => d.mods.some((m) => m.tipo === 'portas') },
  { k: 'corredica', nome: 'Corrediça (450 mm)', re: /corredi|telesc/i, usa: (d) => d.mods.some((m) => m.tipo === 'gavetas') },
  { k: 'puxador', nome: 'Puxador', re: /puxador|perfil|al[cç]a/i, usa: () => false },
  { k: 'rodape', nome: 'Rodapé', re: /rodap/i, usa: () => false },
];
const faltaFerr = (d: Projeto3D) => FERR.filter((f) => f.usa(d) && !d.ferr[f.k]).map((f) => f.nome.split(' (')[0].toLowerCase());

function SelMat({ mats, value, vazio, disabled, onChange, de, ate }: { mats: Mat3D[]; value: string; vazio: string; disabled: boolean; onChange: (v: string) => void; de: number; ate: number }) {
  const op = mats.filter((m) => (m.esp >= de && m.esp <= ate) || m.id === value);
  const fab = [...new Set(op.map((m) => m.fabricante ?? ''))].sort();
  return (
    <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{vazio}</option>
      {fab.map((f) => { const xs = op.filter((m) => (m.fabricante ?? '') === f).map((m) => <option key={m.id} value={m.id}>{m.nome} {m.esp} mm</option>); return f ? <optgroup key={f} label={f}>{xs}</optgroup> : xs; })}
    </select>
  );
}

function Materiais({ d, base, trava, setD }: { d: Projeto3D; base: Base; trava: boolean; setD: (d: Projeto3D) => void }) {
  const mat = (k: 'caixa' | 'frente' | 'fundo') => (v: string) => setD({ ...d, mats: { ...d.mats, [k]: v } });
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
      <b>Ferragens</b>
      {FERR.map((f) => {
        const xs = base.prods.filter((p) => f.re.test(p.name) || p.id === d.ferr[f.k]);
        return <label key={f.k} className="f">{f.nome}<select value={d.ferr[f.k] ?? ''} disabled={trava} onChange={(e) => { const { [f.k]: _, ...r } = d.ferr; setD({ ...d, ferr: e.target.value ? { ...r, [f.k]: e.target.value } : r }); }}>
          <option value="">Não pedir</option>{xs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>;
      })}
      <p className="muted small">As listas vêm de Estoque › Materiais e do Cadastro de produtos.</p>
    </div>
  );
}

function Props({ m, d, base, trava, avisos, muda, aberto, onAbrir, onDup, onApagar, onIgualar }: {
  m: Modulo3D; d: Projeto3D; base: Base; trava: boolean; avisos: { nivel: string; txt: string }[]; muda: (q: Partial<Modulo3D>, k?: string) => void; aberto: boolean;
  onAbrir: () => void; onDup: () => void; onApagar: () => void; onIgualar: () => void;
}) {
  const ws = paredes(d.sala), w = ws.find((x) => x.i === m.parede), v = vaoLivre(m, d);
  const num = (t: string, k: 'l' | 'a' | 'p' | 's' | 'rodape' | 'travLarg' | 'gavetas' | 'prateleiras', max = 5000) => <label className="f">{t}<Num value={m[k]} max={max} disabled={trava} onChange={(x) => muda({ [k]: k === 'gavetas' || k === 'prateleiras' ? Math.round(x) : x })} /></label>;
  return (
    <fieldset className="p3-form" disabled={trava}>
      <div className="p3-mt"><b>M{m.n}</b><input value={m.nome} maxLength={60} onChange={(e) => muda({ nome: e.target.value }, 'nome')} aria-label="Nome do módulo" /></div>
      {avisos.map((a, i) => <div key={i} className={`alert small ${a.nivel === 'erro' ? 'err' : 'warn'}`}>{a.txt}</div>)}
      <div className="p3-tres">{num('Largura', 'l')}{num('Altura', 'a')}{num('Fundo', 'p')}</div>
      <div className="p3-linha">
        {v && Math.abs(v.l - m.l) > 0.5 && v.l >= 200 && v.l <= 1200 && <button type="button" onClick={() => muda({ s: v.s, l: v.l })} title="Largura igual ao espaço livre entre os vizinhos">↔ Encher o vão ({v.l.toLocaleString('pt-BR')})</button>}
        {d.mods.length > 1 && <button type="button" onClick={onIgualar} title="Copia altura, profundidade, rodapé e folga deste para os outros">Igualar os outros a este</button>}
      </div>
      {m.tipo === 'portas' ? (
        <div className="p3-tres">
          <label className="f">Portas<select value={m.portas} onChange={(e) => muda({ portas: Number(e.target.value) as 1 | 2 })}><option value={1}>1</option><option value={2}>2</option></select></label>
          {m.portas === 1 && <label className="f">Dobradiça<select value={m.lado} onChange={(e) => muda({ lado: e.target.value as 'e' | 'd' })}><option value="e">Esquerda</option><option value="d">Direita</option></select></label>}
          {num('Prateleiras', 'prateleiras', 5)}
        </div>
      ) : (
        <div className="p3-tres">{num('Gavetas', 'gavetas', 6)}
          <label className="f">Lateral mais baixa que a frente<Num value={m.folgaGaveta ?? GAVETA_FOLGA0} min={54} max={150} disabled={trava} onChange={(x) => muda({ folgaGaveta: x })} /></label></div>
      )}
      <div className="p3-duas">
        <label className="f">Parede<select value={w ? m.parede : ''} onChange={(e) => { const i = Number(e.target.value), s = encaixa(m, i, 0, d); muda({ parede: i, s: s ?? 0 }); }}>{!w && <option value="" disabled>Sem parede</option>}{ws.map((x) => <option key={x.i} value={x.i}>Parede {x.i + 1}</option>)}</select></label>
        {num('Distância do começo', 's', 30000)}
      </div>
      <details>
        <summary>Construção</summary>
        <div className="p3-duas">
          {num('Rodapé', 'rodape', 400)}
          <label className="f">Folga em cima da frente<Num value={m.folgaTopo} max={60} disabled={trava} onChange={(x) => muda({ folgaTopo: x })} /></label>
          {m.tipo === 'portas' && <label className="f">Travessa da frente<select value={m.travFrente} onChange={(e) => muda({ travFrente: e.target.value as 'pe' | 'deitada' })}><option value="pe">Em pé</option><option value="deitada">Deitada</option></select></label>}
          {num('Largura da travessa', 'travLarg', 500)}
          <label className="f">Fundo<select value={m.fundo} onChange={(e) => muda({ fundo: e.target.value as 'sem' | 'sobreposto' })}><option value="sem">Sem fundo</option><option value="sobreposto">Com fundo 6 mm</option></select></label>
          <label className="p3-ck"><input type="checkbox" checked={m.travTras} onChange={(e) => muda({ travTras: e.target.checked })} />Travessa atrás</label>
        </div>
        <label className="f">Caixa deste módulo<SelMat mats={base.mats} de={15} ate={18} value={m.matCaixa ?? ''} vazio="Igual ao projeto" disabled={trava} onChange={(x) => muda({ matCaixa: x || undefined })} /></label>
        <label className="f">Frente deste módulo<SelMat mats={base.mats} de={15} ate={25} value={m.matFrente ?? ''} vazio="Igual ao projeto" disabled={trava} onChange={(x) => muda({ matFrente: x || undefined })} /></label>
      </details>
      <div className="p3-linha">
        <button type="button" onClick={onAbrir}>🚪 {aberto ? 'Fechar' : 'Abrir'}</button>
        <button type="button" onClick={onDup} title="Ctrl+D">⧉ Duplicar</button>
        <button type="button" className="danger" onClick={onApagar} title="Tecla Delete">🗑 Tirar</button>
      </div>
    </fieldset>
  );
}

/** Frente do balcão em miniatura. */
function Mini({ m }: { m: Modulo3D }) {
  const k = 60 / 1000, w = m.l * k, h = m.a * k, x = (70 - w) / 2, y = 6;
  return (
    <svg viewBox="0 0 70 58" aria-hidden>
      <rect x={x} y={y} width={w} height={h} rx={0.6} /><rect x={x + 1} y={y + h} width={w - 2} height={5} className="ro" />
      {m.tipo === 'gavetas' ? Array.from({ length: m.gavetas }, (_, i) => <g key={i}><line x1={x} x2={x + w} y1={y + (h * i) / m.gavetas} y2={y + (h * i) / m.gavetas} /><line x1={35 - w / 8} x2={35 + w / 8} y1={y + (h * i) / m.gavetas + 3} y2={y + (h * i) / m.gavetas + 3} className="px" /></g>)
        : <>{m.portas === 2 && <line x1={35} x2={35} y1={y} y2={y + h} />}{(m.portas === 2 ? [32, 38] : [x + w - 3]).map((q) => <line key={q} x1={q} x2={q} y1={y + 4} y2={y + 13} className="px" />)}</>}
    </svg>
  );
}
