import { type Ajuste, catDe, type Extra, type LadoM, type Modulo3D, novoModulo, type Padroes3D, SOLTO, vestir } from '../../../api/src/design3d/engine';

/** Módulos prontos da biblioteca (depois de colocar, tudo muda no painel). Os da empresa vêm do servidor. */
export type Pronto = { k: string; grupo: string; nome: string; m: Partial<Modulo3D> & Pick<Modulo3D, 'tipo'>; id?: string; por?: string | null };
const G = { B: 'Balcões', C: 'Cantos', A: 'Aéreos e torres', O: 'Outros' };
export const PRONTOS: Pronto[] = [
  { k: 'p1', grupo: G.B, nome: 'Balcão 1 porta', m: { tipo: 'portas', l: 400, portas: 1 } },
  { k: 'p2', grupo: G.B, nome: 'Balcão 2 portas', m: { tipo: 'portas', l: 800, portas: 2 } },
  { k: 'pia', grupo: G.B, nome: 'Balcão de pia', m: { tipo: 'portas', nome: 'Balcao de pia', l: 1000, portas: 2, prateleiras: 0 } },
  { k: 'ab', grupo: G.B, nome: 'Balcão aberto', m: { tipo: 'portas', nome: 'Balcao aberto', l: 600, portas: 0 } },
  { k: 'g2', grupo: G.B, nome: '2 gavetões', m: { tipo: 'gavetas', nome: 'Balcao gavetao', l: 800, gavetas: 2 } },
  { k: 'g3', grupo: G.B, nome: '3 gavetas', m: { tipo: 'gavetas', l: 600, gavetas: 3 } },
  { k: 'g4', grupo: G.B, nome: '4 gavetas', m: { tipo: 'gavetas', l: 500, gavetas: 4 } },
  { k: 'mic', grupo: G.B, nome: 'Gaveta e micro-ondas', m: { tipo: 'gavetas', nome: 'Balcao micro-ondas', l: 660, gavetas: 1, vaoTopo: 480 } },
  { k: 'cl', grupo: G.C, nome: 'Balcão de canto em L', m: { tipo: 'portas', nome: 'Balcao canto', canto: 'L', l: 920, l2: 920 } },
  { k: 'cr', grupo: G.C, nome: 'Balcão canto reto', m: { tipo: 'portas', nome: 'Balcao canto reto', canto: 'reto', l: 1050, cego: 620, cegoLado: 'e', portas: 1, lado: 'd' } },
  { k: 'acl', grupo: G.C, nome: 'Aéreo de canto em L', m: { tipo: 'aereo', nome: 'Aereo canto', canto: 'L', l: 700, l2: 700 } },
  { k: 'acr', grupo: G.C, nome: 'Aéreo canto reto', m: { tipo: 'aereo', nome: 'Aereo canto reto', canto: 'reto', l: 850, cego: 420, cegoLado: 'e', portas: 1, lado: 'd' } },
  { k: 'a2', grupo: G.A, nome: 'Aéreo 2 portas', m: { tipo: 'aereo', l: 800 } },
  { k: 'a1', grupo: G.A, nome: 'Aéreo 1 porta', m: { tipo: 'aereo', l: 400, portas: 1 } },
  { k: 'a4', grupo: G.A, nome: 'Aéreo 4 portas', m: { tipo: 'aereo', l: 1600, portas: 4, divs: 1 } },
  { k: 'ni', grupo: G.A, nome: 'Nicho', m: { tipo: 'aereo', nome: 'Nicho', l: 800, a: 350, p: 300, portas: 0, prateleiras: 0 } },
  { k: 'to', grupo: G.A, nome: 'Torre', m: { tipo: 'aereo', nome: 'Torre', l: 600, a: 2100, p: 560, portas: 2, prateleiras: 4, rodape: 100 } },
  { k: 'ro', grupo: G.O, nome: 'Rodapé avulso', m: { tipo: 'rodape' } },
  { k: 'pe', grupo: G.O, nome: 'Painel solto', m: { tipo: 'pecas', nome: 'Painel', l: 600, a: 820, p: 15, extras: [{ id: 'p1', nome: 'Painel', ori: 'frente', mat: 'frente', w: 'L', h: 'A', d: 'E', x: '0', y: '0', z: '0', fita: ['e', 'd', 'c', 'b'], preso: true }] } },
];
/** Módulo novo. O do sistema já vem com os padrões da empresa; o salvo na biblioteca, do jeito que foi salvo. */
export const criar = (p: Pronto, n: number, pad: Padroes3D) => { const m = novoModulo(p.m.tipo, n, structuredClone(p.m)); return p.id ? m : vestir(m, catDe(m), pad); };
/** O rodapé avulso começa solto no ambiente; o resto, na parede. */
export const comecaSolto = (p: Pronto) => p.m.tipo === 'rodape' || p.m.parede === SOLTO;

