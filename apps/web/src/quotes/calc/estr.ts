import { FUNDO0, Mod, rodapeAlt, uid, type Ferr, type PrecoKey } from './calcModel';

/**
 * Módulo montado peça por peça (editor por vãos, como Promob/Dinabox).
 * A caixa (laterais, base, topo/travessas, fundo) fica em volta de um vão; cada vão pode ser dividido
 * em vãos menores por prateleiras (na altura) ou divisórias (na largura), e pode ter uma frente
 * (porta, basculante, gaveta, portas de correr). As medidas dos vãos são "livres" (dividem o que sobra)
 * ou fixas em mm, então o módulo se ajusta sozinho quando muda a largura/altura no orçamento.
 * Tudo em milímetros; origem no canto de trás, embaixo, à esquerda; a frente fica para +z.
 */
export type Frente = 'porta-e' | 'porta-d' | 'porta-2' | 'basc' | 'gaveta' | 'correr';
export const FRENTES: [Frente | '', string][] = [
  ['', 'Sem frente (aberto)'],
  ['porta-e', 'Porta (dobradiça à esquerda)'],
  ['porta-d', 'Porta (dobradiça à direita)'],
  ['porta-2', 'Duas portas'],
  ['basc', 'Basculante (abre para cima)'],
  ['gaveta', 'Gaveta'],
  ['correr', 'Portas de correr'],
];
/** div: 'h' = dividido na altura (prateleiras), 'v' = na largura (divisórias); sep false = sem peça entre os vãos (gavetas). tam = medida fixa (mm) do vão dentro do pai. */
export type Vao = { id: string; tam?: number | null; div?: 'h' | 'v'; sep?: boolean; filhos?: Vao[]; frente?: Frente; cab?: boolean };
/** Ajuste de uma peça: material próprio, bordas com fita, recuo da frente (prateleira/divisão), tirar a peça, ferragem própria. */
export type Ajuste = { nome?: string; mat?: string; fita?: [boolean, boolean, boolean, boolean]; recuo?: number; sem?: boolean; ferr?: Partial<Record<PrecoKey, string>> };
/**
 * Peça livre: medidas e posição à mão, em mm ou com fórmula usando L (largura do módulo), A (altura), P (profundidade)
 * e E (espessura da chapa), por exemplo "L-2*E" ou "A/2". w = largura (x), h = altura (y), d = profundidade (z);
 * x, y, z = canto de trás, embaixo, à esquerda. fita = bordas [comprimento 1, comprimento 2, largura 1, largura 2].
 */
export type Livre = { id: string; nome: string; mat: 'int' | 'ext' | 'fundo'; w: string; h: string; d: string; x: string; y: string; z: string; fita?: [boolean, boolean, boolean, boolean] };
export type Estr = { topo: 'inteiro' | 'travessas' | 'sem'; base?: boolean; vao: Vao; aj?: Record<string, Ajuste>; livres?: Livre[] };

/** Peças livres prontas para começar. */
export const LIVRES0: { nome: string; l: Omit<Livre, 'id'> }[] = [
  { nome: 'Peça livre', l: { nome: 'Peça livre', mat: 'int', w: '300', h: '300', d: 'E', x: 'L/2-150', y: 'A/2-150', z: 'P', fita: [true, false, false, false] } },
  { nome: 'Tampo', l: { nome: 'Tampo', mat: 'ext', w: 'L', h: 'E', d: 'P+20', x: '0', y: 'A', z: '0', fita: [true, false, true, true] } },
  { nome: 'Prateleira solta', l: { nome: 'Prateleira', mat: 'int', w: 'L-2*E', h: 'E', d: 'P-40', x: 'E', y: 'A/2', z: '20', fita: [true, false, false, false] } },
  { nome: 'Painel lateral', l: { nome: 'Painel lateral', mat: 'ext', w: 'E', h: 'A', d: 'P+18', x: 'L', y: '0', z: '0', fita: [true, true, true, true] } },
  { nome: 'Testeira', l: { nome: 'Testeira', mat: 'ext', w: 'L', h: '100', d: 'E', x: '0', y: 'A', z: 'P', fita: [true, true, false, false] } },
];

