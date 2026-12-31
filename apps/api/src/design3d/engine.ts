/**
 * Projeto 3D próprio: transforma o ambiente desenhado (paredes + balcões) em peças exatas, com fita, furos e ferragens.
 * O MESMO arquivo é usado pelo servidor (gera as peças que vão para o lote) e pela tela (desenha e lista ao vivo),
 * para o que se vê ser sempre o que se corta. Só contas, sem dependências.
 *
 * As regras de construção foram tiradas dos balcões que a fábrica já cortou (CSVs do Speedy/Dinabox dos lotes 33, 47, 54, 55 e 60)
 * e são conferidas peça por peça em engine.spec.ts. Tudo em mm; os furos saem em cm, como no JSON do Dinabox.
 */

import { type LugarPux, limparLugarPux, limparPuxador, type Puxador3D, puxDoId, SEM_PUX } from './puxadores';
import { type Bloco3D, limparBlocos } from './formas';
import { limparVaos, naFrente, type Vao3D } from './vaos';

export type Ponto = { x: number; y: number };
/** Paredes: linha que liga os pontos (planta vista de cima, y cresce para a frente). O lado de dentro fica à direita de quem anda na parede. */
export type Sala = { alt: number; esp: number; pts: Ponto[]; fechado: boolean };
/**
 * portas e gavetas = balcão (base inteira, laterais em cima dela, travessas). aereo = caixa fechada em cima e embaixo
 * (aéreo, nicho, torre). pecas = só as peças que a pessoa colocar (painel, tamponamento). rodape = quadro de madeira avulso.
 */
export type Tipo3D = 'portas' | 'gavetas' | 'aereo' | 'pecas' | 'rodape';
export type Grupo = 'caixa' | 'frente' | 'fundo' | 'moldura';
/** Lados da peça no móvel: frente, trás, esquerda, direita, cima, baixo. */
export type LadoM = 'f' | 't' | 'e' | 'd' | 'c' | 'b';
/** Mudança feita à mão numa peça do módulo (a chave da peça não muda quando o módulo muda de medida). */
export type Ajuste = {
  sem?: boolean; nome?: string;
  /** 'caixa', 'frente' ou o id de uma chapa da mesma espessura. */
  mat?: string;
  fita?: Partial<Record<LadoM, boolean>>;
  /** Cor da fita: 'caixa', 'frente' ou o id de uma chapa. Vazio = a normal da peça. */ fitaMat?: string;
  /** Quanto cada lado cresce (ou recua, negativo) e quanto a peça anda (direita, cima, frente). */
  mais?: Partial<Record<LadoM, number>>; anda?: [number, number, number];
  /** Frente: puxador só dela (id ou 'sem'). */ pux?: string;
  /** Prateleira: parafusada (true) ou solta em cima de suporte (false). */
  preso?: boolean;
};
/** Peça a mais. Medidas e lugar são contas com L, A, P (medidas do módulo), R (altura do chão até a caixa) e E (espessura da peça). */
export type Extra = { id: string; nome: string; ori: 'lado' | 'deitada' | 'frente'; mat: string; w: string; h: string; d: string; x: string; y: string; z: string; fita: LadoM[]; preso: boolean; veio?: boolean; /** Cor da fita, como no Ajuste. */ fitaMat?: string;
  /** Tamponamento: espessura da chapa dele, para o vizinho encostar no lugar certo. */ esp?: number };
export type Modulo3D = {
  id: string;
  /** Número do módulo (M1, M2...): não muda quando outro módulo é apagado. */
  n: number;
  nome: string; tipo: Tipo3D;
  /** Largura, altura da caixa (sem o rodapé) e profundidade da caixa (sem a porta). */
  l: number; a: number; p: number;
  portas: number;
  /** Lado da dobradiça quando a porta é uma só. */
  lado: 'e' | 'd';
  gavetas: number; prateleiras: number;
  /** Travessa da frente em pé (testeira) ou deitada; largura das travessas. */
  travFrente: 'pe' | 'deitada'; travTras: boolean; travLarg: number;
  fundo: 'sem' | 'sobreposto' | 'encaixado';
  /** Vão entre a frente e o topo do balcão (3 normal; 25 para abrir pela cava/perfil). */
  folgaTopo: number;
  /** Altura do chão até a caixa: no balcão é o rodapé de madeira (ver rodapes()); no aéreo, a altura em que ele fica. */
  rodape: number;
  /** Não gera o quadro de rodapé embaixo deste (o rodapé foi desenhado à parte, ou não tem). */
  semQuadro?: boolean;
  /** Vão entre a frente e o pé da caixa (3 normal; negativo = a porta passa para baixo, para abrir por baixo). */
  folgaBaixo?: number;
  /** Altura aberta em cima das frentes (nicho do micro-ondas, por exemplo). */
  vaoTopo?: number;
  /** Divisórias em pé, dividindo por igual. */
  divs?: number;
  /** Prateleira parafusada na lateral (em vez de solta) e quanto ela recua da frente. */
  pratFixa?: boolean; recuoPrat?: number;
  /** Distância da dobradiça até a ponta da porta. */
  dobPonta?: number;
  /** Corrediça da gaveta: o id de um tipo dos padrões (vazio = o primeiro). */
  corr?: string;
  /** Frente provençal: chapa lisa com moldura de 6 mm aplicada. */
  provencal?: boolean;
  aj?: Record<string, Ajuste>; extras?: Extra[];
  /** Quanto a lateral da gaveta é mais baixa que a frente. */
  folgaGaveta?: number;
  /** Medidas próprias de cada gaveta, de baixo para cima (vazio = igual às outras). */
  gavs?: Gaveta3D[];
  /**
   * Móvel de canto. L = ocupa as duas paredes: o canto de trás, à esquerda, fica no encontro delas; l e p valem na parede dele e
   * l2 e p2 na parede de trás (a que termina no canto). reto = retangular, com uma parte escondida atrás do móvel da outra parede.
   */
  canto?: 'L' | 'reto'; l2?: number; p2?: number;
  /** Canto reto: quanto a parte sem porta entra no canto (medida na largura) e de que lado ela fica. */
  cego?: number; cegoLado?: 'e' | 'd';
  /** Lugar: parede (índice) e distância do começo dela. */
  parede: number; s: number;
  /** Solto no ambiente (ilha), quando parede = SOLTO: canto de trás, à esquerda, e giro em graus. */
  x?: number; y?: number; r?: number;
  /** Puxador deste módulo: id da biblioteca ou 'sem'; vazio = o do projeto. */
  pux?: string;
  /** Material próprio deste módulo; vazio = o do projeto. */
  matCaixa?: string; matFrente?: string;
};
export const SOLTO = -1;
/** a = altura da frente; menor = quanto a lateral é mais baixa que a frente (o recuo em cima); comp = corrediça mais curta (mm). */
export type Gaveta3D = { a?: number; menor?: number; comp?: number };
/** Altura de cada frente de gaveta: as escolhidas ficam, as outras dividem o que sobra. */
export function alturasGav(m: Pick<Modulo3D, 'gavs'>, g: number, total: number, folga: number): number[] {
  const fixas = Array.from({ length: g }, (_, i) => m.gavs?.[i]?.a), livres = fixas.filter((x) => x == null).length;
  const sobra = total - folga * (g - 1) - fixas.reduce<number>((s, x) => s + (x ?? 0), 0);
  return fixas.map((x) => x ?? sobra / livres);
}
export type FerrKey = 'dobradica' | 'dobCanto' | 'corredica' | 'puxador' | 'rodape' | 'fitaRodape';
export const FERR_KEYS3: FerrKey[] = ['dobradica', 'dobCanto', 'corredica', 'puxador', 'rodape', 'fitaRodape'];
/** Rodapé de madeira: recuo da frente do balcão, um quadro só para os balcões encostados, comprimento máximo, espessura da madeira e distância entre as divisórias. */
export type RodCfg = { recuo: number; junto: boolean; max: number; esp: number; apoio: number };
export const ROD0: RodCfg = { recuo: 50, junto: true, max: 3000, esp: 20, apoio: 800 };
/**
 * Tipo de corrediça. folga = das duas laterais somadas; base = da ponta de baixo da frente até a gaveta; menor = quanto a lateral
 * é mais baixa que a frente; frente = furo da ponta; furo = altura do furo na lateral, a partir da gaveta (null = no meio dela).
 * comps = comprimentos que a fábrica usa, com o furo de trás e o produto do estoque de cada um.
 */
export type Corr3D = { id: string; nome: string; folga: number; base: number; menor: number; frente: number; furo: number | null; pinos: boolean; comps: { c: number; tras: number; prod?: string }[] };
/** Padrões de fabricação. O projeto guarda uma cópia dos que valiam quando foi feito: mudar o padrão não muda projeto pronto. */
export type Regras3D = {
  /** Vão entre as frentes e nas bordas. */
  folga: number;
  dob: { d: number; z: number; borda: number; parafuso: number; abre: number; ponta: number; calcoFrente: number; calcoAbre: number; /** Até que altura a porta leva 2, 3 e 4 dobradiças. */ faixas: [number, number, number] };
  /** Parafusos nas junções: da ponta, da ponta nas peças curtas (até 120), a partir de quanto leva um no meio, e a broca. */
  fix: { ponta: number; curta: number; meio: number; broca: number };
  /** Moldura da frente provençal. */
  moldura: number;
  /** Fundo encaixado: distância da parede. */
  fundo: number;
  corrs: Corr3D[];
  rod: RodCfg;
};
export const REGRAS0: Regras3D = {
  folga: 3,
  dob: { d: 35, z: 13.5, borda: 22.5, parafuso: 28, abre: 25, ponta: 100, calcoFrente: 37, calcoAbre: 16, faixas: [800, 1500, 2000] },
  fix: { ponta: 40, curta: 20, meio: 400, broca: 3 },
  moldura: 40, fundo: 16,
  corrs: [
    { id: 'tele', nome: 'Telescópica', folga: 27.4, base: 27, menor: 69, frente: 37, furo: null, pinos: false, comps: [{ c: 450, tras: 389 }] },
    { id: 'invisivel', nome: 'Invisível', folga: 12.2, base: 22, menor: 60.5, frente: 37, furo: 18, pinos: true, comps: [{ c: 450, tras: 261 }] },
  ],
  rod: ROD0,
};
/**
 * Chapas do projeto. fitaCaixa = cor da fita na borda da caixa que aparece (laterais, base, topo, divisórias); fitaDentro = das
 * prateleiras e das gavetas. As duas: 'caixa', 'frente' ou o id de uma chapa; vazio = frente na caixa e caixa por dentro.
 */
export type Chapas3D = { caixa: string; frente: string; fundo?: string; fitaCaixa?: string; fitaDentro?: string };
export type Projeto3D = {
  sala: Sala;
  mats: Chapas3D;
  ferr: Partial<Record<FerrKey, string>>;
  mods: Modulo3D[];
  regras?: Regras3D;
  /** Pedras e outras formas desenhadas: só no desenho e na imagem, não viram peça. */
  blocos?: Bloco3D[];
  /** Acabamento do piso, e a tinta de cada parede (pelo número dela). */
  piso?: string;
  tintas?: Record<string, string>;
  /** Puxador do projeto (id ou 'sem'), onde ele fica, e uma cópia dos puxadores usados (o projeto não muda quando a biblioteca muda). */
  pux?: string; puxPos?: LugarPux; puxs?: Puxador3D[];
  /** Portas e janelas das paredes. */
  vaos?: Vao3D[];
};
export type Mat3D = {
  id: string;
  /** Nome sem a espessura ("Branco TX"), como o Dinabox manda; o lote escreve "Branco TX 15mm". */
  nome: string;
  esp: number; fabricante?: string | null; linha?: string | null; veio?: boolean; comp?: number; larg?: number; foto?: boolean;
};
export type Prod3D = { id: string; code: string; name: string; unit: string };

/** Usinagem no formato do Dinabox (cm). F = furo, R = rasgo; o número é a face (1 = A, 2 = B, 3 = C, 4 = D). */
export type Furo = { t: string; x?: number; y: number; z: number; d: number; x1?: number; x2?: number; r1?: string; r2?: string; steps?: { i: number; x: number; y: number; xi: number; yi: number }[]; et?: string; fillable?: boolean };
export type Lados = { left: boolean; right: boolean; top: boolean; bottom: boolean };
export type Peca3D = {
  ref: string; nome: string; grupo: Grupo;
  /** Chave fixa da peça no módulo (para as mudanças feitas à mão) e chapa escolhida só para ela. */
  k: string; matId?: string;
  /** Eixos da peça no móvel (0 = largura, 1 = altura, 2 = profundidade): espessura, comprimento e largura. */
  eixos: Eixos;
  /** Medidas de corte: comprimento, largura e espessura. */
  c: number; l: number; e: number;
  fita: Lados; fitaDe: 'caixa' | 'frente'; /** Chapa que dá a cor da fita (preenchida quando o módulo é resolvido com os materiais). */ fitaId?: string;
  A: Furo[]; B: Furo[]; C: Furo[]; D: Furo[];
  /** Lugar no módulo: canto de trás, embaixo, à esquerda, e tamanho (x, y, z). */
  box: [number, number, number, number, number, number];
  /** Peça em L: sai o pedaço da frente à direita, a partir deste x e deste z (no móvel). */
  rec?: { x: number; z: number };
  /** Aviso para quem faz a peça, e quanto de fita (mm) vai à mão no recorte. */
  obs?: string; fitaMao?: number;
  /** Puxador escolhido para esta frente ('sem' = nenhum). */ pux?: Puxador3D | 'sem';
  /** Como abre no 3D. giro = eixo da porta de canto (as duas folhas giram juntas); semMao = folha sem puxador. */
  abre?: 'e' | 'd' | 'g'; conjunto?: number; giro?: { x: number; z: number }; semMao?: boolean;
};
/** x0: de que ponta da largura o x dos furos começa a contar. */
export type Eixos = { e: number; c: number; l: number; x0: 'min' | 'max' };
/** de = peça que usa a ferragem; txt = observação para quem separa. */
export type Ferragem3D = { k: FerrKey; q: number; de?: string; txt?: string; prod?: string; /** Puxador da biblioteca. */ pux?: string };
export type Aviso = { nivel: 'erro' | 'aviso'; txt: string };
export type Resultado3D = { pecas: Peca3D[]; ferr: Ferragem3D[]; avisos: Aviso[] };

