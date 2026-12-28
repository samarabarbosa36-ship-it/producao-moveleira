/**
 * Projeto 3D próprio: transforma o ambiente desenhado (paredes + balcões) em peças exatas, com fita, furos e ferragens.
 * O MESMO arquivo é usado pelo servidor (gera as peças que vão para o lote) e pela tela (desenha e lista ao vivo),
 * para o que se vê ser sempre o que se corta. Só contas, sem dependências.
 *
 * As regras de construção foram tiradas dos balcões que a fábrica já cortou (CSVs do Speedy/Dinabox dos lotes 33, 54 e 55)
 * e são conferidas peça por peça em engine.spec.ts. Tudo em mm; os furos saem em cm, como no JSON do Dinabox.
 */

export type Ponto = { x: number; y: number };
/** Paredes: linha que liga os pontos (planta vista de cima, y cresce para a frente). O lado de dentro fica à direita de quem anda na parede. */
export type Sala = { alt: number; esp: number; pts: Ponto[]; fechado: boolean };
export type Tipo3D = 'portas' | 'gavetas';
export type Modulo3D = {
  id: string;
  /** Número do módulo (M1, M2...): não muda quando outro módulo é apagado. */
  n: number;
  nome: string; tipo: Tipo3D;
  /** Largura, altura da caixa (sem o rodapé) e profundidade da caixa (sem a porta). */
  l: number; a: number; p: number;
  portas: 1 | 2;
  /** Lado da dobradiça quando a porta é uma só. */
  lado: 'e' | 'd';
  gavetas: number; prateleiras: number;
  /** Travessa da frente em pé (testeira) ou deitada; largura das travessas. */
  travFrente: 'pe' | 'deitada'; travTras: boolean; travLarg: number;
  fundo: 'sem' | 'sobreposto';
  /** Vão entre a frente e o topo do balcão (3 normal; 25 para abrir pela cava/perfil). */
  folgaTopo: number;
  /** Altura do rodapé em que o balcão fica apoiado (não vira peça de chapa). */
  rodape: number;
  /** Quanto a lateral da gaveta é mais baixa que a frente. */
  folgaGaveta?: number;
  /** Lugar: parede (índice) e distância do começo dela. */
  parede: number; s: number;
  /** Material próprio deste módulo; vazio = o do projeto. */
  matCaixa?: string; matFrente?: string;
};
export type FerrKey = 'dobradica' | 'corredica' | 'puxador' | 'rodape';
export type Projeto3D = {
  sala: Sala;
  mats: { caixa: string; frente: string; fundo?: string };
  ferr: Partial<Record<FerrKey, string>>;
  mods: Modulo3D[];
  /** Cor do tampo (pedra) em cima dos balcões: só no desenho e na imagem, não vira peça. */
  tampo?: string;
};
export type Mat3D = {
  id: string;
  /** Nome sem a espessura ("Branco TX"), como o Dinabox manda; o lote escreve "Branco TX 15mm". */
  nome: string;
  esp: number; fabricante?: string | null; linha?: string | null; veio?: boolean; comp?: number; larg?: number; foto?: boolean;
};
export type Prod3D = { id: string; code: string; name: string; unit: string };

/** Usinagem no formato do Dinabox (cm). F = furo, R = rasgo; o número é a face (1 = A, 2 = B, 3 = C, 4 = D). */
export type Furo = { t: string; x?: number; y: number; z: number; d: number; x1?: number; x2?: number; r1?: string; r2?: string };
export type Lados = { left: boolean; right: boolean; top: boolean; bottom: boolean };
export type Peca3D = {
  ref: string; nome: string; grupo: 'caixa' | 'frente' | 'fundo';
  /** Medidas de corte: comprimento, largura e espessura. */
  c: number; l: number; e: number;
  fita: Lados; fitaDe: 'caixa' | 'frente';
  A: Furo[]; B: Furo[]; C: Furo[]; D: Furo[];
  /** Lugar no módulo: canto de trás, embaixo, à esquerda, e tamanho (x, y, z). */
  box: [number, number, number, number, number, number];
  /** Como abre no 3D. */
  abre?: 'e' | 'd' | 'g'; conjunto?: number;
};
export type Ferragem3D = { k: FerrKey; q: number };
export type Aviso = { nivel: 'erro' | 'aviso'; txt: string };
export type Resultado3D = { pecas: Peca3D[]; ferr: Ferragem3D[]; avisos: Aviso[] };

export const FOLGA = 3; // vão entre frentes e nas bordas do balcão
const FURO_FIX = 3; // broca dos furos de parafuso
const RECUO_PRAT = 70;
const CANECO = { d: 35, z: 13.5, borda: 22.5, ponta: 100, parafuso: 28, abre: 25 };
const CALCO = { frente: 37, abre: 16 };
const CORREDICA = { comp: 450, folga: 27.4, frente: 37, tras: 389, base: 27 };
export const GAVETA_FOLGA0 = 69;