/** Conta simples com L, A, P, E (+ - * / e parênteses). Erro ou vazio = null. */
export function conta(expr: string, v: { L: number; A: number; P: number; E: number }): number | null {
  const t = String(expr ?? '').replace(/,/g, '.').replace(/\s+/g, '').toUpperCase();
  if (!t) return null;
  let i = 0;
  const num = (): number | null => {
    if (t[i] === '(') { i++; const r = soma(); if (t[i] !== ')') return null; i++; return r; }
    if (t[i] === '-') { i++; const r = num(); return r == null ? null : -r; }
    if ('LAPE'.includes(t[i]) && t[i]) { const k = t[i] as 'L' | 'A' | 'P' | 'E'; i++; return v[k]; }
    const m = /^\d+(\.\d+)?/.exec(t.slice(i));
    if (!m) return null;
    i += m[0].length;
    return Number(m[0]);
  };
  const mult = (): number | null => {
    let r = num();
    while (r != null && (t[i] === '*' || t[i] === '/')) { const op = t[i++]; const b = num(); if (b == null) return null; r = op === '*' ? r * b : b === 0 ? null : r / b; }
    return r;
  };
  const soma = (): number | null => {
    let r = mult();
    while (r != null && (t[i] === '+' || t[i] === '-')) { const op = t[i++]; const b = mult(); if (b == null) return null; r = op === '+' ? r + b : r - b; }
    return r;
  };
  const r = soma();
  return r != null && i === t.length && Number.isFinite(r) ? r : null;
}

/** Uma peça com lugar no módulo. abre: como a frente abre no 3D (e/d = dobradiça, b = basculante, g = gaveta, c = correr). */
export type Parte = {
  /** k = id da peça (fica igual enquanto a estrutura não muda; os ajustes usam ele). matId = material próprio. */
  k: string; matId?: string;
  nome: string; mat: 'int' | 'ext' | 'fundo'; x: number; y: number; z: number; w: number; h: number; d: number;
  fita: number[]; esp?: number; abre?: 'e' | 'd' | 'b' | 'g' | 'c'; grupo?: string; puxLado?: 'dir' | 'esq' | 'meio'; tubo?: boolean;
};
export type VaoRect = { id: string; x0: number; x1: number; y0: number; y1: number; z0: number; z1: number; folha: boolean };

const FOLGA_EXT = 2; // folga da frente na borda de fora (mm)
const FOLGA = 3; // folga entre frentes (mm)
const RECUO_PRAT = 20; // prateleira recuada da frente (mm)
const FRENTE_ESP = 18;
export const dobradicas = (h: number) => (h <= 900 ? 2 : h <= 1500 ? 3 : h <= 2000 ? 4 : 5);

export const novoVao = (p: Partial<Vao> = {}): Vao => ({ id: uid(), ...p });
/** Acha o vão pelo id (e o pai dele). */
export function achaVao(v: Vao, id: string, pai: Vao | null = null): { v: Vao; pai: Vao | null } | null {
  if (v.id === id) return { v, pai };
  for (const f of v.filhos ?? []) { const r = achaVao(f, id, v); if (r) return r; }
  return null;
}
/** Cópia da estrutura trocando um vão. */
export function trocaVao(v: Vao, id: string, fn: (v: Vao) => Vao): Vao {
  if (v.id === id) return fn(v);
  return v.filhos ? { ...v, filhos: v.filhos.map((f) => trocaVao(f, id, fn)) } : v;
}