export const RECUO_PRAT = 70;
const ENCAIXE = 7; // quanto o fundo entra em cada peça (rasgo de 8 mm, 1 de folga)
const MOLDURA = { esp: 6, fresa: 6 };
/** Sem nada escolhido é a telescópica (ou a primeira, se tiraram ela dos padrões). undefined = o tipo escolhido não existe mais. */
export const corrDe = (m: Pick<Modulo3D, 'corr'>, R: Regras3D) => R.corrs.find((c) => c.id === (m.corr ?? 'tele')) ?? (m.corr ? undefined : R.corrs[0]);
/** Menor profundidade em que cabe a gaveta. */
export const fundoMin = (m: Pick<Modulo3D, 'corr'>, R: Regras3D) => Math.min(...(corrDe(m, R) ?? R.corrs[0]).comps.map((x) => x.c)) + 10;
export const folgaGav = (m: Pick<Modulo3D, 'folgaGaveta' | 'corr'>, R: Regras3D) => m.folgaGaveta ?? corrDe(m, R)?.menor ?? 69;

const r1 = (v: number) => Math.round(v * 10) / 10;
const cm = (v: number) => Math.round(v * 100) / 1000;
const NADA: Lados = { left: false, right: false, top: false, bottom: false };
const FRENTE: Lados = { ...NADA, left: true };
const TODAS: Lados = { left: true, right: true, top: true, bottom: true };

/** Quantas dobradiças pela altura da porta (portas de 785 mm saem com 2 e as de 892 mm com 3 nos lotes conferidos). */
export const dobradicas = (h: number, f = REGRAS0.dob.faixas) => (h <= f[0] ? 2 : h <= f[1] ? 3 : h <= f[2] ? 4 : 5);

const BASE3D: Record<Tipo3D, Partial<Modulo3D> & { nome: string; l: number; a: number; p: number }> = {
  portas: { nome: 'Balcao', l: 800, a: 720, p: 560, prateleiras: 1 },
  gavetas: { nome: 'Balcao gaveteiro', l: 500, a: 720, p: 560, gavetas: 4, travFrente: 'deitada' },
  aereo: { nome: 'Aereo', l: 800, a: 600, p: 350, prateleiras: 1, travTras: false, fundo: 'encaixado', rodape: 1500 },
  pecas: { nome: 'Pecas avulsas', l: 600, a: 720, p: 560, portas: 0, travTras: false, rodape: 0 },
  rodape: { nome: 'Rodape', l: 1200, a: 100, p: 500, portas: 0, travTras: false, rodape: 0 },
};
export function novoModulo(tipo: Tipo3D, n: number, p: Partial<Modulo3D> = {}): Modulo3D {
  return {
    id: Math.random().toString(36).slice(2, 10), n, tipo, portas: 2, lado: 'e', gavetas: 0, prateleiras: 0,
    travFrente: 'pe', travTras: true, travLarg: 70, fundo: 'sem', folgaTopo: 3, rodape: 100, parede: 0, s: 0, ...BASE3D[tipo], ...p,
  };
}
/** Canto em L: a medida e a profundidade na parede de trás. */
export const ladoL = (m: Pick<Modulo3D, 'l' | 'p' | 'l2' | 'p2'>) => ({ l2: m.l2 ?? m.l, p2: m.p2 ?? m.p });
/** Contorno do módulo visto de cima, no sistema dele. frente = quanto a porta passa da caixa; tamp = com os tamponamentos. */
export function contornoDe(m: Modulo3D, frente = 0, tamp = false): Ponto[] {
  const f = m.p + frente, q = tamp ? sobras(m) : { e: 0, d: 0, t: 0 }, x1 = m.l + q.d;
  if (m.canto !== 'L') return [{ x: -q.e, y: -q.t }, { x: x1, y: -q.t }, { x: x1, y: f }, { x: -q.e, y: f }];
  const { l2, p2 } = ladoL(m), g = p2 + frente, y1 = l2 + q.e;
  return [{ x: 0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: f }, { x: g, y: f }, { x: g, y: y1 }, { x: 0, y: y1 }];
}

// ---------- Tamponamento ----------

/** Lados que levam tamponamento: esquerda, direita, em cima e atrás (ilha). */
export type LadoT = 'e' | 'd' | 'c' | 't';
export const TAMP: Record<LadoT, { id: string; nome: string }> = { e: { id: 'tampE', nome: 'Esquerda' }, d: { id: 'tampD', nome: 'Direita' }, c: { id: 'tampC', nome: 'Em cima' }, t: { id: 'tampT', nome: 'Atrás' } };
const LADOS_T = Object.keys(TAMP) as LadoT[];
export const ehTamp = (x: Pick<Extra, 'id'>) => LADOS_T.some((l) => TAMP[l].id === x.id);
export const tampsDe = (m: Pick<Modulo3D, 'extras'>) => LADOS_T.filter((l) => m.extras?.some((x) => x.id === TAMP[l].id));
/** O tamponamento desce até o chão (tapa o rodapé)? */
export const tampNoChao = (m: Pick<Modulo3D, 'extras'>) => !!m.extras?.some((x) => ehTamp(x) && x.y === '-R');
/** Quanto os tamponamentos passam da largura e das costas do módulo. */
export function sobras(m: Pick<Modulo3D, 'extras'>): { e: number; d: number; t: number } {
  const de = (l: LadoT) => { const x = m.extras?.find((q) => q.id === TAMP[l].id); return x ? x.esp ?? 15 : 0; };
  return { e: de('e'), d: de('d'), t: de('t') };
}
/** O módulo com tamponamento nestes lados. Os que já existiam guardam a chapa, a fita e o nome escolhidos. */
export function comTamp(m: Modulo3D, lados: LadoT[], chao: boolean, esp: number): Modulo3D {
  const L = m.canto === 'L' ? ladoL(m) : null, tem = (l: LadoT) => lados.includes(l), alto = chao ? { h: 'A+R', y: '-R' } : { h: 'A', y: '0' };
  const formas: Record<LadoT, Pick<Extra, 'ori' | 'w' | 'h' | 'd' | 'x' | 'y' | 'z' | 'fita'>> = {
    e: L ? { ori: 'frente', w: `${L.p2}+E`, d: 'E', x: '0', z: String(L.l2), ...alto, fita: ['d', 'c', 'b'] } : { ori: 'lado', w: 'E', d: 'P+E', x: '-E', z: '0', ...alto, fita: ['f', 'c', 'b'] },
    d: { ori: 'lado', w: 'E', d: 'P+E', x: 'L', z: '0', ...alto, fita: ['f', 'c', 'b'] },
    c: { ori: 'deitada', w: `L${tem('e') ? '+E' : ''}${tem('d') ? '+E' : ''}`, h: 'E', d: 'P+E', x: tem('e') ? '-E' : '0', y: 'A', z: '0', fita: ['f', 'e', 'd'] },
    t: { ori: 'frente', w: `L${tem('e') ? '+E' : ''}${tem('d') ? '+E' : ''}`, d: 'E', x: tem('e') ? '-E' : '0', z: '-E', ...alto, fita: ['e', 'd', 'c', 'b'] },
  };
  const novos = lados.filter((l) => !(l === 'c' && L) && !(l === 't' && L)).map((l): Extra => {
    const v = m.extras?.find((x) => x.id === TAMP[l].id);
    return { id: TAMP[l].id, nome: 'Tamponamento', mat: 'frente', preso: false, ...v, ...formas[l], fita: v?.fita ?? formas[l].fita, esp };
  });
  const extras = [...(m.extras ?? []).filter((x) => !ehTamp(x)), ...novos];
  return { ...m, extras: extras.length ? extras : undefined };
}
export const ehBalcao = (m: Pick<Modulo3D, 'tipo'>) => m.tipo === 'portas' || m.tipo === 'gavetas';

/** Conta simples com L, A, P, E, R (+ - * / e parênteses). Erro ou vazio = null. */
export function conta(expr: string, v: { L: number; A: number; P: number; E: number; R?: number }): number | null {
  const t = String(expr ?? '').replace(/,/g, '.').replace(/\s+/g, '').toUpperCase();
  if (!t) return null;
  let i = 0;
  const num = (): number | null => {
    if (t[i] === '(') { i++; const r = soma(); if (t[i] !== ')') return null; i++; return r; }
    if (t[i] === '-') { i++; const r = num(); return r == null ? null : -r; }
    if ('LAPER'.includes(t[i]) && t[i]) { const k = t[i] as 'L' | 'A' | 'P' | 'E' | 'R'; i++; return v[k] ?? 0; }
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

// ---------- Peça no espaço: lados, faces e furos ----------

type Box = Peca3D['box'];
export const LADO_EIXO: Record<LadoM, [number, 1 | -1]> = { d: [0, 1], e: [0, -1], c: [1, 1], b: [1, -1], f: [2, 1], t: [2, -1] };
export const LADO_NOME: Record<LadoM, string> = { f: 'Frente', t: 'Trás', e: 'Esquerda', d: 'Direita', c: 'Em cima', b: 'Embaixo' };
/** Os quatro lados finos da peça (os que recebem fita), com o nome do lado no móvel e na etiqueta. */
export function ladosDe(p: { eixos: Eixos }): { m: LadoM; k: keyof Lados }[] {
  const { c, l, x0 } = p.eixos;
  const nome = (eixo: number, s: 1 | -1) => (Object.keys(LADO_EIXO) as LadoM[]).find((q) => LADO_EIXO[q][0] === eixo && LADO_EIXO[q][1] === s)!;
  const ini = x0 === 'max' ? 1 : -1;
  return [{ m: nome(l, ini), k: 'left' }, { m: nome(l, -ini as 1 | -1), k: 'right' }, { m: nome(c, 1), k: 'top' }, { m: nome(c, -1), k: 'bottom' }];
}
/** Um ponto do móvel (mm) na face da peça virada para +eixo (A) ou -eixo (B): x na largura, y no comprimento, como a CNC lê. */
function naFace(p: { box: Box; eixos: Eixos }, sg: 1 | -1, q: number[]) {
  const { e, c, l, x0 } = p.eixos, b = p.box;
  const x = x0 === 'max' ? b[l] + b[l + 3] - q[l] : q[l] - b[l];
  // Quem olha a face vê x crescendo para a direita; "para cima" sai pela regra da mão direita.
  const R = [0, 0, 0], F = [0, 0, 0];
  R[l] = x0 === 'max' ? -1 : 1;
  F[e] = -sg;
  const cima = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]][c];
  return { face: (sg > 0 ? 'A' : 'B') as 'A' | 'B', x, y: cima > 0 ? q[c] - b[c] : b[c] + b[c + 3] - q[c] };
}
const furo = (face: 'A' | 'B' | 'C' | 'D', x: number, y: number, z: number, d = 3): Furo => ({ t: `F${'ABCD'.indexOf(face) + 1}`, x: cm(x), y: cm(y), z: cm(z), d: cm(d), r1: '', r2: '' });
/** Contorno aberto na face da peça, por pontos do móvel (o centro da fresa). z e d em cm. */
function linhaC(p: Peca3D, sg: 1 | -1, pts: number[][], z: number, d: number) {
  const f = pts.map((q) => naFace(p, sg, q));
  p[f[0].face].push({ t: f[0].face === 'A' ? 'C1' : 'C2', x: cm(f[0].x), y: cm(f[0].y), z, d, r1: '', et: '1', fillable: false, steps: f.map((q, i) => ({ i, x: cm(q.x), y: cm(q.y), xi: 0, yi: 0 })) });
}
const igual = (a: Furo, b: Furo) => Math.abs((a.x ?? 0) - (b.x ?? 0)) < 0.05 && Math.abs(a.y - b.y) < 0.05;
/** Onde vão os parafusos num encontro de duas peças: perto de cada ponta e, nos compridos, um no meio (prateleira não leva o do meio). */
const parafusos = (n: number, prat: boolean, f: Regras3D['fix']) => (n < 50 ? [n / 2] : n <= 120 ? [f.curta, n - f.curta] : n < f.meio || prat ? [f.ponta, n - f.ponta] : [f.ponta, n / 2, n - f.ponta]);

/**
 * Junção: onde a ponta de uma peça encosta na face da outra, a da face leva furos passantes de 3 mm.
 * É a regra que os lotes reais seguem em base, topo, lateral, travessa, prateleira fixa e divisória.
 */
function juntar(ps: Peca3D[], fix: Regras3D['fix']) {
  for (const b of ps) for (const a of ps) {
    if (a === b || a.eixos.e === b.eixos.e) continue;
    const e = b.eixos.e, ea = a.eixos.e, comp = 3 - e - ea, B = b.box, A = a.box;
    for (const sg of [1, -1] as const) {
      if (Math.abs(sg > 0 ? B[e] + B[e + 3] - A[e] : A[e] + A[e + 3] - B[e]) > 0.3) continue;
      const pega = (k: number) => [Math.max(A[k], B[k]), Math.min(A[k] + A[k + 3], B[k] + B[k + 3])];
      const [e0, e1] = pega(ea), [c0, fim] = pega(comp);
      // Peça em L: a ponta que encosta é só a do braço.
      const c1 = a.rec && sg < 0 && ea === 1 ? Math.min(fim, comp === 2 ? a.rec.z : a.rec.x) : fim;
      if (e1 - e0 < A[ea + 3] - 0.5 || c1 - c0 < 30) continue;
      for (const v of parafusos(c1 - c0, a.k.startsWith('prat'), fix)) {
        const q = [0, 0, 0];
        q[ea] = (e0 + e1) / 2; q[comp] = c0 + v; q[e] = sg > 0 ? B[e] + B[e + 3] : B[e];
        const f = naFace(b, sg, q), outro = naFace(b, -sg as 1 | -1, q);
        if (b[outro.face].some((x) => x.z * 10 > b.e && igual(x, furo(outro.face, outro.x, outro.y, 0)))) continue; // já passa do outro lado
        b[f.face].push(furo(f.face, f.x, f.y, b.e + 1, fix.broca));
      }
    }
  }
}

/** Os blocos cheios de uma peça (a peça em L são dois). */
export function blocosDe(p: Pick<Peca3D, 'box' | 'rec'>): Box[] {
  const [x, y, z, w, h, d] = p.box;
  return p.rec ? [[x, y, z, w, h, p.rec.z - z], [x, y, p.rec.z, p.rec.x - x, h, z + d - p.rec.z]] : [p.box];
}
/** Uma peça está dentro da outra? */
export const entra = (a: Pick<Peca3D, 'box' | 'rec'>, b: Pick<Peca3D, 'box' | 'rec'>, tol = 0.5) => blocosDe(a).some((p) => blocosDe(b).some((q) => [0, 1, 2].every((k) => p[k] < q[k] + q[k + 3] - tol && q[k] < p[k] + p[k + 3] - tol)));

