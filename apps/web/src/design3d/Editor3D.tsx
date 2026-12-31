import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { abrirLugar, antesDoCanto, comTamp, conta, ehBalcao, ehTamp, encaixa, fundoMin, guardarPuxadores, ladoL, type LadoT, type Mat3D, matsDe, type Modulo3D, type Padroes3D, paredes, type Ponto, type Prod3D, type Projeto3D, quadroDe, REGRAS0, type Regras3D, SOLTO, TAMP, tampNoChao, tampsDe, vaoLivre } from '../../../api/src/design3d/engine';
import { type Acab3D, andar, type Bloco3D, type TipoAcab } from '../../../api/src/design3d/formas';
import { cruzaVao, lugarVao, naFrente, type Vao3D, VAOS_PRONTOS } from '../../../api/src/design3d/vaos';
import { Acabamentos } from './Acabamentos';
import { acab, registrar } from './texturas';
import { bancada, criarDesenho, nomeNovo } from './desenhar';
import { Pedra } from './Pedra';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { usePhone } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { Ajuda, Barra, cursorDe, DICA, type Ferramenta, TECLA } from './Barra';
import { comecaSolto, criar, deModelo, type Modelo, nomeChave, PRONTOS, type Pronto, ajustar } from './biblioteca';
import { Guardar } from './Guardar';
import { Ic } from './icones';
import { baixar, Imagem } from './Imagem';
import { Materiais, faltaFerr } from './Materiais';
import { Mini, Props } from './Modulo';
import { aoLado, cabem, encaixaJuntos, lerDigitado, levar, lugarPerto, type Lugar } from './mover';
import { Orcamento3D } from './Orcamento3D';
import { Paredes } from './Paredes';
import { DetalhePeca, ListaPecas, useCalc } from './pecas';
import { MaisPecas, PecaEdit } from './PecaEdit';
import { criarPalco, type Palco } from './scene';
import { MiniVao, VaoProps } from './Vao';
import { type OndeVale, Puxadores, todosPux } from './Puxadores';
import type { Puxador3D } from '../../../api/src/design3d/puxadores';
import './estilo';

/**
 * Projeto 3D próprio: monta o ambiente com os balcões da biblioteca e já vê as peças que vão para o corte.
 * As contas são do mesmo arquivo que o servidor usa (engine.ts).
 */
type Proj = { id: string; code: string; name: string; client: string | null; rev: number; data: Projeto3D; locked: string | null; projectId: string | null; sentRev: number | null };
type Base = { mats: Mat3D[]; prods: Prod3D[]; modelos: Modelo[]; pad: Padroes3D; acabs: Acab3D[]; puxs: Puxador3D[] };
const ULTIMOS = 'p3d.ultimos'; // materiais e ferragens do último projeto, para o próximo já vir preenchido

export default function Editor3D() {
  const { id } = useParams();
  const [p, setP] = useState<Proj | null>(null);
  const [base, setBase] = useState<Base | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    setP(null);
    Promise.all([api.get<Proj>(`/projetos-3d/${id}`), api.get<Omit<Base, 'modelos' | 'pad' | 'acabs' | 'puxs'>>('/projetos-3d/base'), api.get<Modelo[]>('/projetos-3d/biblioteca'), api.get<{ p: Padroes3D }>('/projetos-3d/padroes'), api.get<Acab3D[]>('/projetos-3d/acabamentos'), api.get<Puxador3D[]>('/projetos-3d/puxadores')])
      .then(([a, b, modelos, { p: pad }, acabs, puxs]) => { if (vivo) { registrar(acabs); setP(a); setBase({ ...b, modelos, pad, acabs, puxs }); } }).catch((e) => vivo && setErr((e as Error).message));
    return () => { vivo = false; };
  }, [id]);
  if (err) return <div className="p3ui p3"><div className="p3-topo"><Link to="/projetos-3d" className="btn"><Ic n="voltar" />Projetos 3D</Link></div><ErrorBox error={err} /></div>;
  if (!p || !base) return <Loading show />;
  return <Tela key={p.id} p0={p} base={base} />;
}

/** Projeto novo: o que os padrões da empresa não trazem vem do último projeto feito neste computador. */
function comPadrao(d0: Projeto3D, base: Base, novo: boolean): Projeto3D {
  if (!novo || d0.mods.length) return d0;
  const d = d0;
  try {
    const u = JSON.parse(localStorage.getItem(ULTIMOS) ?? 'null');
    const tem = (i?: string) => (i && base.mats.some((m) => m.id === i) ? i : '');
    if (u) return { ...d, mats: { caixa: d.mats.caixa || tem(u.mats?.caixa), frente: d.mats.frente || tem(u.mats?.frente), ...(d.mats.fundo || tem(u.mats?.fundo) ? { fundo: d.mats.fundo || u.mats.fundo } : {}) }, ferr: { ...Object.fromEntries(Object.entries(u.ferr ?? {}).filter(([, v]) => base.prods.some((x) => x.id === v))), ...d.ferr } };
  } catch { /* primeiro projeto neste computador */ }
  return d;
}