/** Estrutura inicial a partir do módulo automático (portas, gavetas, prateleiras, divisões). */
export function estrDe(m: Mod): Estr {
  const topo: Estr['topo'] = m.tipo === 'balcao' || m.tipo === 'gaveteiro' ? 'travessas' : 'inteiro';
  const g = Math.max(0, m.gavetas), temPorta = m.porta !== 'nenhuma' && m.portas > 0;
  const prats = (n: number, fr?: Frente): Vao => (n > 0 ? novoVao({ div: 'h', filhos: Array.from({ length: n + 1 }, () => novoVao()), frente: fr }) : novoVao({ frente: fr }));
  const frPorta: Frente | undefined = !temPorta ? undefined : m.porta === 'correr' ? 'correr' : m.porta === 'basculante' ? 'basc' : m.portas >= 2 ? 'porta-2' : 'porta-e';
  let corpo = prats(Math.max(0, m.prateleiras), frPorta);
  if (m.divisoes > 0) corpo = novoVao({ div: 'v', frente: frPorta, filhos: Array.from({ length: m.divisoes + 1 }, () => prats(Math.max(0, m.prateleiras))) });
  if (m.tipo === 'roupeiro') { const fs = corpo.filhos; if (!fs) corpo.cab = true; else if (corpo.div === 'h') fs[Math.max(0, fs.length - 2)].cab = true; }
  const gavs = (n: number, tam?: number) => novoVao({ div: 'h', sep: false, tam, filhos: Array.from({ length: n }, () => novoVao({ frente: 'gaveta' })) });
  let vao: Vao;
  if (g && temPorta) vao = novoVao({ div: 'h', filhos: [gavs(g, g * 180), corpo] });
  else if (g) vao = g === 1 ? novoVao({ frente: 'gaveta' }) : gavs(g);
  else vao = corpo;
  return { topo, base: true, vao };
}