/** Peças de um módulo. T = espessura da caixa, Tf = das frentes, esps = espessura de cada chapa escolhida à mão. */
export function pecasDe(m: Modulo3D, T: number, Tf: number, Tfundo = 6, esps: Record<string, number> = {}, R: Regras3D = REGRAS0): Resultado3D {
  const FOLGA = R.folga, CANECO = R.dob, FUNDO_FRENTE = R.fundo + 6;
  const pecas: Peca3D[] = [];
  const ferr: Ferragem3D[] = [];
  const avisos: Aviso[] = [];
  const erro = (txt: string) => avisos.push({ nivel: 'erro', txt });
  const aviso = (txt: string) => avisos.push({ nivel: 'aviso', txt });
  const W = m.l, H = m.a, P = m.p;
  const nada = { pecas: [], ferr: [], avisos };
  const comErro = () => avisos.some((a) => a.nivel === 'erro');
  const balcao = ehBalcao(m), caixa = balcao || m.tipo === 'aereo', ell = caixa && m.tipo !== 'gavetas' && m.canto === 'L';
  const cego = caixa && m.tipo !== 'gavetas' && m.canto === 'reto' ? m.cego ?? 0 : 0;
  const divs = m.tipo === 'gavetas' || ell || cego ? 0 : Math.max(0, Math.min(8, Math.round(m.divs ?? 0)));

  // Medidas impossíveis: não gera nada (peça errada é pior que peça nenhuma).
  if (![W, H, P, T, Tf].every((v) => Number.isFinite(v) && v > 0)) { erro('Preencha largura, altura e profundidade.'); return nada; }
  if (m.tipo === 'rodape') {
    if (W < 100 || P < 100) erro('O rodapé tem que ter pelo menos 100 mm de cada lado.');
    if (H < 30 || H > 400) erro('A altura do rodapé tem que ficar entre 30 e 400 mm.');
    return nada;
  }
  if (balcao) {
    const max = divs ? 2700 : cego ? 1600 : 1200;
    if (W < 200 || W > max) erro(cego ? 'A largura do canto reto tem que ficar entre 200 e 1600 mm.' : divs ? 'A largura tem que ficar entre 200 e 2700 mm.' : `A largura do balcão tem que ficar entre 200 e 1200 mm. Para mais, use dois balcões lado a lado${m.tipo === 'portas' ? ' ou coloque divisória' : ''}.`);
    if (H < 300 || H > 1000) erro('A altura da caixa tem que ficar entre 300 e 1000 mm.');
    if (P < 250 || P > 900) erro('A profundidade tem que ficar entre 250 e 900 mm.');
    if (m.travLarg < 60 || m.travLarg > 120) erro('A travessa tem que ter de 60 a 120 mm.');
  } else if (caixa) {
    if (W < 150 || W > 2700) erro('A largura tem que ficar entre 150 e 2700 mm.');
    if (H < 100 || H > 2700) erro('A altura da caixa tem que ficar entre 100 e 2700 mm.');
    if (P < 100 || P > 900) erro('A profundidade tem que ficar entre 100 e 900 mm.');
  }
  if (ell) {
    const { l2, p2 } = ladoL(m);
    if (Math.min(W - p2, l2 - P) < 200) erro('O canto ficou curto: cada lado tem que passar pelo menos 200 mm da frente do outro.');
    if (Math.max(W, l2) > 1600) erro('Cada lado do canto pode ter no máximo 1600 mm.');
    if (p2 < 100 || p2 > 900) erro('A profundidade tem que ficar entre 100 e 900 mm.');
  }
  if (cego && (cego < 100 || cego > W - 200)) erro('A parte sem porta do canto tem que ter pelo menos 100 mm e deixar 200 mm para a porta.');
  if (!caixa && m.tipo !== 'pecas') erro('Tipo de módulo desconhecido.');
  else if (!caixa && Math.max(W, H, P) > 6000) erro('Medida grande demais.');
  if (T < 15 || T > 18) erro('A caixa tem que ser de chapa de 15 a 18 mm.');
  if (Tf < 15 || Tf > 25) erro('As frentes têm que ser de chapa de 15 a 25 mm.');
  const tipoCorr = corrDe(m, R) ?? R.corrs[0], comp = [...tipoCorr.comps].sort((a, b) => b.c - a.c).find((x) => x.c <= P - 10), corr = { ...tipoCorr, comp: comp?.c ?? 0, tras: comp?.tras ?? 0 }, fBaixo = m.folgaBaixo ?? FOLGA, ponta = m.dobPonta ?? CANECO.ponta, vaoTopo = ell ? 0 : m.vaoTopo ?? 0, recuo = Math.max(m.recuoPrat ?? RECUO_PRAT, cego ? 70 : 0);
  if (caixa) {
    if (m.folgaTopo < 2 || m.folgaTopo > 60) erro('A folga em cima da frente tem que ficar entre 2 e 60 mm.');
    if (fBaixo < -60 || fBaixo > 60) erro('A folga embaixo da frente tem que ficar entre -60 e 60 mm.');
    if (ponta < 50 || ponta > 300) erro('A dobradiça tem que ficar entre 50 e 300 mm da ponta da porta.');
    if (recuo < 0 || recuo > P - 100) erro('O recuo da prateleira não cabe nesta profundidade.');
  }
  const g = m.tipo === 'gavetas' ? Math.round(m.gavetas) : 0;
  if (m.tipo === 'gavetas') {
    if (!corrDe(m, R)) erro('O tipo de corrediça deste módulo não está nos padrões do projeto. Escolha outro ou atualize os padrões.');
    const menor = Math.min(...tipoCorr.comps.map((x) => x.c));
    if (!comp) erro(`Gaveta usa corrediça de ${menor} mm: a profundidade tem que ser de pelo menos ${menor + 10} mm.`);
    if (g < 1 || g > 6) erro('Use de 1 a 6 gavetas.');
    // Em pé ela fica atrás da frente da gaveta de cima; só passa quando sobra altura para ela.
  }
  if (comErro()) return nada;

  const HL = balcao ? H - T : H - 2 * T; // altura da lateral
  const vao = W - 2 * T;
  const encaixado = caixa && m.fundo === 'encaixado', z0 = encaixado ? FUNDO_FRENTE : 0;
  const soltas = new Set<string>(); // encostadas, sem parafuso na junção
  type Nova = Omit<Peca3D, 'ref' | 'A' | 'B' | 'C' | 'D' | 'c' | 'l' | 'e' | 'fita'> & Partial<Pick<Peca3D, 'A' | 'B' | 'C' | 'D'>> & { fita: Lados };
  const add = (p: Nova) => {
    const b = p.box, x: Peca3D = { A: [], B: [], C: [], D: [], ...p, ref: '', c: r1(b[p.eixos.c + 3]), l: r1(b[p.eixos.l + 3]), e: b[p.eixos.e + 3] };
    pecas.push(x);
    return x;
  };
  const LATERAL: Eixos = { e: 0, c: 1, l: 2, x0: 'max' }, DEITADA: Eixos = { e: 1, c: 0, l: 2, x0: 'max' };
  const TESTEIRA: Eixos = { e: 2, c: 0, l: 1, x0: 'min' }, PORTA: Eixos = { e: 2, c: 1, l: 0, x0: 'min' };
  /** Furo raso (dobradiça, corrediça) numa peça em pé, na face virada para dentro do vão. */
  const marcas: { k: string; sg: 1 | -1; q: [number, number, number]; de: string }[] = [];
  const hFrentes = H - fBaixo - m.folgaTopo - vaoTopo;

  if (ell) cantoL();
  else if (caixa) {
    // Base inteira; no balcão as laterais apoiam nela. No aéreo as laterais ficam entre a base e o topo.
    add({ k: 'base', nome: 'Base', grupo: 'caixa', eixos: DEITADA, fita: FRENTE, fitaDe: 'frente', box: [0, 0, 0, W, T, P] });
    if (!balcao) add({ k: 'topo', nome: 'Topo', grupo: 'caixa', eixos: DEITADA, fita: FRENTE, fitaDe: 'frente', box: [0, H - T, 0, W, T, P] });
    add({ k: 'latE', nome: 'Lateral esquerda', grupo: 'caixa', eixos: LATERAL, fita: FRENTE, fitaDe: 'frente', box: [0, T, 0, T, HL, P] });
    add({ k: 'latD', nome: 'Lateral direita', grupo: 'caixa', eixos: LATERAL, fita: FRENTE, fitaDe: 'frente', box: [W - T, T, 0, T, HL, P] });
    if (balcao) {
      // A travessa da frente aparece com a porta aberta: sai no material da frente. A de trás, no da caixa.
      if (m.travFrente === 'pe') add({ k: 'travF', nome: 'Travessa', grupo: 'frente', eixos: TESTEIRA, fita: FRENTE, fitaDe: 'frente', box: [T, H - m.travLarg, P - Tf, vao, m.travLarg, Tf] });
      else add({ k: 'travF', nome: 'Travessa', grupo: 'caixa', eixos: DEITADA, fita: FRENTE, fitaDe: 'frente', box: [T, H - T, P - m.travLarg, vao, T, m.travLarg] });
      if (m.travTras) add({ k: 'travT', nome: 'Travessa', grupo: 'caixa', eixos: DEITADA, fita: NADA, fitaDe: 'caixa', box: [T, H - T, 0, vao, T, m.travLarg] });
    }
    // Divisórias no meio: por igual. Vão de cada parte = onde entram as prateleiras.
    const deit = balcao && (m.travTras || m.travFrente === 'deitada');
    const hd = balcao ? HL - (deit ? T : 0) : HL, pd = P - z0 - (balcao && m.travFrente === 'pe' ? Tf : 0);
    const cx = Array.from({ length: divs }, (_, i) => (W * (i + 1)) / (divs + 1));
    cx.forEach((c, i) => add({ k: `div${i + 1}`, nome: 'Divisoria', grupo: 'caixa', eixos: LATERAL, fita: FRENTE, fitaDe: 'frente', box: [c - T / 2, T, z0, T, hd, pd] }));
    const bordas = [T / 2, ...cx, W - T / 2];

    const np = m.tipo === 'gavetas' ? 0 : Math.max(0, Math.min(10, Math.round(m.prateleiras)));
    const hUtil = vaoTopo && balcao ? H - vaoTopo - T : HL + T; // até onde vai o vão das portas
    for (let v = 0; v <= divs; v++) for (let i = 1; i <= np; i++) {
      const k = `prat${v * 10 + i}`, x = bordas[v] + T / 2;
      add({ k, nome: 'Prateleira', grupo: 'caixa', eixos: DEITADA, fita: FRENTE, fitaDe: 'caixa', box: [x, T + ((hUtil - 2 * T) * i) / (np + 1), z0, bordas[v + 1] - T / 2 - x, T, P - z0 - recuo] });
      if (!m.pratFixa) soltas.add(k);
    }
    // Vão aberto em cima: uma prateleira inteira separa o vão das portas ou gavetas.
    if (vaoTopo) {
      add({ k: 'pratVao', nome: 'Prateleira', grupo: 'caixa', eixos: DEITADA, fita: FRENTE, fitaDe: 'frente', box: [T, fBaixo + hFrentes - T, z0, vao, T, P - z0] });
      if (!m.pratFixa) soltas.add('pratVao');
      if (divs) erro('O vão aberto em cima não funciona junto com divisória.');
      if (vaoTopo < 100) erro('O vão aberto em cima tem que ter pelo menos 100 mm.');
    }
    // Canto reto: a frente fixa tapa a parte escondida, e um montante atrás dela segura a porta.
    if (cego) {
      const e = m.cegoLado !== 'd', c = e ? cego + FOLGA / 2 : W - cego - FOLGA / 2;
      add({ k: 'mont', nome: 'Montante', grupo: 'caixa', eixos: LATERAL, fita: FRENTE, fitaDe: 'frente', box: [c - T / 2, T, P - 70, T, hd, 70 - (balcao && m.travFrente === 'pe' ? Tf : 0)] });
      provencal(add({ k: 'cego', nome: 'Frente fixa', grupo: 'frente', eixos: PORTA, fita: m.provencal ? NADA : TODAS, fitaDe: 'frente', box: [e ? FOLGA : W - cego, fBaixo, P, cego - FOLGA, hFrentes, Tf] }));
      soltas.add('cego'); soltas.add('cego.mold');
      if (vaoTopo) erro('O vão aberto em cima não funciona no canto reto.');
    }
    if (m.fundo === 'sobreposto') add({ k: 'fundo', nome: 'Fundo', grupo: 'fundo', eixos: { ...PORTA }, fita: NADA, fitaDe: 'caixa', box: [0, 0, -Tfundo, W, H, Tfundo] });
    if (encaixado) {
      const b = T - ENCAIXE, alto = balcao ? (m.travTras ? H - T : H) : H - b;
      add({ k: 'fundo', nome: 'Fundo', grupo: 'fundo', eixos: { ...PORTA }, fita: NADA, fitaDe: 'caixa', box: [b, b, FUNDO_FRENTE - Tfundo, W - 2 * b, alto - b, Tfundo] });
    }
    soltas.add('fundo');
  }

  function provencal(p: Peca3D) {
    if (!m.provencal) return;
    const f = R.moldura + MOLDURA.fresa / 2, [x, y, z, w, h, d] = p.box, c = p.c, l = p.l;
    if (Math.min(c, l) < 2 * R.moldura + 20) { erro('A frente ficou pequena demais para a moldura provençal.'); return; }
    const cantos = p.eixos.c === 1 ? [[f, c - f], [l - f, c - f], [l - f, f], [f, f], [f, c - f]] : [];
    add({
      k: `${p.k}.mold`, nome: `Moldura porta ${R.moldura} mm`, grupo: 'moldura', eixos: p.eixos, fita: NADA, fitaDe: 'frente', box: p.eixos.e === 0 ? [x + w, y, z, MOLDURA.esp, h, d] : [x, y, z + d, w, h, MOLDURA.esp], abre: p.abre, conjunto: p.conjunto, giro: p.giro, semMao: p.semMao,
      A: [{ t: 'C1', x: cm(f), y: cm(c - f), z: cm(MOLDURA.esp + 0.2), d: cm(MOLDURA.fresa), r1: '', et: '1', fillable: false, steps: cantos.map(([a, b], i) => ({ i, x: cm(a), y: cm(b), xi: 0, yi: 0 })) }],
    });
  }
  /**
   * Canto em L, montado como os dois que a fábrica já cortou (lotes 60 e 65): base inteira em L, uma lateral na ponta de cada braço;
   * no balcão, dois fundos baixos de 15 mm e as travessas em pé, na cor da frente, atrás e na frente; no aéreo, topo e dois fundos no rasgo.
   */
  function cantoL() {
    const { l2: Q, p2: O } = ladoL(m), lg = m.travLarg, mao = 'Fitar o recorte do L a mao';
    const chapaL = (k: string, nome: string, y: number, x0: number, z0: number, x1: number, z1: number, rx: number, rz: number, fitaDe: 'caixa' | 'frente') =>
      add({ k, nome, grupo: 'caixa', eixos: DEITADA, fita: NADA, fitaDe, box: [x0, y, z0, x1 - x0, T, z1 - z0], rec: { x: rx, z: rz }, obs: mao, fitaMao: r1(x1 - rx + z1 - rz) });
    const PONTA: Eixos = { e: 2, c: 1, l: 0, x0: 'max' }, LADO: Eixos = { e: 0, c: 1, l: 2, x0: 'min' }, TEST2: Eixos = { e: 0, c: 2, l: 1, x0: 'min' };
    chapaL('base', 'Base canto', 0, 0, 0, W, Q, O, P, 'frente');
    if (!balcao) chapaL('topo', 'Topo canto', H - T, 0, 0, W, Q, O, P, 'frente');
    add({ k: 'latE', nome: 'Lateral esquerda', grupo: 'caixa', eixos: PONTA, fita: FRENTE, fitaDe: 'frente', box: [0, T, Q - T, O, HL, T] });
    add({ k: 'latD', nome: 'Lateral direita', grupo: 'caixa', eixos: LATERAL, fita: FRENTE, fitaDe: 'frente', box: [W - T, T, 0, T, HL, P] });
    let z = 0;
    if (balcao) {
      if (lg < 60 || lg > 120) erro('A travessa tem que ter de 60 a 120 mm.');
      // Fundo baixo: perto da metade da altura, de 50 em 50 mm; por cima dele passam os canos.
      const hf = Math.min(Math.round(H / 100) * 50, H - T - lg), y = H - lg;
      z = Math.max(T, m.travTras ? Tf : 0);
      add({ k: 'fundo', nome: 'Fundo direito', grupo: 'caixa', eixos: PORTA, fita: NADA, fitaDe: 'caixa', box: [0, T, 0, W - T, hf, T] });
      add({ k: 'fundo2', nome: 'Fundo esquerdo', grupo: 'caixa', eixos: LADO, fita: NADA, fitaDe: 'caixa', box: [0, T, T, T, hf, Q - 2 * T] });
      const trav = { nome: 'Travessa superior', grupo: 'frente' as const, fita: FRENTE, fitaDe: 'frente' as const };
      add({ ...trav, k: 'travF', eixos: TESTEIRA, box: [Tf, y, P - Tf, W - T - Tf, lg, Tf] });
      add({ ...trav, k: 'travF2', eixos: TEST2, box: [O - Tf, y, P, Tf, lg, Q - T - P] });
      if (m.travTras) {
        add({ ...trav, k: 'travT', eixos: TESTEIRA, box: [0, y, 0, W - T, lg, Tf] });
        add({ ...trav, k: 'travT2', eixos: TEST2, box: [0, y, Tf, Tf, lg, Q - T - Tf] });
      }
    } else if (m.fundo === 'encaixado') {
      const b = T - ENCAIXE, i = FUNDO_FRENTE - Tfundo, c = FUNDO_FRENTE + 1;
      z = FUNDO_FRENTE;
      add({ k: 'fundo', nome: 'Fundo direito', grupo: 'fundo', eixos: PORTA, fita: NADA, fitaDe: 'caixa', box: [c, b, i, W - b - c, H - 2 * b, Tfundo] });
      add({ k: 'fundo2', nome: 'Fundo esquerdo', grupo: 'fundo', eixos: LADO, fita: NADA, fitaDe: 'caixa', box: [i, b, c, Tfundo, H - 2 * b, Q - b - c] });
    } else if (m.fundo === 'sobreposto') {
      add({ k: 'fundo', nome: 'Fundo direito', grupo: 'fundo', eixos: PORTA, fita: NADA, fitaDe: 'caixa', box: [0, 0, -Tfundo, W, H, Tfundo] });
      add({ k: 'fundo2', nome: 'Fundo esquerdo', grupo: 'fundo', eixos: LADO, fita: NADA, fitaDe: 'caixa', box: [-Tfundo, 0, 0, Tfundo, H, Q] });
    }
    if (!balcao) { soltas.add('fundo'); soltas.add('fundo2'); }
    const np = Math.max(0, Math.min(10, Math.round(m.prateleiras)));
    if (np && Math.min(P, O) - recuo - z < 50) erro('A prateleira do canto ficou estreita demais. Diminua o recuo dela.');
    for (let i = 1; i <= np; i++) {
      chapaL(`prat${i}`, 'Prateleira canto', T + ((HL - T) * i) / (np + 1), z, z, W - T, Q - T, O - recuo, P - recuo, 'caixa');
      if (!m.pratFixa) soltas.add(`prat${i}`);
    }
  }
  /** Porta dobrável do canto: uma folha presa na lateral do lado escolhido e a outra presa nela. */
  function portasL() {
    const { l2: Q, p2: O } = ladoL(m), h = hFrentes, d = m.lado === 'd', nd = dobradicas(h, CANECO.faixas), giro = d ? { x: W, z: P } : { x: O, z: Q };
    const pele = Tf + (m.provencal ? MOLDURA.esp : 0), wa = W - O - pele - 2 * FOLGA, wb = Q - P - 2 * FOLGA;
    if (h < 2 * ponta + 50) erro('A porta ficou baixa demais para duas dobradiças.');
    if (Math.min(wa, wb) < 150) erro('A porta do canto ficou estreita demais. Aumente a largura.');
    const obs = 'Dobradica entre as duas folhas: furar na montagem', base = { grupo: 'frente' as const, fita: m.provencal ? NADA : TODAS, fitaDe: 'frente' as const, abre: m.lado, giro, obs };
    const a = add({ ...base, k: 'porta1', nome: 'Conjugada A', eixos: PORTA, box: [O + pele + FOLGA, fBaixo, P, wa, h, Tf], ...(d ? { semMao: true } : {}) });
    const b = add({ ...base, k: 'porta2', nome: 'Conjugada B', eixos: { e: 0, c: 1, l: 2, x0: 'min' }, box: [O, fBaixo, P + FOLGA, Tf, h, wb], ...(d ? {} : { semMao: true }) });
    const presa = d ? a : b, solta = d ? b : a, no = (v: number, y: number): number[] => (d ? [W - FOLGA - v, y, 0] : [0, y, Q - FOLGA - v]);
    for (let i = 0; i < nd; i++) {
      const y = fBaixo + ponta + ((h - 2 * ponta) * i) / (nd - 1);
      for (const [v, yy, z, dm] of [[CANECO.borda, y, CANECO.z, CANECO.d], [CANECO.parafuso, y - CANECO.abre, 2, 3], [CANECO.parafuso, y + CANECO.abre, 2, 3]]) { const f = naFace(presa, -1, no(v, yy)); presa[f.face].push(furo(f.face, f.x, f.y, z, dm)); }
      if (!some.has(presa.k)) for (const v of [-CANECO.calcoAbre, CANECO.calcoAbre]) marcas.push({ k: d ? 'latD' : 'latE', sg: -1, q: [O - CANECO.calcoFrente, y + v, P - CANECO.calcoFrente], de: 'dobradiça' });
    }
    provencal(a); provencal(b);
    ferr.push({ k: 'dobCanto', q: 2 * nd, de: presa.k, txt: `${nd} na lateral e ${nd} entre as folhas` }, { k: 'puxador', q: 1, de: solta.k });
  }

  // Peças que a pessoa acrescentou.
  for (const x of m.extras ?? []) {
    const e = x.mat === 'frente' ? Tf : x.mat === 'fundo' ? Tfundo : esps[x.mat] ?? T;
    const v = { L: W, A: H, P, E: e, R: m.rodape }, q = [x.x, x.y, x.z, x.w, x.h, x.d].map((t) => conta(t, v)), ie = { lado: 0, deitada: 1, frente: 2 }[x.ori];
    q[ie + 3] = e;
    if (q.some((n) => n == null)) { erro(`Peça "${x.nome}": confira as contas das medidas e do lugar.`); continue; }
    if (q.slice(3).some((n) => n! < 5 || n! > 6000)) { erro(`Peça "${x.nome}": medida fora do normal.`); continue; }
    const veio = !!x.veio, eixos: Eixos = x.ori === 'lado' ? (veio ? { e: 0, c: 2, l: 1, x0: 'min' } : LATERAL)
      : x.ori === 'deitada' ? (veio ? { e: 1, c: 2, l: 0, x0: 'min' } : DEITADA) : veio ? TESTEIRA : PORTA;
    const p = add({ k: `x.${x.id}`, nome: x.nome, eixos, fita: { ...NADA }, fitaDe: x.mat === 'frente' ? 'frente' : 'caixa', box: q as Box, ...(['caixa', 'frente', 'fundo'].includes(x.mat) ? { grupo: x.mat as Grupo } : { grupo: 'caixa', matId: x.mat }) });
    ladosDe(p).forEach((l) => { p.fita[l.k] = x.fita.includes(l.m); });
    if (!x.preso || x.mat === 'fundo') soltas.add(p.k);
  }

  // Mudanças feitas à mão nas peças da caixa: antes dos furos, para eles saírem no lugar novo.
  const some = new Set(Object.entries(m.aj ?? {}).filter(([, a]) => a.sem).map(([k]) => k));
  for (const p of pecas) {
    const a = m.aj?.[p.k];
    if (!a || p.k.startsWith('x.')) continue;
    if (a.preso != null) { if (a.preso) soltas.delete(p.k); else soltas.add(p.k); }
    const b = [...p.box] as Box;
    for (const [q, v] of Object.entries(a.mais ?? {}) as [LadoM, number][]) {
      const [i, s] = LADO_EIXO[q];
      if (i === p.eixos.e || !v) continue;
      if (s < 0) b[i] -= v;
      b[i + 3] += v;
    }
    a.anda?.forEach((v, i) => { b[i] += v; });
    if (p.rec) p.rec = { x: p.rec.x + (a.anda?.[0] ?? 0), z: p.rec.z + (a.anda?.[2] ?? 0) };
    p.box = b; p.c = r1(b[p.eixos.c + 3]); p.l = r1(b[p.eixos.l + 3]);
    if (p.c < 20 || p.l < 20) erro(`${p.nome}: ficou pequena demais com a mudança feita à mão.`);
  }
  const vivas = () => pecas.filter((p) => !some.has(p.k));

  // Portas
  const n = m.tipo === 'portas' || m.tipo === 'aereo' ? Math.max(0, Math.min(8, Math.round(m.portas))) : 0;
  if (n && ell) portasL();
  else if (n) {
    const x1 = cego && m.cegoLado !== 'd' ? cego : 0, w = (W - cego - FOLGA * (n + 1)) / n, h = hFrentes;
    const nd = dobradicas(h, CANECO.faixas);
    const ys = Array.from({ length: nd }, (_, i) => ponta + ((h - 2 * ponta) * i) / (nd - 1));
    if (h < 2 * ponta + 50) erro('A porta ficou baixa demais para duas dobradiças.');
    if (w > 600) aviso(`Porta de ${Math.round(w)} mm de largura: acima de 600 mm costuma pesar na dobradiça. Prefira mais portas.`);
    if (w < 150) erro('A porta ficou estreita demais.');
    for (let i = 0; i < n; i++) {
      // De duas em duas, uma abre para cada lado; a que sobra segue o lado escolhido.
      const lado = n > 1 && (n % 2 === 0 || i < n - 1) ? (i % 2 ? 'd' : 'e') : m.lado, k = `porta${i + 1}`;
      const x0 = x1 + FOLGA + i * (w + FOLGA), dx = (v: number) => (lado === 'e' ? v : r1(w) - v);
      const p = add({
        k, nome: lado === 'e' ? 'Porta Esq.' : 'Porta Dir.', grupo: 'frente', eixos: PORTA, fita: m.provencal ? NADA : TODAS, fitaDe: 'frente', box: [x0, fBaixo, P, w, h, Tf], abre: lado,
        B: ys.flatMap((y) => [furo('B', dx(CANECO.borda), y, CANECO.z, CANECO.d), furo('B', dx(CANECO.parafuso), y - CANECO.abre, 2), furo('B', dx(CANECO.parafuso), y + CANECO.abre, 2)]),
      });
      provencal(p);
      ferr.push({ k: 'dobradica', q: nd, de: k }, { k: 'puxador', q: 1, de: k });
      if (some.has(k)) continue;
      const canto = lado === 'e' ? x0 : x0 + w;
      const alvo = vivas().filter((q) => q.eixos.e === 0 && !soltas.has(q.k) && Math.abs(q.box[0] + T / 2 - canto) < T + 5 && q.box[2] + q.box[5] >= P - 30).sort((a, b) => Math.abs(a.box[0] + T / 2 - canto) - Math.abs(b.box[0] + T / 2 - canto))[0];
      if (!alvo) { erro(`A porta ${i + 1} não tem lateral nem divisória para prender a dobradiça. Coloque divisória ou mude o lado dela.`); continue; }
      ys.forEach((y) => [-CANECO.calcoAbre, CANECO.calcoAbre].forEach((v) => marcas.push({ k: alvo.k, sg: lado === 'e' ? 1 : -1, q: [0, y + fBaixo + v, P - CANECO.calcoFrente], de: 'dobradiça' })));
    }
  }

  // Gavetas
  const hgs = alturasGav(m, g, hFrentes, FOLGA), pes = hgs.map((_, i) => fBaixo + hgs.slice(0, i).reduce((s, x) => s + x + FOLGA, 0)); // altura e pé de cada frente
  // Altura da lateral de cada gaveta. Com a travessa em pé, a de cima fica mais baixa para passar por baixo dela.
  const hl0s = hgs.map((h, i) => h - (m.gavs?.[i]?.menor ?? folgaGav(m, R))), sobTrav = m.travFrente === 'pe' && !some.has('travF') ? H - m.travLarg - 3 : Infinity;
  const hls = Array.from({ length: g }, (_, i) => { const cabe = Math.floor(sobTrav - pes[i] - corr.base); return Math.min(cabe, hl0s[i]); });
  if (g) {
    const iguais = !m.gavs?.some((x) => x.a != null || x.menor != null), baixa = hl0s.findIndex((h) => h < (iguais ? 80 : 60)), soma = hgs.reduce((s, x) => s + x, 0) + FOLGA * (g - 1);
    if (Math.abs(soma - hFrentes) > 0.6) erro(`As alturas das gavetas somam ${r1(soma)} mm e o espaço das frentes é de ${r1(hFrentes)} mm. Deixe pelo menos uma gaveta em automático.`);
    else if (baixa >= 0) erro(iguais ? `Com ${g} gavetas cada uma fica baixa demais (lateral de ${Math.round(hl0s[0])} mm). Use menos gavetas.` : `A gaveta ${baixa + 1}, contando de baixo, fica com a lateral baixa demais (${Math.round(hl0s[baixa])} mm).`);
    else if (hls[g - 1] < (iguais ? 70 : 60)) erro(`Embaixo da travessa em pé a gaveta de cima fica baixa demais (lateral de ${Math.max(0, hls[g - 1])} mm). Use menos gavetas, uma travessa mais estreita ou deitada.`);
    if (vao - corr.folga - 2 * T < 100) erro('O balcão é estreito demais para gaveta.');
  }
  for (let i = 0; i < g; i++) {
    const hg = hgs[i], y0 = pes[i], yb = y0 + corr.base, kg = `g${i + 1}`, hl = hls[i];
    // Corrediça mais curta só nesta gaveta (cano, tomada atrás).
    const quer = m.gavs?.[i]?.comp, propria = quer ? tipoCorr.comps.find((x) => x.c === quer && x.c <= P - 10) : undefined;
    if (quer && !propria) erro(`A gaveta ${i + 1}, contando de baixo, usa corrediça de ${quer} mm, que não cabe ou não existe neste tipo.`);
    const cg = propria ?? comp, L = cg?.c ?? 0, wg = vao - corr.folga, xg = T + corr.folga / 2, zg = P - L;
    for (const [k, sg] of [['latE', 1], ['latD', -1]] as const) for (const x of [corr.frente, cg?.tras ?? 0]) marcas.push({ k, sg, q: [0, yb + (corr.furo ?? hl / 2), P - x], de: 'corrediça' });
    ferr.push({ k: 'corredica', q: 1, de: kg, ...(cg?.prod ? { prod: cg.prod } : {}), txt: `${tipoCorr.nome} ${L} mm` }, { k: 'puxador', q: 1, de: `${kg}.tampa` });
    const cc = r1(wg - 2 * T), hc = r1(hl) - 24; // contra-frente: 5 mm abaixo do topo, em cima do fundo
    // Dois parafusos por canto; gaveta baixa leva um só, no meio.
    const px = hc >= 100 ? [20, hc - 20] : [hc / 2];
    const rasgo = (t: string): Furo => ({ t, x1: 0, x2: cm(L), y: cm(r1(hl) - 19), z: 0.8, d: 0.7 });
    const lat = (face: 'A' | 'B') => [...[L - T / 2, T / 2].flatMap((y) => px.map((x) => furo(face, x + 5, y, T + 1))), rasgo(face === 'A' ? 'R1' : 'R2')];
    const topo = (face: 'C' | 'D') => px.map((x) => furo(face, x, T / 2, 15.5));
    const j = { conjunto: i, abre: 'g' as const }, LG: Eixos = { e: 0, c: 2, l: 1, x0: 'max' }, CG: Eixos = { e: 2, c: 0, l: 1, x0: 'max' };
    // Corrediça invisível: dois furos de 6 mm atrás, onde entram os pinos dela.
    const pinos = tipoCorr.pinos ? [cc - 7, 7].map((y) => furo('B', hc - 5, y, 10, 6)) : [];
    provencal(add({ k: `${kg}.tampa`, nome: 'Tampa', grupo: 'frente', eixos: PORTA, fita: m.provencal ? NADA : TODAS, fitaDe: 'frente', box: [FOLGA, y0, P, W - 2 * FOLGA, hg, Tf], ...j }));
    add({ k: `${kg}.latE`, nome: 'Gaveta - Lateral esquerda', grupo: 'caixa', eixos: LG, fita: FRENTE, fitaDe: 'caixa', box: [xg, yb, zg, T, hl, L], A: lat('A'), ...j });
    add({ k: `${kg}.latD`, nome: 'Gaveta - Lateral direita', grupo: 'caixa', eixos: LG, fita: FRENTE, fitaDe: 'caixa', box: [xg + wg - T, yb, zg, T, hl, L], B: lat('B'), ...j });
    add({ k: `${kg}.frente`, nome: 'Gaveta - Contra frente', grupo: 'caixa', eixos: CG, fita: FRENTE, fitaDe: 'caixa', box: [xg + T, yb + 19, P - T, cc, hc, T], C: topo('C'), D: topo('D'), ...j });
    add({ k: `${kg}.tras`, nome: 'Gaveta - Contra posterior', grupo: 'caixa', eixos: CG, fita: FRENTE, fitaDe: 'caixa', box: [xg + T, yb + 19, zg, cc, hc, T], B: pinos, C: topo('C'), D: topo('D'), ...j });
    add({ k: `${kg}.fundo`, nome: 'Gaveta - Fundo', grupo: 'fundo', eixos: { e: 1, c: 2, l: 0, x0: 'min' }, fita: NADA, fitaDe: 'caixa', box: [xg + T - 7, yb + 13, zg, cc + 14, Tfundo, L], ...j });
  }

  // Peças tiradas, nome, chapa e fita escolhidos à mão.
  const fica = pecas.filter((p) => !some.has(p.k) && !(p.k.endsWith('.mold') && some.has(p.k.slice(0, -5))));
  for (const p of fica) {
    const a = m.aj?.[p.k];
    if (!a || p.k.startsWith('x.')) continue;
    if (a.nome) p.nome = a.nome;
    if (a.fita) { p.fita = { ...p.fita }; for (const l of ladosDe(p)) if (a.fita[l.m] != null) p.fita[l.k] = a.fita[l.m]!; }
    if (!a.mat) continue;
    const e = a.mat === 'frente' ? Tf : a.mat === 'caixa' ? T : esps[a.mat];
    if (e != null && Math.abs(e - p.e) > 0.01) { erro(`${p.nome}: a chapa escolhida para ela tem ${e} mm e a peça é de ${p.e} mm.`); continue; }
    if (a.mat === 'frente' || a.mat === 'caixa') { p.grupo = a.mat; p.fitaDe = a.mat; } else p.matId = a.mat;
  }
  const corpo = fica.filter((p) => p.conjunto == null && !p.abre), presas = corpo.filter((p) => !soltas.has(p.k));

  // Furos: dobradiça e corrediça, junções e rasgo do fundo.
  for (const q of marcas) {
    const p = corpo.find((x) => x.k === q.k);
    if (!p) { if (!avisos.some((a) => a.txt.includes(`prender a ${q.de}`))) erro(`Falta a peça para prender a ${q.de}: a lateral foi tirada.`); continue; }
    const f = naFace(p, q.sg, q.q);
    if (f.x < 2 || f.x > p.l - 2 || f.y < 2 || f.y > p.c - 2) { if (!avisos.some((a) => a.txt.includes(`O furo da ${q.de}`))) erro(`O furo da ${q.de} caiu fora da ${p.nome.toLowerCase()}.`); continue; }
    p[f.face].push(furo(f.face, f.x, f.y, 2));
  }
  juntar(presas, R.fix);
  if (encaixado) for (const { box: F, eixos: { e: ef } } of corpo.filter((p) => p.grupo === 'fundo' && /^fundo2?$/.test(p.k))) for (const p of presas) {
    const e = p.eixos.e, b = p.box, o = 3 - e - ef; // o = para onde o rasgo corre
    if (e === ef) continue;
    const entra = [1, -1].find((s) => (s > 0 ? F[e] > b[e] && F[e] < b[e] + b[e + 3] - 1 : F[e] + F[e + 3] > b[e] + 1 && F[e] + F[e + 3] < b[e] + b[e + 3])) as 1 | -1 | undefined;
    if (!entra || Math.min(F[o] + F[o + 3], b[o] + b[o + 3]) - Math.max(F[o], b[o]) < 50 || b[ef] >= F[ef] + F[ef + 3]) continue;
    const q = [0, 0, 0];
    q[ef] = F[ef] + F[ef + 3];
    if (p.eixos.l === ef) { const f = naFace(p, entra, q); p[f.face].push({ t: f.face === 'A' ? 'R1' : 'R2', x1: 0, x2: cm(p.c), y: cm(f.x), z: 0.8, d: 0.7 }); continue; }
    // Rasgo atravessado na largura (o segundo fundo do canto em L): a máquina faz como contorno aberto, de ponta a ponta.
    q[ef] -= 3.5;
    linhaC(p, entra, [b[o], b[o] + b[o + 3]].map((v) => q.map((x, i) => (i === o ? v : x))), 0.8, 0.7);
  }
  // Recorte da peça em L: contorno que atravessa, com o centro da fresa a 3 mm da peça, igual ao da base de canto que a fábrica cortou.
  for (const p of fica) if (p.rec) {
    const [x, , z, w, , d] = p.box, { x: rx, z: rz } = p.rec, F = MOLDURA.fresa / 2;
    if (rx < x + 20 || rz < z + 20 || rx > x + w - 20 || rz > z + d - 20) { erro(`${p.nome}: o recorte do L não cabe na medida mudada à mão.`); continue; }
    linhaC(p, p.B.length > p.A.length ? -1 : 1, [[rx + F, 0, z + d], [rx + F, 0, rz + F], [x + w, 0, rz + F]], cm(p.e) + 0.02, cm(MOLDURA.fresa));
  }

  // Mexeu à mão: confere se uma peça não ficou dentro da outra.
  if (m.extras?.length || Object.keys(m.aj ?? {}).length) {
    const ps = fica.filter((p) => p.grupo !== 'fundo' || p.k.startsWith('x.'));
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      if (entra(ps[i], ps[j])) aviso(`${ps[i].nome} está entrando na ${ps[j].nome}. Confira a medida ou o lugar.`);
    }
  }
  fica.forEach((p, i) => { p.ref = `P${i + 1}`; });
  if (comErro()) return nada;
  const usa = (f: Ferragem3D) => !f.de || (!some.has(f.de) && !(f.de.length === 2 && some.has(`${f.de}.latE`)));
  return { pecas: fica, ferr: ferr.filter(usa), avisos };
}