const r1 = (v: number) => Math.round(v * 10) / 10;
const cm = (v: number) => Math.round(v * 100) / 1000;
const NADA: Lados = { left: false, right: false, top: false, bottom: false };
const FRENTE: Lados = { ...NADA, left: true };
const TODAS: Lados = { left: true, right: true, top: true, bottom: true };

/** Quantas dobradiças pela altura da porta (portas de 785 mm saem com 2 e as de 892 mm com 3 nos lotes conferidos). */
export const dobradicas = (h: number) => (h <= 800 ? 2 : h <= 1500 ? 3 : h <= 2000 ? 4 : 5);

export function novoModulo(tipo: Tipo3D, n: number, p: Partial<Modulo3D> = {}): Modulo3D {
  return {
    id: Math.random().toString(36).slice(2, 10), n, nome: tipo === 'portas' ? 'Balcao' : 'Balcao gaveteiro', tipo,
    l: tipo === 'portas' ? 800 : 500, a: 720, p: 560, portas: 2, lado: 'e', gavetas: tipo === 'gavetas' ? 4 : 0, prateleiras: tipo === 'portas' ? 1 : 0,
    travFrente: tipo === 'portas' ? 'pe' : 'deitada', travTras: true, travLarg: 70, fundo: 'sem', folgaTopo: 3, rodape: 100, parede: 0, s: 0, ...p,
  };
}