/** Peças, ferragens e vãos do módulo montado (T = espessura da caixa). Os ajustes de cada peça (estr.aj) valem aqui. */
export function geoEstr(m: Mod, T: number): { partes: Parte[]; ferr: Ferr[]; vaos: VaoRect[] } {
  const e = m.estr!;
  const aj = e.aj ?? {};
  const L = Math.max(0, m.l), A = Math.max(0, m.a), P = Math.max(0, m.p);
  const rod = rodapeAlt(m), y0 = rod, Hc = Math.max(0, A - rod);
  const fe = m.fundo ? m.fundoEsp || FUNDO0 : 0;
  const partes: Parte[] = [];
  const ferr: Ferr[] = [];
  const vaos: VaoRect[] = [];
  /** Ferragem da peça k (o modelo escolhido na peça vale antes do do módulo). */
  const fer = (k: PrecoKey, q: number, pk?: string) => { if (q > 0) ferr.push({ k, q, ...(pk && aj[pk]?.ferr?.[k] ? { prod: aj[pk]!.ferr![k] } : {}) }); };
  const semPux = (m.pux?.tipo ?? 'normal') !== 'normal';
  const pux = (q: number, pk?: string) => { if (!semPux) fer('puxador', q, pk); };
  const P_ = (p: Parte) => {
    if (!(p.w > 0 && p.h > 0 && p.d > 0)) return;
    const a = aj[p.k];
    if (a?.sem && !p.abre && p.nome !== 'Porta de correr') return;
    const b = a?.fita ?? bordasDe(p);
    const { c, l } = corteDe(p);
    partes.push({ ...p, fita: [b[0] ? c : 0, b[1] ? c : 0, b[2] ? l : 0, b[3] ? l : 0].filter(Boolean), ...(a?.mat ? { matId: a.mat } : {}) });
  };
  const recuo = (k: string) => (aj[k]?.recuo != null ? Math.max(0, aj[k]!.recuo!) : RECUO_PRAT);

  // Caixa
  P_({ k: 'lat-e', nome: 'Lateral', mat: 'int', x: 0, y: y0, z: 0, w: T, h: Hc, d: P, fita: [Hc] });
  P_({ k: 'lat-d', nome: 'Lateral', mat: 'int', x: L - T, y: y0, z: 0, w: T, h: Hc, d: P, fita: [Hc] });
  const vao = L - 2 * T;
  const base = e.base !== false;
  if (base) P_({ k: 'base', nome: 'Base', mat: 'int', x: T, y: y0, z: 0, w: vao, h: T, d: P, fita: [vao] });
  if (e.topo === 'inteiro') P_({ k: 'topo', nome: 'Topo', mat: 'int', x: T, y: A - T, z: 0, w: vao, h: T, d: P, fita: [vao] });
  else if (e.topo === 'travessas') {
    const tv = Math.min(100, P / 2);
    P_({ k: 'trav-f', nome: 'Travessa', mat: 'int', x: T, y: A - T, z: P - tv, w: vao, h: T, d: tv, fita: [] });
    P_({ k: 'trav-t', nome: 'Travessa', mat: 'int', x: T, y: A - T, z: 0, w: vao, h: T, d: tv, fita: [] });
  }
  if (fe) P_({ k: 'fundo', nome: 'Fundo', mat: 'fundo', x: 0, y: y0, z: 0, w: L, h: Hc, d: fe, fita: [], esp: fe });

  const zi0 = fe, zi1 = P;
  // Quanto a frente passa do vão em cada lado: borda de fora cobre a chapa (menos a folga), peça de dentro cobre metade.
  type Ex = { e: number; d: number; b: number; c: number };
  const fora = T - FOLGA_EXT;
  const ex0: Ex = { e: fora, d: fora, b: base ? fora : -FOLGA_EXT, c: e.topo === 'sem' ? -FOLGA_EXT : fora };
  const meio = T / 2 - FOLGA / 2, junto = -FOLGA / 2;

  const frente = (v: Vao, r: { x0: number; x1: number; y0: number; y1: number }, ex: Ex) => {
    const fx0 = r.x0 - ex.e, fx1 = r.x1 + ex.d, fy0 = r.y0 - ex.b, fy1 = r.y1 + ex.c;
    const w = fx1 - fx0, h = fy1 - fy0, z = P;
    if (w <= 0 || h <= 0) return;
    const fr = v.frente!;
    const k = `fr-${v.id}`;
    if (fr === 'porta-e' || fr === 'porta-d') {
      P_({ k, nome: 'Porta', mat: 'ext', x: fx0, y: fy0, z, w, h, d: FRENTE_ESP, fita: [w, w, h, h], abre: fr === 'porta-e' ? 'e' : 'd', puxLado: fr === 'porta-e' ? 'dir' : 'esq', grupo: k });
      fer('dobradica', dobradicas(h), k); pux(1, k);
    } else if (fr === 'porta-2') {
      const pw = (w - FOLGA) / 2;
      P_({ k: `${k}a`, nome: 'Porta', mat: 'ext', x: fx0, y: fy0, z, w: pw, h, d: FRENTE_ESP, fita: [pw, pw, h, h], abre: 'e', puxLado: 'dir', grupo: `${k}a` });
      P_({ k: `${k}b`, nome: 'Porta', mat: 'ext', x: fx0 + pw + FOLGA, y: fy0, z, w: pw, h, d: FRENTE_ESP, fita: [pw, pw, h, h], abre: 'd', puxLado: 'esq', grupo: `${k}b` });
      fer('dobradica', dobradicas(h), `${k}a`); fer('dobradica', dobradicas(h), `${k}b`); pux(1, `${k}a`); pux(1, `${k}b`);
    } else if (fr === 'basc') {
      P_({ k, nome: 'Porta basculante', mat: 'ext', x: fx0, y: fy0, z, w, h, d: FRENTE_ESP, fita: [w, w, h, h], abre: 'b', puxLado: 'meio', grupo: k });
      fer('dobradica', 2, k); fer('pistao', 1, k); pux(1, k);
    } else if (fr === 'correr') {
      const pw = w / 2 + 15;
      P_({ k: `${k}a`, nome: 'Porta de correr', mat: 'ext', x: fx0, y: fy0, z, w: pw, h, d: FRENTE_ESP, fita: [pw, pw, h, h], abre: 'c', puxLado: 'dir', grupo: `${k}a` });
      P_({ k: `${k}b`, nome: 'Porta de correr', mat: 'ext', x: fx1 - pw, y: fy0, z: z + FRENTE_ESP + 4, w: pw, h, d: FRENTE_ESP, fita: [pw, pw, h, h], puxLado: 'esq', grupo: `${k}b` });
      fer('kitCorrer', 1, `${k}a`); pux(1, `${k}a`); pux(1, `${k}b`);
    } else if (fr === 'gaveta') {
      P_({ k, nome: 'Frente de gaveta', mat: 'ext', x: fx0, y: fy0, z, w, h, d: FRENTE_ESP, fita: [w, w, h, h], abre: 'g', puxLado: 'meio', grupo: v.id });
      // Caixa da gaveta (corrediça de 13 mm de cada lado)
      const vh = r.y1 - r.y0, gw = r.x1 - r.x0 - 26;
      const hc = Math.max(60, Math.min(200, vh - 40));
      const pc = Math.max(250, Math.floor((zi1 - zi0 - 30) / 50) * 50);
      const gx = r.x0 + 13, gy = r.y0 + 15, gz = P - pc;
      if (gw > 2 * T) {
        P_({ k: `gl1-${v.id}`, nome: 'Lateral de gaveta', mat: 'int', x: gx, y: gy, z: gz, w: T, h: hc, d: pc, fita: [pc], grupo: v.id });
        P_({ k: `gl2-${v.id}`, nome: 'Lateral de gaveta', mat: 'int', x: gx + gw - T, y: gy, z: gz, w: T, h: hc, d: pc, fita: [pc], grupo: v.id });
        P_({ k: `gt-${v.id}`, nome: 'Frente/traseira de gaveta', mat: 'int', x: gx + T, y: gy, z: gz, w: gw - 2 * T, h: hc, d: T, fita: [gw - 2 * T], grupo: v.id });
        P_({ k: `gf-${v.id}`, nome: 'Frente/traseira de gaveta', mat: 'int', x: gx + T, y: gy, z: P - T, w: gw - 2 * T, h: hc, d: T, fita: [gw - 2 * T], grupo: v.id });
        P_({ k: `gb-${v.id}`, nome: 'Fundo de gaveta', mat: 'fundo', x: gx + T, y: gy, z: gz + T, w: gw - 2 * T, h: fe || FUNDO0, d: pc - 2 * T, fita: [], esp: fe || FUNDO0, grupo: v.id });
      }
      fer('corredica', 1, k); pux(1, k);
    }
  };

  const desce = (v: Vao, r: { x0: number; x1: number; y0: number; y1: number }, ex: Ex) => {
    const folha = !(v.div && v.filhos?.length);
    vaos.push({ id: v.id, ...r, z0: zi0, z1: zi1, folha });
    if (v.frente) frente(v, r, ex);
    if (v.cab) {
      fer('cabideiro', (r.x1 - r.x0) / 1000);
      partes.push({ k: `cab-${v.id}`, nome: 'Tubo cabideiro', mat: 'int', x: r.x0, y: r.y1 - 70, z: (zi0 + zi1) / 2 - 12, w: r.x1 - r.x0, h: 25, d: 25, fita: [], tubo: true });
    }
    if (folha) return;
    const n = v.filhos!.length, sep = v.sep !== false, sT = sep ? T : 0;
    const h = v.div === 'h';
    const ini = h ? r.y0 : r.x0, tot = (h ? r.y1 - r.y0 : r.x1 - r.x0) - sT * (n - 1);
    const fix = v.filhos!.reduce((s, f) => s + (f.tam && f.tam > 0 ? f.tam : 0), 0);
    const livres = v.filhos!.filter((f) => !(f.tam && f.tam > 0)).length;
    const cada = livres ? Math.max(0, (tot - fix) / livres) : 0;
    let pos = ini;
    v.filhos!.forEach((f, i) => {
      const s = f.tam && f.tam > 0 ? f.tam : cada;
      const lado = sep ? meio : junto;
      const rr = h ? { x0: r.x0, x1: r.x1, y0: pos, y1: pos + s } : { x0: pos, x1: pos + s, y0: r.y0, y1: r.y1 };
      const exF: Ex = h ? { e: ex.e, d: ex.d, b: i === 0 ? ex.b : lado, c: i === n - 1 ? ex.c : lado } : { e: i === 0 ? ex.e : lado, d: i === n - 1 ? ex.d : lado, b: ex.b, c: ex.c };
      desce(f, rr, exF);
      pos += s;
      if (i < n - 1 && sep) {
        // A peça entre o vão f e o próximo leva o id do vão de baixo/da esquerda.
        const k = `${h ? 'pr' : 'dv'}-${f.id}`;
        const rc = recuo(k);
        if (h) {
          const n0 = partes.length;
          P_({ k, nome: 'Prateleira', mat: 'int', x: r.x0, y: pos, z: zi0, w: r.x1 - r.x0, h: T, d: zi1 - zi0 - rc, fita: [r.x1 - r.x0] });
          if (partes.length > n0) fer('suporte', 4, k);
        } else P_({ k, nome: 'Divisão', mat: 'int', x: pos, y: r.y0, z: zi0, w: T, h: r.y1 - r.y0, d: zi1 - zi0 - rc, fita: [r.y1 - r.y0] });
        pos += sT;
      }
    });
  };
  desce(e.vao, { x0: T, x1: L - T, y0: base ? y0 + T : y0, y1: e.topo === 'sem' ? A : A - T }, ex0);
  // Peças livres (medidas e posição à mão ou com fórmula)
  const vv = { L, A, P, E: T };
  for (const lv of e.livres ?? []) {
    const n = (x: string, d = 0) => conta(x, vv) ?? d;
    const w = n(lv.w), h = n(lv.h), d = n(lv.d);
    const p: Parte = { k: `lv-${lv.id}`, nome: lv.nome || 'Peça livre', mat: lv.mat, x: n(lv.x), y: n(lv.y), z: n(lv.z), w, h, d, fita: [], ...(lv.mat === 'fundo' ? { esp: Math.min(w, h, d) } : {}) };
    const { c, l } = corteDe(p);
    const b = lv.fita ?? [false, false, false, false];
    p.fita = [b[0] ? c : 0, b[1] ? c : 0, b[2] ? l : 0, b[3] ? l : 0].filter(Boolean);
    P_(p);
  }
  return { partes, ferr, vaos };
}

/** Bordas com fita de uma peça: [comprimento 1, comprimento 2, largura 1, largura 2], pelo padrão da peça. */
export function bordasDe(p: Parte): [boolean, boolean, boolean, boolean] {
  const { c, l } = corteDe(p);
  const b: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  for (const len of p.fita) {
    if (Math.abs(len - c) < 1 && !b[0]) b[0] = true;
    else if (Math.abs(len - c) < 1 && !b[1]) b[1] = true;
    else if (Math.abs(len - l) < 1 && !b[2]) b[2] = true;
    else if (Math.abs(len - l) < 1 && !b[3]) b[3] = true;
  }
  return b;
}

/** Medidas de corte (comprimento × largura, a espessura fica de fora). */
export function corteDe(p: Parte): { c: number; l: number } {
  const d = [p.w, p.h, p.d].sort((a, b) => b - a);
  return { c: Math.round(d[0]), l: Math.round(d[1]) };
}