// ---------- Materiais ----------

export type MatsMod = { caixa?: Mat3D; frente?: Mat3D; fundo?: Mat3D; moldura?: Mat3D };
const chave = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Materiais do módulo; o fundo é a chapa de 6 mm escolhida ou a de mesmo nome da caixa. */
export function matsDe(m: Modulo3D, d: Projeto3D, mats: Mat3D[]): MatsMod {
  const por = (id?: string) => mats.find((x) => x.id === id);
  const caixa = por(m.matCaixa) ?? por(d.mats.caixa);
  const frente = por(m.matFrente) ?? por(d.mats.frente) ?? caixa;
  const de6 = (q?: Mat3D) => q && mats.find((x) => x.esp === 6 && chave(x.nome) === chave(q.nome));
  return { caixa, frente, fundo: por(d.mats.fundo) ?? de6(caixa), moldura: de6(frente) };
}
/** Chapa de uma peça: a escolhida só para ela, ou a do grupo. */
export const matDa = (p: Pick<Peca3D, 'grupo' | 'matId'>, mm: MatsMod, mats: Mat3D[]) => (p.matId ? mats.find((x) => x.id === p.matId) : mm[p.grupo]);
/** Puxador que vale para uma frente: o dela, o do módulo ou o do projeto. */
export const puxDe = (k: string, m: Modulo3D, d: Projeto3D) => m.aj?.[k]?.pux || m.pux || d.pux;
/** Põe em cada frente o puxador dela e acerta a lista de ferragens: produto certo, metro para o perfil, nada para a frente sem puxador. */
function puxar(r: Resultado3D, m: Modulo3D, d: Projeto3D) {
  r.ferr = r.ferr.flatMap((f): Ferragem3D[] => {
    if (f.k !== 'puxador') return [f];
    const p = r.pecas.find((x) => x.k === f.de), id = p && puxDe(p.k, m, d), x = id && id !== SEM_PUX ? d.puxs?.find((q) => q.id === id) : undefined;
    if (!p || !id) return [f];
    if (id === SEM_PUX) { p.pux = SEM_PUX; return []; }
    if (!x) { r.avisos.push({ nivel: 'aviso', txt: `${p.nome}: o puxador escolhido não está mais na biblioteca. Escolha outro.` }); p.pux = SEM_PUX; return []; }
    p.pux = x;
    const largura = p.abre === 'g' || p.eixos.e === 2 ? p.box[3] : p.box[5], comp = x.inteiro ? largura : x.comp;
    if (!x.inteiro && x.modelo !== 'botao' && x.comp > (p.abre === 'g' || x.modelo === 'perfil' || x.modelo === 'concha' || d.puxPos?.portas === 'deitado' ? largura : p.box[4])) r.avisos.push({ nivel: 'aviso', txt: `${p.nome}: o puxador de ${x.comp} mm é maior que a frente.` });
    return [{ ...f, pux: x.id, prod: x.prod, q: /^m(etro)?s?$/i.test(x.un ?? '') ? Math.round(comp) / 1000 : 1, txt: `${x.nome}${x.inteiro ? ` (${Math.round(comp)} mm)` : ''}` }];
  });
}
/** O projeto com só as cópias dos puxadores que ele usa, como estão hoje na biblioteca. Quem saiu de lá fica como estava. */
export function guardarPuxadores(d: Projeto3D, lib: Puxador3D[]): Projeto3D {
  const usa = new Set([d.pux, ...d.mods.flatMap((m) => [m.pux, ...Object.values(m.aj ?? {}).map((a) => a.pux)])].filter((x) => x && x !== SEM_PUX));
  const { puxs: _, ...r } = d, puxs = [...usa].flatMap((id) => { const x = lib.find((q) => q.id === id) ?? puxDoId(id) ?? d.puxs?.find((q) => q.id === id); return x ? [x] : []; });
  return puxs.length ? { ...r, puxs } : r;
}
/** De onde vem a cor da fita: a escolhida na peça, a da chapa própria dela, ou a escolhida para o projeto. */
function fitaDe(p: Peca3D, m: Modulo3D, d: Projeto3D): string {
  const extra = p.k.startsWith('x.') ? m.extras?.find((x) => `x.${x.id}` === p.k) : undefined, a = m.aj?.[p.k];
  const mao = extra ? extra.fitaMat : a?.fitaMat;
  if (mao) return mao;
  if (p.matId) return 'peca';
  if (extra || a?.mat || p.grupo !== 'caixa') return p.fitaDe;
  return p.fitaDe === 'frente' ? d.mats.fitaCaixa || 'frente' : d.mats.fitaDentro || 'caixa';
}
/** Chapa que dá a cor da fita da peça. */
export const fitaDa = (p: Pick<Peca3D, 'fitaId'>, mats: Mat3D[]) => mats.find((x) => x.id === p.fitaId);
export function modulo(m: Modulo3D, d: Projeto3D, mats: Mat3D[]): Resultado3D & { mats: MatsMod } {
  const mm = matsDe(m, d, mats);
  const r = pecasDe(m, mm.caixa?.esp ?? 15, mm.frente?.esp ?? 15, mm.fundo?.esp ?? 6, Object.fromEntries(mats.map((x) => [x.id, x.esp])), d.regras ?? REGRAS0);
  if (!mm.caixa) r.avisos.push({ nivel: 'erro', txt: 'Escolha o material da caixa.' });
  if (!mm.frente) r.avisos.push({ nivel: 'erro', txt: 'Escolha o material das frentes.' });
  if (!mm.moldura && r.pecas.some((p) => p.grupo === 'moldura')) r.avisos.push({ nivel: 'erro', txt: `Falta a chapa de 6 mm${mm.frente ? ` ${mm.frente.nome}` : ''} para a moldura provençal. Cadastre em Estoque › Materiais.` });
  for (const p of r.pecas) {
    const t = matDa(p, mm, mats), f = fitaDe(p, m, d);
    p.fitaId = (f === 'peca' ? t : f === 'caixa' || f === 'frente' ? mm[f] : mats.find((x) => x.id === f))?.id;
    if (!p.fitaId && f !== 'peca' && f !== 'caixa' && f !== 'frente' && Object.values(p.fita).some(Boolean)) r.avisos.push({ nivel: 'erro', txt: `${p.nome}: a cor escolhida para a fita não existe mais. Escolha outra.` });
    if (p.matId && !t) r.avisos.push({ nivel: 'erro', txt: `${p.nome}: a chapa escolhida para ela não existe mais. Escolha outra.` });
    const cabe = (c: number, l: number) => c <= (t?.comp ?? 2750) - 20 && l <= (t?.larg ?? 1840) - 20;
    if (!cabe(p.c, p.l) && (t?.veio || !cabe(p.l, p.c))) r.avisos.push({ nivel: 'erro', txt: `${p.nome} de ${p.c} × ${p.l} mm não cabe na chapa.` });
  }
  puxar(r, m, d);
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

/** Onde o módulo está: canto de trás à esquerda, para onde vai a largura e para onde olha a frente. */
export function quadroDe(m: Pick<Modulo3D, 'parede' | 's' | 'x' | 'y' | 'r'>, s: Sala): { o: Ponto; dir: Ponto; dentro: Ponto } | null {
  if (m.parede === SOLTO) {
    const g = ((m.r ?? 0) * Math.PI) / 180, lim = (v: number) => Math.round(v * 1e9) / 1e9, dir = { x: lim(Math.cos(g)), y: lim(Math.sin(g)) };
    return { o: { x: m.x ?? 0, y: m.y ?? 0 }, dir, dentro: { x: -dir.y, y: dir.x } };
  }
  const w = paredes(s).find((x) => x.i === m.parede);
  return w ? { o: { x: w.a.x + w.dir.x * m.s, y: w.a.y + w.dir.y * m.s }, dir: w.dir, dentro: w.dentro } : null;
}
/** Cantos do módulo no chão (com a frente), em planta. */
export function pegada(m: Modulo3D, s: Sala): Ponto[] | null {
  const q = quadroDe(m, s);
  if (!q) return null;
  return contornoDe(m, m.tipo === 'pecas' || m.tipo === 'rodape' ? 0 : 18, true).map(({ x: u, y: v }) => ({ x: q.o.x + q.dir.x * u + q.dentro.x * v, y: q.o.y + q.dir.y * u + q.dentro.y * v }));
}
/** Um está na altura do outro? (o aéreo fica por cima do balcão sem bater) */
export const mesmaAltura = (a: Pick<Modulo3D, 'rodape' | 'a'>, b: Pick<Modulo3D, 'rodape' | 'a'>) => a.rodape < b.rodape + b.a - 1 && b.rodape < a.rodape + a.a - 1;
/** O contorno em L vira os dois retângulos dele. */
const retangulos = (p: Ponto[]): Ponto[][] => {
  if (p.length !== 6) return [p];
  const de = (a: Ponto, b: Ponto, c: Ponto) => ({ x: a.x + b.x - c.x, y: a.y + b.y - c.y });
  return [[p[0], p[1], p[2], de(p[0], p[2], p[1])], [p[0], de(p[0], p[4], p[5]), p[4], p[5]]];
};
/** Dois módulos se cruzam em planta? */
export const cruza = (a: Ponto[], b: Ponto[]) => retangulos(a).some((x) => retangulos(b).some((y) => cruzam(x, y)));
/** Dois retângulos girados se cruzam? (eixos separadores, com 1 mm de tolerância) */
function cruzam(a: Ponto[], b: Ponto[]): boolean {
  for (const q of [a, b]) for (let i = 0; i < 2; i++) {
    const ex = q[i + 1].x - q[i].x, ey = q[i + 1].y - q[i].y, L = Math.hypot(ex, ey) || 1;
    const p = (v: Ponto) => (v.x * ex + v.y * ey) / L;
    const pa = a.map(p), pb = b.map(p);
    if (Math.max(...pa) <= Math.min(...pb) + 1 || Math.max(...pb) <= Math.min(...pa) + 1) return false;
  }
  return true;
}
/** Parede que termina onde a parede i começa, quando as duas fazem um canto de 90 graus para dentro (onde cabe o canto em L). */
export function antesDoCanto(s: Sala, i: number): Parede | null {
  const ws = paredes(s), w = ws.find((x) => x.i === i), a = w && ws.find((x) => x.i !== i && Math.hypot(x.b.x - w.a.x, x.b.y - w.a.y) < 1);
  return a && a.dir.x * w!.dentro.x + a.dir.y * w!.dentro.y < -0.9998 ? a : null;
}
/** Encosta o módulo no lugar livre mais perto de s na parede; null = não cabe. */
export function encaixa(m: Modulo3D, parede: number, s: number, d: Projeto3D): number | null {
  const w = paredes(d.sala).find((x) => x.i === parede);
  const q = sobras(m);
  if (!w || w.comp < m.l + q.e + q.d - 0.5) return null;
  const outros = d.mods.filter((o) => o.id !== m.id && mesmaAltura(o, m));
  const min = m.canto === 'L' ? 0 : q.e, max = m.canto === 'L' ? 0 : w.comp - m.l - q.d;
  if (m.canto === 'L' && (antesDoCanto(d.sala, parede)?.comp ?? 0) < ladoL(m).l2 - 0.5) return null; // só cabe no encontro de duas paredes
  // Porta e janela também ocupam lugar: o módulo novo não para na frente delas (digitando a distância, pode).
  const buracos = (d.vaos ?? []).filter((v) => v.parede === parede && naFrente(v, m));
  const livre = (v: number) => { const a = pegada({ ...m, parede, s: v }, d.sala)!; return buracos.every((o) => v - q.e >= o.s + o.l - 0.5 || v + m.l + q.d <= o.s + 0.5) && outros.every((o) => { const b = pegada(o, d.sala); return !b || !cruza(a, b); }); };
  const lim = (v: number) => Math.max(min, Math.min(max, v));
  // Candidatos: onde soltou, cantos da parede e encostado em cada vizinho (projetado nesta parede).
  const cand = [min, max];
  for (const o of outros) {
    const b = pegada(o, d.sala);
    if (!b) continue;
    const u = b.map((p) => (p.x - w.a.x) * w.dir.x + (p.y - w.a.y) * w.dir.y);
    cand.push(Math.max(...u) + q.e, Math.min(...u) - m.l - q.d);
  }
  for (const o of buracos) cand.push(o.s + o.l + q.e, o.s - m.l - q.d);
  const bons = cand.filter((v) => v >= min - 0.5 && v <= max + 0.5).map((v) => Math.round(lim(v) * 10) / 10).filter(livre).sort((x, y) => Math.abs(x - s) - Math.abs(y - s));
  const solto = Math.round(lim(s));
  if (bons.length && Math.abs(bons[0] - s) < 60) return bons[0];
  if (livre(solto)) return solto;
  return bons[0] ?? null;
}

/**
 * Abre lugar para o que passa da medida do módulo (o tamponamento): empurra os vizinhos encostados na mesma parede ou, se não der,
 * leva o módulo para o outro lado. null = não há espaço.
 */
export function abrirLugar(d: Projeto3D, id: string): Projeto3D | null {
  const m = d.mods.find((x) => x.id === id), w = m && paredes(d.sala).find((x) => x.i === m.parede);
  if (!m || !w || m.canto === 'L') return d;
  const ponta = (o: Modulo3D) => ({ a: o.s - sobras(o).e, b: o.s + o.l + sobras(o).d });
  const bate = (o: Modulo3D, k: Modulo3D) => { const a = pegada(o, d.sala), b = pegada(k, d.sala); return !!a && !!b && mesmaAltura(o, k) && cruza(a, b); };
  const daqui = (l: Modulo3D[]) => l.filter((o) => o.parede === m.parede);
  const bom = (l: Modulo3D[]) => daqui(l).every((o) => (o.canto === 'L' || (ponta(o).a > -0.5 && ponta(o).b < w.comp + 0.5)) && l.every((k) => k.id === o.id || !bate(o, k)));
  if (bom(d.mods)) return d;
  const fila = d.mods.filter((o) => o.parede === m.parede && o.id !== id && o.canto !== 'L' && mesmaAltura(o, m));
  // Empurra a partir do módulo, um encostando no outro, só o quanto precisa.
  const tenta = (s: number) => {
    const novo = new Map([[id, { ...m, s }]]);
    let e = s - sobras(m).e, dir = s + m.l + sobras(m).d;
    for (const o of fila.filter((x) => x.s >= m.s).sort((a, b) => a.s - b.s)) { const p = ponta(o), v = Math.max(0, dir - p.a); if (v > 0.05) novo.set(o.id, { ...o, s: r1(o.s + v) }); dir = p.b + v; }
    for (const o of fila.filter((x) => x.s < m.s).sort((a, b) => b.s - a.s)) { const p = ponta(o), v = Math.max(0, p.b - e); if (v > 0.05) novo.set(o.id, { ...o, s: r1(o.s - v) }); e = p.a - v; }
    const l = d.mods.map((o) => novo.get(o.id) ?? o);
    return bom(l) ? l : null;
  };
  const q = sobras(m), passos = [...new Set([0, q.e, -q.d, q.e - q.d])];
  for (const v of passos) { const l = tenta(r1(m.s + v)); if (l) return { ...d, mods: l }; }
  return null;
}

/** Espaço livre em volta do módulo, na parede dele: do vizinho (ou canto) da esquerda ao da direita. */
export function vaoLivre(m: Modulo3D, d: Projeto3D): { s: number; l: number } | null {
  const w = paredes(d.sala).find((x) => x.i === m.parede), eu = pegada(m, d.sala);
  if (!w || !eu || m.canto === 'L') return null;
  let e = 0, dir = w.comp;
  for (const o of d.mods) {
    const b = o.id !== m.id && mesmaAltura(o, m) && pegada(o, d.sala);
    if (!b) continue;
    const v = b.map((p) => (p.x - w.a.x) * w.dentro.x + (p.y - w.a.y) * w.dentro.y);
    if (Math.min(...v) >= m.p + 17 || Math.max(...v) <= 1) continue; // não está na frente nem do lado
    const u = b.map((p) => (p.x - w.a.x) * w.dir.x + (p.y - w.a.y) * w.dir.y), u0 = Math.min(...u), u1 = Math.max(...u);
    if (u1 <= m.s + 1) e = Math.max(e, u1); else if (u0 >= m.s + m.l - 1) dir = Math.min(dir, u0);
  }
  for (const o of d.vaos ?? []) if (o.parede === m.parede && naFrente(o, m)) { if (o.s + o.l <= m.s + 1) e = Math.max(e, o.s + o.l); else if (o.s >= m.s + m.l - 1) dir = Math.min(dir, o.s); }
  e += sobras(m).e; dir -= sobras(m).d;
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
    if (m.parede === SOLTO) { postos.push(m); continue; }
    const w = ws.find((x) => x.i === m.parede);
    // Já está bem: não mexe (nem encosta no canto).
    if (w && m.s - sobras(m).e >= -1 && m.s + m.l + sobras(m).d <= w.comp + 1 && postos.every((o) => !mesmaAltura(o, m) || !cruza(pegada(m, d.sala)!, pegada(o, d.sala)!))) { postos.push(m); continue; }
    const s = w && encaixa(m, m.parede, m.s, { ...d, mods: postos });
    if (s != null) { postos.push({ ...m, s }); continue; }
    const o = ws.map((x) => [x.i, encaixa(m, x.i, 0, { ...d, mods: postos })] as const).find(([, v]) => v != null);
    if (o) postos.push({ ...m, parede: o[0], s: o[1]! }); else sobra.push(m);
  }
  const por = new Map([...postos, ...sobra].map((m) => [m.id, m]));
  return { ...d, mods: d.mods.map((m) => por.get(m.id)!) };
}

