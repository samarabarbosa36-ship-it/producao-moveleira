/**
 * Lê o JSON de um projeto do Dinabox (o mesmo que o plugin do Speedy salva em pedido.json) e gera os itens
 * do projeto como o Speedy faz: módulo, peça, chapa (m²), fita de borda (m) e itens comprados.
 * Depois aplica as regras de importação (troca de referência, bloqueio...) e o roteiro do cadastro
 * para saber em qual etapa/lista cada item cai.
 */

export type ItemSource = 'MODULO' | 'PECA' | 'CHAPA' | 'FITA' | 'COMPRADO';
export type Kind = 'FABRICADO' | 'COMPRADO';
export type RuleField = 'REFERENCIA' | 'DESCRICAO' | 'ACABAMENTO' | 'PRIMEIRA_MEDIDA';
export type RuleMatch = 'IGUAL' | 'COMECA' | 'CONTEM';

export interface CatalogRoute { name: string; operation: string; packaging: boolean; packWhenPremounted?: boolean; notes?: string | null }
export interface CatalogProduct {
  id: string; code: string; name: string; kind: Kind; unit: string; location: string | null;
  stock: number; reserved: number; routes: CatalogRoute[];
}
export interface Rule {
  id?: string; sort: number; description?: string | null;
  field: RuleField; match: RuleMatch; value: string;
  field2?: RuleField | null; match2?: RuleMatch | null; value2?: string | null;
  block: boolean; newReference?: string | null; newKind?: Kind | null;
  descFrom?: string | null; descTo?: string | null; newOperation?: string | null;
}

/** Item como sai do Dinabox, antes das regras. */
export interface RawItem {
  source: ItemSource;
  moduleRef: string; moduleName: string; moduleMid: string | null;
  pieceRef: string | null; pieceId: string | null;
  description: string; reference: string; kind: Kind;
  quantity: number; unit: string;
  lengthMm: number | null; widthMm: number | null; thicknessMm: number | null;
  finish: string | null; category: string | null;
}

/** Linha final: item depois das regras, já na etapa. Um item pode virar mais de uma linha (roteiro com 2 etapas). */
export interface ProjectLine extends RawItem {
  originalReference: string; originalDescription: string;
  blocked: boolean; rules: number[];
  operation: string; routeName: string | null; packaging: boolean;
  /** Observação do roteiro (ex.: "Enc. p/ duplagem."), que o Speedy escreve na peça. */
  routeNotes?: string | null;
  /** Vai para a embalagem mesmo com o módulo pré-montado (Speedy: bloqueia_premontado). */
  packWhenPremounted?: boolean;
  productId: string | null; productName: string | null; location: string | null;
  /** Sem cadastro, referência repetida no cadastro... */
  warning: string | null;
}

export const NO_PRODUCT_OPERATION: Record<Kind, string> = { FABRICADO: 'Conferir FABRICADO', COMPRADO: 'Conferir COMPRADO' };

const n = (v: unknown): number => {
  const x = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(x) ? x : 0;
};
const s = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
/** Número como o Dinabox escreve nas referências (15, 15.5, 0.45). */
const numRef = (v: unknown) => String(n(v));
const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

/** Descrição de comprado como o plugin do Speedy monta: nome + medidas sem "mm" (e sem o que vem depois de "?"). */
export function inputDescription(name: string, dimensions: string | null | undefined): string {
  let d = s(dimensions);
  const q = d.indexOf('?');
  if (q >= 0) d = '';
  d = d.replace(/\s*mm\s*$/i, '');
  return `${s(name)} ${d}`.trim();
}

/** Item comprado (ferragem, acessório...) do Dinabox; mult = quantidade de módulos × peças em que ele está. */
function inputItem(base: Pick<RawItem, 'moduleRef' | 'moduleName' | 'moduleMid'>, i: any, mult: number, piece?: { pieceRef: string | null; pieceId: string | null }): RawItem {
  return {
    ...base, source: 'COMPRADO', pieceRef: piece?.pieceRef ?? null, pieceId: piece?.pieceId ?? null, description: inputDescription(i.name, i.dimensions),
    reference: s(i.uref) || 'COMPRADO_GEN', kind: 'COMPRADO', quantity: round((n(i.qt) || 1) * mult), unit: s(i.unit) || 'un',
    lengthMm: null, widthMm: null, thicknessMm: null, finish: null, category: i.category_name ? s(i.category_name) : null,
  };
}

