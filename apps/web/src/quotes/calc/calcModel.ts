/**
 * Calculadora de orçamento por módulos (sem projeto no Dinabox).
 * O vendedor monta o ambiente com módulos prontos e medidas; aqui viram peças, chapas, fita e ferragens,
 * e o preço sai dos custos cadastrados (Materiais e Estoque) + mão de obra + fator de venda.
 * Tudo em milímetros. As regras de construção são simples e ficam todas neste arquivo.
 */

export type MatPrice = {
  id: string; name: string; manufacturer: string | null; thicknessMm: number; costPerSheet: number | null; sheetLengthMm: number; sheetWidthMm: number;
  /** 'dinabox' = custo tirado dos projetos do Dinabox já buscados (costM2 = custo por m²). */
  source?: 'dinabox'; costM2?: number;
  /** Preço para orçamento cadastrado no próprio material (tela Materiais). Vale antes da tabela e do custo por chapa. */
  pricing?: MatPricing | null;
};
/** Preço do material (tela Materiais): chapa por m² ou por chapa + margem; fita do material por metro ou rolo + margem. */
export type MatPricing = {
  modo: 'm2' | 'chapa'; valor: number | null; margem: number | null; perda: number | null;
  /** fitas = valor por largura (19, 22, 29, 35, 45, 64 mm); fita = valor único antigo (vale para qualquer largura). */
  fitas?: Record<string, number>; fita?: number | null; fitaUn: 'm' | 'rolo'; rolo: number | null; margemFita: number | null;
  acr045?: number | null; acr10?: number | null;
};
const mpOf = (m?: MatPrice) => (m && !m.source && m.pricing ? m.pricing : null);
/** Valor da chapa pelo preço do material (null = não preenchido). */
export const chapaPorPreco = (m?: MatPrice) => {
  const p = mpOf(m);
  if (!m || !p?.valor) return null;
  return p.modo === 'chapa' ? p.valor : (p.valor * m.sheetLengthMm * m.sheetWidthMm) / 1e6;
};
/** Fita do material por metro na largura pedida, com o acréscimo da espessura da fita (null = não preenchida). */
export const fitaPorPreco = (m: MatPrice | undefined, larg: number, esp: FitaEsp = '') => {
  const p = mpOf(m);
  const v = p?.fitas?.[String(larg)] || p?.fita;
  if (!p || !v) return null;
  const acr = 1 + Math.max(0, (esp === '0.45' ? p.acr045 : esp === '1.0' ? p.acr10 : 0) ?? 0) / 100;
  return (p.fitaUn === 'rolo' ? v / Math.max(1, p.rolo || 1) : v) * acr;
};
export type FitaEsp = '' | '0.45' | '1.0';
const pct = (v: number | null | undefined) => (v == null ? null : 1 + Math.max(0, v) / 100);
/** margem = % de lucro do produto (Estoque › Preços para orçamento); vazio = fator de venda. */
export type ProdPrice = { id: string; code: string; name: string; unit: string; category: string | null; cost: number; margem?: number | null };
export type Precos = { materials: MatPrice[]; products: ProdPrice[]; dinabox: { projects: number; lastCode: string; lastAt: string } | null };

export type ModTipo = 'balcao' | 'aereo' | 'torre' | 'roupeiro' | 'gaveteiro' | 'nicho' | 'painel' | 'prateleira' | 'tampo';
export type PortaTipo = 'nenhuma' | 'giro' | 'correr' | 'basculante';

export type Mod = {
  id: string; tipo: ModTipo; nome: string; qtd: number;
  l: number; a: number; p: number;
  portas: number; porta: PortaTipo; gavetas: number; prateleiras: number; divisoes: number; fundo: boolean;
  /** Lugar na sala (Montar em 3D), em mm: canto de trás à esquerda do módulo e para onde a frente olha (0 = parede do fundo). */
  pos?: Pos;
  /** Tamponamento (chapa do acabamento por fora): esquerda, direita, em cima, embaixo; esp = espessura (mm). */
  tamp?: Tamp;
  /** Puxador: tipo (normal, cava usinada ou sem puxador/toque), posição na porta e se fica em pé ou deitado. */
  pux?: Pux;
};
export type Pux = { tipo?: 'normal' | 'cava' | 'sem'; pos?: 'auto' | 'cima' | 'meio' | 'baixo'; ori?: 'auto' | 'v' | 'h' };
export const PUX_TIPO: [NonNullable<Pux['tipo']>, string][] = [['normal', 'Puxador'], ['cava', 'Cava (usinada)'], ['sem', 'Sem puxador (toque)']];
export const PUX_POS: [NonNullable<Pux['pos']>, string][] = [['auto', 'Automático'], ['cima', 'Em cima'], ['meio', 'No meio'], ['baixo', 'Embaixo']];
export const PUX_ORI: [NonNullable<Pux['ori']>, string][] = [['auto', 'Automático'], ['v', 'Em pé'], ['h', 'Deitado']];
export type Tamp = { e?: boolean; d?: boolean; c?: boolean; b?: boolean; esp?: number };
export const TAMP_ESP = [15, 18, 25];
/** Espessura do tamponamento e quanto ele soma na largura (laterais). */
export const tampEsp = (m: Mod) => m.tamp?.esp || 18;
export const tampW = (m: Mod) => (CAIXA.includes(m.tipo) && m.tamp ? ((m.tamp.e ? 1 : 0) + (m.tamp.d ? 1 : 0)) * tampEsp(m) : 0);
/** Tamponamento por baixo não vale para módulo de chão (tem pé/rodapé). */
export const tampBaixoOk = (m: Mod) => !COM_PE.includes(m.tipo);
export type Pos = { x: number; z: number; rot: 0 | 90 | 180 | 270 };