/** Ponto dentro do ambiente (com 2 mm de tolerância para quem encosta na parede). */
function dentroDe(p: Ponto, pts: Ponto[]) {
  let ok = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j], L = Math.hypot(b.x - a.x, b.y - a.y) || 1, t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (L * L)));
    if (Math.hypot(p.x - a.x - t * (b.x - a.x), p.y - a.y - t * (b.y - a.y)) < 2) return true;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) ok = !ok;
  }
  return ok;
}

// ---------- Rodapé de madeira ----------

/** Quadro de madeira maciça (20 mm): frente e fundo inteiros, laterais entre eles e uma divisória no máximo a cada 800 mm. */
export type Ripa = { nome: string; c: number; q: number };
export function quadroRodape(c: number, p: number, cfg: RodCfg = ROD0): { ripas: Ripa[]; divs: number; metros: number } {
  const divs = Math.max(0, Math.ceil((c - 0.5) / cfg.apoio) - 1), t = r1(p - 2 * cfg.esp);
  const ripas = [{ nome: 'Frente e fundo', c: r1(c), q: 2 }, { nome: 'Laterais', c: t, q: 2 }, ...(divs ? [{ nome: 'Divisórias', c: t, q: divs }] : [])];
  return { ripas, divs, metros: ripas.reduce((s, x) => s + x.c * x.q, 0) / 1000 };
}
export type Rodape3D = {
  /** Módulos em cima deste quadro (o primeiro leva a ferragem) e números deles. */
  mods: string[]; ns: number[];
  /** Comprimento, profundidade e altura do quadro. */
  c: number; p: number; a: number; ripas: Ripa[]; divs: number;
  /** Metros de madeira e metros de fita (só do que aparece). */
  metros: number; fita: number; txt: string;
  /** Lugar: canto de trás, à esquerda. */
  o: Ponto; dir: Ponto; dentro: Ponto;
};
/** Leva rodapé de madeira: balcão ou caixa fechada perto do chão (torre). */
export const levaRodape = (m: Modulo3D) => !m.semQuadro && m.rodape >= 30 && m.rodape <= 400 && (ehBalcao(m) || m.tipo === 'aereo');
export function rodapes(d: Projeto3D): Rodape3D[] {
  const cfg = d.regras?.rod ?? ROD0, out: Rodape3D[] = [];
  type No = { m: Modulo3D; q: NonNullable<ReturnType<typeof quadroDe>>; u: number; v: number };
  // Canto em L: dois quadros, o da parede dele inteiro e o outro encostado na frente deste.
  for (const m of d.mods) {
    const q = m.canto === 'L' && m.tipo !== 'gavetas' && levaRodape(m) && quadroDe(m, d.sala);
    if (!q) continue;
    const { l2, p2 } = ladoL(m), p = r1(m.p - cfg.recuo), g = r1(p2 - cfg.recuo), em = (u: number, v: number) => ({ x: q.o.x + q.dir.x * u + q.dentro.x * v, y: q.o.y + q.dir.y * u + q.dentro.y * v });
    const livre = (u: number, v: number) => !d.mods.some((o) => { const b = o.id !== m.id && o.rodape < 400 && pegada(o, d.sala); return !!b && dentroDe(em(u, v), b); });
    const novo = (c: number, prof: number, fita: number, o: Ponto, dir: Ponto, dentro: Ponto) => {
      if (c < 100 || prof < 100) return;
      const { ripas, divs, metros } = quadroRodape(c, prof, cfg), a = m.rodape;
      out.push({ mods: [m.id], ns: [m.n], c, p: prof, a, ripas, divs, metros: Math.round(metros * 1000) / 1000, fita: r1(fita) / 1000, txt: `Quadro de madeira maciça ${cfg.esp} mm, ${c} x ${prof} x ${a} mm: ${ripas.map((x) => `${x.q}x ${x.c}`).join(', ')}`, o, dir, dentro });
    };
    const c2 = r1(l2 - p);
    novo(r1(m.l), p, m.l - g + (livre(m.l + 15, p / 2) ? p : 0), q.o, q.dir, q.dentro);
    novo(c2, g, c2 + (livre(g / 2, l2 + 15) ? g : 0), em(0, l2), { x: -q.dentro.x, y: -q.dentro.y }, q.dir);
  }
  const nos = d.mods.filter((m) => m.tipo === 'rodape' || (levaRodape(m) && (m.canto !== 'L' || m.tipo === 'gavetas'))).flatMap((m): No[] => {
    const q = quadroDe(m, d.sala);
    return q ? [{ m, q, u: q.o.x * q.dir.x + q.o.y * q.dir.y, v: q.o.x * q.dentro.x + q.o.y * q.dentro.y }] : [];
  }).sort((a, b) => a.u - b.u);
  const usados = new Set<No>();
  for (const n of nos) {
    if (usados.has(n)) continue;
    const fila = [n];
    usados.add(n);
    if (cfg.junto && n.m.tipo !== 'rodape') for (;;) {
      // O próximo encostado: mesma linha atrás, mesma altura e mesma profundidade.
      const u = fila.at(-1)!, tot = u.u + u.m.l - n.u;
      const x = nos.find((o) => !usados.has(o) && o.m.tipo !== 'rodape' && o.q.dir.x * n.q.dir.x + o.q.dir.y * n.q.dir.y > 0.9999 && Math.abs(o.v - n.v) < 1 && Math.abs(o.u - u.u - u.m.l) < 1.5 && o.m.rodape === n.m.rodape && Math.abs(o.m.p - n.m.p) < 1 && tot + o.m.l <= Math.max(cfg.max, 0));
      if (!x) break;
      fila.push(x); usados.add(x);
    }
    const ult = fila.at(-1)!, avulso = n.m.tipo === 'rodape', c = r1(ult.u + ult.m.l - n.u), p = r1(avulso ? n.m.p : n.m.p - cfg.recuo), a = avulso ? n.m.a : n.m.rodape;
    if (c < 100 || p < 100) continue;
    const { ripas, divs, metros } = quadroRodape(c, p, cfg);
    // Fita só no que se vê: a frente, as pontas livres e, na ilha, a parte de trás.
    const w = paredes(d.sala).find((x) => x.i === n.m.parede), ids = fila.map((x) => x.m.id);
    const tapado = (q: Ponto) => d.mods.some((o) => { const b = !ids.includes(o.id) && o.rodape < 400 && pegada(o, d.sala); return !!b && dentroDe(q, b); });
    const at = (u: number, v: number) => ({ x: n.q.o.x + n.q.dir.x * u + n.q.dentro.x * v, y: n.q.o.y + n.q.dir.y * u + n.q.dentro.y * v });
    const pontas = [tapado(at(-15, p / 2)) || (w && n.m.s < 5), tapado(at(c + 15, p / 2)) || (w && ult.m.s + ult.m.l > w.comp - 5)].filter((x) => !x).length;
    const fita = r1((c + pontas * p + (n.m.parede === SOLTO && !tapado(at(c / 2, -15)) ? c : 0))) / 1000;
    const txt = `Quadro de madeira maciça ${cfg.esp} mm, ${c} x ${p} x ${a} mm: ${ripas.map((x) => `${x.q}x ${x.c}`).join(', ')}`;
    out.push({ mods: ids, ns: fila.map((x) => x.m.n), c, p, a, ripas, divs, metros: Math.round(metros * 1000) / 1000, fita, txt, o: n.q.o, dir: n.q.dir, dentro: n.q.dentro });
  }
  return out;
}