/** Peças de um balcão. T = espessura da caixa, Tf = das frentes. */
export function pecasDe(m: Modulo3D, T: number, Tf: number, Tfundo = 6): Resultado3D {
  const pecas: Peca3D[] = [];
  const ferr: Ferragem3D[] = [];
  const avisos: Aviso[] = [];
  const erro = (txt: string) => avisos.push({ nivel: 'erro', txt });
  const aviso = (txt: string) => avisos.push({ nivel: 'aviso', txt });
  const W = m.l, H = m.a, P = m.p;
  const HL = H - T; // altura da lateral (fica em cima da base)
  const vao = W - 2 * T;

  // Medidas impossíveis: não gera nada (peça errada é pior que peça nenhuma).
  if (![W, H, P, T, Tf].every((v) => Number.isFinite(v) && v > 0)) { erro('Preencha largura, altura e profundidade.'); return { pecas, ferr, avisos }; }
  if (W < 200 || W > 1200) erro('A largura do balcão tem que ficar entre 200 e 1200 mm. Para mais, use dois balcões lado a lado.');
  if (H < 300 || H > 1000) erro('A altura da caixa tem que ficar entre 300 e 1000 mm.');
  if (P < 250 || P > 900) erro('A profundidade tem que ficar entre 250 e 900 mm.');
  if (T < 15 || T > 18) erro('A caixa tem que ser de chapa de 15 a 18 mm.');
  if (Tf < 15 || Tf > 25) erro('As frentes têm que ser de chapa de 15 a 25 mm.');
  if (m.travLarg < 60 || m.travLarg > 120) erro('A travessa tem que ter de 60 a 120 mm.');
  if (m.folgaTopo < 2 || m.folgaTopo > 60) erro('A folga em cima da frente tem que ficar entre 2 e 60 mm.');
  if (m.tipo === 'gavetas' && P < CORREDICA.comp + 10) erro(`Gaveta usa corrediça de ${CORREDICA.comp} mm: a profundidade tem que ser de pelo menos ${CORREDICA.comp + 10} mm.`);
  if (m.tipo === 'gavetas' && (m.gavetas < 1 || m.gavetas > 6)) erro('Use de 1 a 6 gavetas.');
  if (m.tipo === 'gavetas' && m.travFrente === 'pe') erro('Com gavetas a travessa da frente tem que ser deitada: em pé ela trava a gaveta de cima.');
  if (avisos.some((a) => a.nivel === 'erro')) return { pecas, ferr, avisos };

  const F = (face: 'A' | 'B' | 'C' | 'D', x: number, y: number, z: number, d = FURO_FIX): Furo => ({ t: `F${'ABCD'.indexOf(face) + 1}`, x: cm(x), y: cm(y), z: cm(z), d: cm(d), r1: '', r2: '' });
  const add = (p: Omit<Peca3D, 'ref' | 'A' | 'B' | 'C' | 'D'> & Partial<Pick<Peca3D, 'A' | 'B' | 'C' | 'D'>>) => {
    const x: Peca3D = { A: [], B: [], C: [], D: [], ...p, ref: `P${pecas.length + 1}`, c: r1(p.c), l: r1(p.l) };
    pecas.push(x);
    return x;
  };
  const passa = T + 1; // furo passante

  // Base (largura toda; as laterais apoiam nela e são parafusadas por baixo)
  const xb = [40, P - 40, P / 2];
  add({
    nome: 'Base', grupo: 'caixa', c: W, l: P, e: T, fita: FRENTE, fitaDe: 'frente', box: [0, 0, 0, W, T, P],
    A: [W - T / 2, T / 2].flatMap((y) => xb.map((x) => F('A', x, y, passa))),
  });

  // Furos das laterais: x = distância da frente, y = altura a partir do pé da lateral. Na direita (face B) o y vem do topo.
  const furos: { x: number; y: number; z: number }[] = [];
  const tf = m.travFrente === 'pe'
    ? [20, m.travLarg - 20].map((v) => ({ x: Tf / 2, y: HL - v }))
    : [20, m.travLarg - 20].map((v) => ({ x: v, y: HL - T / 2 }));
  tf.forEach((f) => furos.push({ ...f, z: passa }));
  if (m.travTras) [20, m.travLarg - 20].forEach((v) => furos.push({ x: P - v, y: HL - T / 2, z: passa }));

  const soEsq: typeof furos = [], soDir: typeof furos = [];
  const frentes: (() => void)[] = [];
  const hFrentes = H - FOLGA - m.folgaTopo;

  if (m.tipo === 'portas') {
    const n = m.portas === 1 ? 1 : 2;
    const w = (W - FOLGA * (n + 1)) / n, h = hFrentes;
    const nd = dobradicas(h);
    const ys = Array.from({ length: nd }, (_, i) => CANECO.ponta + ((h - 2 * CANECO.ponta) * i) / (nd - 1));
    if (h < 250) erro('A porta ficou baixa demais para duas dobradiças.');
    if (w > 600) aviso(`Porta de ${Math.round(w)} mm de largura: acima de 600 mm costuma pesar na dobradiça. Prefira duas portas.`);
    if (w < 150) erro('A porta ficou estreita demais.');
    for (let i = 0; i < n; i++) {
      const lado = n === 2 ? (i === 0 ? 'e' : 'd') : m.lado;
      const x0 = FOLGA + i * (w + FOLGA);
      frentes.push(() => {
        const dx = (v: number) => (lado === 'e' ? v : r1(w) - v);
        add({
          nome: lado === 'e' ? 'Porta Esq.' : 'Porta Dir.', grupo: 'frente', c: h, l: w, e: Tf, fita: TODAS, fitaDe: 'frente', box: [x0, FOLGA, P, w, h, Tf], abre: lado,
          B: ys.flatMap((y) => [F('B', dx(CANECO.borda), y, CANECO.z, CANECO.d), F('B', dx(CANECO.parafuso), y - CANECO.abre, 2), F('B', dx(CANECO.parafuso), y + CANECO.abre, 2)]),
        });
      });
      const alvo = lado === 'e' ? soEsq : soDir;
      ys.forEach((y) => [-CALCO.abre, CALCO.abre].forEach((v) => alvo.push({ x: CALCO.frente, y: y + FOLGA - T + v, z: 2 })));
      ferr.push({ k: 'dobradica', q: nd }, { k: 'puxador', q: 1 });
    }
  }

  const g = m.tipo === 'gavetas' ? Math.round(m.gavetas) : 0;
  const hg = g ? (hFrentes - FOLGA * (g - 1)) / g : 0; // altura de cada frente
  const hl = hg - (m.folgaGaveta ?? GAVETA_FOLGA0); // altura da lateral da gaveta
  if (g) {
    if (hl < 80) erro(`Com ${g} gavetas cada uma fica baixa demais (lateral de ${Math.round(hl)} mm). Use menos gavetas.`);
    for (let i = 0; i < g; i++) {
      const y = FOLGA + i * (hg + FOLGA) + CORREDICA.base - T + hl / 2; // meio da gaveta, a partir do pé da lateral
      for (const x of [CORREDICA.frente, CORREDICA.tras]) furos.push({ x, y, z: 2 });
      ferr.push({ k: 'corredica', q: 1 }, { k: 'puxador', q: 1 });
    }
    if (vao - CORREDICA.folga - 2 * T < 100) erro('O balcão é estreito demais para gaveta.');
  }

  add({ nome: 'Lateral esquerda', grupo: 'caixa', c: HL, l: P, e: T, fita: FRENTE, fitaDe: 'frente', box: [0, T, 0, T, HL, P], A: [...soEsq, ...furos].map((f) => F('A', f.x, f.y, f.z)) });
  add({ nome: 'Lateral direita', grupo: 'caixa', c: HL, l: P, e: T, fita: FRENTE, fitaDe: 'frente', box: [W - T, T, 0, T, HL, P], B: [...soDir, ...furos].map((f) => F('B', f.x, HL - f.y, f.z)) });
  // A travessa da frente aparece com a porta aberta: sai no material da frente. A de trás, no da caixa.
  if (m.travFrente === 'pe') add({ nome: 'Travessa', grupo: 'frente', c: vao, l: m.travLarg, e: Tf, fita: FRENTE, fitaDe: 'frente', box: [T, H - m.travLarg, P - Tf, vao, m.travLarg, Tf] });
  else add({ nome: 'Travessa', grupo: 'caixa', c: vao, l: m.travLarg, e: T, fita: FRENTE, fitaDe: 'frente', box: [T, H - T, P - m.travLarg, vao, T, m.travLarg] });
  if (m.travTras) add({ nome: 'Travessa', grupo: 'caixa', c: vao, l: m.travLarg, e: T, fita: NADA, fitaDe: 'caixa', box: [T, H - T, 0, vao, T, m.travLarg] });

  const np = m.tipo === 'portas' ? Math.max(0, Math.min(5, Math.round(m.prateleiras))) : 0;
  for (let i = 1; i <= np; i++) {
    const y = T + ((HL - T) * i) / (np + 1);
    add({ nome: 'Prateleira', grupo: 'caixa', c: vao, l: P - RECUO_PRAT, e: T, fita: FRENTE, fitaDe: 'caixa', box: [T, y, 0, vao, T, P - RECUO_PRAT] });
  }
  if (m.fundo === 'sobreposto') add({ nome: 'Fundo', grupo: 'fundo', c: H, l: W, e: Tfundo, fita: NADA, fitaDe: 'caixa', box: [0, 0, -Tfundo, W, H, Tfundo] });

  frentes.forEach((f) => f());
  for (let i = 0; i < g; i++) {
    const y0 = FOLGA + i * (hg + FOLGA), yb = y0 + CORREDICA.base;
    const L = CORREDICA.comp, wg = vao - CORREDICA.folga, xg = T + CORREDICA.folga / 2, zg = P - L;
    const cc = r1(wg - 2 * T), hc = r1(hl) - 24; // contra-frente: 5 mm abaixo do topo, em cima do fundo
    // Dois parafusos por canto; gaveta baixa leva um só, no meio.
    const px = hc >= 100 ? [20, hc - 20] : [hc / 2];
    const rasgo = (t: string): Furo => ({ t, x1: 0, x2: cm(L), y: cm(r1(hl) - 19), z: 0.8, d: 0.7 });
    const lat = (face: 'A' | 'B') => [...[L - T / 2, T / 2].flatMap((y) => px.map((x) => F(face, x + 5, y, passa))), rasgo(face === 'A' ? 'R1' : 'R2')];
    const topo = (face: 'C' | 'D') => px.map((x) => F(face, x, T / 2, 15.5));
    const j = { conjunto: i, abre: 'g' as const };
    add({ nome: 'Tampa', grupo: 'frente', c: hg, l: W - 2 * FOLGA, e: Tf, fita: TODAS, fitaDe: 'frente', box: [FOLGA, y0, P, W - 2 * FOLGA, hg, Tf], ...j });
    add({ nome: 'Gaveta - Lateral esquerda', grupo: 'caixa', c: L, l: hl, e: T, fita: FRENTE, fitaDe: 'caixa', box: [xg, yb, zg, T, hl, L], A: lat('A'), ...j });
    add({ nome: 'Gaveta - Lateral direita', grupo: 'caixa', c: L, l: hl, e: T, fita: FRENTE, fitaDe: 'caixa', box: [xg + wg - T, yb, zg, T, hl, L], B: lat('B'), ...j });
    add({ nome: 'Gaveta - Contra frente', grupo: 'caixa', c: cc, l: hc, e: T, fita: FRENTE, fitaDe: 'caixa', box: [xg + T, yb + 19, P - T, cc, hc, T], C: topo('C'), D: topo('D'), ...j });
    add({ nome: 'Gaveta - Contra posterior', grupo: 'caixa', c: cc, l: hc, e: T, fita: FRENTE, fitaDe: 'caixa', box: [xg + T, yb + 19, zg, cc, hc, T], C: topo('C'), D: topo('D'), ...j });
    add({ nome: 'Gaveta - Fundo', grupo: 'fundo', c: L, l: cc + 14, e: Tfundo, fita: NADA, fitaDe: 'caixa', box: [xg + T - 7, yb + 13, zg, cc + 14, Tfundo, L], ...j });
  }
  if (m.rodape > 0) ferr.push({ k: 'rodape', q: W / 1000 });
  if (avisos.some((a) => a.nivel === 'erro')) return { pecas: [], ferr: [], avisos };
  return { pecas, ferr, avisos };
}