/** Preço de um item de ferragem ou serviço: valor digitado ou ligado a um produto do estoque (usa o custo dele). */
export type Preco = { v: number; prod?: string };
export const PRECO_KEYS = ['fita', 'fundo', 'dobradica', 'corredica', 'puxador', 'pe', 'suporte', 'pistao', 'kitCorrer', 'cabideiro', 'maoObra'] as const;
export type PrecoKey = (typeof PRECO_KEYS)[number];
export const PRECO_LABEL: Record<PrecoKey, [string, string]> = {
  fita: ['Fita de borda', 'por metro'],
  fundo: ['Fundo (HDF/MDF fino)', 'por m²'],
  dobradica: ['Dobradiça', 'por unidade'],
  corredica: ['Corrediça', 'por par'],
  puxador: ['Puxador', 'por unidade'],
  pe: ['Pé / sapata', 'por unidade'],
  suporte: ['Suporte de prateleira', 'por unidade'],
  pistao: ['Pistão / articulador (basculante)', 'por unidade'],
  kitCorrer: ['Kit porta de correr', 'por módulo'],
  cabideiro: ['Tubo cabideiro', 'por metro'],
  maoObra: ['Mão de obra', 'por chapa usada'],
};

/** Faixas de espessura do MDF e larguras de fita da tabela de preços (como na tela de precificação do Dinabox). */
export const FAIXAS_MDF: { k: string; nome: string; de: number; ate: number }[] = [
  { k: 'ge25', nome: 'MDF maior ou igual a 25 mm', de: 25, ate: 999 },
  { k: 'e18', nome: 'MDF entre 18 mm e 24,9 mm', de: 18, ate: 24.99 },
  { k: 'e15', nome: 'MDF entre 15 mm e 17,9 mm', de: 15, ate: 17.99 },
  { k: 'e9', nome: 'MDF entre 9 mm e 14,9 mm', de: 9, ate: 14.99 },
  { k: 'e6', nome: 'MDF entre 6 mm e 8,9 mm', de: 6, ate: 8.99 },
  { k: 'le3', nome: 'MDF até 5,9 mm', de: 0, ate: 5.99 },
];
export const FITAS = [19, 22, 29, 35, 45, 64];
/** Largura da fita para a espessura da chapa (sobra para refilar): 15 mm → 19, 18 mm → 22, 25 mm → 29... */
export const fitaPara = (esp: number) => FITAS.find((w) => w >= esp + 4) ?? FITAS[FITAS.length - 1];

export type Tabela = {
  on: boolean;
  modo: 'm2' | 'chapa'; // valor do MDF por metro quadrado ou por chapa
  mdf: Record<string, number>;
  fita: Record<string, number>;
  fitaUn: 'm' | 'rolo'; // valor da fita por metro ou por rolo
  rolo: number; // metros do rolo
  mMdf: number; // margem de lucro do MDF (%)
  mFita: number; // margem de lucro da fita (%)
  espFita: '' | '0.45' | '1.0'; // espessura da fita usada (acréscimo)
  acr045: number; acr10: number; // acréscimo (%) para fita 0,45 / 1,0 mm
};
export const TAB0: Tabela = { on: false, modo: 'm2', mdf: {}, fita: {}, fitaUn: 'm', rolo: 50, mMdf: 0, mFita: 0, espFita: '', acr045: 0, acr10: 0 };

/** Configuração guardada em Configurações do orçamento (quoteOptions.calc), uma por empresa. */
export type CalcCfg = {
  precos: Record<PrecoKey, Preco>;
  fator: number; // preço de venda = custo × fator
  perda: number; // % de perda das chapas
  perdaFita: number; // % de sobra da fita
  arred: number; // arredondar o preço de venda para múltiplos de (R$)
  matInt?: string; matExt?: string; // materiais que vêm escolhidos
  tabela?: Tabela;
};
export const CFG0: CalcCfg = {
  precos: Object.fromEntries(PRECO_KEYS.map((k) => [k, { v: 0 }])) as Record<PrecoKey, Preco>,
  fator: 2.5, perda: 15, perdaFita: 10, arred: 10,
};
export function withCfg(c: Partial<CalcCfg> | null | undefined): CalcCfg {
  const x = c ?? {};
  return { ...CFG0, ...x, precos: { ...CFG0.precos, ...(x.precos ?? {}) }, tabela: { ...TAB0, ...(x.tabela ?? {}) } };
}