export function explodeProject(raw: any): RawItem[] {
  const items: RawItem[] = [];
  for (const m of Array.isArray(raw?.woodwork) ? raw.woodwork : []) {
    const mq = n(m.qt) || 1;
    const base = { moduleRef: s(m.ref), moduleName: s(m.name), moduleMid: m.mid ? s(m.mid) : null };
    items.push({
      ...base, source: 'MODULO', pieceRef: null, pieceId: null, description: s(m.name), reference: s(m.uref) || 'MODULO_GEN',
      kind: 'FABRICADO', quantity: mq, unit: 'un', lengthMm: n(m.width), widthMm: n(m.thickness), thicknessMm: n(m.height),
      finish: null, category: null,
    });
    for (const p of Array.isArray(m.parts) ? m.parts : []) {
      const q = (n(p.count) || 1) * mq;
      const piece = { ...base, pieceRef: s(p.ref) || null, pieceId: p.id ? s(p.id) : null };
      const thick = n(p.thickness);
      items.push({
        ...piece, source: 'PECA', description: s(p.name).trim(), reference: s(p.uref) || 'PC_GEN', kind: 'FABRICADO',
        quantity: q, unit: 'un', lengthMm: n(p.height), widthMm: n(p.width), thicknessMm: thick,
        finish: p.material_name ? s(p.material_name) : null, category: null,
      });
      if (p.material_name) {
        items.push({
          ...piece, source: 'CHAPA', description: `Chapa ${numRef(thick).replace('.', ',')}mm ${s(p.material_name)}`,
          reference: s(p.material_uref) || `CH${numRef(thick)}_${s(p.material_name)}`, kind: 'COMPRADO',
          quantity: round(n(p.material_m2) * q), unit: 'm2', lengthMm: null, widthMm: null, thicknessMm: thick,
          finish: s(p.material_name), category: null,
        });
      }
      for (const side of ['left', 'right', 'top', 'bottom']) {
        const edge = p[`edge_${side}`];
        if (!edge) continue;
        const abs = s(p[`edge_${side}_abs`]) || '0';
        items.push({
          ...piece, source: 'FITA', description: `Fita de Borda ${numRef(p.edge_thickness)}x${abs} ${s(edge)}`,
          reference: s(p[`edge_${side}_uref`]) || `FT${numRef(p.edge_thickness)}x${abs}_${s(edge)}`, kind: 'COMPRADO',
          quantity: round(n(p[`edge_${side}_perimeter`]) * q), unit: 'm', lengthMm: null, widthMm: null, thicknessMm: null,
          finish: s(edge), category: null,
        });
      }
      // Ferragem presa na peça (fechadura na porta, passa-fio no tampo...), quando o Dinabox manda dentro da peça.
      for (const i of Array.isArray(p.inputs) ? p.inputs : []) items.push(inputItem(base, i, q, piece));
    }
    for (const i of Array.isArray(m.inputs) ? m.inputs : []) items.push(inputItem(base, i, mq));
  }
  // Itens soltos do projeto (fora dos módulos), se vierem.
  for (const i of Array.isArray(raw?.inputs) ? raw.inputs : []) items.push(inputItem({ moduleRef: 'PROJETO', moduleName: 'Itens do projeto', moduleMid: null }, i, 1));
  return items;
}

const norm = (v: string) => v.replace(/\s+/g, ' ').trim().toLocaleUpperCase('pt-BR');

function fieldValue(item: RawItem, f: RuleField): string {
  switch (f) {
    case 'REFERENCIA': return item.reference;
    case 'DESCRICAO': return item.description;
    case 'ACABAMENTO': return item.finish ?? '';
    case 'PRIMEIRA_MEDIDA': return item.lengthMm === null ? '' : String(item.lengthMm);
  }
}