/** Tudo do projeto: cada módulo com as peças e os avisos (medidas, material, lugar). */
export function resolver(d: Projeto3D, mats: Mat3D[]) {
  const ws = paredes(d.sala);
  const peg = d.mods.map((m) => pegada(m, d.sala)), rods = rodapes(d);
  const rs = d.mods.map((m) => modulo(m, d, mats));
  // Tamponamento e peça a mais podem passar da medida do módulo: o lugar que cada um ocupa de verdade, em planta e em altura.
  const vale = d.mods.map((m, i) => {
    const q = m.canto === 'L' ? null : quadroDe(m, d.sala), ps = m.extras?.length || m.aj ? rs[i].pecas.map((p) => p.box) : [];
    if (!q || !ps.length) return null;
    const de = (k: number) => Math.min(...ps.map((b) => b[k])), ate = (k: number) => Math.max(...ps.map((b) => b[k] + b[k + 3]));
    const at = (u: number, v: number) => ({ x: q.o.x + q.dir.x * u + q.dentro.x * v, y: q.o.y + q.dir.y * u + q.dentro.y * v });
    const [x0, x1, z0, z1] = [de(0), ate(0), de(2), ate(2)];
    if (x0 > -1 && x1 < m.l + 1 && de(1) > -1 && ate(1) < m.a + 1) return null;
    return { p: [at(x0, z0), at(x1, z0), at(x1, z1), at(x0, z1)], alt: { rodape: m.rodape + de(1), a: ate(1) - de(1) } };
  });
  return d.mods.map((m, i) => {
    const r = rs[i];
    const w = ws.find((x) => x.i === m.parede);
    // O quadro do rodapé entra no primeiro módulo que fica em cima dele.
    for (const q of rods) if (q.mods[0] === m.id) r.ferr.push({ k: 'rodape', q: q.metros, txt: q.txt }, { k: 'fitaRodape', q: q.fita });
    if (m.parede === SOLTO) { if (d.sala.fechado && peg[i]!.some((p) => !dentroDe(p, d.sala.pts))) r.avisos.push({ nivel: 'aviso', txt: 'Está passando da parede.' }); }
    else if (!w) r.avisos.push({ nivel: 'aviso', txt: 'Está sem parede: arraste para uma parede.' });
    else if (m.s - (m.canto === 'L' ? 0 : sobras(m).e) < -1 || m.s + m.l + sobras(m).d > w.comp + 1) r.avisos.push({ nivel: 'aviso', txt: 'Passa do fim da parede.' });
    else if (m.canto === 'L') {
      const a = antesDoCanto(d.sala, w.i);
      if (!a || Math.abs(m.s) > 1) r.avisos.push({ nivel: 'aviso', txt: 'O canto em L tem que ficar no encontro de duas paredes em 90 graus. Arraste para um canto.' });
      else if (a.comp < ladoL(m).l2 - 1) r.avisos.push({ nivel: 'aviso', txt: 'Passa do fim da outra parede.' });
    }
    // Móvel na frente de porta ou janela, mesmo o da parede ao lado que passa pelo canto.
    if (peg[i]) for (const v of d.vaos ?? []) {
      const k = ws.find((x) => x.i === v.parede);
      if (!k || !naFrente(v, m)) continue;
      const u = peg[i]!.map((q) => (q.x - k.a.x) * k.dir.x + (q.y - k.a.y) * k.dir.y), f = peg[i]!.map((q) => (q.x - k.a.x) * k.dentro.x + (q.y - k.a.y) * k.dentro.y);
      if (Math.min(...f) < 100 && Math.max(...f) > 1 && Math.min(...u) < v.s + v.l - 1 && Math.max(...u) > v.s + 1) r.avisos.push({ nivel: 'aviso', txt: `Está na frente da ${v.tipo === 'porta' ? 'porta' : 'janela'} da parede ${v.parede + 1}.` });
    }
    if (m.rodape + m.a > d.sala.alt) r.avisos.push({ nivel: 'erro', txt: 'Mais alto que a parede.' });
    const bate = d.mods.filter((_, j) => j !== i && !!peg[i] && peg[j] && mesmaAltura(m, d.mods[j]) && cruza(peg[i]!, peg[j]!));
    if (bate.length) r.avisos.push({ nivel: 'erro', txt: `Está em cima do ${bate.map((x) => `M${x.n}`).join(', ')}.` });
    const sobra = d.mods.filter((o, j) => j !== i && !bate.includes(o) && (vale[i] || vale[j]) && peg[i] && peg[j] && j > i
      && mesmaAltura(vale[i]?.alt ?? m, vale[j]?.alt ?? o) && cruza(vale[i]?.p ?? peg[i]!, vale[j]?.p ?? peg[j]!));
    if (sobra.length) r.avisos.push({ nivel: 'aviso', txt: `Uma peça que passa da medida do módulo entra no lugar do ${sobra.map((x) => `M${x.n}`).join(', ')}. Afaste os dois.` });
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
      const juntas = new Map<string, { k: FerrKey; prod?: string; q: number; txt: string }>();
      ferr.forEach((f) => { const prod = f.pux ? f.prod : f.prod ?? d.ferr[f.k], c = `${f.k}|${prod ?? ''}`, x = juntas.get(c) ?? { k: f.k, prod, q: 0, txt: '' }; juntas.set(c, { ...x, q: x.q + f.q, txt: f.txt ?? x.txt }); });
      return {
        id: String(m.n), mid: `M${m.n}`, ref: `M${m.n}`, uref: '', type: 'cabinet', qt: 1, name: m.nome, note: '', pre_assembly: false, weight: 0,
        width: m.l, height: m.a, thickness: m.p, thumbnail: '',
        parts: pecas.map((p) => {
          const mt = matDa(p, mm, mats)!, ft = fitaDa(p, mats) ?? mt;
          const lado = (k: keyof Lados, comp: number) => ({
            [`edge_${k}`]: p.fita[k] ? ft.nome : null, [`edge_${k}_uref`]: null, [`edge_${k}_abs`]: '0.45', [`edge_${k}_perimeter`]: p.fita[k] ? Math.round(comp * 10) / 10000 : 0,
          });
          return {
            id: `${m.n}${p.ref}`, ref: p.ref, uref: '', type: 'cabinet', entity: 'projeto_3d', count: 1, name: p.nome, note: p.obs ?? '',
            width: p.l, height: p.c, thickness: p.e, weight: 0,
            material_id: '', material_uref: null, material_name: mt.nome, material_manufacturer: mt.fabricante ?? '', material_collection: mt.linha ?? '',
            material_m2: Math.round((p.c * p.l) / 100) / 10000, material_vein: !!mt.veio, material_width: String(mt.larg ?? ''), material_height: String(mt.comp ?? ''), material_thumbnail: '',
            edge_thickness: p.e <= 15 ? 19 : p.e <= 18 ? 22 : 29,
            ...lado('left', p.c), ...lado('right', p.c), ...lado('top', p.l), ...lado('bottom', p.l),
            holes: { A: furos(p.A), B: furos(p.B), C: furos(p.C), D: furos(p.D), E: null, F: null, invert: false },
          };
        }),
        inputs: [...juntas.values()].flatMap(({ k, prod, q, txt: obs }) => {
          const pr = prods.find((x) => x.id === prod);
          return pr ? [{ id: pr.id, name: pr.name, dimensions: obs, uref: pr.code, unit: pr.unit, qt: Math.round(q * 1000) / 1000, category_name: k }] : [];
        }),
      };
    }),
  };
}