/** O que fica guardado no ambiente do orçamento, para abrir de novo na calculadora. */
export type CalcAmb = {
  mods: Mod[]; matInt: string; matExt: string; fator?: number; extras: { n: string; v: number }[];
  /** Fita escolhida no orçamento: largura (0/vazio = pela espessura da chapa) e espessura da fita (acréscimo). */
  fitaLarg?: number; fitaEsp?: FitaEsp;
  /** Medidas da sala no "Montar em 3D" (mm): largura (parede do fundo), profundidade e pé-direito. */
  sala?: { l: number; p: number; a: number };
  /** Ferragem escolhida neste ambiente (produto do estoque); vazio = a padrão de "Preços e fator". */
  ferr?: Partial<Record<PrecoKey, string>>;
  /** Acessórios do estoque (lixeira, cesto, LED...) com quantidade; vendem com a margem do produto ou o fator. */
  acess?: { prod: string; q: number }[];
};
/** Ferragens que o ambiente pode trocar (as outras chaves de preço são serviço/fundo/fita). */
export const FERR_KEYS: PrecoKey[] = ['dobradica', 'corredica', 'puxador', 'pistao', 'kitCorrer', 'suporte', 'pe', 'cabideiro'];

export const TIPOS: Record<ModTipo, { nome: string; l: number; a: number; p: number; portas: number; porta: PortaTipo; gavetas: number; prateleiras: number; fundo: boolean }> = {
  balcao: { nome: 'Balcão', l: 800, a: 720, p: 550, portas: 2, porta: 'giro', gavetas: 0, prateleiras: 1, fundo: true },
  aereo: { nome: 'Aéreo', l: 800, a: 700, p: 350, portas: 2, porta: 'giro', gavetas: 0, prateleiras: 1, fundo: true },
  torre: { nome: 'Torre / paneleiro', l: 600, a: 2200, p: 580, portas: 2, porta: 'giro', gavetas: 2, prateleiras: 3, fundo: true },
  roupeiro: { nome: 'Roupeiro / guarda-roupa', l: 1000, a: 2400, p: 600, portas: 2, porta: 'giro', gavetas: 2, prateleiras: 2, fundo: true },
  gaveteiro: { nome: 'Gaveteiro', l: 500, a: 720, p: 550, portas: 0, porta: 'nenhuma', gavetas: 4, prateleiras: 0, fundo: true },
  nicho: { nome: 'Nicho', l: 600, a: 300, p: 300, portas: 0, porta: 'nenhuma', gavetas: 0, prateleiras: 0, fundo: true },
  painel: { nome: 'Painel / tamponamento', l: 1800, a: 1000, p: 18, portas: 0, porta: 'nenhuma', gavetas: 0, prateleiras: 0, fundo: false },
  prateleira: { nome: 'Prateleira avulsa', l: 800, a: 18, p: 300, portas: 0, porta: 'nenhuma', gavetas: 0, prateleiras: 0, fundo: false },
  tampo: { nome: 'Tampo / bancada', l: 1500, a: 18, p: 600, portas: 0, porta: 'nenhuma', gavetas: 0, prateleiras: 0, fundo: false },
};
/** Tipos que são caixa (laterais, base, topo, fundo). */
export const CAIXA: ModTipo[] = ['balcao', 'aereo', 'torre', 'roupeiro', 'gaveteiro', 'nicho'];
const COM_PE: ModTipo[] = ['balcao', 'torre', 'roupeiro', 'gaveteiro'];

export const uid = () => Math.random().toString(36).slice(2, 9);
export function nMod(tipo: ModTipo): Mod {
  const t = TIPOS[tipo];
  return { id: uid(), tipo, nome: t.nome, qtd: 1, l: t.l, a: t.a, p: t.p, portas: t.portas, porta: t.porta, gavetas: t.gavetas, prateleiras: t.prateleiras, divisoes: 0, fundo: t.fundo };
}

// ---------- Peças ----------

/** mat: 'int' = caixa, 'ext' = frentes/acabamento. fita = metros de borda da peça. */
export type Peca = { mod: string; nome: string; mat: 'int' | 'ext'; c: number; l: number; q: number; fita: number };
export type Ferr = { k: PrecoKey; q: number };

const GAV_ALT = 180; // altura da frente de gaveta quando o módulo também tem portas
const FOLGA = 4; // folga das frentes (mm)