// ---------- Materiais ----------

export type MatsMod = { caixa?: Mat3D; frente?: Mat3D; fundo?: Mat3D };
const chave = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Materiais do módulo; o fundo é a chapa de 6 mm escolhida ou a de mesmo nome da caixa. */
export function matsDe(m: Modulo3D, d: Projeto3D, mats: Mat3D[]): MatsMod {
  const por = (id?: string) => mats.find((x) => x.id === id);
  const caixa = por(m.matCaixa) ?? por(d.mats.caixa);
  const frente = por(m.matFrente) ?? por(d.mats.frente) ?? caixa;
  const fundo = por(d.mats.fundo) ?? (caixa && mats.find((x) => x.esp === 6 && chave(x.nome) === chave(caixa.nome)));
  return { caixa, frente, fundo };
}
export function modulo(m: Modulo3D, d: Projeto3D, mats: Mat3D[]): Resultado3D & { mats: MatsMod } {
  const mm = matsDe(m, d, mats);
  const r = pecasDe(m, mm.caixa?.esp ?? 15, mm.frente?.esp ?? 15, mm.fundo?.esp ?? 6);
  if (!mm.caixa) r.avisos.push({ nivel: 'erro', txt: 'Escolha o material da caixa.' });
  if (!mm.frente) r.avisos.push({ nivel: 'erro', txt: 'Escolha o material das frentes.' });
  if (r.pecas.some((p) => p.grupo === 'fundo')) {
    if (!mm.fundo) r.avisos.push({ nivel: 'erro', txt: `Falta a chapa de 6 mm para o fundo${m.tipo === 'gavetas' ? ' das gavetas' : ''}. Escolha o material do fundo ou cadastre em Estoque › Materiais.` });
    else if (mm.fundo.esp !== 6) r.avisos.push({ nivel: 'erro', txt: 'O fundo tem que ser de chapa de 6 mm (o rasgo da gaveta é de 7 mm).' });
  }
  return { ...r, mats: mm };
}

