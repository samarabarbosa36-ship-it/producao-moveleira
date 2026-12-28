import { type Modulo3D, novoModulo } from '../../../api/src/design3d/engine';

/** Balcões prontos da biblioteca (depois de colocar, todas as medidas mudam no painel). */
export type Pronto = { k: string; nome: string; m: Partial<Modulo3D> & Pick<Modulo3D, 'tipo'> };
export const PRONTOS: Pronto[] = [
  { k: 'p1', nome: 'Balcão 1 porta', m: { tipo: 'portas', l: 400, portas: 1 } },
  { k: 'p2', nome: 'Balcão 2 portas', m: { tipo: 'portas', l: 800, portas: 2 } },
  { k: 'pia', nome: 'Balcão de pia', m: { tipo: 'portas', nome: 'Balcao de pia', l: 1000, portas: 2, prateleiras: 0 } },
  { k: 'g2', nome: '2 gavetões', m: { tipo: 'gavetas', nome: 'Balcao gavetao', l: 800, gavetas: 2 } },
  { k: 'g3', nome: '3 gavetas', m: { tipo: 'gavetas', l: 600, gavetas: 3 } },
  { k: 'g4', nome: '4 gavetas', m: { tipo: 'gavetas', l: 500, gavetas: 4 } },
];
export const criar = (p: Pronto, n: number) => novoModulo(p.m.tipo, n, p.m);