/** Peças e ferragens de UM módulo (quantidade 1). esp = espessura da caixa. */
export function pecas(m: Mod, esp: number): { p: Peca[]; f: Ferr[]; fundoM2: number } {
  const p: Peca[] = [];
  const f: Ferr[] = [];
  let fundoM2 = 0;
  const L = Math.max(0, m.l), A = Math.max(0, m.a), P = Math.max(0, m.p), T = esp;
  const add = (nome: string, mat: 'int' | 'ext', c: number, l: number, q: number, fitaLados: number[]) => {
    if (q <= 0 || c <= 0 || l <= 0) return;
    p.push({ mod: m.id, nome, mat, c: Math.round(c), l: Math.round(l), q, fita: fitaLados.reduce((s, x) => s + x, 0) / 1000 });
  };
  const semPux = (m.pux?.tipo ?? 'normal') !== 'normal';
  const fer = (k: PrecoKey, q: number) => { if (q > 0 && !(k === 'puxador' && semPux)) f.push({ k, q }); };

  if (m.tipo === 'painel') { add('Painel', 'ext', A, L, 1, [L, L, A, A]); return { p, f, fundoM2 }; }
  if (m.tipo === 'prateleira') { add('Prateleira', 'ext', L, P, 1, [L]); fer('suporte', 4); return { p, f, fundoM2 }; }
  if (m.tipo === 'tampo') { add('Tampo', 'ext', L, P, 1, [L, P, P]); return { p, f, fundoM2 }; }

  // Caixa
  const vao = L - 2 * T;
  add('Lateral', 'int', A, P, 2, [A]);
  add('Base', 'int', vao, P, 1, [vao]);
  if (m.tipo === 'balcao' || m.tipo === 'gaveteiro') add('Travessa', 'int', vao, 100, 2, []);
  else add('Topo', 'int', vao, P, 1, [vao]);
  if (m.fundo) fundoM2 += (L * A) / 1e6;
  add('Prateleira', 'int', vao, P - 20, m.prateleiras, [vao]);
  fer('suporte', 4 * m.prateleiras);
  add('Divisão', 'int', A - 2 * T, P - 20, m.divisoes, [A - 2 * T]);
  if (COM_PE.includes(m.tipo)) fer('pe', L > 1000 ? 6 : 4);
  if (m.tipo === 'roupeiro') f.push({ k: 'cabideiro', q: vao / 1000 });

  // Tamponamento: chapa do acabamento por fora, cobrindo também a frente (fundo + 18 mm)
  const tp = m.tamp;
  if (tp) {
    const pf = P + 18, tw = L + tampW(m);
    const nl = (tp.e ? 1 : 0) + (tp.d ? 1 : 0);
    add('Tamponamento lateral', 'ext', A, pf, nl, [A, A, pf, pf]);
    add('Tamponamento superior', 'ext', tw, pf, tp.c ? 1 : 0, [tw, tw, pf, pf]);
    add('Tamponamento inferior', 'ext', tw, pf, tp.b && tampBaixoOk(m) ? 1 : 0, [tw, tw, pf, pf]);
  }

  // Gavetas: sozinhas ocupam a altura toda; com portas, ficam embaixo com 180 mm cada.
  const g = Math.max(0, m.gavetas);
  const temPorta = m.porta !== 'nenhuma' && m.portas > 0;
  const hf = g ? (temPorta ? GAV_ALT : A / g) : 0;
  if (g) {
    const fw = L - FOLGA, fh = hf - FOLGA;
    add('Frente de gaveta', 'ext', fw, fh, g, [fw, fw, fh, fh]);
    const hc = Math.max(80, Math.min(200, hf - 50));
    const pc = Math.max(250, P - 50);
    add('Lateral de gaveta', 'int', pc, hc, 2 * g, [pc]);
    add('Frente/traseira de gaveta', 'int', vao - 26 - 2 * T, hc, 2 * g, [vao - 26 - 2 * T]);
    fundoM2 += (g * (vao - 26) * pc) / 1e6;
    fer('corredica', g);
    fer('puxador', g);
  }

  // Portas (altura que sobra das gavetas)
  if (temPorta) {
    const n = Math.max(1, m.portas);
    const ha = A - g * hf;
    if (m.porta === 'giro') {
      const w = L / n - FOLGA, h = ha - FOLGA;
      add('Porta', 'ext', h, w, n, [w, w, h, h]);
      fer('dobradica', n * (h <= 900 ? 2 : h <= 1500 ? 3 : h <= 2000 ? 4 : 5));
      fer('puxador', n);
    } else if (m.porta === 'basculante') {
      const w = L / n - FOLGA, h = ha - FOLGA;
      add('Porta basculante', 'ext', w, h, n, [w, w, h, h]);
      fer('dobradica', 2 * n);
      fer('pistao', n);
      fer('puxador', n);
    } else {
      const w = L / n + 30, h = ha - 60;
      add('Porta de correr', 'ext', h, w, n, [w, w, h, h]);
      fer('kitCorrer', 1);
      fer('puxador', n);
    }
  }
  return { p, f, fundoM2 };
}

// ---------- Contas ----------

export const r2 = (n: number) => Math.round(n * 100) / 100;
export const R = (n: number) => 'R$ ' + n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function precoDe(k: PrecoKey, cfg: CalcCfg, prods: ProdPrice[]) {
  const x = cfg.precos[k];
  if (x?.prod) { const pr = prods.find((p) => p.id === x.prod); if (pr) return pr.cost; }
  return x?.v ?? 0;
}