// ---------- Paredes e lugar dos módulos ----------

export type Parede = { i: number; a: Ponto; b: Ponto; comp: number; dir: Ponto; dentro: Ponto };
export function paredes(s: Sala): Parede[] {
  const n = s.pts.length, out: Parede[] = [];
  for (let i = 0; i < (s.fechado && n > 2 ? n : n - 1); i++) {
    const a = s.pts[i], b = s.pts[(i + 1) % n];
    const comp = Math.hypot(b.x - a.x, b.y - a.y);
    if (comp < 1) continue;
    const dir = { x: (b.x - a.x) / comp, y: (b.y - a.y) / comp };
    out.push({ i, a, b, comp, dir, dentro: { x: -dir.y, y: dir.x } });
  }
  return out;
}
/** Área com sinal: positiva quando o lado de dentro está certo (paredes no sentido do relógio, vistas de cima). */
export const areaDe = (pts: Ponto[]) => pts.reduce((s, a, i) => { const b = pts[(i + 1) % pts.length]; return s + (a.x * b.y - b.x * a.y) / 2; }, 0);

/** Cantos do módulo no chão (com a frente), em planta. */
export function pegada(m: Modulo3D, s: Sala): Ponto[] | null {
  const w = paredes(s).find((x) => x.i === m.parede);
  if (!w) return null;
  const at = (u: number, v: number) => ({ x: w.a.x + w.dir.x * u + w.dentro.x * v, y: w.a.y + w.dir.y * u + w.dentro.y * v });
  const f = m.p + 18;
  return [at(m.s, 0), at(m.s + m.l, 0), at(m.s + m.l, f), at(m.s, f)];
}
/** Dois retângulos girados se cruzam? (eixos separadores, com 1 mm de tolerância) */
export function cruza(a: Ponto[], b: Ponto[]): boolean {
  for (const q of [a, b]) for (let i = 0; i < 2; i++) {
    const ex = q[i + 1].x - q[i].x, ey = q[i + 1].y - q[i].y, L = Math.hypot(ex, ey) || 1;
    const p = (v: Ponto) => (v.x * ex + v.y * ey) / L;
    const pa = a.map(p), pb = b.map(p);
    if (Math.max(...pa) <= Math.min(...pb) + 1 || Math.max(...pb) <= Math.min(...pa) + 1) return false;
  }
  return true;
}
/** Encosta o módulo no lugar livre mais perto de s na parede; null = não cabe. */
export function encaixa(m: Modulo3D, parede: number, s: number, d: Projeto3D): number | null {
  const w = paredes(d.sala).find((x) => x.i === parede);
  if (!w || w.comp < m.l - 0.5) return null;
  const outros = d.mods.filter((o) => o.id !== m.id);
  const max = w.comp - m.l;
  const livre = (v: number) => { const a = pegada({ ...m, parede, s: v }, d.sala)!; return outros.every((o) => { const b = pegada(o, d.sala); return !b || !cruza(a, b); }); };
  const lim = (v: number) => Math.max(0, Math.min(max, v));
  // Candidatos: onde soltou, cantos da parede e encostado em cada vizinho (projetado nesta parede).
  const cand = [0, max];
  for (const o of outros) {
    const b = pegada(o, d.sala);
    if (!b) continue;
    const u = b.map((p) => (p.x - w.a.x) * w.dir.x + (p.y - w.a.y) * w.dir.y);
    cand.push(Math.max(...u), Math.min(...u) - m.l);
  }
  const bons = cand.filter((v) => v >= -0.5 && v <= max + 0.5).map((v) => Math.round(lim(v) * 10) / 10).filter(livre).sort((x, y) => Math.abs(x - s) - Math.abs(y - s));
  const solto = Math.round(lim(s));
  if (bons.length && Math.abs(bons[0] - s) < 60) return bons[0];
  if (livre(solto)) return solto;
  return bons[0] ?? null;
}

