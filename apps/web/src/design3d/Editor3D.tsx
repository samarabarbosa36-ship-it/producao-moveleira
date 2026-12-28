import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { encaixa, type FerrKey, GAVETA_FOLGA0, type Mat3D, type Modulo3D, paredes, type Prod3D, type Projeto3D, vaoLivre } from '../../../api/src/design3d/engine';
import { api, ApiError } from '../api';
import { usePhone } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { Ajuda, Barra, DICA, type Ferramenta, TECLA } from './Barra';
import { criar, PRONTOS, type Pronto } from './biblioteca';
import { baixar, Imagem } from './Imagem';
import { cabem, desloca, encaixaJuntos, lerDigitado, type Lugar, lugarPerto } from './mover';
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
  if (err) return <div className="p3"><div className="p3-topo"><Link to="/projetos-3d" className="btn">← Projetos 3D</Link></div><ErrorBox error={err} /></div>;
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

/** Escolhido: o balcão (e a peça) do painel; em "mais", os outros balcões escolhidos junto. */
type Sel = { mod: string; ref?: string; mais?: string[] } | null;
const idsDe = (s: Sel) => (s ? [s.mod, ...(s.mais ?? [])] : []);
const selDe = (ids: string[]): Sel => (ids.length ? { mod: ids[0], ...(ids.length > 1 ? { mais: ids.slice(1) } : {}) } : null);
const novoId = () => Math.random().toString(36).slice(2, 10);
const PAINEIS = 'p3d.paineis'; // painéis fechados neste computador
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
  const [ferr, setFerr0] = useState<Ferramenta>('selecionar'), [ajuda, setAjuda] = useState(false);
  const [fechado, setFechado0] = useState(() => localStorage.getItem(PAINEIS) ?? ''); // "e", "d" ou "ed"
  const setFechado = (k: string) => { const n = fechado.includes(k) ? fechado.replace(k, '') : fechado + k; setFechado0(n); localStorage.setItem(PAINEIS, n); };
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
  const ids = idsDe(sel), cur = ids.length === 1 ? d.mods.find((m) => m.id === ids[0]) ?? null : null;
  const avisos = calc.flatMap((r) => r.avisos.map((a) => ({ ...a, mod: r.m.id, n: r.m.n })));
  const erros = avisos.filter((a) => a.nivel === 'erro');
  const semMat = !d.mats.caixa || !d.mats.frente;
  const nPecas = calc.reduce((s, r) => s + r.pecas.length, 0);

  // ---------- Palco ----------
  const host = useRef<HTMLDivElement>(null), palco = useRef<Palco | null>(null);
  useEffect(() => {
    const s = criarPalco(host.current!, true);
    palco.current = s;
    s.ver(dr.current.sala);
    void s.mostrar(dr.current, base.mats).then(() => palco.current === s && s.ver(dr.current.sala)); // com tudo na tela, enquadra justo
    return () => { s.fim(); palco.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const vista = { aberto: todos, abertos, explodir: explodir ? 0.35 : 0, puxador: !!d.ferr.puxador, tampo: d.tampo, so: explodir ? sel?.mod : undefined };
  useEffect(() => { palco.current?.mostrar(d, base.mats, vista); }, [d, todos, abertos, explodir, explodir && sel?.mod]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { palco.current?.destacar(sel?.ref ? [sel] : idsDe(sel).map((mod) => ({ mod }))); }, [sel]);
  useEffect(() => { if (!dica) return; const t = setTimeout(() => setDica(null), 6000); return () => clearTimeout(t); }, [dica]);
  useEffect(() => { const i = idsDe(sel), n = i.filter((x) => d.mods.some((m) => m.id === x)); if (n.length < i.length) setSel(selDe(n)); }, [d, sel]);

  const colocar = (p: Pronto, q?: { x: number; y: number } | null) => {
    const D = dr.current, n = Math.max(0, ...D.mods.map((m) => m.n)) + 1, m = criar(p, n);
    // Mesmas alturas do último balcão colocado, para a cozinha sair alinhada.
    const ref = D.mods.at(-1);
    if (ref) Object.assign(m, { a: ref.a, p: m.tipo === 'gavetas' ? Math.max(ref.p, 460) : ref.p, rodape: ref.rodape, folgaTopo: ref.folgaTopo });
    por(m, q);
  };
  const por = (m: Modulo3D, q?: { x: number; y: number } | null) => {
    const D = dr.current;
    let l = q ? lugarPerto(m, q, null, D) : null;
    // Sem lugar escolhido: continua na parede do último balcão; senão começa pela maior parede (no empate, a do fundo).
    const ult = D.mods.at(-1)?.parede, ordem = paredes(D.sala).sort((a, b) => Number(b.i === ult) - Number(a.i === ult) || Math.round(b.comp - a.comp) || a.a.y + a.b.y - b.a.y - b.b.y);
    if (!l) for (const w of ordem) { const s = encaixa(m, w.i, 0, D); if (s != null) { l = { parede: w.i, s }; break; } }
    if (!l) { setDica('Não há espaço livre nas paredes para este balcão. Diminua a largura ou aumente a parede.'); return; }
    setD({ ...D, mods: [...D.mods, { ...m, ...l }] });
    setSel({ mod: m.id });
    setAba(semMat ? 'materiais' : 'modulo');
    setDica(semMat ? 'Escolha ao lado o material da caixa e das frentes.' : fone ? `M${m.n} colocado. Arraste no desenho para mudar de lugar.` : `M${m.n} colocado. Para mudar de lugar, aperte M.`);
  };

  // Com o dedo: arrastar gira a vista; o balcão escolhido anda quando é arrastado.
  const drag = useRef<{ id: string; pega: number; x: number; y: number; mexeu: boolean; l: { parede: number; s: number } | null; ref?: string } | null>(null);
  const toca = (e: React.PointerEvent) => {
    if (e.button !== 0 || !palco.current) return;
    const h = palco.current.pegar(e.clientX, e.clientY);
    drag.current = { id: '', pega: 0, x: e.clientX, y: e.clientY, mexeu: false, l: null };
    if (!h) return;
    const m = dr.current.mods.find((x) => x.id === h.mod), w = m && paredes(dr.current.sala).find((x) => x.i === m.parede), c = palco.current.chao(e.clientX, e.clientY);
    const anda = m && w && !trava && sel?.mod === m.id;
    drag.current = { ...drag.current, id: h.mod, ref: h.ref, pega: w && c ? (c.x - w.a.x) * w.dir.x + (c.y - w.a.y) * w.dir.y - m!.s : 0, mexeu: !anda };
    if (anda) { palco.current.ctl.enabled = false; (e.target as HTMLElement).setPointerCapture?.(e.pointerId); }
  };
  const arrasta = (e: React.PointerEvent) => {
    const g = drag.current;
    if (!g) return;
    const longe = Math.hypot(e.clientX - g.x, e.clientY - g.y) > 6;
    if (!g.id || palco.current?.ctl.enabled) { if (longe) g.id = '-'; return; }
    if (!g.mexeu && !longe) return;
    g.mexeu = true;
    const m = dr.current.mods.find((x) => x.id === g.id), c = palco.current!.chao(e.clientX, e.clientY), l = m && c && lugarPerto(m, c, g.pega, dr.current);
    if (m && l) { g.l = l; palco.current!.mover(m.id, l, dr.current.sala); }
  };
  const larga = () => {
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

  // ---------- Ferramentas do mouse, como no SketchUp ----------
  type Mov = {
    ids: string[]; de: Modulo3D[]; D0: Projeto3D; copia: boolean; presa: boolean; auto: boolean;
    h: number; c0: { x: number; y: number }; p0: { x: number; y: number; z: number }; x: number; y: number; para: Modulo3D[] | null; q: number;
  };
  const mov = useRef<Mov | null>(null), feito = useRef<Mov | null>(null); // andando agora; e o último, que ainda aceita outra medida
  const caixa = useRef<{ x: number; y: number; ids: string[]; modo: 'novo' | 'soma' | 'troca' } | null>(null);
  const trena = useRef<{ x: number; y: number; z: number } | null>(null), laco = useRef<HTMLDivElement>(null), medida = useRef<HTMLOutputElement>(null), digitado = useRef('');
  const mostra = (t: string) => { if (medida.current) medida.current.value = t; };
  const emMm = (v: number) => `${(Math.round(v * 10) / 10).toLocaleString('pt-BR')} mm`;
  const V3 = (p: { x: number; y: number; z: number }) => palco.current!.cam.position.clone().set(p.x, p.y, p.z);

  const cancela = () => {
    const g = mov.current, s = palco.current;
    if (g && s) { s.copiar([]); g.de.forEach((m) => s.mover(m.id, m, g.D0.sala)); }
    mov.current = null; caixa.current = null; trena.current = null; digitado.current = '';
    s?.linha(null); mostra('');
    if (laco.current) laco.current.hidden = true;
  };
  const usar = (f: Ferramenta) => {
    cancela(); feito.current = null;
    setFerr0(f);
    palco.current?.ferramenta(f === 'girar' || f === 'mao' || f === 'zoom' ? f : null);
  };
  /** Quem fica parado enquanto estes andam (copiando, os originais também). */
  const parados = (g: Mov) => (g.copia ? g.D0.mods : g.D0.mods.filter((m) => !g.ids.includes(m.id)));
  const desenhaMov = (g: Mov) => {
    const s = palco.current!, a = g.de[0], b = g.para?.[0] ?? a, ws = paredes(g.D0.sala);
    (g.para ?? g.de).forEach((m, i) => s.mover(g.de[i].id, m, g.D0.sala));
    const pos = (m: Modulo3D) => { const w = ws.find((x) => x.i === m.parede)!; return { x: w.a.x + w.dir.x * m.s, y: w.a.y + w.dir.y * m.s }; };
    const pa = pos(a), pb = pos(b), dx = pb.x - pa.x, dy = pb.y - pa.y;
    // Vermelho e verde, como os eixos do SketchUp; preto quando anda torto.
    const cor = Math.abs(dy) < 1 ? 0xdc2626 : Math.abs(dx) < 1 ? 0x16a34a : 0x111827;
    s.linha(V3(g.p0), V3({ x: g.p0.x + dx / 1000, y: g.p0.y, z: g.p0.z + dy / 1000 }), cor);
    if (!digitado.current) mostra(emMm(Math.hypot(dx, dy)));
  };
  const levaMov = (g: Mov, x: number, y: number, presa = g.presa) => {
    const c = palco.current!.chao(x, y, g.h);
    if (!c) return;
    const D = { ...g.D0, mods: parados(g) }, a = g.de[0], w = paredes(D.sala).find((q) => q.i === a.parede)!;
    const q = (c.x - g.c0.x) * w.dir.x + (c.y - g.c0.y) * w.dir.y;
    if (g.de.length === 1) {
      const l: Lugar | null = lugarPerto({ ...a, id: '' }, c, (g.c0.x - w.a.x) * w.dir.x + (g.c0.y - w.a.y) * w.dir.y - a.s, D, presa ? a.parede : undefined);
      if (l) { g.para = [{ ...a, ...l }]; g.q = l.parede === a.parede ? l.s - a.s : 0; }
    } else {
      const v = encaixaJuntos(g.de, q, D, D.mods);
      if (v != null) { g.para = desloca(g.de, v); g.q = v; }
    }
    desenhaMov(g);
  };
  /** Fica onde está: grava de uma vez só (um Desfazer volta tudo). */
  const poeMov = (g: Mov, listas: Modulo3D[][], refaz = false) => {
    if (refaz) { hist.current.antes = hist.current.antes.slice(0, -1); dr.current = g.D0; }
    let n = Math.max(0, ...g.D0.mods.map((m) => m.n));
    const novos = g.copia ? listas.flatMap((l) => l.map((m) => ({ ...m, id: novoId(), n: ++n }))) : listas[0];
    setD({ ...g.D0, mods: g.copia ? [...g.D0.mods, ...novos] : g.D0.mods.map((m) => novos.find((x) => x.id === m.id) ?? m) });
    if (g.copia) setSel(selDe(novos.map((m) => m.id))); else setSel(g.auto ? null : selDe(g.ids));
  };
  const terminaMov = () => {
    const g = mov.current, s = palco.current;
    if (!g || !s) return;
    mov.current = null; digitado.current = '';
    s.linha(null); s.copiar([]);
    if (!g.para || g.para.every((m, i) => m.parede === g.de[i].parede && m.s === g.de[i].s)) { g.de.forEach((m) => s.mover(m.id, m, g.D0.sala)); mostra(''); if (g.auto) setSel(null); return; }
    poeMov(g, [g.para]);
    feito.current = g;
  };
  /** Medida digitada + Enter: durante o movimento ou logo depois dele. */
  const aplicaDigitado = () => {
    const g = mov.current ?? feito.current, v = lerDigitado(digitado.current), agora = !!mov.current;
    digitado.current = '';
    if (!g) { mostra(''); return; }
    const volta = (t: string) => { setDica(t); mostra(g.q ? emMm(Math.abs(g.q)) : ''); };
    if (!v) { volta('Não entendi a medida. Digite só o número, em milímetros.'); return; }
    const D = { ...g.D0, mods: parados(g) }, cabe = (l: Modulo3D[][]) => cabem(l.flat().map((m, i) => ({ ...m, id: `novo${i}` })), D, D.mods);
    if ('mm' in v) {
      const q = v.mm * (g.q < 0 ? -1 : 1), para = desloca(g.de, q);
      if (!cabe([para])) { volta(`Não cabe ${emMm(Math.abs(v.mm))} para esse lado: bate em outro balcão ou passa da parede.`); return; }
      g.para = para; g.q = q;
      if (agora) { palco.current?.linha(null); palco.current?.copiar([]); mov.current = null; feito.current = g; }
      poeMov(g, [para], !agora);
      mostra(emMm(Math.abs(q)));
      return;
    }
    if (agora || !g.copia || !g.q || g.para!.some((m, i) => m.parede !== g.de[i].parede)) { volta('Para fazer várias cópias: copie o primeiro (M, Ctrl, clique), depois digite 3x e Enter.'); return; }
    const n = 'vezes' in v ? v.vezes : v.divide, passo = 'vezes' in v ? g.q : g.q / n;
    const l = Array.from({ length: n }, (_, i) => desloca(g.de, passo * (i + 1)));
    if (!cabe(l)) { volta(`Não cabem ${n} cópias nesse espaço.`); return; }
    poeMov(g, l, true);
    mostra('vezes' in v ? `${n}x` : `/${n}`);
  };

  const desce = (e: React.PointerEvent) => {
    const s = palco.current;
    if (e.button !== 0 || !s || s.mexendo) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    const h = s.pegar(e.clientX, e.clientY);
    if (ferr === 'selecionar') {
      const modo = e.ctrlKey && !e.shiftKey ? 'soma' : e.shiftKey ? 'troca' : 'novo';
      caixa.current = { x: e.clientX, y: e.clientY, ids: modo === 'novo' ? [] : ids, modo };
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    } else if (ferr === 'apagar') { if (h) apagar([h.mod]); }
    else if (ferr === 'medir') {
      const p = s.ponto(e.clientX, e.clientY)?.p;
      if (!p) return;
      if (trena.current) { const t = emMm(p.distanceTo(V3(trena.current)) * 1000); trena.current = null; setDica(`Medida: ${t}`); mostra(t); } else { trena.current = p; mostra('0 mm'); }
    } else if (ferr === 'mover' && !trava) {
      if (mov.current) { levaMov(mov.current, e.clientX, e.clientY, mov.current.presa || e.shiftKey); terminaMov(); return; }
      const auto = !ids.length, quais = auto ? (h ? [h.mod] : []) : ids, de = dr.current.mods.filter((m) => quais.includes(m.id)), p = s.ponto(e.clientX, e.clientY)?.p;
      if (!de.length || !p) return;
      if (de.some((m) => m.parede !== de[0].parede)) { setDica('Para mover juntos, escolha balcões da mesma parede.'); return; }
      const alt = p.y * 1000, c = s.chao(e.clientX, e.clientY, alt);
      if (!c) return;
      feito.current = null; digitado.current = '';
      if (auto) setSel({ mod: quais[0] });
      mov.current = { ids: quais, de, D0: dr.current, copia: false, presa: false, auto, h: alt, c0: c, p0: { x: p.x, y: p.y, z: p.z }, x: e.clientX, y: e.clientY, para: null, q: 0 };
      mostra('0 mm');
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    }
  };
  const move = (e: React.PointerEvent) => {
    const s = palco.current;
    if (!s || s.mexendo) return;
    const k = caixa.current;
    if (k && laco.current) {
      const b = host.current!.getBoundingClientRect(), longe = Math.hypot(e.clientX - k.x, e.clientY - k.y) > 5;
      laco.current.hidden = !longe;
      laco.current.className = `p3-laco${e.clientX < k.x ? ' toca' : ''}`;
      Object.assign(laco.current.style, { left: `${Math.min(e.clientX, k.x) - b.left}px`, top: `${Math.min(e.clientY, k.y) - b.top}px`, width: `${Math.abs(e.clientX - k.x)}px`, height: `${Math.abs(e.clientY - k.y)}px` });
    } else if (mov.current) levaMov(mov.current, e.clientX, e.clientY, mov.current.presa || e.shiftKey);
    else if (trena.current) { const p = s.ponto(e.clientX, e.clientY)?.p; if (p) { s.linha(V3(trena.current), p, 0x7c3aed); mostra(emMm(p.distanceTo(V3(trena.current)) * 1000)); } }
  };
  const solta = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const k = caixa.current, g = mov.current;
    if (g && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 6 && e.type === 'pointerup' && !palco.current?.mexendo) { terminaMov(); return; } // arrastou segurando: solta e fica
    if (!k || !palco.current) return;
    caixa.current = null;
    if (laco.current) laco.current.hidden = true;
    const arrastou = Math.hypot(e.clientX - k.x, e.clientY - k.y) > 5, h = arrastou ? null : palco.current.pegar(k.x, k.y);
    const quais = arrastou ? palco.current.naCaixa(k.x, k.y, e.clientX, e.clientY, e.clientX >= k.x) : h ? [h.mod] : [];
    // Peça a peça na aba Peças, igual a abrir o grupo.
    if (h && k.modo === 'novo' && aba === 'pecas') { setSel({ mod: h.mod, ref: h.ref }); return; }
    setSel(selDe(k.modo === 'novo' ? quais : k.modo === 'soma' ? [...new Set([...k.ids, ...quais])] : [...k.ids.filter((x) => !quais.includes(x)), ...quais.filter((x) => !k.ids.includes(x))]));
    if (quais.length && aba === 'materiais') setAba('modulo');
  };
  /** Dois cliques no balcão: entra nele, para ver as peças. */
  const abre = (e: React.MouseEvent) => {
    if (ferr !== 'selecionar') return;
    const h = palco.current?.pegar(e.clientX, e.clientY);
    if (h) { setAba('pecas'); setSel({ mod: h.mod, ref: h.ref }); }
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
  const apagar = (quais = ids) => { if (quais.length && !trava) { setD({ ...dr.current, mods: dr.current.mods.filter((m) => !quais.includes(m.id)) }); setSel(null); } };
  /** Cópia do balcão, no primeiro lugar livre depois dele. */
  const copiarPara = (ms: Modulo3D[]) => { for (const m of ms) {
    const w = paredes(dr.current.sala).find((x) => x.i === m.parede), u = m.s + m.l * 1.5;
    por({ ...m, id: novoId(), n: Math.max(0, ...dr.current.mods.map((x) => x.n)) + 1 }, w && { x: w.a.x + w.dir.x * u, y: w.a.y + w.dir.y * u });
  } };
  const duplicar = () => copiarPara(d.mods.filter((m) => ids.includes(m.id)));
  const guardados = useRef<Modulo3D[]>([]);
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

  useEffect(() => { const t = document.title; return () => { document.title = t; }; }, []);
  useEffect(() => { document.title = `${nome.trim() || p0.name} · ${p0.code}`; }, [nome, p0]);
  /** Salva e fecha a guia; se o navegador não deixar fechar, volta para a lista. */
  const sair = async () => {
    if (await salvar() == null && !confirm('Não deu para salvar as últimas mudanças. Sair mesmo assim?')) return;
    if (window.opener) window.close();
    setTimeout(() => nav('/projetos-3d'), 150);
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
      const c = e.ctrlKey || e.metaKey, t = e.key.toLowerCase(), g = mov.current;
      if (c && t === 's') { e.preventDefault(); void salvar(); return; }
      if (janela || ajuda || (e.target as HTMLElement)?.closest?.('input,select,textarea')) return;
      const faz = (f: () => void) => { e.preventDefault(); f(); };
      if (c && 'zycvad'.includes(t) && t.length === 1) {
        if (g && t !== 'z') return;
        if (t === 'z') faz(() => { if (g) cancela(); else { feito.current = null; voltar(e.shiftKey ? 'depois' : 'antes'); } });
        else if (t === 'y') faz(() => { feito.current = null; voltar('depois'); });
        else if (t === 'd') faz(duplicar);
        else if (t === 'a') faz(() => setSel(selDe(d.mods.map((m) => m.id))));
        else if (t === 'c') guardados.current = d.mods.filter((m) => ids.includes(m.id));
        else if (t === 'v' && guardados.current.length) faz(() => copiarPara(guardados.current));
        return;
      }
      if (g && e.key === 'Control' && !e.repeat) { // copia em vez de mover, e volta
        g.copia = !g.copia;
        g.de.forEach((m) => palco.current?.mover(m.id, m, g.D0.sala));
        palco.current?.copiar(g.copia ? g.ids : []);
        desenhaMov(g);
        return;
      }
      if (c || e.altKey) return;
      if (g && e.key.startsWith('Arrow')) { faz(() => { g.presa = !g.presa; setDica(g.presa ? 'Preso na mesma parede.' : 'Solto: pode ir para outra parede.'); }); return; }
      // Medida: é só digitar, sem clicar em campo nenhum.
      if ((g || feito.current) && ferr === 'mover') {
        const q = digitado.current;
        if (/^[\d.,\-/*]$/.test(e.key) || (q && /^[xmc]$/.test(t))) { faz(() => { digitado.current = q + t; mostra(digitado.current); }); return; }
        if (e.key === 'Backspace' && q) { faz(() => { digitado.current = q.slice(0, -1); mostra(digitado.current); }); return; }
        if (e.key === 'Enter' && q) { faz(aplicaDigitado); return; }
      }
      if (e.shiftKey && t === 'z') { faz(() => palco.current?.enquadrar()); return; }
      if (e.key === 'Delete') { if (!g) apagar(); }
      else if (e.key === 'Escape') { if (g || trena.current || caixa.current) cancela(); else { feito.current = null; mostra(''); setSel(null); } }
      else if (!e.repeat && !e.shiftKey && TECLA[t]) faz(() => usar(TECLA[t]));
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const ws = paredes(d.sala);
  return (
    <div className={`p3${fechado.includes('e') ? ' sem-e' : ''}${fechado.includes('d') ? ' sem-d' : ''}`}>
      <div className="p3-topo">
        <button onClick={() => void sair()} title="Salva e volta para a lista de projetos">✕ Fechar</button>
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
        {!fone && <Barra ferr={ferr} usar={usar} trava={!!trava} enquadrar={() => palco.current?.enquadrar()} ajuda={() => setAjuda(true)} />}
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
              {calc.map(({ m, avisos: av }) => <button key={m.id} className={ids.includes(m.id) ? 'on' : ''} onClick={(e) => { setSel(e.ctrlKey || e.shiftKey ? selDe(ids.includes(m.id) ? ids.filter((x) => x !== m.id) : [...ids, m.id]) : { mod: m.id }); setAba((a) => (a === 'materiais' ? 'modulo' : a)); }}>
                <b>M{m.n}</b><span>{m.nome}</span><small>{m.l}</small>{av.length > 0 && <i className={av.some((a) => a.nivel === 'erro') ? 'erro' : ''} title={av.map((a) => a.txt).join('\n')}>!</i>}</button>)}
            </div></>}
        </aside>

        <div className="p3-palco" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
          onDrop={(e) => { e.preventDefault(); const x = PRONTOS.find((q) => q.k === e.dataTransfer.getData('text/x-p3')); if (x) colocar(x, palco.current?.chao(e.clientX, e.clientY)); }}>
          <div ref={host} className={`p3-tela f-${ferr}`} onPointerDown={(e) => (e.pointerType === 'touch' ? toca(e) : desce(e))} onPointerMove={(e) => (e.pointerType === 'touch' ? arrasta(e) : move(e))}
            onPointerUp={(e) => (e.pointerType === 'touch' ? larga() : solta(e))} onPointerCancel={(e) => (e.pointerType === 'touch' ? larga() : cancela())} onDoubleClick={abre} />
          <div ref={laco} className="p3-laco" hidden />
          <button className="p3-aba e" onClick={() => setFechado('e')} title={fechado.includes('e') ? 'Mostrar os balcões' : 'Esconder os balcões'} aria-label={fechado.includes('e') ? 'Mostrar os balcões' : 'Esconder os balcões'}>{fechado.includes('e') ? '▶' : '◀'}</button>
          <button className="p3-aba d" onClick={() => setFechado('d')} title={fechado.includes('d') ? 'Mostrar as medidas' : 'Esconder as medidas'} aria-label={fechado.includes('d') ? 'Mostrar as medidas' : 'Esconder as medidas'}>{fechado.includes('d') ? '◀' : '▶'}</button>
          <div className="p3-vistas">
            <button onClick={() => palco.current?.ver(d.sala)}>🏠 Tudo</button>
            <button onClick={() => palco.current?.ver(d.sala, 'cima')}>⬇ De cima</button>
            {ws.length > 0 && <select value="" aria-label="Ver uma parede de frente" onChange={(e) => palco.current?.ver(d.sala, Number(e.target.value))}><option value="" disabled>De frente…</option>{ws.map((w) => <option key={w.i} value={w.i}>Parede {w.i + 1}</option>)}</select>}
            {cur && <button onClick={() => palco.current?.perto(cur.id)}>🔍 M{cur.n}</button>}
<button className="p3-cheia" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())} title="Esconde também as guias do navegador (F11)">⛶ Tela cheia</button>
          </div>
          <div className="p3-modo">
            <button className={todos ? 'on' : ''} onClick={() => { setTodos(!todos); setAbertos([]); setExplodir(false); }}>🚪 {todos ? 'Fechar' : 'Abrir'} portas</button>
            <button className={explodir ? 'on' : ''} onClick={() => { setExplodir(!explodir); setTodos(false); setAbertos([]); }}>💥 Separar peças</button>
            <button disabled={!d.mods.length} onClick={() => setJanela('imagem')}>📷 Imagem</button>
            <button disabled={!d.mods.length || !!busy} onClick={blender} title="Arquivo 3D (.glb) para abrir no Blender">🧊 Blender</button>
          </div>
          {(busy || dica) && <div className="p3-dica" onClick={() => setDica(null)}>{busy ?? dica}</div>}
        </div>

        <aside className="p3-lado">
          <div className="tabs">
            {([['modulo', 'Módulo'], ['pecas', `Peças (${cur ? calc.find((r) => r.m.id === cur.id)?.pecas.length ?? 0 : nPecas})`], ['materiais', 'Materiais']] as [Aba, string][]).map(([k, t]) => <button key={k} className={aba === k ? 'on' : ''} onClick={() => { setAba(k); if (k !== 'pecas' && sel?.ref) setSel({ mod: sel.mod }); }}>{t}</button>)}
          </div>
          {aba === 'modulo' && (cur
            ? <Props m={cur} d={d} base={base} trava={!!trava} avisos={avisos.filter((a) => a.mod === cur.id)} muda={muda} aberto={todos || abertos.includes(cur.id)}
                onAbrir={() => { setExplodir(false); if (todos) { setTodos(false); setAbertos(d.mods.filter((m) => m.id !== cur.id).map((m) => m.id)); } else setAbertos(abertos.includes(cur.id) ? abertos.filter((x) => x !== cur.id) : [...abertos, cur.id]); }}
                onDup={duplicar} onApagar={() => apagar()} onIgualar={() => setD({ ...d, mods: d.mods.map((m) => ({ ...m, a: cur.a, rodape: cur.rodape, p: m.tipo === 'gavetas' ? Math.max(cur.p, 460) : cur.p, folgaTopo: cur.folgaTopo })) })} />
            : ids.length > 1 ? <div className="p3-form"><b>{ids.length} balcões escolhidos</b><p className="muted">Aperte M para mover todos juntos.</p><div className="p3-linha"><button onClick={duplicar} disabled={!!trava}>⧉ Duplicar</button><button className="danger" onClick={() => apagar()} disabled={!!trava}>🗑 Apagar</button></div></div>
            : <p className="muted">{fone ? 'Toque num balcão do desenho para ver as medidas. Com ele escolhido, arraste para mudar de lugar.' : 'Clique num balcão do desenho para mudar as medidas. O mouse funciona como no SketchUp: aperte a roda para girar, com Shift para arrastar a vista, e role para dar zoom.'}</p>)}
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
      <div className="p3-status">
        {!fone && <span className="p3-ajuda">{DICA[ferr]}</span>}
        <div className="p3-conta"><span><b>{d.mods.length}</b> módulos</span><span><b>{nPecas}</b> peças</span>
          {semMat && d.mods.length > 0 ? <button className="erro" onClick={() => setAba('materiais')}>⚠ Escolha os materiais</button>
            : avisos.length > 0 && <button className={erros.length ? 'erro' : ''} onClick={() => { const a = erros[0] ?? avisos[0]; setSel({ mod: a.mod }); setAba('modulo'); }}>⚠ {erros.length ? `${erros.length} para corrigir` : `${avisos.length} ${avisos.length > 1 ? 'avisos' : 'aviso'}`}</button>}</div>
        {!fone && <span className="p3-med">Medida <output ref={medida} /></span>}
      </div>

      {ajuda && <Ajuda onClose={() => setAjuda(false)} />}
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