/** mult: o que multiplica o custo para virar venda (margem do MDF, da fita ou o fator geral). */
export type Linha = { grupo: string; nome: string; q: number; un: string; unit: number; total: number; falta?: boolean; mult?: 'mdf' | 'fita'; mx?: number };
export type Resultado = {
  linhas: Linha[]; pecas: Peca[]; chapas: { int: number; ext: number }; m2: { int: number; ext: number };
  custo: number; venda: number; fator: number; avisos: string[]; mults: { mdf: number; fita: number; geral: number };
};

export function calcular(a: CalcAmb, cfg: CalcCfg, precos: Precos): Resultado {
  const mi = precos.materials.find((m) => m.id === (a.matInt || cfg.matInt));
  const me = precos.materials.find((m) => m.id === (a.matExt || cfg.matExt)) ?? mi;
  const avisos: string[] = [];
  if (!mi) avisos.push('Escolha o material da caixa.');
  const esp = mi?.thicknessMm || 15;
  const allP: Peca[] = [];
  const ferr = new Map<PrecoKey, number>();
  let fundo = 0;
  for (const m of a.mods) {
    const q = Math.max(0, Math.round(m.qtd));
    if (!q) continue;
    const r = pecas(m, esp);
    r.p.forEach((x) => allP.push({ ...x, q: x.q * q }));
    r.f.forEach((x) => ferr.set(x.k, (ferr.get(x.k) ?? 0) + x.q * q));
    fundo += r.fundoM2 * q;
  }
  const m2 = { int: 0, ext: 0 };
  const fitaMat = { int: 0, ext: 0 };
  allP.forEach((x) => { m2[x.mat] += (x.c * x.l * x.q) / 1e6; fitaMat[x.mat] += x.fita * x.q; });
  const fitaM = fitaMat.int + fitaMat.ext;
  const tab = cfg.tabela?.on ? cfg.tabela : null;
  /** Valor da tabela para a espessura (por chapa); null = sem valor na faixa, usa o do material. */
  const tabChapa = (m: MatPrice) => {
    if (!tab) return null;
    const f = FAIXAS_MDF.find((x) => m.thicknessMm >= x.de && m.thicknessMm <= x.ate);
    const v = f ? tab.mdf[f.k] : 0;
    if (!v) return null;
    return tab.modo === 'm2' ? v * (m.sheetLengthMm * m.sheetWidthMm) / 1e6 : v;
  };
  // Mesmo material na caixa e nas frentes: soma as áreas numa conta só.
  const same = !!mi && !!me && mi.id === me.id;
  const sheetM2 = (m?: MatPrice) => (m ? (m.sheetLengthMm * m.sheetWidthMm) / 1e6 : 2.75 * 1.84);
  // Desperdício: o do material (se preenchido em Materiais) ou o da calculadora.
  const perda = (m?: MatPrice) => 1 + Math.max(0, mpOf(m)?.perda ?? cfg.perda) / 100;
  // Desperdício alto quase sempre é engano (ex.: a margem de 200% digitada no campo do desperdício).
  for (const m of same ? [mi] : [mi, me]) {
    const pp = m ? mpOf(m)?.perda ?? cfg.perda : null;
    if (m && pp != null && pp > 50) avisos.push(`O desperdício de "${m.name}" está em ${String(pp).replace('.', ',')}%: a chapa sai ${String(r2(1 + pp / 100)).replace('.', ',')} vezes a área das peças. O normal é 10 a 20%. Confira em Materiais › Preço para orçamento.`);
  }
  const chapas = same
    ? { int: ((m2.int + m2.ext) * perda(mi)) / sheetM2(mi), ext: 0 }
    : { int: (m2.int * perda(mi)) / sheetM2(mi), ext: (m2.ext * perda(me)) / sheetM2(me) };

  const linhas: Linha[] = [];
  const pushChapa = (m: MatPrice | undefined, n: number, area: number, quem: string) => {
    if (!m || n <= 0) return;
    const own = chapaPorPreco(m);
    const t = own == null ? tabChapa(m) : null;
    const unit = r2(own ?? t ?? m.costPerSheet ?? 0);
    if (!unit) avisos.push(`O material "${m.name}" está sem preço (preencha em Materiais › Preços, escolha o do Dinabox ou preencha a tabela por espessura).`);
    const pp = mpOf(m)?.perda ?? cfg.perda;
    const de = (own != null ? ', preço do material' : t != null ? ', valor da tabela' : '') + `, perda ${String(pp).replace('.', ',')}%`;
    linhas.push({ grupo: 'Chapas', nome: `${m.name} (${quem}, ${r2(area).toLocaleString('pt-BR')} m² de peças${de})`, q: r2(n), un: 'chapa', unit, total: r2(n * unit), falta: !unit, mult: 'mdf', mx: own != null ? pct(mpOf(m)?.margem) ?? undefined : undefined });
  };
  if (same) pushChapa(mi, chapas.int, m2.int + m2.ext, 'caixa e frentes');
  else { pushChapa(mi, chapas.int, m2.int, 'caixa'); pushChapa(me, chapas.ext, m2.ext, 'frentes'); }

  const P = (k: PrecoKey) => precoDe(k, cfg, precos.products);
  const add = (grupo: string, k: PrecoKey, q: number) => {
    if (q <= 0) return;
    // Produto escolhido neste ambiente vale antes do padrão; produto com margem vende com a margem dele.
    const pid = a.ferr?.[k] || cfg.precos[k]?.prod;
    const pr = pid ? precos.products.find((x) => x.id === pid) : undefined;
    const unit = pr ? pr.cost : P(k);
    const nome = pr && a.ferr?.[k] ? `${PRECO_LABEL[k][0]}: ${pr.name}` : PRECO_LABEL[k][0];
    linhas.push({ grupo, nome, q: r2(q), un: PRECO_LABEL[k][1].replace('por ', ''), unit, total: r2(q * unit), falta: !unit, mx: pct(pr?.margem) ?? undefined });
  };
  const sobraFita = 1 + Math.max(0, cfg.perdaFita) / 100;
  // Fita com preço no próprio material (tela Materiais) sai em linha própria; o resto segue a tabela ou o preço geral.
  const partesFita: [number, MatPrice | undefined, string][] = same ? [[fitaM, mi, '']] : [[fitaMat.int, mi, 'caixa'], [fitaMat.ext, me, 'frentes']];
  let fitaResto = 0;
  const restoPartes: typeof partesFita = [];
  partesFita.forEach(([mts, mat, quem]) => {
    if (mts <= 0) return;
    const w = a.fitaLarg || fitaPara(mat?.thicknessMm || esp);
    const unit = fitaPorPreco(mat, w, a.fitaEsp ?? '');
    if (unit == null || !mat) { fitaResto += mts; restoPartes.push([mts, mat, quem]); return; }
    const q = mts * sobraFita;
    const u = r2(unit * 10000) / 10000;
    const espTxt = a.fitaEsp ? ` ${a.fitaEsp.replace('.', ',')} mm` : '';
    linhas.push({ grupo: 'Fita e fundo', nome: `Fita de borda ${w} mm${espTxt} ${mat.name}${quem ? ` (${quem})` : ''}`, q: r2(q), un: 'metro', unit: u, total: r2(q * u), mult: 'fita', mx: pct(mpOf(mat)?.margemFita) ?? undefined });
  });
  if (fitaResto <= 0) { /* toda a fita tem preço no material */ } else if (tab) {
    // Fita pela tabela: largura conforme a espessura da chapa de cada parte, + acréscimo da espessura da fita.
    const espF = a.fitaEsp || tab.espFita;
    const acr = 1 + (espF === '0.45' ? tab.acr045 : espF === '1.0' ? tab.acr10 : 0) / 100;
    const partes = restoPartes;
    const porLarg = new Map<number, { m: number; quem: string[] }>();
    partes.forEach(([mts, mat, quem]) => {
      if (mts <= 0) return;
      const w = a.fitaLarg || fitaPara(mat?.thicknessMm || esp);
      const cur = porLarg.get(w) ?? { m: 0, quem: [] };
      cur.m += mts;
      if (quem) cur.quem.push(quem);
      porLarg.set(w, cur);
    });
    porLarg.forEach((x, w) => {
      const v = tab.fita[String(w)] ?? 0;
      const unit = r2((tab.fitaUn === 'rolo' ? v / Math.max(1, tab.rolo || 1) : v) * acr * 10000) / 10000;
      const q = x.m * sobraFita;
      linhas.push({ grupo: 'Fita e fundo', nome: `Fita de borda ${w} mm${x.quem.length ? ` (${x.quem.join(' e ')})` : ''}${espF ? ` ${espF.replace('.', ',')} mm` : ''}`, q: r2(q), un: 'metro', unit, total: r2(q * unit), falta: !unit, mult: 'fita' });
    });
  } else {
    add('Fita e fundo', 'fita', fitaResto * sobraFita);
    const lf = linhas[linhas.length - 1];
    if (lf?.nome === PRECO_LABEL.fita[0]) lf.mult = 'fita';
  }
  add('Fita e fundo', 'fundo', fundo);
  (['dobradica', 'corredica', 'puxador', 'pistao', 'kitCorrer', 'suporte', 'pe', 'cabideiro'] as PrecoKey[]).forEach((k) => add('Ferragens', k, ferr.get(k) ?? 0));
  (a.acess ?? []).filter((x) => x.q > 0).forEach((x) => {
    const pr = precos.products.find((p) => p.id === x.prod);
    const unit = pr?.cost ?? 0;
    linhas.push({ grupo: 'Acessórios', nome: pr ? pr.name : 'Acessório (produto não encontrado)', q: r2(x.q), un: pr?.unit ?? 'un', unit, total: r2(x.q * unit), falta: !unit, mx: pct(pr?.margem) ?? undefined });
  });
  a.extras.filter((x) => x.n.trim() && x.v).forEach((x) => linhas.push({ grupo: 'Outros', nome: x.n, q: 1, un: 'un', unit: x.v, total: r2(x.v) }));
  add('Mão de obra', 'maoObra', chapas.int + chapas.ext);

  const custo = r2(linhas.reduce((s, x) => s + x.total, 0));
  const fator = a.fator && a.fator > 0 ? a.fator : cfg.fator;
  // Com a tabela ligada, chapa e fita vendem com a margem delas; o resto com o fator de venda.
  const mults = { mdf: tab ? 1 + Math.max(0, tab.mMdf) / 100 : fator, fita: tab ? 1 + Math.max(0, tab.mFita) / 100 : fator, geral: fator };
  const bruto = linhas.reduce((s, x) => s + x.total * (x.mx ?? (x.mult ? mults[x.mult] : fator)), 0);
  const arred = cfg.arred > 0 ? cfg.arred : 0.01;
  const venda = r2(Math.ceil(bruto / arred) * arred);
  if (linhas.some((x) => x.falta)) avisos.push('Há itens com preço zero (em amarelo). Preencha em "Preços e fator".');
  return { linhas, pecas: allP, chapas: { int: r2(chapas.int), ext: r2(chapas.ext) }, m2: { int: r2(m2.int), ext: r2(m2.ext) }, custo, venda, fator, avisos, mults };
}