const num = (v: unknown, min: number, max: number, d: number) => { const x = Number(v); return v !== null && v !== '' && Number.isFinite(x) ? Math.max(min, Math.min(max, Math.round(x * 10) / 10)) : d; };
const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
export const SALA0: Sala = { alt: 2700, esp: 150, pts: [{ x: 0, y: 0 }, { x: 3000, y: 0 }], fechado: false };
export const VAZIO: Projeto3D = { sala: SALA0, mats: { caixa: '', frente: '' }, ferr: {}, mods: [] };

/** Padrões com limites: nada fora do que a máquina e o móvel aguentam. */
export function limparRegras(v: any): Regras3D {
  const Z = REGRAS0, d = v?.dob ?? {}, f = v?.fix ?? {}, q = v?.rod ?? {}, fx = Array.isArray(d.faixas) ? d.faixas : Z.dob.faixas;
  const f1 = num(fx[0], 300, 2600, 800), f2 = num(fx[1], f1, 2700, Math.max(f1, 1500)), f3 = num(fx[2], f2, 2750, Math.max(f2, 2000));
  const ids = new Set<string>();
  const corrs = (Array.isArray(v?.corrs) ? v.corrs : []).slice(0, 20).flatMap((c: any): Corr3D[] => {
    const id = txt(c?.id, 20).replace(/[^A-Za-z0-9]/g, '');
    const comps = (Array.isArray(c?.comps) ? c.comps : []).slice(0, 20).flatMap((x: any) => { const l = num(x?.c, 200, 800, 0); return l ? [{ c: l, tras: num(x?.tras, 60, l - 10, l - 61), ...(txt(x?.prod, 60) ? { prod: txt(x.prod, 60) } : {}) }] : []; });
    if (!id || ids.has(id) || !comps.length) return [];
    ids.add(id);
    return [{ id, nome: txt(c?.nome, 40).trim() || 'Corrediça', folga: num(c?.folga, 0, 80, 27.4), base: num(c?.base, 5, 80, 27), menor: num(c?.menor, 40, 300, 69), frente: num(c?.frente, 10, 150, 37), furo: c?.furo == null || c.furo === '' ? null : num(c.furo, 5, 200, 18), pinos: !!c?.pinos, comps }];
  });
  return {
    folga: num(v?.folga, 1, 10, Z.folga),
    dob: { d: num(d.d, 20, 40, 35), z: num(d.z, 8, 14.5, 13.5), borda: num(d.borda, 18, 40, 22.5), parafuso: num(d.parafuso, 18, 50, 28), abre: num(d.abre, 10, 40, 25), ponta: num(d.ponta, 50, 300, 100), calcoFrente: num(d.calcoFrente, 20, 80, 37), calcoAbre: num(d.calcoAbre, 8, 40, 16), faixas: [f1, f2, f3] },
    fix: { ponta: num(f.ponta, 15, 60, 40), curta: num(f.curta, 10, 25, 20), meio: num(f.meio, 150, 3000, 400), broca: num(f.broca, 2, 10, 3) },
    moldura: num(v?.moldura, 20, 120, Z.moldura), fundo: num(v?.fundo, 8, 60, Z.fundo),
    corrs: corrs.length ? corrs : Z.corrs,
    rod: { recuo: num(q.recuo, 0, 300, ROD0.recuo), junto: q.junto !== false, max: num(q.max, 500, 6000, ROD0.max), esp: num(q.esp, 10, 40, ROD0.esp), apoio: num(q.apoio, 200, 2000, ROD0.apoio) },
  };
}