/** O que o servidor guarda da biblioteca da empresa. */
export type Modelo = { id: string; grupo: string; por: string | null; em: string; m: Partial<Modulo3D> & Pick<Modulo3D, 'tipo' | 'nome'> };
export const deModelo = (x: Modelo): Pronto => ({ k: `meu:${x.id}`, id: x.id, grupo: x.grupo, nome: x.m.nome, m: x.m, por: x.por });

/** Peças que dá para acrescentar no módulo, já com a conta do lugar. */
type Nova = Omit<Extra, 'id'>;
const N = (nome: string, ori: Extra['ori'], mat: string, m: Partial<Nova>, fita: LadoM[], preso = true): Nova => ({ nome, ori, mat, w: 'L', h: 'A', d: 'P', x: '0', y: '0', z: '0', ...m, fita, preso });
export const PECAS: { t: string; x: Nova }[] = [
  { t: 'Prateleira', x: N('Prateleira', 'deitada', 'caixa', { w: 'L-2*E', d: 'P-70', x: 'E', y: 'A/2' }, ['f']) },
  { t: 'Divisória em pé', x: N('Divisoria', 'lado', 'caixa', { h: 'A-2*E', d: 'P-20', x: 'L/2-E/2', y: 'E' }, ['f']) },
  { t: 'Travessa em pé', x: N('Travessa', 'frente', 'frente', { w: 'L-2*E', h: '70', x: 'E', y: 'A-70', z: 'P-E' }, ['b']) },
  { t: 'Painel na frente', x: N('Painel', 'frente', 'frente', { z: 'P' }, ['e', 'd', 'c', 'b'], false) },
  { t: 'Painel atrás', x: N('Painel', 'frente', 'frente', { z: '-E' }, ['e', 'd', 'c', 'b'], false) },
  { t: 'Ripa', x: N('Ripa', 'frente', 'frente', { w: '40', z: 'P' }, ['e', 'd'], false) },
];
/** Nome de uma peça da caixa que foi tirada (só sobrou a chave dela). */
export function nomeChave(k: string): string {
  const fixo: Record<string, string> = { base: 'Base', topo: 'Topo', latE: 'Lateral esquerda', latD: 'Lateral direita', travF: 'Travessa da frente', travT: 'Travessa de trás', fundo: 'Fundo', fundo2: 'Fundo esquerdo', travF2: 'Travessa da frente (outro lado)', travT2: 'Travessa de trás (outro lado)', mont: 'Montante', cego: 'Frente fixa', pratVao: 'Prateleira do vão' };
  const m = /^(div|prat|porta|g)(\d+)(?:\.(\w+))?$/.exec(k);
  if (fixo[k] || !m) return fixo[k] ?? k;
  const g: Record<string, string> = { tampa: 'frente', latE: 'lateral esquerda', latD: 'lateral direita', frente: 'contra-frente', tras: 'contra de trás', fundo: 'fundo' };
  return m[1] === 'g' ? `Gaveta ${m[2]}: ${g[m[3]] ?? m[3]}` : `${{ div: 'Divisória', prat: 'Prateleira', porta: 'Porta' }[m[1] as 'div']} ${m[2]}`;
}
/** Junta uma mudança na peça k (null = volta a peça ao normal). */
export function ajustar(m: Modulo3D, k: string, a: Partial<Ajuste> | null): Partial<Modulo3D> {
  const { [k]: velho, ...resto } = m.aj ?? {};
  const n = a && Object.fromEntries(Object.entries({ ...velho, ...a }).filter(([, v]) => v !== undefined && v !== '')) as Ajuste;
  const aj = n && Object.keys(n).length ? { ...resto, [k]: n } : resto;
  return { aj: Object.keys(aj).length ? aj : undefined };
}