const PORTA_TXT: Record<PortaTipo, string> = { nenhuma: '', giro: 'PORTAS DE GIRO', correr: 'PORTAS DE CORRER', basculante: 'PORTAS BASCULANTES' };
/** Resumo dos módulos para a descrição do ambiente na proposta. */
export function resumo(a: CalcAmb) {
  return a.mods.filter((m) => m.qtd > 0).map((m) => {
    const t = [`${m.qtd > 1 ? m.qtd + 'X ' : ''}${m.nome.toUpperCase()} ${m.l}X${m.a}X${m.p}MM`];
    if (m.porta !== 'nenhuma' && m.portas > 0 && CAIXA.includes(m.tipo)) t.push(`${m.portas} ${PORTA_TXT[m.porta]}`);
    if (m.gavetas > 0 && CAIXA.includes(m.tipo)) t.push(`${m.gavetas} GAVETA${m.gavetas > 1 ? 'S' : ''}`);
    return t[0] + (t.length > 1 ? ' COM ' + t.slice(1).join(' E ') : '');
  }).join('; ');
}


// ---------- Sala em 3D (Montar em 3D) ----------

export const SALA0 = { l: 4000, p: 3000, a: 2700 };
export const ALTO: ModTipo[] = ['aereo', 'nicho'];
export const TOPO_AEREO = 2200; // altura do topo dos aéreos (mm)
/** Altura do chão até a base do módulo (aéreos ficam pendurados, tampo em cima dos balcões). */
export function baseY(m: Mod, mods: Mod[] = []): number {
  if (ALTO.includes(m.tipo)) return Math.max(1300, TOPO_AEREO - m.a);
  if (m.tipo === 'prateleira') return 1300;
  if (m.tipo === 'tampo') {
    const r = rect(m);
    const under = mods.filter((o) => o.id !== m.id && (o.tipo === 'balcao' || o.tipo === 'gaveteiro') && o.pos && overlap(rect(o), r));
    return under.length ? Math.max(...under.map((o) => o.a)) : 720;
  }
  return 0;
}
export type Rect = { x0: number; x1: number; z0: number; z1: number };
const fundoDe = (m: Mod) => (m.tipo === 'painel' ? 18 : m.tipo === 'tampo' ? m.p + 28 : m.p);
/** Tamanho no chão (largura no eixo x, fundo no eixo z) conforme o giro. */
export function foot(m: Mod, rot = m.pos?.rot ?? 0) {
  const d = fundoDe(m), w = m.l + tampW(m);
  return rot === 90 || rot === 270 ? { wx: d, wz: w } : { wx: w, wz: d };
}
export function rect(m: Mod): Rect {
  const p = m.pos ?? { x: 0, z: 0, rot: 0 };
  const { wx, wz } = foot(m, p.rot);
  // origem do módulo (canto de trás à esquerda dele) -> retângulo no chão
  if (p.rot === 0) return { x0: p.x, x1: p.x + wx, z0: p.z, z1: p.z + wz };
  if (p.rot === 90) return { x0: p.x, x1: p.x + wx, z0: p.z - wz, z1: p.z };
  if (p.rot === 180) return { x0: p.x - wx, x1: p.x, z0: p.z - wz, z1: p.z };
  return { x0: p.x - wx, x1: p.x, z0: p.z, z1: p.z + wz };
}
/** Origem do módulo a partir do retângulo no chão e do giro. */
export function originOf(r: { x0: number; z0: number }, m: Mod, rot: Pos['rot']): Pos {
  const { wx, wz } = foot(m, rot);
  if (rot === 0) return { x: r.x0, z: r.z0, rot };
  if (rot === 90) return { x: r.x0, z: r.z0 + wz, rot };
  if (rot === 180) return { x: r.x0 + wx, z: r.z0 + wz, rot };
  return { x: r.x0 + wx, z: r.z0, rot };
}
export const overlap = (a: Rect, b: Rect) => a.x0 < b.x1 - 1 && b.x0 < a.x1 - 1 && a.z0 < b.z1 - 1 && b.z0 < a.z1 - 1;
const nivel = (m: Mod) => (ALTO.includes(m.tipo) || m.tipo === 'prateleira' ? 'alto' : m.tipo === 'tampo' ? 'tampo' : 'chao');