const limpaPux = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(v) ? v : '');
function limparGavs(v: any): { gavs?: Gaveta3D[] } {
  if (!Array.isArray(v)) return {};
  const l = v.slice(0, 6).map((x): Gaveta3D => ({ ...(x?.a != null ? { a: num(x.a, 60, 2000, 200) } : {}), ...(x?.menor != null ? { menor: num(x.menor, 40, 600, 69) } : {}), ...(x?.comp != null ? { comp: num(x.comp, 100, 1000, 450) } : {}) }));
  while (l.length && !Object.keys(l[l.length - 1]).length) l.pop();
  return l.length ? { gavs: l } : {};
}
const TIPOS3: Tipo3D[] = ['portas', 'gavetas', 'aereo', 'pecas', 'rodape'];
const LADOS_M: LadoM[] = ['f', 't', 'e', 'd', 'c', 'b'];
/** Módulo com só os campos conhecidos (sem o lugar): vale para o projeto e para os modelos da biblioteca. */
export function limparModulo(m: any): Modulo3D {
  const tipo: Tipo3D = TIPOS3.includes(m?.tipo) ? m.tipo : 'portas', b = novoModulo(tipo, 1);
  const opc = <K extends keyof Modulo3D>(k: K, min: number, max: number) => (m?.[k] != null && m[k] !== '' && Number.isFinite(Number(m[k])) ? { [k]: num(m[k], min, max, 0) } : {});
  const aj: Record<string, Ajuste> = {};
  for (const [k, a] of Object.entries((m?.aj && typeof m.aj === 'object' ? m.aj : {}) as Record<string, any>).slice(0, 200)) {
    if (!/^[A-Za-z0-9.]{1,40}$/.test(k) || !a || typeof a !== 'object' || k === '__proto__') continue;
    const fita = LADOS_M.filter((q) => typeof a.fita?.[q] === 'boolean').map((q) => [q, a.fita[q]]);
    const mais = LADOS_M.map((q) => [q, num(a.mais?.[q], -3000, 3000, 0)]).filter(([, x]) => x), anda = [0, 1, 2].map((i) => num(a.anda?.[i], -6000, 6000, 0));
    const x: Ajuste = {
      ...(a.sem === true ? { sem: true } : {}), ...(txt(a.nome, 60).trim() ? { nome: txt(a.nome, 60).trim() } : {}), ...(txt(a.mat, 60) ? { mat: txt(a.mat, 60) } : {}), ...(txt(a.fitaMat, 60) ? { fitaMat: txt(a.fitaMat, 60) } : {}),
      ...(fita.length ? { fita: Object.fromEntries(fita) } : {}), ...(mais.length ? { mais: Object.fromEntries(mais) } : {}), ...(anda.some(Boolean) ? { anda: anda as [number, number, number] } : {}), ...(limpaPux(a.pux) ? { pux: limpaPux(a.pux) } : {}), ...(typeof a.preso === 'boolean' ? { preso: a.preso } : {}),
    };
    if (Object.keys(x).length) aj[k] = x;
  }
  const vistos = new Set<string>();
  const extras = (Array.isArray(m?.extras) ? m.extras : []).slice(0, 100).flatMap((x: any): Extra[] => {
    const id = txt(x?.id, 20).replace(/[^A-Za-z0-9]/g, '');
    if (!id || vistos.has(id)) return [];
    vistos.add(id);
    const c = (k: string) => txt(x[k], 60).replace(/[^0-9LAPERlaper+\-*/().,\s]/g, '');
    return [{
      id, nome: txt(x.nome, 60).trim() || 'Peca', ori: ['lado', 'deitada', 'frente'].includes(x.ori) ? x.ori : 'deitada', mat: txt(x.mat, 60) || 'caixa',
      w: c('w'), h: c('h'), d: c('d'), x: c('x'), y: c('y'), z: c('z'), fita: LADOS_M.filter((q) => Array.isArray(x.fita) && x.fita.includes(q)), preso: x.preso !== false, ...(x.veio ? { veio: true } : {}), ...(txt(x.fitaMat, 60) ? { fitaMat: txt(x.fitaMat, 60) } : {}), ...(ehTamp({ id }) && x.esp != null ? { esp: num(x.esp, 3, 40, 15) } : {}),
    }];
  });
  return {
    id: b.id, n: 1, nome: txt(m?.nome, 60).trim() || b.nome, tipo, l: num(m?.l, 0, 6000, b.l), a: num(m?.a, 0, 6000, b.a), p: num(m?.p, 0, 6000, b.p),
    portas: tipo === 'portas' || tipo === 'aereo' ? Math.round(num(m?.portas, 0, 8, 2)) : tipo === 'gavetas' ? 2 : 0, lado: m?.lado === 'd' ? 'd' : 'e',
    gavetas: tipo === 'gavetas' ? Math.round(num(m?.gavetas, 0, 20, 4)) : 0, prateleiras: Math.round(num(m?.prateleiras, 0, 10, 0)),
    travFrente: m?.travFrente === 'deitada' ? 'deitada' : 'pe', travTras: m?.travTras !== false && ehBalcao(b), travLarg: num(m?.travLarg, 0, 500, 70),
    fundo: ['sobreposto', 'encaixado'].includes(m?.fundo) ? m.fundo : 'sem', folgaTopo: num(m?.folgaTopo, 0, 200, 3), rodape: num(m?.rodape, 0, 4000, b.rodape), parede: 0, s: 0,
    ...(tipo === 'gavetas' ? limparGavs(m?.gavs) : {}),
    ...opc('folgaGaveta', 54, 400), ...opc('folgaBaixo', -60, 60), ...opc('vaoTopo', 0, 2000), ...opc('divs', 0, 8), ...opc('recuoPrat', 0, 600), ...opc('dobPonta', 50, 300),
    ...((tipo === 'portas' || tipo === 'aereo') && m?.canto === 'L' ? { canto: 'L' as const, ...opc('l2', 0, 3000), ...opc('p2', 0, 900) } : {}),
    ...((tipo === 'portas' || tipo === 'aereo') && m?.canto === 'reto' ? { canto: 'reto' as const, cego: num(m?.cego, 0, 2000, 600), cegoLado: m?.cegoLado === 'd' ? 'd' as const : 'e' as const } : {}),
    ...(m?.semQuadro ? { semQuadro: true } : {}), ...(m?.pratFixa ? { pratFixa: true } : {}), ...(/^[A-Za-z0-9]{1,20}$/.test(m?.corr ?? '') && m.corr !== 'tele' ? { corr: m.corr as string } : {}), ...(m?.provencal ? { provencal: true } : {}),
    ...(limpaPux(m?.pux) ? { pux: limpaPux(m.pux) } : {}),
    ...(Object.keys(aj).length ? { aj } : {}), ...(extras.length ? { extras } : {}),
    ...(txt(m?.matCaixa, 60) ? { matCaixa: txt(m.matCaixa, 60) } : {}), ...(txt(m?.matFrente, 60) ? { matFrente: txt(m.matFrente, 60) } : {}),
  };
}

// ---------- Padrões da empresa ----------

/** Para cada tipo de móvel, como o módulo novo nasce. */
export type Cat3D = 'balcao' | 'aereo' | 'torre' | 'nicho';
const CAMPOS_PADRAO = ['a', 'p', 'rodape', 'fundo', 'folgaTopo', 'folgaBaixo', 'dobPonta', 'pratFixa', 'recuoPrat', 'provencal', 'semQuadro', 'travFrente', 'travTras', 'travLarg', 'corr'] as const;
export type PadraoMod = Partial<Pick<Modulo3D, (typeof CAMPOS_PADRAO)[number]>>;
export type Padroes3D = {
  regras: Regras3D; mods: Record<Cat3D, PadraoMod>;
  /** Chapas e ferragens que o projeto novo já traz. */
  mats: Chapas3D; ferr: Projeto3D['ferr']; /** Puxador e lugar dele no projeto novo. */ pux?: string; puxPos?: LugarPux;
  /** Módulos prontos do sistema que não aparecem na biblioteca. */
  ocultos: string[];
};
export const PADROES0: Padroes3D = {
  regras: REGRAS0, mats: { caixa: '', frente: '' }, ferr: {}, ocultos: [],
  mods: {
    balcao: { a: 720, p: 560, rodape: 100, fundo: 'sem', folgaTopo: 3, travFrente: 'pe', travTras: true, travLarg: 70 },
    aereo: { a: 600, p: 350, rodape: 1500, fundo: 'encaixado', folgaTopo: 3 },
    torre: { a: 2100, p: 560, rodape: 100, fundo: 'encaixado', folgaTopo: 3 },
    nicho: { a: 350, p: 300, rodape: 1500, fundo: 'encaixado', folgaTopo: 3 },
  },
};
export const catDe = (m: Modulo3D): Cat3D | null => (ehBalcao(m) ? 'balcao' : m.tipo !== 'aereo' ? null : m.rodape <= 400 ? 'torre' : m.portas ? 'aereo' : 'nicho');
/** Módulo do sistema com o padrão da empresa. A travessa só deita se, em pé, não sobrar altura para a gaveta de cima. */
export function vestir(m: Modulo3D, cat: Cat3D | null, p: Padroes3D): Modulo3D {
  if (!cat) return m;
  const v = p.mods[cat], x: Modulo3D = { ...m, ...v };
  if (m.tipo !== 'gavetas') delete x.corr;
  else {
    const R = p.regras;
    if (!corrDe(x, R)) delete x.corr;
    x.p = Math.max(x.p, fundoMin(x, R));
    if (x.travFrente === 'pe' && pecasDe(x, 15, 15, 6, {}, R).avisos.some((a) => a.txt.includes('travessa em pé'))) x.travFrente = 'deitada';
  }
  return x;
}
export function limparPadroes(v: any): Padroes3D {
  const mods = Object.fromEntries((Object.keys(PADROES0.mods) as Cat3D[]).map((c) => {
    const base = { tipo: c === 'balcao' ? 'portas' : 'aereo', ...PADROES0.mods[c] }, m = limparModulo({ ...base, ...(v?.mods?.[c] ?? {}), tipo: base.tipo });
    return [c, Object.fromEntries(CAMPOS_PADRAO.filter((k) => m[k] !== undefined && (c === 'balcao' || !k.startsWith('trav'))).map((k) => [k, m[k]]))];
  })) as Padroes3D['mods'];
  const ferr: Projeto3D['ferr'] = {}, regras = limparRegras(v?.regras);
  if (!corrDe(mods.balcao, regras)) delete mods.balcao.corr;
  for (const k of FERR_KEYS3) if (txt(v?.ferr?.[k], 60)) ferr[k] = txt(v.ferr[k], 60);
  return {
    regras, mods, ferr, ocultos: (Array.isArray(v?.ocultos) ? v.ocultos : []).filter((k: unknown) => typeof k === 'string' && /^[a-z0-9]{1,10}$/.test(k)).slice(0, 100),
    mats: limparChapas(v?.mats), ...(limpaPux(v?.pux) ? { pux: limpaPux(v.pux) } : {}), ...(v?.puxPos ? { puxPos: limparLugarPux(v.puxPos) } : {}),
  };
}

function limparChapas(v: any): Chapas3D {
  const opc = Object.fromEntries((['fundo', 'fitaCaixa', 'fitaDentro'] as const).filter((k) => txt(v?.[k], 60)).map((k) => [k, txt(v[k], 60)]));
  return { caixa: txt(v?.caixa, 60), frente: txt(v?.frente, 60), ...opc };
}
/** Limpa o que veio da tela antes de guardar (só campos conhecidos, medidas com limite). */
export function limpar(v: any): Projeto3D {
  const s = v?.sala ?? {};
  const pts = (Array.isArray(s.pts) ? s.pts : []).slice(0, 60).map((p: any) => ({ x: num(p?.x, -1e5, 1e5, 0), y: num(p?.y, -1e5, 1e5, 0) }));
  const usados = new Set<number>(), ids = new Set<string>();
  const mods = (Array.isArray(v?.mods) ? v.mods : []).slice(0, 200).map((q: any, i: number): Modulo3D => {
    const m = limparModulo(q);
    m.n = Math.round(num(q?.n, 1, 9999, i + 1));
    while (usados.has(m.n)) m.n++;
    usados.add(m.n);
    const id = txt(q?.id, 20);
    if (id && !ids.has(id)) m.id = id;
    ids.add(m.id);
    m.parede = Math.round(num(q?.parede, SOLTO, 99, 0));
    m.s = num(q?.s, -1e5, 1e5, 0);
    if (m.parede === SOLTO) { m.x = num(q?.x, -1e5, 1e5, 0); m.y = num(q?.y, -1e5, 1e5, 0); m.r = ((num(q?.r, -3600, 3600, 0) % 360) + 360) % 360; }
    return m;
  });
  const ferr: Projeto3D['ferr'] = {};
  for (const k of FERR_KEYS3) if (txt(v?.ferr?.[k], 60)) ferr[k] = txt(v.ferr[k], 60);
  const vaos = limparVaos(v?.vaos), blocos = limparBlocos(v?.blocos), tintas = Object.fromEntries(Object.entries(v?.tintas ?? {}).filter(([k, c]) => /^\d{1,2}$/.test(k) && txt(c, 40)).map(([k, c]) => [k, txt(c, 40)]));
  const puxs = [...new Map((Array.isArray(v?.puxs) ? v.puxs : []).slice(0, 200).map(limparPuxador).filter((x: Puxador3D) => x.id && x.nome).map((x: Puxador3D) => [x.id, x] as const)).values()] as Puxador3D[];
  return guardarPuxadores({
    ...(limpaPux(v?.pux) ? { pux: limpaPux(v.pux) } : {}), ...(v?.puxPos ? { puxPos: limparLugarPux(v.puxPos) } : {}), ...(puxs.length ? { puxs } : {}),
    sala: { alt: num(s.alt, 1000, 6000, 2700), esp: num(s.esp, 20, 600, 150), pts: pts.length > 1 ? pts : SALA0.pts, fechado: !!s.fechado && pts.length > 2 },
    mats: limparChapas(v?.mats),
    ferr, mods, ...(v?.regras ? { regras: limparRegras(v.regras) } : {}),
    ...(blocos.length ? { blocos } : {}), ...(vaos.length ? { vaos } : {}), ...(txt(v?.piso, 40) ? { piso: txt(v.piso, 40) } : {}), ...(Object.keys(tintas).length ? { tintas } : {}),
  }, []);
}