/** Espaço livre em volta do módulo, na parede dele: do vizinho (ou canto) da esquerda ao da direita. */
export function vaoLivre(m: Modulo3D, d: Projeto3D): { s: number; l: number } | null {
  const w = paredes(d.sala).find((x) => x.i === m.parede), eu = pegada(m, d.sala);
  if (!w || !eu) return null;
  let e = 0, dir = w.comp;
  for (const o of d.mods) {
    const b = o.id !== m.id && pegada(o, d.sala);
    if (!b) continue;
    const v = b.map((p) => (p.x - w.a.x) * w.dentro.x + (p.y - w.a.y) * w.dentro.y);
    if (Math.min(...v) >= m.p + 17 || Math.max(...v) <= 1) continue; // não está na frente nem do lado
    const u = b.map((p) => (p.x - w.a.x) * w.dir.x + (p.y - w.a.y) * w.dir.y), u0 = Math.min(...u), u1 = Math.max(...u);
    if (u1 <= m.s + 1) e = Math.max(e, u1); else if (u0 >= m.s + m.l - 1) dir = Math.min(dir, u0);
  }
  return dir - e > 0 ? { s: r1(e), l: Math.floor((dir - e) * 10) / 10 } : null;
}

/** Troca o lado de dentro das paredes (anda ao contrário). Os módulos continuam na mesma parede, agora do outro lado. */
export function inverter(d: Pick<Projeto3D, 'sala' | 'mods'>): Pick<Projeto3D, 'sala' | 'mods'> {
  const n = d.sala.pts.length, ws = paredes(d.sala);
  const pts = [...d.sala.pts].reverse();
  // Aberto: parede i vira n-2-i. Fechado: a mesma conta, com a parede que fecha (n-1) continuando a última.
  const de = (i: number) => (d.sala.fechado && i === n - 1 ? n - 1 : n - 2 - i);
  return { sala: { ...d.sala, pts }, mods: d.mods.map((m) => { const w = ws.find((x) => x.i === m.parede); return w ? { ...m, parede: de(m.parede), s: Math.round((w.comp - m.s - m.l) * 10) / 10 } : m; }) };
}
/** Desenhou no sentido contrário: vira, para os móveis ficarem do lado de dentro. */
export function ladoCerto(d: Pick<Projeto3D, 'sala' | 'mods'>): Pick<Projeto3D, 'sala' | 'mods'> {
  const a = areaDe(d.sala.pts), p = d.sala.pts;
  if (p.length < 2) return d;
  const reta = Math.abs(a) < 1000; // uma parede só (ou todas na mesma linha): dentro é o lado de baixo da planta
  return (reta ? p[p.length - 1].x < p[0].x - 1 : a < 0) ? inverter(d) : d;
}
/** Muda a medida de uma parede. No ambiente fechado a parede de frente para ela acompanha; null = a medida não fecha. */
export function medirParede(s: Sala, i: number, comp: number): Ponto[] | null {
  const ws = paredes(s), k = ws.findIndex((x) => x.i === i), w = ws[k];
  if (!w || !(comp >= 50)) return null;
  const dx = w.dir.x * (comp - w.comp), dy = w.dir.y * (comp - w.comp);
  if (s.fechado) {
    const par = (x: Parede) => x.dir.x * w.dir.x + x.dir.y * w.dir.y < -0.999;
    const j = [...ws.slice(k + 1), ...ws.slice(0, k)].find(par);
    if (!j) return null;
    const n = s.pts.length, move = new Set<number>();
    for (let q = (i + 1) % n; ; q = (q + 1) % n) { move.add(q); if (q === j.i) break; }
    if (j.comp + comp - w.comp < 50) return null;
    return s.pts.map((p, q) => (move.has(q) ? { x: r1(p.x + dx), y: r1(p.y + dy) } : p));
  }
  return s.pts.map((p, q) => (q > i ? { x: r1(p.x + dx), y: r1(p.y + dy) } : p));
}
/** Depois de mudar as paredes: módulo que ficou sem parede, para fora ou em cima de outro vai para o lugar livre mais perto. */
export function reencaixar(d: Projeto3D): Projeto3D {
  const ws = paredes(d.sala), postos: Modulo3D[] = [], sobra: Modulo3D[] = [];
  for (const m of d.mods) {
    const w = ws.find((x) => x.i === m.parede);
    // Já está bem: não mexe (nem encosta no canto).
    if (w && m.s >= -1 && m.s + m.l <= w.comp + 1 && postos.every((o) => !cruza(pegada(m, d.sala)!, pegada(o, d.sala)!))) { postos.push(m); continue; }
    const s = w && encaixa(m, m.parede, m.s, { ...d, mods: postos });
    if (s != null) { postos.push({ ...m, s }); continue; }
    const o = ws.map((x) => [x.i, encaixa(m, x.i, 0, { ...d, mods: postos })] as const).find(([, v]) => v != null);
    if (o) postos.push({ ...m, parede: o[0], s: o[1]! }); else sobra.push(m);
  }
  const por = new Map([...postos, ...sobra].map((m) => [m.id, m]));
  return { ...d, mods: d.mods.map((m) => por.get(m.id)!) };
}

