/**
 * Visual (identidade) de cada empresa do CRM: cores, letras, cabeçalho e rodapé usados no orçamento,
 * no contrato e no Excel. Fica gravado nas opções da empresa (quoteOptions.look).
 *
 * O repositório é público: aqui só há cores e letras. Cabeçalho com CNPJ/endereço, logos e afins vêm do arquivo
 * que a própria empresa envia em "Visual da empresa" e ficam no banco.
 */
import type { CSSProperties } from 'react';
import { isLight, Options } from './model';

export type FontKey = 'inter' | 'montserrat' | 'raleway' | 'marcellus' | 'serif';
export type Look = {
  /** Modelo de partida (ou "arquivo" quando foi copiado de um PDF/imagem). */
  id: string;
  /** Fundo do cabeçalho com logo (quando não há a imagem do cabeçalho). */
  hdr: string;
  /** Títulos das tabelas (item, descrição, subtotal, formas de pagamento). */
  bar: string;
  /** Faixa AMBIENTES e linha do total geral. */
  sec: string;
  /** Valor do total geral. */
  tot: string;
  /** Quadro da data. */
  date: string;
  line: string;
  font: FontKey;
  title: FontKey;
  /** Descrição dos ambientes em maiúsculas / centralizada. */
  caps: boolean;
  center: boolean;
  /** Cabeçalho e rodapé prontos (imagem copiada do modelo da empresa), usados no lugar da logo com endereço. */
  banner?: string;
  footer?: string;
};

export const FONTS: Record<FontKey, [string, string]> = {
  inter: ['Inter', 'Inter, system-ui, sans-serif'],
  montserrat: ['Montserrat', 'Montserrat, system-ui, sans-serif'],
  raleway: ['Raleway', 'Raleway, system-ui, sans-serif'],
  marcellus: ['Marcellus (títulos)', '"Marcellus SC", Georgia, serif'],
  serif: ['Times New Roman', '"Times New Roman", "Liberation Serif", serif'],
};

export const LOOKS: [string, Look][] = [
  ['Azul-escuro (Paracatu Madeiras)', { id: 'paracatu', hdr: '#ffffff', bar: '#222a35', sec: '#222a35', tot: '#548235', date: '#ffffff', line: '#000000', font: 'inter', title: 'inter', caps: false, center: false }],
  ['Cinza-claro (MD Ambientes)', { id: 'md', hdr: '#f2f6f7', bar: '#e7e6e6', sec: '#e7e6e6', tot: '#548235', date: '#000000', line: '#737373', font: 'inter', title: 'inter', caps: true, center: true }],
  ['Areia (clássico)', { id: 'areia', hdr: '#eae5dc', bar: '#eae5dc', sec: '#eae5dc', tot: '#975243', date: '#000000', line: '#737373', font: 'montserrat', title: 'marcellus', caps: true, center: false }],
];
const preset = (id: string) => LOOKS.find(([, l]) => l.id === id)![1];

const isParacatu = (company: string) => /paracatu/i.test(company);

/** Visual da empresa: o que foi salvo; sem nada salvo, o modelo que já conhecemos dela; senão o clássico. */
export function lookOf(o: Options, company: string): Look {
  if (o.look) return { ...preset('areia'), ...o.look };
  if (isParacatu(company)) return { ...preset('paracatu') };
  if (/^md\b/i.test(company.trim())) return { ...preset('md') };
  return { ...preset('areia'), hdr: o.hdr };
}

/** Logo do cabeçalho: a clara sobre fundo escuro (se foi enviada), senão a normal. A do sistema é a da Paracatu, então só serve para ela. */
export const logoFor = (o: Options, look: Look, company: string): string | null =>
  (isLight(look.hdr) ? o.logo : o.logoLight || o.logo) || (isParacatu(company) ? '/logo.png' : null);

/** Cor da letra que dá para ler em cima do fundo. */
export const inkOn = (c: string) => (isLight(c) ? '#000000' : '#ffffff');

/** Cores e letras como variáveis de CSS, para a proposta e o contrato. */
export const lookVars = (l: Look) => ({
  '--mq-hdr': l.hdr, '--mq-hdr-t': inkOn(l.hdr), '--mq-bar': l.bar, '--mq-bar-t': inkOn(l.bar), '--mq-sec': l.sec, '--mq-sec-t': inkOn(l.sec),
  '--mq-tot': l.tot, '--mq-tot-t': inkOn(l.tot), '--mq-date': l.date, '--mq-date-t': inkOn(l.date), '--mq-line': l.line,
  '--mq-font': FONTS[l.font][1], '--mq-title': FONTS[l.title][1], '--mq-tw': l.title === 'marcellus' ? '400' : '700', '--mq-al': l.center ? 'center' : 'left',
}) as CSSProperties;

export const lookCss = (l: Look) => Object.entries(lookVars(l)).map(([k, v]) => `${k}:${v}`).join(';');