function test(item: RawItem, f: RuleField, m: RuleMatch, value: string): boolean {
  if (f === 'PRIMEIRA_MEDIDA') return item.lengthMm !== null && n(value) === item.lengthMm;
  const a = norm(fieldValue(item, f));
  const b = norm(value);
  if (!b) return false;
  return m === 'IGUAL' ? a === b : m === 'COMECA' ? a.startsWith(b) : a.includes(b);
}

export function ruleMatches(item: RawItem, r: Rule): boolean {
  if (!test(item, r.field, r.match, r.value)) return false;
  if (r.field2 && r.match2 && r.value2) return test(item, r.field2, r.match2, r.value2);
  return true;
}

function replaceCI(text: string, from: string, to: string): string {
  const i = norm(text).indexOf(norm(from));
  if (i < 0) return text;
  // posição no texto original (espaços repetidos são raros; se não bater, troca a descrição inteira pelo novo começo)
  const j = text.toLocaleUpperCase('pt-BR').indexOf(from.toLocaleUpperCase('pt-BR'));
  return j >= 0 ? text.slice(0, j) + to + text.slice(j + from.length) : text;
}

/**
 * Ordem das regras: primeiro as que têm segunda condição (mais específicas), depois as gerais; dentro de cada grupo,
 * pela ordem do cadastro. Uma regra que troca a referência pode ser seguida por outra (ex.: COMPRADO_GEN -> PUXPERFILG
 * -> PUXPERFILG15). Cada regra vale no máximo uma vez por item.
 */
export function sortRules(rules: Rule[]): Rule[] {
  return [...rules].sort((a, b) => Number(!(a.field2 && a.value2)) - Number(!(b.field2 && b.value2)) || a.sort - b.sort);
}

export function applyRules(item: RawItem, rules: Rule[]): { item: RawItem; blocked: boolean; applied: Rule[] } {
  let cur = { ...item };
  const applied: Rule[] = [];
  const used = new Set<Rule>();
  for (let round = 0; round < 6; round++) {
    const r = rules.find((x) => !used.has(x) && ruleMatches(cur, x));
    if (!r) break;
    used.add(r);
    applied.push(r);
    if (r.block) return { item: cur, blocked: true, applied };
    if (r.descFrom && r.descTo !== undefined && r.descTo !== null) {
      cur = { ...cur, description: replaceCI(cur.description, r.descFrom, r.descTo) };
      if (cur.finish) cur.finish = replaceCI(cur.finish, r.descFrom, r.descTo);
    }
    if (r.newKind) cur = { ...cur, kind: r.newKind };
    if (r.newReference) cur = { ...cur, reference: r.newReference };
    else if (!r.descFrom) break; // regra que não muda referência nem descrição: nada mais a reavaliar
  }
  return { item: cur, blocked: false, applied };
}

export function buildLines(rawItems: RawItem[], rulesIn: Rule[], products: CatalogProduct[]): ProjectLine[] {
  const rules = sortRules(rulesIn);
  const byCode = new Map<string, CatalogProduct[]>();
  for (const p of products) {
    const k = norm(p.code);
    byCode.set(k, [...(byCode.get(k) ?? []), p]);
  }
  const lines: ProjectLine[] = [];
  for (const raw of rawItems) {
    const { item, blocked, applied } = applyRules(raw, rules);
    const base = { ...item, originalReference: raw.reference, originalDescription: raw.description, blocked, rules: applied.map((r) => r.sort) };
    const opRule = [...applied].reverse().find((r) => r.newOperation);
    const found = byCode.get(norm(item.reference)) ?? [];
    const product = found.find((p) => p.routes.length) ?? found[0] ?? null;
    let warning: string | null = null;
    if (!product) warning = 'Referência sem cadastro';
    else if (found.length > 1) warning = `Referência repetida no cadastro (${found.length} produtos)`;
    const prod = { productId: product?.id ?? null, productName: product?.name ?? null, location: product?.location ?? null };
    if (blocked) {
      lines.push({ ...base, ...prod, operation: '', routeName: null, packaging: false, warning: null });
      continue;
    }
    if (opRule || !product || !product.routes.length) {
      const operation = opRule?.newOperation ?? NO_PRODUCT_OPERATION[item.kind];
      lines.push({ ...base, ...prod, operation, routeName: null, packaging: false, warning: warning ?? (product && !opRule ? 'Produto sem roteiro' : null) });
      continue;
    }
    for (const r of product.routes) {
      lines.push({ ...base, ...prod, operation: r.operation, routeName: r.name, packaging: r.packaging, routeNotes: r.notes ?? null, packWhenPremounted: !!r.packWhenPremounted, warning });
    }
  }
  return lines;
}