/** Tudo do projeto: cada módulo com as peças e os avisos (medidas, material, lugar). */
export function resolver(d: Projeto3D, mats: Mat3D[]) {
  const ws = paredes(d.sala);
  const peg = d.mods.map((m) => pegada(m, d.sala));
  return d.mods.map((m, i) => {
    const r = modulo(m, d, mats);
    const w = ws.find((x) => x.i === m.parede);
    if (!w) r.avisos.push({ nivel: 'aviso', txt: 'Está sem parede: arraste para uma parede.' });
    else if (m.s < -1 || m.s + m.l > w.comp + 1) r.avisos.push({ nivel: 'aviso', txt: 'Passa do fim da parede.' });
    if (m.rodape + m.a > d.sala.alt) r.avisos.push({ nivel: 'erro', txt: 'Mais alto que a parede.' });
    const bate = d.mods.filter((_, j) => j !== i && peg[i] && peg[j] && cruza(peg[i]!, peg[j]!));
    if (bate.length) r.avisos.push({ nivel: 'erro', txt: `Está em cima do ${bate.map((x) => `M${x.n}`).join(', ')}.` });
    return { m, ...r };
  });
}

// ---------- Saída no formato do projeto do Dinabox (o sistema já sabe aprovar, separar e criar lote com ele) ----------

export type Meta3D = { codigo: string; nome: string; cliente: string | null; autor: string; versao: number; visor: string; designId: string };
export function paraDinabox(d: Projeto3D, mats: Mat3D[], prods: Prod3D[], o: Meta3D) {
  const furos = (x: Furo[]) => (x.length ? x : null);
  return {
    origem: '3d', design_id: o.designId, viewer_url: o.visor, design: d,
    project_id: o.codigo, project_status: 'production', project_version: o.versao, project_author: 0, project_author_name: o.autor,
    project_description: o.nome, project_note: '', project_customer_name: o.cliente ?? '', partners: [],
    woodwork: resolver(d, mats).map(({ m, pecas, ferr, mats: mm }) => {
      const juntas = new Map<FerrKey, number>();
      ferr.forEach((f) => juntas.set(f.k, (juntas.get(f.k) ?? 0) + f.q));
      return {
        id: String(m.n), mid: `M${m.n}`, ref: `M${m.n}`, uref: '', type: 'cabinet', qt: 1, name: m.nome, note: '', pre_assembly: false, weight: 0,
        width: m.l, height: m.a, thickness: m.p, thumbnail: '',
        parts: pecas.map((p) => {
          const mt = mm[p.grupo]!, ft = mm[p.fitaDe]!;
          const lado = (k: keyof Lados, comp: number) => ({
            [`edge_${k}`]: p.fita[k] ? ft.nome : null, [`edge_${k}_uref`]: null, [`edge_${k}_abs`]: '0.45', [`edge_${k}_perimeter`]: p.fita[k] ? Math.round(comp * 10) / 10000 : 0,
          });
          return {
            id: `${m.n}${p.ref}`, ref: p.ref, uref: '', type: 'cabinet', entity: 'projeto_3d', count: 1, name: p.nome, note: '',
            width: p.l, height: p.c, thickness: p.e, weight: 0,
            material_id: '', material_uref: null, material_name: mt.nome, material_manufacturer: mt.fabricante ?? '', material_collection: mt.linha ?? '',
            material_m2: Math.round((p.c * p.l) / 100) / 10000, material_vein: !!mt.veio, material_width: String(mt.larg ?? ''), material_height: String(mt.comp ?? ''), material_thumbnail: '',
            edge_thickness: p.e <= 15 ? 19 : p.e <= 18 ? 22 : 29,
            ...lado('left', p.c), ...lado('right', p.c), ...lado('top', p.l), ...lado('bottom', p.l),
            holes: { A: furos(p.A), B: furos(p.B), C: furos(p.C), D: furos(p.D), E: null, F: null, invert: false },
          };
        }),
        inputs: [...juntas].flatMap(([k, q]) => {
          const pr = prods.find((x) => x.id === d.ferr[k]);
          return pr ? [{ id: pr.id, name: pr.name, dimensions: '', uref: pr.code, unit: pr.unit, qt: Math.round(q * 1000) / 1000, category_name: k }] : [];
        }),
      };
    }),
  };
}