/**
 * Lugar do módulo quando o centro dele está em (cx, cz): perto de uma parede ele encosta e vira de frente para a sala;
 * perto de outro módulo do mesmo nível ele cola do lado. Longe de tudo fica solto (ilha), com o giro que tinha.
 */
export function snap(m: Mod, cx: number, cz: number, mods: Mod[], sala = SALA0): Pos {
  const GRUDA = 250, COLA = 80;
  const rot0 = m.pos?.rot ?? 0;
  const near = [
    { rot: 0 as const, d: cz - foot(m, 0).wz / 2 },
    { rot: 90 as const, d: cx - foot(m, 90).wx / 2 },
    { rot: 270 as const, d: sala.l - (cx + foot(m, 270).wx / 2) },
  ].filter((w) => w.d < GRUDA).sort((a, b) => a.d - b.d)[0];
  const rot = near ? near.rot : rot0;
  const { wx, wz } = foot(m, rot);
  let x0 = cx - wx / 2, z0 = cz - wz / 2;
  if (near?.rot === 0) z0 = 0;
  if (near?.rot === 90) x0 = 0;
  if (near?.rot === 270) x0 = sala.l - wx;
  // Encostar nos cantos e nos vizinhos
  const others = mods.filter((o) => o.id !== m.id && o.pos && nivel(o) === nivel(m)).map(rect);
  const alongX = rot === 0 || rot === 180;
  if (alongX) {
    if (x0 < GRUDA) x0 = 0;
    if (sala.l - (x0 + wx) < GRUDA) x0 = sala.l - wx;
    for (const o of others) {
      if (Math.abs(o.z0 - z0) > 400 && Math.abs(o.z1 - (z0 + wz)) > 400) continue;
      if (Math.abs(x0 - o.x1) < COLA * 2) x0 = o.x1;
      else if (Math.abs(x0 + wx - o.x0) < COLA * 2) x0 = o.x0 - wx;
    }
  } else {
    if (z0 < GRUDA) z0 = 0;
    for (const o of others) {
      if (Math.abs(o.x0 - x0) > 400 && Math.abs(o.x1 - (x0 + wx)) > 400) continue;
      if (Math.abs(z0 - o.z1) < COLA * 2) z0 = o.z1;
      else if (Math.abs(z0 + wz - o.z0) < COLA * 2) z0 = o.z0 - wz;
    }
  }
  x0 = Math.max(0, Math.min(sala.l - wx, x0));
  z0 = Math.max(0, Math.min(sala.p - wz, z0));
  return originOf({ x0: Math.round(x0), z0: Math.round(z0) }, m, rot);
}

