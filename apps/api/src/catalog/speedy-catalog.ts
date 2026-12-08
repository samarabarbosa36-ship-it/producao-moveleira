import { BadRequestException } from '@nestjs/common';
import { RuleField, RuleMatch } from '../dinabox/explode';

/**
 * Arquivo "cadastro-speedy.json" (formato speedy-cadastro-v1): cópia do cadastro do Speedy tirada do backup do banco
 * (tabelas operacao, produto2, estrutura e altera_param_importacao). Aqui só convertemos para o nosso formato.
 */

const CRITERIA: Record<string, [RuleField, RuleMatch]> = {
  'A referência é igual a...': ['REFERENCIA', 'IGUAL'],
  'A referência começa com...': ['REFERENCIA', 'COMECA'],
  'A referência contém...': ['REFERENCIA', 'CONTEM'],
  'A descrição é igual a...': ['DESCRICAO', 'IGUAL'],
  'A descrição começa com...': ['DESCRICAO', 'COMECA'],
  'A descrição contém...': ['DESCRICAO', 'CONTEM'],
  'O acabamento é igual a...': ['ACABAMENTO', 'IGUAL'],
  'O acabamento começa com...': ['ACABAMENTO', 'COMECA'],
  'O acabamento contém...': ['ACABAMENTO', 'CONTEM'],
  'Primeira medida (mm) igual a...': ['PRIMEIRA_MEDIDA', 'IGUAL'],
};

export interface SpeedyCatalog {
  operations: { name: string; sequence: number | null; sector: string | null }[];
  products: {
    speedyCod: number; code: string; name: string; kind: 'FABRICADO' | 'COMPRADO'; family: string | null; unit: string;
    location: string | null; stock: number; reserved: number; reorderPoint: number | null;
    routes: { name: string; operation: string; packaging: boolean; packWhenPremounted: boolean; notes: string | null; sort: number }[];
  }[];
  rules: {
    speedyCd: number; sort: number; description: string | null; field: RuleField; match: RuleMatch; value: string;
    field2: RuleField | null; match2: RuleMatch | null; value2: string | null; block: boolean; newReference: string | null;
    newKind: 'FABRICADO' | 'COMPRADO' | null; descFrom: string | null; descTo: string | null; newOperation: string | null;
  }[];
  /** Critérios que não sabemos interpretar (a regra entra desativada). */
  unknownCriteria: string[];
}

const t = (v: unknown) => (v === null || v === undefined ? null : String(v).trim() || null);
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function parseSpeedyCatalog(json: any): SpeedyCatalog & { inactiveRules: number[] } {
  if (json?.formato !== 'speedy-cadastro-v1' || !Array.isArray(json.produtos)) {
    throw new BadRequestException('Arquivo não reconhecido: envie o cadastro-speedy.json gerado a partir do backup do Speedy.');
  }
  const unknown = new Set<string>();
  const inactive: number[] = [];
  const routesBy = new Map<number, any[]>();
  for (const r of json.roteiros ?? []) routesBy.set(r.product_cod, [...(routesBy.get(r.product_cod) ?? []), r]);
  const products = json.produtos.map((p: any) => ({
    speedyCod: Number(p.cod), code: String(p.code ?? '').trim(), name: String(p.name ?? '').trim() || String(p.code),
    kind: p.kind === 'F' ? 'FABRICADO' : 'COMPRADO', family: t(p.family), unit: t(p.unit) ?? 'un', location: t(p.location),
    stock: num(p.stock), reserved: num(p.reserved), reorderPoint: p.reorder_point === null ? null : num(p.reorder_point),
    routes: (routesBy.get(p.cod) ?? []).map((r: any, i: number) => ({
      name: String(r.name ?? '').replace(/%$/, '').trim(), operation: String(r.operation ?? '').trim(), packaging: Number(r.packaging) === 1,
      packWhenPremounted: Number(r.bloqueia_premontado) === 1,
      notes: t(r.notes), sort: i,
    })).filter((r: any) => r.operation),
  }));
  const rules = (json.regras ?? []).map((r: any) => {
    const c1 = CRITERIA[r.criterio];
    const c2 = r.condicao2 ? CRITERIA[r.condicao2] : null;
    if (!c1) unknown.add(r.criterio);
    if (r.condicao2 && !c2) unknown.add(r.condicao2);
    if (!c1 || (r.condicao2 && !c2)) inactive.push(Number(r.sort));
    return {
      speedyCd: Number(r.sort), sort: Number(r.sort), description: t(r.description),
      field: c1?.[0] ?? 'REFERENCIA', match: c1?.[1] ?? 'IGUAL', value: String(r.value ?? ''),
      field2: c2?.[0] ?? null, match2: c2?.[1] ?? null, value2: c2 ? t(r.valor_condicao2) : null,
      block: !!r.block, newReference: t(r.new_reference), newKind: r.new_kind === 'FABRICADO' || r.new_kind === 'COMPRADO' ? r.new_kind : null,
      descFrom: t(r.desc_from), descTo: r.desc_from ? String(r.desc_to ?? '') : null, newOperation: t(r.new_operation),
    };
  });
  const opNames = new Set<string>();
  const operations = [] as SpeedyCatalog['operations'];
  for (const o of json.operacoes ?? []) {
    const name = String(o.name ?? '').trim();
    if (!name || opNames.has(name)) continue;
    opNames.add(name);
    operations.push({ name, sequence: o.sequence ?? null, sector: t(o.setor) });
  }
  return { operations, products, rules, unknownCriteria: [...unknown], inactiveRules: inactive };
}