/** Escolhido: o balcão (e a peça) do painel; em "mais", os outros módulos escolhidos junto. */
type Sel = { mod: string; ref?: string; mais?: string[] } | null;
const idsDe = (s: Sel) => (s ? [s.mod, ...(s.mais ?? [])] : []);
const selDe = (ids: string[]): Sel => (ids.length ? { mod: ids[0], ...(ids.length > 1 ? { mais: ids.slice(1) } : {}) } : null);
const novoId = () => Math.random().toString(36).slice(2, 10);
const PAINEIS = 'p3d.paineis'; // painéis fechados neste computador
type Pega = { u: number; v: number };
/** Onde o mouse segurou o módulo, na largura e na profundidade dele. */
const pegaDe = (m: Modulo3D, c: Ponto, d: Projeto3D): Pega | null => { const q = quadroDe(m, d.sala); return q && { u: (c.x - q.o.x) * q.dir.x + (c.y - q.o.y) * q.dir.y, v: (c.x - q.o.x) * q.dentro.x + (c.y - q.o.y) * q.dentro.y }; };
/** Medidas e montagem do modelo, sem mexer na largura, no lugar, nas divisões e nas peças de cada um. */
export const igualar = (m: Modulo3D, de: Modulo3D, R: Regras3D): Modulo3D => ({
  ...m, a: de.a, rodape: de.rodape, p: m.tipo === 'gavetas' ? Math.max(de.p, fundoMin(de.tipo === 'gavetas' ? de : m, R)) : de.p, folgaTopo: de.folgaTopo, folgaBaixo: de.folgaBaixo, travFrente: m.tipo === de.tipo ? de.travFrente : m.travFrente, travTras: de.travTras, travLarg: de.travLarg,
  fundo: de.fundo, provencal: de.provencal, dobPonta: de.dobPonta ?? m.dobPonta, pratFixa: de.pratFixa, recuoPrat: de.recuoPrat, semQuadro: de.semQuadro, ...(m.tipo === 'gavetas' && de.tipo === 'gavetas' ? { corr: de.corr, folgaGaveta: de.folgaGaveta, ...(m.gavetas === de.gavetas ? { gavs: de.gavs } : {}) } : {}),
});
type Aba = 'modulo' | 'pecas' | 'materiais';
/** O tamponamento acompanha a chapa das frentes e, no canto em L, as medidas do módulo. */
export function acertarTamp(d: Projeto3D, mats: Mat3D[]): Projeto3D {
  let mudou = false;
  const mods = d.mods.map((m) => {
    if (!m.extras?.some(ehTamp)) return m;
    const mm = matsDe(m, d, mats), esp = (k: string) => (k === 'frente' ? mm.frente : k === 'caixa' ? mm.caixa : mats.find((x) => x.id === k))?.esp ?? 15;
    const n = m.canto === 'L' ? comTamp(m, tampsDe(m), tampNoChao(m), 15) : m, extras = n.extras!.map((x) => (ehTamp(x) && x.esp !== esp(x.mat) ? { ...x, esp: esp(x.mat) } : x));
    if (JSON.stringify(extras) === JSON.stringify(m.extras)) return m;
    mudou = true;
    return { ...m, extras };
  });
  return mudou ? { ...d, mods } : d;
}
/** Em que lado do módulo o mouse está: a face apontada ou, na frente e em cima, o lado mais perto. */
function ladoDoMouse(m: Modulo3D, h: { p: { x: number; z: number }; n: { x: number; y: number; z: number } | null }, d: Projeto3D): LadoT | null {
  const q = quadroDe(m, d.sala);
  if (!q) return null;
  const x = h.p.x * 1000 - q.o.x, y = h.p.z * 1000 - q.o.y, u = x * q.dir.x + y * q.dir.y, v = x * q.dentro.x + y * q.dentro.y, n = h.n ?? { x: 0, y: 0, z: 0 };
  if (m.canto === 'L') return u / m.l > v / ladoL(m).l2 ? 'd' : 'e';
  if (n.y > 0.6 && !ehBalcao(m)) return 'c';
  if (m.parede === SOLTO && n.x * q.dentro.x + n.z * q.dentro.y < -0.6) return 't';
  const nu = n.x * q.dir.x + n.z * q.dir.y;
  return Math.abs(nu) > 0.6 ? (nu > 0 ? 'd' : 'e') : u < m.l / 2 ? 'e' : 'd';
}
function Tela({ p0, base }: { p0: Proj; base: Base }) {
  const nav = useNavigate(), fone = usePhone(), { can } = useAuth(), veValores = can('board.values') && can('crm.view'), podeLib = can('design3d.setup');
  const [modelos, setModelos] = useState(base.modelos);
  const prontos = useMemo(() => [...modelos.map(deModelo), ...PRONTOS.filter((x) => !base.pad.ocultos.includes(x.k))], [modelos, base]);
  const [acha, setAcha] = useState(''), simples = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const achados = prontos.filter((x) => simples(`${x.nome} ${x.grupo}`).includes(simples(acha.trim())));
  const inicial = useMemo(() => comPadrao(p0.data, base, p0.rev === 1 && !p0.locked), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [d, setD0] = useState(inicial);
  const [nome, setNome] = useState(p0.name), [cliente, setCliente] = useState(p0.client ?? '');
  const [salvo, setSalvo] = useState(() => JSON.stringify([p0.data, p0.name, p0.client ?? '']));
  const [sel, setSel0] = useState<Sel>(null), [pedra, setPedra0] = useState<string | null>(null); // módulos ou uma pedra, nunca os dois
  const [vaoId, setVao0] = useState<string | null>(null); // porta ou janela escolhida
  const setSel = (s: Sel) => { setSel0(s); if (s) { setPedra0(null); setVao0(null); } };
  const setPedra = (id: string | null) => { setPedra0(id); if (id) { setSel0(null); setVao0(null); setAba('modulo'); } };
  const setVao = (id: string | null) => { setVao0(id); if (id) { setSel0(null); setPedra0(null); setAba('modulo'); } };
  const [acabs, setAcabs] = useState(base.acabs), [tipoAc, setTipoAc] = useState<TipoAcab>('pedra'), [balde, setBalde] = useState<string>(), [lado, setLado] = useState<'mods' | 'acabs' | 'puxs'>('mods');
  const [puxs, setPuxs] = useState(base.puxs), [prods, setProds] = useState(base.prods), puxR = useRef(puxs);
  puxR.current = puxs;
  const [aba, setAba] = useState<Aba>('modulo');
  const [todos, setTodos] = useState(false), [abertos, setAbertos] = useState<string[]>([]), [explodir, setExplodir] = useState(false);
  const [janela, setJanela] = useState<'paredes' | 'imagem' | 'produzir' | 'guardar' | 'orcamento' | null>(p0.rev === 1 && !p0.data.mods.length && !p0.locked ? 'paredes' : null);
  const [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState<string | null>(null), [dica, setDica] = useState<string | null>(null);
  const [ferr, setFerr0] = useState<Ferramenta>('selecionar'), [ajuda, setAjuda] = useState(false);
  const [fechado, setFechado0] = useState(() => localStorage.getItem(PAINEIS) ?? ''); // "e", "d" ou "ed"
  const setFechado = (k: string) => { const n = fechado.includes(k) ? fechado.replace(k, '') : fechado + k; setFechado0(n); localStorage.setItem(PAINEIS, n); };
  const trava = p0.locked;

  // Desfazer e refazer (mudanças seguidas no mesmo campo contam como uma)
  const hist = useRef<{ antes: Projeto3D[]; depois: Projeto3D[]; k: string; t: number }>({ antes: [], depois: [], k: '', t: 0 });
  const dr = useRef(d);
  const setD = useCallback((n0: Projeto3D, k = '') => {
    if (trava) return;
    const n = guardarPuxadores(acertarTamp(n0, base.mats), todosPux(puxR.current));
    const h = hist.current, t = Date.now();
    if (!k || k !== h.k || t - h.t > 1500) h.antes = [...h.antes.slice(-60), dr.current];
    h.depois = []; h.k = k; h.t = t;
    dr.current = n;
    setD0(n);
  }, [trava, base]);
  const voltar = (q: 'antes' | 'depois') => {
    const h = hist.current, v = h[q].at(-1);
    if (!v || trava) return;
    h[q] = h[q].slice(0, -1);
    h[q === 'antes' ? 'depois' : 'antes'].push(dr.current);
    h.k = '';
    dr.current = v;
    setD0(v);
  };

  // Módulo novo nasce com os padrões de hoje, mas com as regras (corrediças, folgas) deste projeto.
  const pad = useMemo(() => ({ ...base.pad, regras: d.regras ?? REGRAS0 }), [base, d.regras]);

  const agora = JSON.stringify([d, nome, cliente]);
  const sujo = !trava && agora !== salvo;
  // Com os puxadores como estão hoje na biblioteca (foto, medida e produto ligado depois).
  const dv = useMemo(() => guardarPuxadores(d, todosPux(puxs)), [d, puxs]), calc = useCalc(dv, base.mats);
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
    void s.mostrar(guardarPuxadores(dr.current, todosPux(puxR.current)), base.mats).then(() => palco.current === s && s.ver(dr.current.sala)); // com tudo na tela, enquadra justo
    return () => { s.fim(); palco.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const vista = { aberto: todos, abertos, explodir: explodir ? 0.35 : 0, puxador: !!d.ferr.puxador, so: explodir ? sel?.mod : undefined };
  useEffect(() => { palco.current?.mostrar(dv, base.mats, vista); }, [dv, acabs, todos, abertos, explodir, explodir && sel?.mod]);
  useEffect(() => { palco.current?.destacarBloco(pedra); }, [pedra]);
  useEffect(() => { palco.current?.destacarVao(vaoId); }, [vaoId]);
  useEffect(() => { if (vaoId && !d.vaos?.some((v) => v.id === vaoId)) setVao0(null); }, [d, vaoId]);
  useEffect(() => { if (pedra && !d.blocos?.some((b) => b.id === pedra)) setPedra0(null); }, [d, pedra]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { palco.current?.destacar(sel?.ref ? [sel] : idsDe(sel).map((mod) => ({ mod }))); }, [sel]);
  useEffect(() => { if (!dica) return; const t = setTimeout(() => setDica(null), 6000); return () => clearTimeout(t); }, [dica]);
  useEffect(() => { const i = idsDe(sel), n = i.filter((x) => d.mods.some((m) => m.id === x)); if (n.length < i.length) setSel(selDe(n)); }, [d, sel]);

  const colocar = (p: Pronto, q?: { x: number; y: number } | null) => {
    const D = dr.current, n = Math.max(0, ...D.mods.map((m) => m.n)) + 1, m = criar(p, n, pad);
    // Mesmas alturas do último igual colocado, para a cozinha sair alinhada (os da biblioteca da empresa vêm do jeito que foram salvos).
    const ref = !p.id && ehBalcao(m) ? D.mods.filter(ehBalcao).at(-1) : p.k.startsWith('a') ? D.mods.filter((o) => o.tipo === 'aereo' && o.rodape > 400).at(-1) : undefined;
    if (ref) Object.assign(m, { a: ref.a, p: m.tipo === 'gavetas' ? Math.max(ref.p, fundoMin(m, pad.regras)) : ref.p, rodape: ref.rodape, folgaTopo: ref.folgaTopo, provencal: ref.provencal, dobPonta: ref.dobPonta, travTras: ref.travTras });
    if (q || !comecaSolto(p)) { por(m, q); return; }
    // Rodapé avulso: no meio do ambiente.
    const pts = D.sala.pts, meio = (k: 'x' | 'y') => (Math.min(...pts.map((o) => o[k])) + Math.max(...pts.map((o) => o[k]))) / 2;
    por(m, { x: meio('x'), y: D.sala.fechado ? meio('y') : meio('y') + 1500 }, SOLTO);
  };
  const por = (m: Modulo3D, q?: Ponto | null, so?: number, onde?: Lugar | null) => {
    const D = dr.current;
    let l: Lugar | null = onde ?? (q ? lugarPerto(m, q, null, D, so) : null);
    // Sem lugar escolhido: continua na parede do último balcão; senão começa pela maior parede (no empate, a do fundo).
    const ult = D.mods.at(-1)?.parede, ordem = paredes(D.sala).sort((a, b) => Number(b.i === ult) - Number(a.i === ult) || Math.round(b.comp - a.comp) || a.a.y + a.b.y - b.a.y - b.b.y);
    if (!l) for (const w of ordem) { const s = encaixa(m, w.i, 0, D); if (s != null) { l = { parede: w.i, s }; break; } }
    if (!l && m.canto === 'L') { setDica(paredes(D.sala).some((w) => antesDoCanto(D.sala, w.i)) ? 'Não há canto livre para este módulo. Tire o que está no canto ou diminua as medidas.' : 'O canto em L precisa de duas paredes que se encontram em 90 graus. Desenhe em Paredes do ambiente.'); return; }
    if (!l) { setDica('Não há espaço livre nas paredes para este módulo. Diminua a largura, aumente a parede ou arraste para o meio do ambiente.'); return; }
    setD({ ...D, mods: [...D.mods, { ...m, ...l }] });
    setSel({ mod: m.id });
    setAba(semMat ? 'materiais' : 'modulo');
    setDica(semMat ? 'Escolha ao lado o material da caixa e das frentes.' : fone ? `M${m.n} colocado. Arraste no desenho para mudar de lugar.` : `M${m.n} colocado. Para mudar de lugar, aperte M.`);
  };

  // ---------- Tamponamento ----------
  const espFrente = (m: Modulo3D) => matsDe(m, dr.current, base.mats).frente?.esp ?? 15;
  const tampar = (id: string, lados: LadoT[], chao: boolean) => {
    const D = dr.current, m = D.mods.find((x) => x.id === id);
    if (!m || trava) return;
    const n = comTamp(m, lados, chao, espFrente(m)), d2 = { ...D, mods: D.mods.map((x) => (x.id === id ? n : x)) }, a = abrirLugar(d2, id), poe = lados.length > tampsDe(m).length;
    setD(a ?? d2);
    const andou = a ? a.mods.filter((x) => { const v = D.mods.find((o) => o.id === x.id)!; return v.s !== x.s; }) : [];
    setDica(!a && poe ? 'Tamponamento colocado, mas falta espaço ao lado. Afaste o vizinho ou diminua a largura.' : poe ? `Tamponamento colocado no M${m.n}.${andou.length ? ` ${andou.map((x) => `M${x.n}`).join(', ')} andou para dar lugar.` : ''}` : lados.length < tampsDe(m).length ? `Tamponamento tirado do M${m.n}.` : null);
  };
  /** Módulo e lado embaixo do mouse. Vista de quina a lateral fica fininha, então vale também um pouco ao lado dela. */
  const alvoTamp = (x: number, y: number) => {
    for (const dx of [0, -8, 8, -16, 16]) { const t = alvoTampEm(x + dx, y); if (t) return t; }
    return null;
  };
  /** O módulo e o lado naquele ponto, com a chapa que entraria ali. */
  const alvoTampEm = (x: number, y: number) => {
    const h = palco.current?.mira(x, y), m = h?.mod ? dr.current.mods.find((q) => q.id === h.mod) : undefined;
    if (!h || !m || !(ehBalcao(m) || m.tipo === 'aereo')) return null;
    const lado = ladoDoMouse(m, { p: h.bate ?? h.p, n: h.n }, dr.current);
    if (!lado) return null;
    const tem = tampsDe(m), chao = tem.length ? tampNoChao(m) : m.rodape <= 400, E = espFrente(m), ex = comTamp(m, [...tem.filter((l) => l !== lado), lado], chao, E).extras!.find((q) => q.id === TAMP[lado].id)!;
    const box = [ex.x, ex.y, ex.z, ex.w, ex.h, ex.d].map((t) => conta(t, { L: m.l, A: m.a, P: m.p, E, R: m.rodape }) ?? 0);
    return { m, lado, tem, chao, box };
  };
  const mostraTamp = (x: number, y: number) => { const t = alvoTamp(x, y); palco.current?.fantasma(t?.m.id ?? null, t?.box, t?.tem.includes(t.lado) ? 0xdc2626 : 0x2563eb); return t; };
  const clicaTamp = (x: number, y: number) => {
    const t = alvoTamp(x, y);
    palco.current?.fantasma(null);
    if (!t) { setDica('Clique na lateral de um balcão, aéreo ou torre.'); return; }
    tampar(t.m.id, t.tem.includes(t.lado) ? t.tem.filter((l) => l !== t.lado) : [...t.tem, t.lado], t.chao);
  };

  // ---------- Portas e janelas ----------
  const movV = useRef<{ id: string; D0: Projeto3D; de: Vao3D; du: number; novo: Vao3D; x: number; y: number } | null>(null);
  /** Parede e distância do começo dela, embaixo do mouse. */
  const naParede = (x: number, y: number) => { const h = palco.current?.mira(x, y), w = h?.parede == null ? undefined : paredes(dr.current.sala).find((q) => q.i === h.parede), p = h?.bate ?? h?.p; return w && p ? { w, u: (p.x * 1000 - w.a.x) * w.dir.x + (p.z * 1000 - w.a.y) * w.dir.y } : null; };
  const colocarVao = (k: string, q?: { x: number; y: number }) => {
    const pr = VAOS_PRONTOS.find((x) => x.k === k), D = dr.current;
    if (!pr || trava) return;
    const v0: Vao3D = { id: novoId(), lado: 'e', parede: 0, s: 0, ...pr.v }, onde = q && naParede(q.x, q.y);
    let v: Vao3D | null = onde ? lugarVao(v0, onde.w, onde.u - v0.l / 2, D.vaos, D.sala.alt) : null;
    if (!v) {
      // Sem lugar apontado: a maior parede em que ela cabe, de preferência sem módulo na frente.
      const l = paredes(D.sala).sort((a, b) => b.comp - a.comp).flatMap((w) => { const x = lugarVao(v0, w, (w.comp - v0.l) / 2, D.vaos, D.sala.alt); return x ? [x] : []; });
      v = l.find((x) => !D.mods.some((m) => m.parede === x.parede && naFrente(x, m) && m.s < x.s + x.l && x.s < m.s + m.l)) ?? l[0] ?? null;
    }
    if (!v) { setDica('Não cabe em nenhuma parede. Diminua a medida ou aumente a parede.'); return; }
    setD({ ...D, vaos: [...(D.vaos ?? []), v] });
    setVao(v.id);
    setDica(`${v.tipo === 'porta' ? 'Porta colocada' : 'Janela colocada'}. ${fone ? 'Mude as medidas no painel.' : 'Para mudar de lugar, aperte M e clique nela.'}`);
  };
  const mudaVao = (id: string, q: Partial<Vao3D>, k?: string) => {
    const D = dr.current, w = q.parede != null ? paredes(D.sala).find((x) => x.i === q.parede) : undefined;
    setD({ ...D, vaos: (D.vaos ?? []).map((v) => (v.id !== id ? v : (w && lugarVao(v, w, (w.comp - v.l) / 2, D.vaos, D.sala.alt)) || { ...v, ...q })) }, k && id + k);
  };
  const apagarVao = (id: string) => { if (trava) return; setD({ ...dr.current, vaos: (dr.current.vaos ?? []).filter((v) => v.id !== id) }); setVao0(null); };
  const copiaVao = (v: Vao3D) => {
    const D = dr.current, w = paredes(D.sala).find((x) => x.i === v.parede), n = w && lugarVao({ ...v, id: novoId() }, w, v.s + v.l + 200, D.vaos, D.sala.alt);
    if (!n) { setDica('Não cabe outra nesta parede.'); return; }
    setD({ ...D, vaos: [...(D.vaos ?? []), n] }); setVao(n.id);
  };
  const levaVao = (x: number, y: number) => {
    const g = movV.current, o = g && naParede(x, y), n = o && lugarVao(g.de, o.w, o.u - g.du, g.D0.vaos, g.D0.sala.alt);
    if (!g || !o || !n || (n.s === g.novo.s && n.parede === g.novo.parede)) return;
    g.novo = n;
    void palco.current!.mostrar({ ...g.D0, vaos: g.D0.vaos!.map((v) => (v.id === g.id ? n : v)) }, base.mats, vista);
    mostra(`${emMm(n.s)} | ${emMm(o.w.comp - n.s - n.l)}`);
  };
  const poeVao = () => { const g = movV.current; movV.current = null; if (g && (g.novo.s !== g.de.s || g.novo.parede !== g.de.parede)) setD({ ...g.D0, vaos: g.D0.vaos!.map((v) => (v.id === g.id ? g.novo : v)) }); };

  // Com o dedo: arrastar gira a vista; o balcão escolhido anda quando é arrastado.
  const drag = useRef<{ id: string; pega: Pega; x: number; y: number; mexeu: boolean; l: Lugar | null; ref?: string } | null>(null);
  const toca = (e: React.PointerEvent) => {
    if (e.button !== 0 || !palco.current) return;
    const h = palco.current.pegar(e.clientX, e.clientY);
    drag.current = { id: '', pega: { u: 0, v: 0 }, x: e.clientX, y: e.clientY, mexeu: false, l: null };
    if (!h) return;
    const m = dr.current.mods.find((x) => x.id === h.mod), c = palco.current.chao(e.clientX, e.clientY), pega = m && c && pegaDe(m, c, dr.current);
    const anda = ferr !== 'pintar' && m && pega && !trava && sel?.mod === m.id;
    drag.current = { ...drag.current, id: h.mod, ref: h.ref, pega: pega ?? { u: 0, v: 0 }, mexeu: ferr !== 'pintar' && !anda };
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
    if (g.mexeu === false && ferr === 'pintar' && !trava) { des.pintar(g.x, g.y, false); return; }
    if (!g.id) { const h = palco.current?.mira(g.x, g.y); setSel(null); setPedra0(null); setVao0(null); if (h?.bloco) setPedra(h.bloco); else if (h?.vao) setVao(h.vao); return; }
    if (g.l) { setD({ ...dr.current, mods: dr.current.mods.map((m) => (m.id === g.id ? { ...m, ...g.l! } : m)) }); setSel({ mod: g.id }); setAba((a) => (a === 'materiais' ? 'modulo' : a)); return; }
    // Clique: escolhe o módulo; na aba Peças, escolhe a peça.
    setSel(aba === 'pecas' ? { mod: g.id, ref: g.ref } : { mod: g.id });
    if (aba === 'materiais') setAba('modulo');
  };

  // ---------- Ferramentas do mouse, como no SketchUp ----------
  type Mov = {
    ids: string[]; de: Modulo3D[]; D0: Projeto3D; copia: boolean; presa: boolean; auto: boolean;
    h: number; c0: { x: number; y: number }; p0: { x: number; y: number; z: number }; x: number; y: number; para: Modulo3D[] | null;
    /** Quanto andou na planta; null = trocou de parede (aí não dá para digitar a medida). */
    v: Ponto | null;
  };
  const mov = useRef<Mov | null>(null), feito = useRef<Mov | null>(null); // andando agora; e o último, que ainda aceita outra medida
  const caixa = useRef<{ x: number; y: number; ids: string[]; modo: 'novo' | 'soma' | 'troca' } | null>(null);
  const trena = useRef<{ x: number; y: number; z: number } | null>(null), laco = useRef<HTMLDivElement>(null), medida = useRef<HTMLOutputElement>(null), digitado = useRef('');
  const mostra = (t: string) => { if (medida.current) medida.current.value = t; };
  const emMm = (v: number) => `${(Math.round(v * 10) / 10).toLocaleString('pt-BR')} mm`;
  const V3 = (p: { x: number; y: number; z: number }) => palco.current!.cam.position.clone().set(p.x, p.y, p.z);

  // Formas livres e balde de tinta (desenhar.ts). O controlador é um só; os valores de agora chegam por aqui.
  const vivo = useRef({ balde, setPedra, setD, pega: (_: string) => {} });
  vivo.current = { balde, setPedra, setD, pega: (c) => { const x = acab(c); setBalde(c); if (x) { setTipoAc(x.tipo); setLado('acabs'); } } };
  const [des] = useState(() => criarDesenho({
    palco: () => palco.current, d: () => dr.current, cor: () => vivo.current.balde, conta: (c) => vivo.current.pega(c), escolhe: (b) => vivo.current.setPedra(b), dica: setDica,
    mostra: (t) => { if (medida.current) medida.current.value = t; },
    grava: (n, antes) => { if (antes) { hist.current.antes = hist.current.antes.slice(0, -1); dr.current = antes; } vivo.current.setD(n); },
  }));
  const cancela = () => {
    des.cancela();
    const g = mov.current, s = palco.current;
    if (g && s) { s.copiar([]); g.de.forEach((m) => s.mover(m.id, m, g.D0.sala)); s.parou(); }
    if (movV.current) { void s?.mostrar(movV.current.D0, base.mats, vista); movV.current = null; }
    mov.current = null; caixa.current = null; trena.current = null; digitado.current = '';
    s?.fantasma(null);
    s?.linha(null); mostra('');
    if (laco.current) laco.current.hidden = true;
  };
  const usar = (f: Ferramenta) => {
    cancela(); feito.current = null;
    palco.current?.semBolinhas();
    setFerr0(f);
    palco.current?.ferramenta(f === 'girar' || f === 'mao' || f === 'zoom' ? f : null);
  };
  /** Quem fica parado enquanto estes andam (copiando, os originais também). */
  const parados = (g: Mov) => (g.copia ? g.D0.mods : g.D0.mods.filter((m) => !g.ids.includes(m.id)));
  const desenhaMov = (g: Mov) => {
    const s = palco.current!, a = g.de[0], b = g.para?.[0] ?? a;
    (g.para ?? g.de).forEach((m, i) => s.mover(g.de[i].id, m, g.D0.sala));
    const pa = quadroDe(a, g.D0.sala)!.o, pb = quadroDe(b, g.D0.sala)!.o, dx = pb.x - pa.x, dy = pb.y - pa.y;
    // Vermelho e verde, como os eixos do SketchUp; preto quando anda torto.
    const cor = Math.abs(dy) < 1 ? 0xdc2626 : Math.abs(dx) < 1 ? 0x16a34a : 0x111827;
    s.linha(V3(g.p0), V3({ x: g.p0.x + dx / 1000, y: g.p0.y, z: g.p0.z + dy / 1000 }), cor);
    if (!digitado.current) mostra(emMm(Math.hypot(dx, dy)));
  };
  const levaMov = (g: Mov, x: number, y: number, presa = g.presa) => {
    const c = palco.current!.chao(x, y, g.h);
    if (!c) return;
    const D = { ...g.D0, mods: parados(g) }, a = g.de[0], eixo = quadroDe(a, D.sala)!;
    const v = { x: c.x - g.c0.x, y: c.y - g.c0.y };
    if (a.parede === SOLTO) { // anda reto quando está quase no eixo (uns 3 graus); preso, só na direção em que já ia
      const u = v.x * eixo.dir.x + v.y * eixo.dir.y, f = v.x * eixo.dentro.x + v.y * eixo.dentro.y, [e, k, sobra] = Math.abs(u) >= Math.abs(f) ? [eixo.dir, u, f] : [eixo.dentro, f, u];
      if (presa || Math.abs(sobra) < Math.abs(k) * 0.05) { v.x = e.x * k; v.y = e.y * k; c.x = g.c0.x + v.x; c.y = g.c0.y + v.y; }
    }
    if (g.de.length === 1 && !(presa && a.parede === SOLTO)) {
      const l = lugarPerto({ ...a, id: '' }, c, pegaDe(a, g.c0, D), D, presa ? a.parede : undefined);
      if (l) {
        g.para = [{ ...a, ...l }];
        const o = quadroDe(g.para[0], D.sala)!.o;
        g.v = l.parede === a.parede ? { x: o.x - eixo.o.x, y: o.y - eixo.o.y } : null;
      }
    } else {
      const w = encaixaJuntos(g.de, v, D, D.mods);
      if (w) { g.para = levar(g.de, w, D.sala); g.v = w; }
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
    if (!g.para || g.para.every((m, i) => m.parede === g.de[i].parede && m.s === g.de[i].s && m.x === g.de[i].x && m.y === g.de[i].y)) { g.de.forEach((m) => s.mover(m.id, m, g.D0.sala)); s.parou(); mostra(''); if (g.auto) setSel(null); return; }
    poeMov(g, [g.para]);
    feito.current = g;
  };
  /** Medida digitada + Enter: durante o movimento ou logo depois dele. */
  const aplicaDigitado = () => {
    const g = mov.current ?? feito.current, v = lerDigitado(digitado.current), agora = !!mov.current, andou = g?.v ? Math.hypot(g.v.x, g.v.y) : 0;
    digitado.current = '';
    if (!g) { mostra(''); return; }
    const volta = (t: string) => { setDica(t); mostra(andou ? emMm(andou) : ''); };
    if (!v) { volta('Não entendi a medida. Digite só o número, em milímetros.'); return; }
    const D = { ...g.D0, mods: parados(g) }, cabe = (l: Modulo3D[][]) => cabem(l.flat().map((m, i) => ({ ...m, id: `novo${i}` })), D, D.mods);
    if ('mm' in v) {
      if (g.para && !g.v) { volta('Mudou de parede: solte primeiro e depois mova de novo com a medida.'); return; }
      // Anda para o lado em que o mouse levou; sem levar, para a direita dele.
      const e = andou ? { x: g.v!.x / andou, y: g.v!.y / andou } : quadroDe(g.de[0], D.sala)!.dir, passo = { x: e.x * v.mm, y: e.y * v.mm }, para = levar(g.de, passo, D.sala);
      if (!cabe([para])) { volta(`Não cabe ${emMm(Math.abs(v.mm))} para esse lado: bate em outro módulo ou passa da parede.`); return; }
      g.para = para; g.v = passo;
      if (agora) { palco.current?.linha(null); palco.current?.copiar([]); mov.current = null; feito.current = g; }
      poeMov(g, [para], !agora);
      mostra(emMm(Math.abs(v.mm)));
      return;
    }
    if (agora || !g.copia || !andou) { volta('Para fazer várias cópias: copie o primeiro (M, Ctrl, clique), depois digite 3x e Enter.'); return; }
    const n = 'vezes' in v ? v.vezes : v.divide, k = 'vezes' in v ? 1 : 1 / n;
    const l = Array.from({ length: n }, (_, i) => levar(g.de, { x: g.v!.x * k * (i + 1), y: g.v!.y * k * (i + 1) }, D.sala));
    if (!cabe(l)) { volta(`Não cabem ${n} cópias nesse espaço.`); return; }
    poeMov(g, l, true);
    mostra('vezes' in v ? `${n}x` : `/${n}`);
  };

  const desce = (e: React.PointerEvent) => {
    const s = palco.current;
    if (e.button !== 0 || !s || s.mexendo) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (ferr === 'tampar') { if (!trava) clicaTamp(e.clientX, e.clientY); return; }
    if (movV.current) { levaVao(e.clientX, e.clientY); poeVao(); return; }
    if (!trava && !mov.current && des.desce(e, ferr, pedra)) { if (des.ativo) (e.target as HTMLElement).setPointerCapture?.(e.pointerId); return; }
    const h = s.pegar(e.clientX, e.clientY);
    if (ferr === 'selecionar') {
      const modo = e.ctrlKey && !e.shiftKey ? 'soma' : e.shiftKey ? 'troca' : 'novo';
      caixa.current = { x: e.clientX, y: e.clientY, ids: modo === 'novo' ? [] : ids, modo };
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    } else if (ferr === 'apagar') { if (h) apagar([h.mod]); else { const b = s.mira(e.clientX, e.clientY); if (b?.bloco) apagarPedra(b.bloco); else if (b?.vao) apagarVao(b.vao); } }
    else if (ferr === 'medir') {
      const p = s.ponto(e.clientX, e.clientY)?.p;
      if (!p) return;
      if (trena.current) { const t = emMm(p.distanceTo(V3(trena.current)) * 1000); trena.current = null; setDica(`Medida: ${t}`); mostra(t); } else { trena.current = p; mostra('0 mm'); }
    } else if (ferr === 'mover' && !trava) {
      if (mov.current) { levaMov(mov.current, e.clientX, e.clientY, mov.current.presa || e.shiftKey); terminaMov(); return; }
      const va = h ? undefined : s.mira(e.clientX, e.clientY)?.vao, vv = va && dr.current.vaos?.find((v) => v.id === va), onde = vv && naParede(e.clientX, e.clientY);
      if (vv && onde) { setVao(vv.id); movV.current = { id: vv.id, D0: dr.current, de: vv, du: onde.u - vv.s, novo: vv, x: e.clientX, y: e.clientY }; (e.target as HTMLElement).setPointerCapture?.(e.pointerId); return; }
      const auto = !ids.length, quais = auto ? (h ? [h.mod] : []) : ids, de = dr.current.mods.filter((m) => quais.includes(m.id)), p = s.ponto(e.clientX, e.clientY)?.p;
      if (!de.length || !p) return;
      if (de.some((m) => m.parede !== de[0].parede)) { setDica('Para mover juntos, escolha módulos da mesma parede (ou todos soltos).'); return; }
      const alt = p.y * 1000, c = s.chao(e.clientX, e.clientY, alt);
      if (!c) return;
      feito.current = null; digitado.current = '';
      if (auto) setSel({ mod: quais[0] });
      mov.current = { ids: quais, de, D0: dr.current, copia: false, presa: false, auto, h: alt, c0: c, p0: { x: p.x, y: p.y, z: p.z }, x: e.clientX, y: e.clientY, para: null, v: null };
      mostra('0 mm');
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    }
  };
  const move = (e: React.PointerEvent) => {
    const s = palco.current;
    if (!s || s.mexendo || des.move(e)) return;
    if (movV.current) { levaVao(e.clientX, e.clientY); return; }
    if (ferr === 'tampar') { if (!trava) mostraTamp(e.clientX, e.clientY); return; }
    const k = caixa.current;
    if (k && laco.current) {
      const b = host.current!.getBoundingClientRect(), longe = Math.hypot(e.clientX - k.x, e.clientY - k.y) > 5;
      laco.current.hidden = !longe;
      laco.current.className = `p3-laco${e.clientX < k.x ? ' toca' : ''}`;
      Object.assign(laco.current.style, { left: `${Math.min(e.clientX, k.x) - b.left}px`, top: `${Math.min(e.clientY, k.y) - b.top}px`, width: `${Math.abs(e.clientX - k.x)}px`, height: `${Math.abs(e.clientY - k.y)}px` });
    } else if (mov.current) levaMov(mov.current, e.clientX, e.clientY, mov.current.presa || e.shiftKey);
    else if (trena.current) { const p = s.ponto(e.clientX, e.clientY)?.p; if (p) { s.linha(V3(trena.current), p, 0x7c3aed); mostra(emMm(p.distanceTo(V3(trena.current)) * 1000)); } }
  };
  /** Ferramentas que precisam de um ponto certo mostram as bolinhas; ao girar a vista elas somem. */
  const bolas = (e: React.PointerEvent) => {
    const s = palco.current;
    if (!s) return;
    if (s.mexendo || !['medir', 'retangulo', 'linha', 'empurrar', 'mover'].includes(ferr) || (trava && ferr !== 'medir') || mov.current) s.semBolinhas();
    else s.bolinhas(e.clientX, e.clientY, des.onde);
  };
  const solta = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (e.type === 'pointerup' && !palco.current?.mexendo && des.solta(e)) return;
    const k = caixa.current, g = mov.current, gv = movV.current;
    if (gv && Math.hypot(e.clientX - gv.x, e.clientY - gv.y) > 6 && e.type === 'pointerup') { poeVao(); return; }
    if (g && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 6 && e.type === 'pointerup' && !palco.current?.mexendo) { terminaMov(); return; } // arrastou segurando: solta e fica
    if (!k || !palco.current) return;
    caixa.current = null;
    if (laco.current) laco.current.hidden = true;
    const arrastou = Math.hypot(e.clientX - k.x, e.clientY - k.y) > 5, h = arrastou ? null : palco.current.pegar(k.x, k.y);
    const quais = arrastou ? palco.current.naCaixa(k.x, k.y, e.clientX, e.clientY, e.clientX >= k.x) : h ? [h.mod] : [];
    const b = arrastou || h ? undefined : palco.current.mira(k.x, k.y);
    if (b?.bloco) { setPedra(b.bloco); return; }
    if (b?.vao) { setVao(b.vao); return; }
    if (k.modo === 'novo') { setPedra0(null); setVao0(null); }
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
      const noCanto = cur.canto === 'reto' && cur.cegoLado === 'd' && !!v && Math.abs(cur.s + cur.l - v.s - v.l) < 1;
      // O canto reto cresce para o lado da porta: a parte sem porta não sai do canto, e o vizinho anda.
      if (noCanto) m = { ...m, s: Math.round((cur.s + cur.l - m.l) * 10) / 10 };
      else if (w && v && m.s + m.l > v.s + v.l + 0.5 && m.l <= v.l) m = { ...m, s: Math.round((v.s + v.l - m.l) * 10) / 10 };
    }
    const novo = { ...d, mods: d.mods.map((x) => (x.id === cur.id ? m : x)) };
    setD((m.canto === 'reto' && m.l > cur.l && abrirLugar(novo, cur.id)) || novo, k && cur.id + k);
  };
  const apagar = (quais = ids) => { if (quais.length && !trava) { setD({ ...dr.current, mods: dr.current.mods.filter((m) => !quais.includes(m.id)) }); setSel(null); } };
  const apagarPedra = (id: string) => { if (trava) return; setD({ ...dr.current, blocos: (dr.current.blocos ?? []).filter((b) => b.id !== id) }); setPedra0(null); };
  const mudaPedra = (b: Bloco3D, k?: string) => setD({ ...dr.current, blocos: (dr.current.blocos ?? []).map((x) => (x.id === b.id ? b : x)) }, k && b.id + k);
  const somaPedra = (b: Bloco3D) => { if (trava) return; const D = dr.current; if ((D.blocos?.length ?? 0) >= 400) { setDica('O projeto chegou no limite de 400 formas.'); return; } setD({ ...D, blocos: [...(D.blocos ?? []), b] }); setPedra(b.id); };
  const copiaPedra = (b: Bloco3D) => somaPedra({ ...andar(b, { x: 100, y: 0, z: 100 }), id: novoId(), nome: nomeNovo(dr.current, b.nome.replace(/ \d+$/, '')) });
  /** Pedra para usar em peças novas: a escolhida na lista, senão a última do projeto. */
  const corPedra = () => { const c = acab(balde); return c?.tipo === 'pedra' ? c.id : dr.current.blocos?.at(-1)?.cor ?? 'sis-preto'; };
  const porBancada = (m: Modulo3D) => { const b = bancada(m, dr.current, corPedra()); if (b) { somaPedra(b); setDica('Bancada de 20 mm colocada. Mude a pedra e as medidas aqui ao lado.'); } else setDica('Este balcão já tem pedra em cima.'); };
  const pedraNova = () => {
    const p = dr.current.sala.pts, x = Math.round((Math.min(...p.map((q) => q.x)) + Math.max(...p.map((q) => q.x))) / 2 - 600), y = Math.round((Math.min(...p.map((q) => q.y)) + Math.max(...p.map((q) => q.y))) / 2 - 300);
    somaPedra({ id: novoId(), nome: nomeNovo(dr.current), pts: [{ x, y }, { x: x + 1200, y }, { x: x + 1200, y: y + 600 }, { x, y: y + 600 }], y: 860, alt: 20, cor: corPedra() });
  };
  /** Frente escolhida no desenho que leva puxador (a folha do meio do canto não leva). */
  const pSel = sel?.ref && cur ? calc.find((r) => r.m.id === cur.id)?.pecas.find((p) => p.k === sel.ref) : undefined, frenteSel = pSel?.grupo === 'frente' && pSel.abre && !pSel.semMao ? pSel.k : undefined;
  const usarPux = (id: string | undefined, o: OndeVale) => {
    const D = dr.current, x = todosPux(puxR.current).find((q) => q.id === id);
    if (o === 'projeto') {
      const { pux: _, ...r } = D, { puxador: _p, ...ferr } = D.ferr;
      setD(id ? { ...r, ferr, pux: id } : r);
      const proprios = D.mods.filter((m) => m.pux || Object.values(m.aj ?? {}).some((a) => a.pux)).map((m) => `M${m.n}`);
      if (proprios.length) setDica(`${proprios.join(', ')} ${proprios.length > 1 ? 'continuam com puxador próprio' : 'continua com puxador próprio'}.`);
    } else if (cur) muda(o === 'modulo' ? { pux: id } : ajustar(cur, frenteSel!, { pux: id }));
    if (x && !x.prod) setDica(`${x.nome}: sem preço no Estoque, não entra na lista do que pedir.`);
  };
  const usarAcab = (x: Acab3D) => { if (balde === x.id && ferr === 'pintar') { setBalde(undefined); usar('selecionar'); return; } setBalde(x.id); if (ferr !== 'retangulo' && ferr !== 'linha') usar('pintar'); };
  /** Cópia do balcão, no primeiro lugar livre depois dele. */
  const copiarPara = (ms: Modulo3D[]) => { for (const m of ms) {
    por({ ...m, id: novoId(), n: Math.max(0, ...dr.current.mods.map((x) => x.n)) + 1 }, null, undefined, aoLado(m, dr.current));
  } };
  /** Peça escolhida no painel (null = nenhuma). */
  const escolher = (k: string | null) => cur && setSel(k ? { mod: cur.id, ref: k } : { mod: cur.id });
  const rCur = cur && calc.find((r) => r.m.id === cur.id), peca = sel?.ref ? rCur?.pecas.find((p) => p.k === sel.ref) : undefined;
  const tirarModelo = async (x: Pronto) => {
    if (!confirm(`Tirar "${x.nome}" da biblioteca de todos? Os projetos já feitos não mudam.`)) return;
    try { setModelos(await api.del<Modelo[]>(`/projetos-3d/biblioteca/${x.id}`)); } catch (e) { setErr((e as Error).message); }
  };
  const pd = pedra ? d.blocos?.find((b) => b.id === pedra) ?? null : null;
  const vd = vaoId ? d.vaos?.find((v) => v.id === vaoId) ?? null : null;
  const duplicar = () => (vd ? copiaVao(vd) : pd ? copiaPedra(pd) : copiarPara(d.mods.filter((m) => ids.includes(m.id))));
  const guardados = useRef<Modulo3D[]>([]), pedraG = useRef<Bloco3D | null>(null);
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
      const u = URL.createObjectURL(await arquivoGlb(dv, base.mats, { aberto: todos, puxador: !!d.ferr.puxador }));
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
      if (!trava && !g && (!c || e.key === 'Control') && des.tecla(e, ferr)) { e.preventDefault(); return; }
      if (des.ativo && c && e.key !== 'Control') { if (t === 'z') faz(cancela); return; }
      if (c && 'zycvad'.includes(t) && t.length === 1) {
        if (g && t !== 'z') return;
        if (t === 'z') faz(() => { if (g) cancela(); else { feito.current = null; voltar(e.shiftKey ? 'depois' : 'antes'); } });
        else if (t === 'y') faz(() => { feito.current = null; voltar('depois'); });
        else if (t === 'd') faz(duplicar);
        else if (t === 'a') faz(() => setSel(selDe(d.mods.map((m) => m.id))));
        else if (t === 'c') { guardados.current = d.mods.filter((m) => ids.includes(m.id)); pedraG.current = pd; }
        else if (t === 'v' && pedraG.current) faz(() => copiaPedra(pedraG.current!));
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
      if (e.key === 'Delete') { if (vaoId) apagarVao(vaoId); else if (pedra) apagarPedra(pedra); else if (!g) apagar(); }
      else if (e.key === 'Escape') { if (g || movV.current || trena.current || caixa.current) cancela(); else { feito.current = null; mostra(''); setSel(null); setPedra0(null); setVao0(null); if (ferr === 'tampar') usar('selecionar'); } }
      else if (!e.repeat && !e.shiftKey && TECLA[t]) faz(() => usar(TECLA[t]));
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const ws = paredes(d.sala);
  return (
    <div className={`p3ui p3${fechado.includes('e') ? ' sem-e' : ''}${fechado.includes('d') ? ' sem-d' : ''}`}>
      <div className="p3-topo">
        <button className="p3-so p3-q" onClick={() => void sair()} title="Salva e volta para os projetos" aria-label="Fechar o projeto"><Ic n="voltar" /></button>
        <input className="p3-nome" value={nome} disabled={!!trava} maxLength={120} onChange={(e) => setNome(e.target.value)} aria-label="Nome do projeto" placeholder="Nome do projeto" />
        <input className="p3-cli" value={cliente} disabled={!!trava} maxLength={120} onChange={(e) => setCliente(e.target.value)} aria-label="Cliente" placeholder="Cliente" />
        <span className="p3-cod">{p0.code}</span>
        <span className="p3-esp" />
        {!trava && <><button className="p3-so p3-q" onClick={() => voltar('antes')} disabled={!hist.current.antes.length} title="Desfazer (Ctrl+Z)" aria-label="Desfazer"><Ic n="desfazer" /></button>
          <button className="p3-so p3-q" onClick={() => voltar('depois')} disabled={!hist.current.depois.length} title="Refazer (Ctrl+Y)" aria-label="Refazer"><Ic n="refazer" /></button>
          <button className="p3-q p3-salvo" disabled={!sujo || conflito} onClick={() => void salvar()} title="Salva sozinho; use para salvar agora (Ctrl+S)"><Ic n={sujo ? 'salvar' : 'certo'} />{sujo ? 'Salvar' : 'Salvo'}</button></>}
        {veValores && <button disabled={!d.mods.length} onClick={() => setJanela('orcamento')}>Orçamento</button>}
        <button className="primary" disabled={!!busy || !d.mods.length || !!trava} onClick={() => setJanela('produzir')} title="Gera as peças e manda para a aprovação">Mandar para a produção</button>
      </div>
      {trava && <div className="alert info">{trava} {p0.projectId && <Link to={`/dinabox/${p0.projectId}`}>Ver na produção</Link>}</div>}
      <ErrorBox error={err} />
      <div className="p3-corpo">
        <aside className="p3-lib">
          <button disabled={!!trava} onClick={() => setJanela('paredes')}><Ic n="paredes" />Paredes do ambiente</button>
          <div className="tabs">{([['mods', 'Módulos'], ['acabs', 'Pedras'], ['puxs', 'Puxadores']] as const).map(([k, t]) => <button key={k} className={lado === k ? 'on' : ''} onClick={() => setLado(k)}>{t}</button>)}</div>
          {lado === 'puxs' && <Puxadores lib={puxs} prods={prods} pode={podeLib} trava={!!trava} pos={d.puxPos} onPos={(puxPos) => setD({ ...d, puxPos }, 'puxPos')}
            onLista={(l) => { puxR.current = l.lista; setPuxs(l.lista); if (l.prods) setProds(l.prods); }} alvo={cur ? { modulo: `M${cur.n}`, peca: frenteSel } : undefined}
            escolhido={(o) => (o === 'projeto' ? d.pux : o === 'modulo' ? cur?.pux : cur?.aj?.[sel?.ref ?? '']?.pux)} onEscolher={usarPux} />}
          {lado === 'acabs' && <>
            <Acabamentos empresa={acabs} setEmpresa={setAcabs} pode={podeLib} escolhido={balde} onEscolher={trava ? undefined : usarAcab} tipo={tipoAc} setTipo={setTipoAc} />
            {!trava && tipoAc === 'pedra' && <button onClick={pedraNova} title="Uma pedra de 1200 × 600 no meio do ambiente"><Ic n="pedra" />Pôr uma pedra pronta</button>}
            <p className="muted small">{fone ? 'Escolha e toque na pedra, no piso ou na parede.' : 'Escolha e clique na pedra, no piso ou na parede para pintar. Para desenhar uma pedra: R (retângulo) ou L (linha), depois P para dar a espessura.'}</p>
            {(d.blocos?.length ?? 0) > 0 && <><b className="p3-t">Pedras no projeto</b><div className="p3-mods">{d.blocos!.map((b) => <button key={b.id} className={pedra === b.id ? 'on' : ''} onClick={() => setPedra(b.id)}><Ic n="pedra" /><span>{b.nome}</span><small>{b.alt}</small></button>)}</div></>}
          </>}
          {lado === 'mods' && <><label className="p3-acha"><Ic n="busca" /><input type="search" value={acha} placeholder="Buscar módulo" aria-label="Buscar módulo" onChange={(e) => setAcha(e.target.value)} /></label>
          {!achados.length && !VAOS_PRONTOS.some((x) => simples(x.nome).includes(simples(acha.trim()))) && !simples('tamponamento lateral').includes(simples(acha.trim())) && <p className="muted small">Nenhum módulo com esse nome.</p>}
          {[...new Set(achados.map((x) => x.grupo))].map((gr) => <details key={gr + !!acha} className="p3-grupo" open={acha ? true : fone ? undefined : gr !== 'Outros'}><summary>{gr}</summary><div className="p3-grade">
            {achados.filter((x) => x.grupo === gr).map((x) => (
              <div key={x.k}><button disabled={!!trava} draggable={!trava} onDragStart={(e) => { e.dataTransfer.setData('text/x-p3', x.k); e.dataTransfer.effectAllowed = 'copy'; }} onClick={() => colocar(x)} title={`Clique para colocar ou arraste para o lugar${x.por ? `. Salvo por ${x.por}` : ''}`}>
                <Mini m={criar(x, 1, pad)} /><span>{x.nome}</span><small className="muted">{x.m.l ?? criar(x, 1, pad).l} mm</small>
              </button>{x.id && !trava && podeLib && <button className="p3-x" title="Tirar da biblioteca" aria-label={`Tirar ${x.nome} da biblioteca`} onClick={() => void tirarModelo(x)}><Ic n="x" /></button>}</div>
            ))}
          </div></details>)}
          {simples('tamponamento lateral').includes(simples(acha.trim())) && <details className="p3-grupo" open><summary>Acabamento do módulo</summary><div className="p3-grade">
            <div><button disabled={!!trava || !d.mods.length} draggable={!trava && !!d.mods.length} onDragStart={(e) => { e.dataTransfer.setData('text/x-p3tamp', '1'); e.dataTransfer.effectAllowed = 'copy'; }} onClick={() => { if (!fone) { usar('tampar'); setDica('Agora clique na lateral do módulo.'); } else if (cur) setAba('modulo'); else setDica('Escolha um módulo no desenho e use os botões de tamponamento nas medidas dele.'); }} title="Clique aqui e depois na lateral do módulo, ou arraste até ela">
              <svg viewBox="0 0 70 58" aria-hidden><rect x={18} y={12} width={30} height={34} /><rect x={51} y={12} width={4} height={34} className="ro" /><line x1={49} x2={49} y1={10} y2={48} className="px" /></svg><span>Tamponamento</span><small className="muted">na lateral</small></button></div>
          </div></details>}
          {VAOS_PRONTOS.some((x) => simples(x.nome).includes(simples(acha.trim()))) && <details className="p3-grupo" open={acha ? true : fone ? undefined : true}><summary>Portas e janelas</summary><div className="p3-grade">
            {VAOS_PRONTOS.filter((x) => simples(x.nome).includes(simples(acha.trim()))).map((x) => <div key={x.k}><button disabled={!!trava} draggable={!trava} onDragStart={(e) => { e.dataTransfer.setData('text/x-p3', x.k); e.dataTransfer.effectAllowed = 'copy'; }} onClick={() => colocarVao(x.k)} title="Clique para colocar ou arraste até a parede">
              <MiniVao v={x.v} /><span>{x.nome}</span><small className="muted">{x.v.l} × {x.v.a}</small></button></div>)}
          </div></details>}
          {(d.vaos?.length ?? 0) > 0 && <><b className="p3-t">Portas e janelas do projeto</b><div className="p3-mods">{d.vaos!.map((v) => <button key={v.id} className={vaoId === v.id ? 'on' : ''} onClick={() => setVao(v.id)}><Ic n="porta" /><span>{v.tipo === 'porta' ? 'Porta' : 'Janela'} na parede {v.parede + 1}</span><small>{v.l}</small></button>)}</div></>}
          {d.mods.length > 0 && <>
            <b className="p3-t">No projeto</b>
            <div className="p3-mods">
              {calc.map(({ m, avisos: av }) => <button key={m.id} className={ids.includes(m.id) ? 'on' : ''} onClick={(e) => { setSel(e.ctrlKey || e.shiftKey ? selDe(ids.includes(m.id) ? ids.filter((x) => x !== m.id) : [...ids, m.id]) : { mod: m.id }); setAba((a) => (a === 'materiais' ? 'modulo' : a)); }}>
                <b>M{m.n}</b><span>{m.nome}</span><small>{m.l}</small>{av.length > 0 && <i className={av.some((a) => a.nivel === 'erro') ? 'erro' : ''} title={av.map((a) => a.txt).join('\n')}>!</i>}</button>)}
            </div></>}
          </>}
        </aside>

        <div className="p3-palco" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (e.dataTransfer.types.includes('text/x-p3tamp')) mostraTamp(e.clientX, e.clientY); }}
          onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.types.includes('text/x-p3tamp')) { clicaTamp(e.clientX, e.clientY); return; } const kv = e.dataTransfer.getData('text/x-p3'); if (kv.startsWith('v.')) { colocarVao(kv, { x: e.clientX, y: e.clientY }); return; } const x = prontos.find((q) => q.k === e.dataTransfer.getData('text/x-p3')); if (x) colocar(x, palco.current?.chao(e.clientX, e.clientY)); }}>
          <div ref={host} className="p3-tela" style={{ cursor: cursorDe(ferr, ferr === 'pintar' ? acab(balde)?.cor : undefined) }} onPointerLeave={() => { palco.current?.semBolinhas(); palco.current?.fantasma(null); }} onPointerDown={(e) => (e.pointerType === 'touch' ? toca(e) : desce(e))} onPointerMove={(e) => (e.pointerType === 'touch' ? arrasta(e) : (move(e), bolas(e)))}
            onPointerUp={(e) => (e.pointerType === 'touch' ? larga() : solta(e))} onPointerCancel={(e) => (e.pointerType === 'touch' ? larga() : cancela())} onDoubleClick={abre} />
          <div ref={laco} className="p3-laco" hidden />
          {!fone && <Barra ferr={ferr} usar={usar} trava={!!trava} enquadrar={() => palco.current?.enquadrar()} ajuda={() => setAjuda(true)} />}
          <div className="p3-vistas">
            <button onClick={() => palco.current?.ver(d.sala)}><Ic n="casa" />Tudo</button>
            <button onClick={() => palco.current?.ver(d.sala, 'cima')}><Ic n="cima" />De cima</button>
            {ws.length > 0 && <select value="" aria-label="Ver uma parede de frente" onChange={(e) => palco.current?.ver(d.sala, Number(e.target.value))}><option value="" disabled>De frente</option>{ws.map((w) => <option key={w.i} value={w.i}>Parede {w.i + 1}</option>)}</select>}
            {cur && <button onClick={() => palco.current?.perto(cur.id)} title="Ver este módulo de perto"><Ic n="perto" />M{cur.n}</button>}
          </div>
          <div className="p3-vistas d">
            {(['e', 'd'] as const).map((k) => { const t = `${fechado.includes(k) ? 'Mostrar' : 'Esconder'} ${k === 'e' ? 'a biblioteca' : 'as medidas'}`; return <button key={k} className={`p3-so${fechado.includes(k) ? '' : ' on'}`} onClick={() => setFechado(k)} title={t} aria-label={t}><Ic n={k === 'e' ? 'painelE' : 'painelD'} /></button>; })}
            <button className="p3-so" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())} title="Tela cheia: esconde também as guias do navegador (F11)" aria-label="Tela cheia"><Ic n="cheia" /></button>
          </div>
          <div className="p3-modo">
            <button className={todos ? 'on' : ''} onClick={() => { setTodos(!todos); setAbertos([]); setExplodir(false); }}><Ic n="porta" />{todos ? 'Fechar' : 'Abrir'} portas</button>
            <button className={explodir ? 'on' : ''} onClick={() => { setExplodir(!explodir); setTodos(false); setAbertos([]); }}><Ic n="separar" />Separar peças</button>
            <button disabled={!d.mods.length && !d.blocos?.length} onClick={() => setJanela('imagem')}><Ic n="foto" />Imagem</button>
            <button disabled={(!d.mods.length && !d.blocos?.length) || !!busy} onClick={blender} title="Arquivo 3D (.glb) para abrir no Blender"><Ic n="cubo" />Blender</button>
          </div>
          {fone && ferr === 'pintar' && <button className="p3-parar primary" onClick={() => { setBalde(undefined); usar('selecionar'); }}><Ic n="certo" />Parar de pintar</button>}
          {(busy || dica) && <div className="p3-dica" onClick={() => setDica(null)}>{busy ?? dica}</div>}
        </div>

        <aside className="p3-lado">
          <div className="tabs">
            {([['modulo', vd ? (vd.tipo === 'porta' ? 'Porta' : 'Janela') : pd ? 'Pedra' : 'Módulo'], ['pecas', `Peças (${cur ? calc.find((r) => r.m.id === cur.id)?.pecas.length ?? 0 : nPecas})`], ['materiais', 'Materiais']] as [Aba, string][]).map(([k, t]) => <button key={k} className={aba === k ? 'on' : ''} onClick={() => { setAba(k); if (k !== 'pecas' && sel?.ref) setSel({ mod: sel.mod }); }}>{t}</button>)}
          </div>
          {aba === 'modulo' && pd && <Pedra key={pd.id} b={pd} empresa={acabs} trava={!!trava} muda={mudaPedra} onDup={() => copiaPedra(pd)} onApagar={() => apagarPedra(pd.id)} erro={setDica} />}
          {aba === 'modulo' && vd && <VaoProps key={vd.id} v={vd} ws={ws} alt={d.sala.alt} trava={!!trava} bate={!!d.vaos?.some((o) => cruzaVao(o, vd))} muda={(q, k) => mudaVao(vd.id, q, k)} onDup={() => copiaVao(vd)} onApagar={() => apagarVao(vd.id)} />}
          {aba === 'modulo' && !pd && !vd && (cur
            ? <Props puxs={puxs} m={cur} d={d} mats={base.mats} onGuardar={podeLib ? () => setJanela('guardar') : undefined} onPecas={() => { setAba('pecas'); setSel({ mod: cur.id }); }} trava={!!trava} avisos={avisos.filter((a) => a.mod === cur.id)} muda={muda} aberto={todos || abertos.includes(cur.id)}
                onAbrir={() => { setExplodir(false); if (todos) { setTodos(false); setAbertos(d.mods.filter((m) => m.id !== cur.id).map((m) => m.id)); } else setAbertos(abertos.includes(cur.id) ? abertos.filter((x) => x !== cur.id) : [...abertos, cur.id]); }}
                onTamp={(l, chao) => tampar(cur.id, l, chao)} onPedra={ehBalcao(cur) ? () => porBancada(cur) : undefined} onDup={duplicar} onApagar={() => apagar()} onIgualar={() => setD({ ...d, mods: d.mods.map((m) => (m.id !== cur.id && ((ehBalcao(m) && ehBalcao(cur)) || (m.tipo === 'aereo' && cur.tipo === 'aereo')) ? igualar(m, cur, d.regras ?? REGRAS0) : m)) })} />
            : ids.length > 1 ? <div className="p3-form"><b>{ids.length} módulos escolhidos</b><p className="muted">Aperte M para mover todos juntos.</p><div className="p3-linha"><button onClick={duplicar} disabled={!!trava}><Ic n="copiar" />Duplicar</button><button className="danger" onClick={() => apagar()} disabled={!!trava}><Ic n="lixo" />Apagar</button></div></div>
            : <p className="muted">{fone ? 'Toque num módulo do desenho para ver as medidas. Com ele escolhido, arraste para mudar de lugar.' : 'Clique num módulo do desenho para mudar as medidas. O mouse funciona como no SketchUp: aperte a roda para girar, com Shift para arrastar a vista, e role para dar zoom.'}</p>)}
          {aba === 'pecas' && <>
            {sel?.ref && <DetalhePeca calc={calc} mats={base.mats} mod={sel.mod} peca={sel.ref} />}
            {cur && peca && rCur && <PecaEdit puxs={puxs} key={cur.id + peca.k} m={cur} r={rCur} mats={base.mats} muda={muda} trava={!!trava} p={peca} escolher={escolher} />}
            {cur && !rCur?.pecas.length && avisos.some((a) => a.mod === cur.id && a.nivel === 'erro') && <div className="p3-form">
              {avisos.filter((a) => a.mod === cur.id && a.nivel === 'erro').map((a, i) => <div key={i} className="alert err small">{a.txt}</div>)}
              {!trava && <><button onClick={() => voltar('antes')} disabled={!hist.current.antes.length}><Ic n="desfazer" />Desfazer a última mudança</button>
                {Object.keys(cur.aj ?? {}).map((k) => <button key={k} onClick={() => muda(ajustar(cur, k, null))}><Ic n="normal" />{nomeChave(k)}: voltar ao normal</button>)}
                {cur.extras?.map((x) => <button key={x.id} onClick={() => muda({ extras: cur.extras!.filter((o) => o.id !== x.id) })}><Ic n="lixo" />Tirar a peça {x.nome}</button>)}</>}
            </div>}
            {!sel?.ref && nPecas > 0 && <p className="muted small">Clique numa peça, aqui ou no desenho, para ver os furos e mudar chapa, fita, medida e lugar.</p>}
            {cur && <button className="link small" onClick={() => setSel(null)}>ver as peças de todos os módulos</button>}
            {cur && <MaisPecas m={cur} muda={muda} trava={!!trava} escolher={escolher} />}
            <ListaPecas calc={calc} mats={base.mats} mod={sel?.mod ?? null} peca={sel?.ref} onPeca={(mod, ref) => setSel({ mod, ref })} />
            {!nPecas && <p className="muted">Nenhuma peça ainda. Coloque um módulo{erros.length ? ' e corrija os avisos' : ''}.</p>}
          </>}
          {aba === 'materiais' && <Materiais verPux={() => { setLado('puxs'); if (fechado.includes('e')) setFechado('e'); }} d={dv} base={{ ...base, prods }} empresa={acabs} trava={!!trava} setD={setD} regras={base.pad.regras} />}
        </aside>
      </div>
      <div className="p3-status">
        {!fone && <span className="p3-ajuda">{DICA[ferr]}</span>}
        <div className="p3-conta"><span><b>{d.mods.length}</b> módulos</span><span><b>{nPecas}</b> peças</span>
          {semMat && d.mods.length > 0 ? <button className="erro" onClick={() => setAba('materiais')}><Ic n="aviso" />Escolha os materiais</button>
            : avisos.length > 0 && <button className={erros.length ? 'erro' : ''} onClick={() => { const a = erros[0] ?? avisos[0]; setSel({ mod: a.mod }); setAba('modulo'); }}><Ic n="aviso" />{erros.length ? `${erros.length} para corrigir` : `${avisos.length} ${avisos.length > 1 ? 'avisos' : 'aviso'}`}</button>}</div>
        {!fone && <span className="p3-med">Medida <output ref={medida} /></span>}
      </div>

      {ajuda && <Ajuda onClose={() => setAjuda(false)} />}
      {janela === 'paredes' && <Paredes d={d} novo={p0.rev === 1 && !d.mods.length && d.sala === inicial.sala} onClose={() => setJanela(null)} onSave={(n) => { setD(n); setJanela(null); palco.current?.ver(n.sala); setDica('Ambiente criado. Agora coloque os módulos.'); }} />}
      {janela === 'imagem' && palco.current && <Imagem d={dv} mats={base.mats} palco={palco.current} vista={vista} nome={`${p0.code} ${nome}`} onClose={() => setJanela(null)} />}
      {janela === 'guardar' && cur && <Guardar m={cur} modelos={modelos} onClose={() => setJanela(null)} onSave={(l, n) => { setModelos(l); setJanela(null); setDica(`"${n}" está na biblioteca, à esquerda.`); }} />}
      {janela === 'orcamento' && <Orcamento3D d={dv} lib={puxs} calc={calc} mats={base.mats} onClose={() => setJanela(null)} />}
      {janela === 'produzir' && (
        <Modal title="Mandar para a produção" onClose={() => setJanela(null)} actions={<><button onClick={() => setJanela(null)}>Cancelar</button><button className="primary" disabled={!!busy || erros.length > 0} onClick={produzir}>{busy ?? 'Gerar as peças'}</button></>}>
          {erros.length > 0 ? <>
            <div className="alert err">Corrija antes de mandar:</div>
            <ul>{erros.map((a, i) => <li key={i}><button className="link" onClick={() => { setSel({ mod: a.mod }); setAba('modulo'); setJanela(null); }}>M{a.n}</button>: {a.txt}</li>)}</ul>
          </> : <>
            <p>Vão <b>{d.mods.length} módulos</b> e <b>{nPecas} peças</b>, com fitas e furos, para a tela do projeto <b>{p0.code}</b>. Lá você manda para a aprovação dos chefes e depois cria o lote, igual aos projetos do Dinabox.</p>
            {avisos.length > 0 && <div className="alert warn">{avisos.map((a) => `M${a.n}: ${a.txt}`).join(' ')}</div>}
            {faltaFerr(dv, calc).length > 0 && <div className="alert warn">Sem {faltaFerr(dv, calc).join(', ')} no projeto: não vão entrar na lista do que pedir. Escolha na aba Materiais se quiser.</div>}
            <p className="muted small">Enquanto ninguém aprovou, dá para mudar o projeto e mandar de novo.</p>
          </>}
          <ErrorBox error={err} />
        </Modal>
      )}
    </div>
  );
}