export interface NeedRow {
  reference: string; description: string; unit: string; quantity: number;
  productId: string | null; productName: string | null; location: string | null;
  stock: number | null; reserved: number | null; available: number | null;
  /** Item comprado (chapa, fita, ferragem...) com cadastro e saldo disponível menor que a necessidade. */
  missing: boolean;
  bought: boolean;
  warning: string | null;
  projects: string[];
  /** Só módulos (Pré Montagem): cada módulo do projeto é uma linha, como no Speedy. */
  module?: { id: string; mid: string | null; lengthMm: number | null; widthMm: number | null; thicknessMm: number | null } | null;
}
export interface NeedGroup { operation: string; rows: NeedRow[] }

/** Junta as linhas por etapa e referência (a "lista de compras" do Speedy). */
export function summarize(lines: (ProjectLine & { projectCode?: string })[], products: CatalogProduct[], order: string[] = []): NeedGroup[] {
  const prodById = new Map(products.map((p) => [p.id, p]));
  const groups = new Map<string, Map<string, NeedRow>>();
  for (const l of lines) {
    if (l.blocked) continue;
    const g = groups.get(l.operation) ?? new Map<string, NeedRow>();
    groups.set(l.operation, g);
    // Módulo não junta: cada um tem seu ID (M7, M8...) e medidas. O resto junta por referência.
    const key = l.source === 'MODULO'
      ? `MOD|${l.projectCode ?? ''}|${l.moduleMid ?? l.moduleRef}|${l.moduleRef}`
      : `${norm(l.reference)}|${l.unit}|${l.source === 'PECA' ? l.description : ''}`;
    let row = g.get(key);
    if (!row) {
      const p = l.productId ? prodById.get(l.productId) : undefined;
      row = {
        reference: l.reference, description: l.description, unit: l.unit, quantity: 0,
        productId: l.productId, productName: l.productName, location: l.location,
        stock: p ? p.stock : null, reserved: p ? p.reserved : null, available: p ? round(p.stock - p.reserved) : null,
        missing: false, bought: false, warning: l.warning, projects: [],
        module: l.source === 'MODULO' ? { id: l.moduleRef, mid: l.moduleMid, lengthMm: l.lengthMm, widthMm: l.widthMm, thicknessMm: l.thicknessMm } : null,
      };
      g.set(key, row);
    }
    row.quantity = round(row.quantity + l.quantity);
    if (l.kind === 'COMPRADO') row.bought = true;
    if (l.projectCode && !row.projects.includes(l.projectCode)) row.projects.push(l.projectCode);
  }
  const rank = (op: string) => { const i = order.indexOf(op); return i < 0 ? 999 : i; };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, 'pt-BR'))
    .map(([operation, g]) => ({
      operation,
      rows: [...g.values()]
        .map((r) => ({ ...r, missing: r.bought && r.available !== null && r.available < r.quantity }))
        .sort((a, b) => a.description.localeCompare(b.description, 'pt-BR')
          || (a.projects[0] ?? '').localeCompare(b.projects[0] ?? '', 'pt-BR')
          || (a.module?.id ?? '').localeCompare(b.module?.id ?? '', 'pt-BR', { numeric: true })),
    }));
}