/** Primeiro lugar livre na parede do fundo (da esquerda para a direita); se não couber, na parede da esquerda. */
export function lugarLivre(m: Mod, mods: Mod[], sala = SALA0): Pos {
  const others = mods.filter((o) => o.id !== m.id && o.pos && nivel(o) === nivel(m)).map(rect);
  const { wx, wz } = foot(m, 0);
  const cands = [0, ...others.map((o) => o.x1)].sort((a, b) => a - b);
  for (const x0 of cands) {
    const r = { x0, x1: x0 + wx, z0: 0, z1: wz };
    if (r.x1 <= sala.l && !others.some((o) => overlap(o, r))) return { x: x0, z: 0, rot: 0 };
  }
  const f = foot(m, 90);
  const zs = [0, ...others.map((o) => o.z1)].sort((a, b) => a - b);
  for (const z0 of zs) {
    const r = { x0: 0, x1: f.wx, z0, z1: z0 + f.wz };
    if (r.z1 <= sala.p && !others.some((o) => overlap(o, r))) return originOf(r, m, 90);
  }
  return { x: Math.max(0, sala.l / 2 - wx / 2), z: Math.max(0, sala.p / 2 - wz / 2), rot: 0 };
}

/** Prepara para o 3D: um módulo por linha (quantidade 2 vira 2 módulos) e todos com lugar na sala. */
export function paraSala(a: CalcAmb): CalcAmb {
  const out: Mod[] = [];
  for (const m of a.mods) {
    const n = Math.max(0, Math.round(m.qtd));
    for (let i = 0; i < n; i++) out.push({ ...m, qtd: 1, id: i ? uid() : m.id, pos: i ? undefined : m.pos });
  }
  const sala = a.sala ?? SALA0;
  const placed: Mod[] = out.filter((m) => m.pos);
  for (const m of out) if (!m.pos) { m.pos = lugarLivre(m, placed, sala); placed.push(m); }
  return { ...a, mods: out, sala };
}
