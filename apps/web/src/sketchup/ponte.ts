import { type Modulo3D, type Projeto3D, SOLTO } from '../../../api/src/design3d/engine';
import type { Cor, Cota, PecaSkp } from './geo';

/** Conversa com o plugin (Ruby) dentro do SketchUp. */
/** Só o jeito de mostrar no SketchUp: não muda peça nenhuma. */
export type Vista = { aberto?: boolean; semFrente?: boolean; cotas?: boolean };
export type Cfg = Omit<Projeto3D, 'mods' | 'sala'> & { vista?: Vista };
/** O que fica guardado no arquivo do SketchUp: de que projeto do sistema ele é, e as escolhas do projeto. */
export type NoArquivo = { id: string; code: string; cfg: Cfg };
export type Lido = { m: Modulo3D; x: number; y: number; z: number; r: number; torto: boolean };
export type Estado = { titulo: string; projeto: NoArquivo | null; cores: string[]; mods: Lido[]; sel: string[]; peca: string | null };
export type Trocado = { id: string; m: Modulo3D; pecas: PecaSkp[]; /** Quanto sobe (mm). */ sobe?: number; /** Desentorta, com este giro. */ reto?: number };
export type Pedido =
  | { a: 'estado' } | { a: 'abrir'; url: string } | { a: 'apagar' | 'escolher'; ids: string[] }
  | { a: 'colocar'; nome: string; m: Modulo3D; pecas: PecaSkp[]; cores: Cor[] }
  | { a: 'trocar'; nome: string; mods: Trocado[]; cores: Cor[]; projeto?: NoArquivo; junto?: boolean }
  | { a: 'cotas'; k: string; linhas: Cota[] } | { a: 'projeto'; projeto: NoArquivo; junto?: boolean } | { a: 'rodapes'; k: string; pecas: PecaSkp[]; cores: Cor[] };
type Recebido = { a: 'estado'; v: string; e: Estado } | { a: 'erro'; txt: string } | { a: 'ir'; aba: string };
declare global { interface Window { sketchup?: { pm?: (t: string) => void }; pmRecebe?: (x: Recebido) => void } }
export const noSketchUp = () => typeof window.sketchup?.pm === 'function';
export const pedir = (x: Pedido) => window.sketchup?.pm?.(JSON.stringify(x));

const r1 = (v: number) => Math.round(v * 10) / 10;
/** Módulo com o lugar dele em planta (y da planta vai para a frente; no SketchUp ele vai para trás). */
export const comLugar = (l: Lido): Modulo3D => ({ ...l.m, parede: SOLTO, s: 0, x: r1(l.x), y: r1(-l.y) || 0, r: ((r1(-l.r) % 360) + 360) % 360, rodape: r1(l.z) });
/** Sem o lugar, que é o do SketchUp. */
export const semLugar = ({ x: _x, y: _y, r: _r, ...m }: Modulo3D): Modulo3D => ({ ...m, parede: SOLTO, s: 0 });