const num = (v: unknown, min: number, max: number, d: number) => { const x = Number(v); return v !== null && v !== '' && Number.isFinite(x) ? Math.max(min, Math.min(max, Math.round(x * 10) / 10)) : d; };
const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
export const SALA0: Sala = { alt: 2700, esp: 150, pts: [{ x: 0, y: 0 }, { x: 3000, y: 0 }], fechado: false };
export const VAZIO: Projeto3D = { sala: SALA0, mats: { caixa: '', frente: '' }, ferr: {}, mods: [] };

/** Limpa o que veio da tela antes de guardar (só campos conhecidos, medidas com limite). */
export function limpar(v: any): Projeto3D {
  const s = v?.sala ?? {};
  const pts = (Array.isArray(s.pts) ? s.pts : []).slice(0, 60).map((p: any) => ({ x: num(p?.x, -1e5, 1e5, 0), y: num(p?.y, -1e5, 1e5, 0) }));
  const usados = new Set<number>(), ids = new Set<string>();
  const mods = (Array.isArray(v?.mods) ? v.mods : []).slice(0, 200).map((m: any, i: number): Modulo3D => {
    const tipo: Tipo3D = m?.tipo === 'gavetas' ? 'gavetas' : 'portas';
    const b = novoModulo(tipo, 1);
    let n = Math.round(num(m?.n, 1, 9999, i + 1));
    while (usados.has(n)) n++;
    usados.add(n);
    let id = txt(m?.id, 20) || b.id;
    if (ids.has(id)) id = b.id;
    ids.add(id);
    return {
      id, n, nome: txt(m?.nome, 60).trim() || b.nome, tipo, l: num(m?.l, 0, 5000, b.l), a: num(m?.a, 0, 5000, b.a), p: num(m?.p, 0, 5000, b.p),
      portas: Number(m?.portas) === 1 ? 1 : 2, lado: m?.lado === 'd' ? 'd' : 'e', gavetas: tipo === 'gavetas' ? Math.round(num(m?.gavetas, 0, 20, 4)) : 0, prateleiras: Math.round(num(m?.prateleiras, 0, 5, 0)),
      travFrente: m?.travFrente === 'deitada' ? 'deitada' : 'pe', travTras: m?.travTras !== false, travLarg: num(m?.travLarg, 0, 500, 70), fundo: m?.fundo === 'sobreposto' ? 'sobreposto' : 'sem',
      folgaTopo: num(m?.folgaTopo, 0, 200, 3), rodape: num(m?.rodape, 0, 400, 100), parede: Math.round(num(m?.parede, 0, 99, 0)), s: num(m?.s, -1e5, 1e5, 0),
      ...(m?.folgaGaveta != null ? { folgaGaveta: num(m.folgaGaveta, 54, 150, GAVETA_FOLGA0) } : {}),
      ...(txt(m?.matCaixa, 60) ? { matCaixa: txt(m.matCaixa, 60) } : {}), ...(txt(m?.matFrente, 60) ? { matFrente: txt(m.matFrente, 60) } : {}),
    };
  });
  const ferr: Projeto3D['ferr'] = {};
  for (const k of ['dobradica', 'corredica', 'puxador', 'rodape'] as FerrKey[]) if (txt(v?.ferr?.[k], 60)) ferr[k] = txt(v.ferr[k], 60);
  return {
    sala: { alt: num(s.alt, 1000, 6000, 2700), esp: num(s.esp, 20, 600, 150), pts: pts.length > 1 ? pts : SALA0.pts, fechado: !!s.fechado && pts.length > 2 },
    mats: { caixa: txt(v?.mats?.caixa, 60), frente: txt(v?.mats?.frente, 60), ...(txt(v?.mats?.fundo, 60) ? { fundo: txt(v.mats.fundo, 60) } : {}) },
    ferr, mods, ...(/^#[0-9a-f]{6}$/i.test(v?.tampo ?? '') ? { tampo: v.tampo } : {}),
  };
}
