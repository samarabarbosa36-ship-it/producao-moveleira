import { CalcCfg, Mod, ModTipo, nMod, uid } from './calcModel';

/**
 * Biblioteca de módulos do "Montar em 3D" e da lista de módulos: os prontos do sistema (dá para esconder)
 * e os criados pela empresa (Padrões › Biblioteca), guardados em Configurações do orçamento (calc.modelos).
 */
export type ModModelo = { id: string; grupo: string; m: Omit<Mod, 'id' | 'pos'> };
export type Preset = { key: string; nome: string; grupo: string; meu: boolean; make: () => Mod };

type Pronto = { nome: string; tipo: ModTipo; grupo: string; o?: Partial<Mod> };
export const PRONTOS: Pronto[] = [
  { nome: 'Balcão 2 portas', tipo: 'balcao', grupo: 'Cozinha' },
  { nome: 'Balcão 3 gavetas', tipo: 'balcao', grupo: 'Cozinha', o: { l: 600, portas: 0, porta: 'nenhuma', gavetas: 3, prateleiras: 0 } },
  { nome: 'Balcão da pia', tipo: 'balcao', grupo: 'Cozinha', o: { l: 1200, prateleiras: 0 } },
  { nome: 'Gaveteiro', tipo: 'gaveteiro', grupo: 'Cozinha' },
  { nome: 'Aéreo 2 portas', tipo: 'aereo', grupo: 'Cozinha' },
  { nome: 'Aéreo basculante', tipo: 'aereo', grupo: 'Cozinha', o: { l: 600, a: 400, portas: 1, porta: 'basculante', prateleiras: 0 } },
  { nome: 'Torre quente', tipo: 'torre', grupo: 'Cozinha', o: { gavetas: 1, prateleiras: 2 } },
  { nome: 'Paneleiro', tipo: 'torre', grupo: 'Cozinha', o: { gavetas: 0, prateleiras: 4 } },
  { nome: 'Bancada / tampo', tipo: 'tampo', grupo: 'Cozinha' },
  { nome: 'Roupeiro 2 portas', tipo: 'roupeiro', grupo: 'Dormitório' },
  { nome: 'Roupeiro de correr', tipo: 'roupeiro', grupo: 'Dormitório', o: { l: 1800, porta: 'correr', portas: 2 } },
  { nome: 'Gaveteiro', tipo: 'gaveteiro', grupo: 'Dormitório', o: { l: 450, gavetas: 3 } },
  { nome: 'Nicho', tipo: 'nicho', grupo: 'Outros' },
  { nome: 'Prateleira', tipo: 'prateleira', grupo: 'Outros' },
  { nome: 'Painel', tipo: 'painel', grupo: 'Outros' },
];
export const prontoKey = (p: Pronto) => `${p.grupo}/${p.nome}`;
export const fromPronto = (p: Pronto): Mod => ({ ...nMod(p.tipo), nome: p.nome, ...(p.o ?? {}) });
/** Módulo novo (id novo, sem lugar na sala) a partir do modelo salvo. */
export const fromModelo = (x: ModModelo): Mod => ({ ...nMod(x.m.tipo), ...structuredClone(x.m), id: uid(), pos: undefined });
/** Modelo a partir de um módulo (tira lugar na sala e id). */
export const toModelo = (m: Mod, grupo: string, id = uid()): ModModelo => {
  const { id: _i, pos: _p, ...rest } = structuredClone(m);
  void _i; void _p;
  return { id, grupo: grupo.trim() || 'Meus módulos', m: { ...rest, qtd: 1 } };
};

/** Tudo o que aparece na biblioteca: os da empresa primeiro, depois os prontos que não foram escondidos. */
export function biblioteca(cfg: CalcCfg): Preset[] {
  const ocultos = new Set(cfg.ocultos ?? []);
  return [
    ...(cfg.modelos ?? []).map((x) => ({ key: `meu:${x.id}`, nome: x.m.nome, grupo: x.grupo || 'Meus módulos', meu: true, make: () => fromModelo(x) })),
    ...PRONTOS.filter((p) => !ocultos.has(prontoKey(p))).map((p) => ({ key: `pronto:${prontoKey(p)}`, nome: p.nome, grupo: p.grupo, meu: false, make: () => fromPronto(p) })),
  ];
}
export const grupos = (L: Preset[]) => [...new Set(L.map((p) => p.grupo))];
