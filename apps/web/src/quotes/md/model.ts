/**
 * Orçamento no jeito do app "Orçamentos · MD Ambientes" do Michael: versões, ambientes com acabamentos,
 * portas, gavetas, puxadores, acessórios, valor com acréscimo de negociação e várias formas de pagamento.
 * As contas e os textos da proposta seguem as mesmas regras do app original.
 */

import type { CalcAmb, CalcCfg } from '../calc/calcModel';
import type { Look } from './look';

export type Porta = { tipo: string; mat: string; acab: string; dob: string; amort: boolean; acess: string };
export type Acc = { n: string; v: string; q: string };
export type Item = {
  amb: string; fita: string; ext: string; exts?: string[]; int: string; pad: string; portas: Porta[]; gavs: string[]; puxs: string[];
  accs?: Acc[]; led: string; ext2: string; valor: string; acr: string;
  /** Módulos da calculadora (quando o valor saiu de "Calcular por módulos"). */
  calc?: CalcAmb; calcCusto?: number;
  /** Imagens do ambiente guardadas no orçamento (vista 3D e foto realista da IA). */
  imgs?: { id: string; kind: '3d' | 'ia' }[];
};
export type Mom = { m: string; t: string; v: string; n: string };
export type Pag = { nome: string; desc: string; ent?: string; parc?: string; meio?: string; tipo?: 'custom'; moms?: Mom[] };
export type Versao = { id: string; nome: string; data: string; items: Item[]; pags: Pag[] };
export type Doc = {
  mdId?: string; proj: string; contato: string; vend: string; vtel: string; data: string; val: string; prazo: string; obs: string;
  vers: Versao[]; av: number;
  // Dados do contrato (parte 2)
  doc?: string; end?: string; tend?: string; obm?: string; ob_rua?: string; ob_num?: string; ob_cond?: string; ob_cid?: string; ob_cep?: string; rep?: string; repdoc?: string;
  ct?: Record<string, unknown>;
};
export type Options = {
  ext: string[]; pad: string[]; pux: string[]; acc: { n: string; v: string }[]; alu: string[]; pay: Pag[]; prz: string[];
  hdr: string; logo?: string; logoLight?: string; ct?: unknown;
  /** Visual da empresa (cores, letras, cabeçalho e rodapé). Vazio = o modelo padrão dela. */
  look?: Look;
  /** Preços e fator da calculadora por módulos. */
  calc?: Partial<CalcCfg>;
};

export const NEN = 'Nenhum';
export const INT0 = 'Igual ao externo';
export const COR = ['Não tem', 'Corrediças telescópicas Häfele H45S', 'Corrediças ocultas Häfele Matrix GT2'];
export const DOB = ['Nenhuma', 'Metalá 110 Häfele, fechamento amortecido', 'Metalá 110 Häfele, fechamento comum'];
export const LED = ['Não tem', 'Somente canaletas para LED', 'Iluminação LED, instalação por conta da empresa', 'Iluminação LED, instalação por conta do cliente'];
export const PT = ['Não tem', 'Porta de giro', 'Porta de correr', 'Porta basculante'];
export const MATP = ['MDF', 'Alumínio com vidro'];
export const FITA = ['Não informar', 'Fita ABS 1mm com colagem PO a quente', 'Fita PVC 0,45mm com colagem PO'];
export const MT = ['%', 'R$', 'R$ por parcela', 'Saldo restante'];
export const PRZB = 'PRAZO DE ENTREGA 60 DIAS ÚTEIS, + PRAZO DE MONTAGEM 5 DIAS ÚTEIS PARA CADA AMBIENTE EM MÉDIA';

/** Listas que já vêm cadastradas (todas podem ser renomeadas ou excluídas em Configurações). */
export const DEFAULT_OPTIONS: Options = {
  ext: ['Poente Tear', 'Alva', 'Branco TX'],
  pad: ['Nenhum', 'Interior e exterior 15mm', 'Interior 15mm, frentes e tamponamentos 18mm'],
  pux: ['Seixo Zen G cor Otone Vechio', 'Orion 55mm Gold escovado'],
  acc: [], alu: [],
  pay: [{ nome: 'À vista', desc: '7', ent: '100', parc: '1', meio: '' }, { nome: 'Entrada 50% + saldo no cartão', desc: '0', ent: '50', parc: '12', meio: 'Cartão' }],
  prz: [PRZB],
  hdr: '#eae5dc',
};

export const uid = () => Math.random().toString(36).slice(2, 9);
export const U = (s: unknown) => String(s ?? '').toUpperCase();
export const tdy = () => new Date().toLocaleDateString('sv-SE');
export const fd = (s?: string) => (s ? s.split('-').reverse().join('/') : '');
export const r2 = (n: number) => Math.round(n * 100) / 100;
export const R = (n: number) => 'R$ ' + n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const pct = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
export const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export function num(v: unknown) {
  let s = String(v ?? '').trim();
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}
const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o));

export const nPorta = (): Porta => ({ tipo: PT[0], mat: MATP[0], acab: '', dob: DOB[1], amort: true, acess: '' });
export function nIt(o: Options): Item {
  return { amb: '', fita: FITA[0], ext: o.ext[0] ?? NEN, int: INT0, pad: o.pad[1] ?? o.pad[0] ?? NEN, portas: [nPorta()], gavs: [COR[0]], puxs: [], led: LED[0], ext2: '', valor: '', acr: '' };
}
export const nVer = (o: Options, nome = ''): Versao => ({ id: uid(), nome, data: tdy(), items: [nIt(o)], pags: clone(o.pay.slice(0, 2)) });
export function nDoc(o: Options, vend = '', vtel = ''): Doc {
  return { proj: '', contato: '', vend, vtel, data: tdy(), val: '15', prazo: o.prz[0] ?? PRZB, obs: '', vers: [nVer(o)], av: 0 };
}

/** Junta as listas guardadas com as que vêm prontas (lista que nunca foi mexida usa a pronta). */
export function withDefaults(o: Partial<Options> | null | undefined): Options {
  const x = (o ?? {}) as Partial<Options>;
  return {
    ext: x.ext ?? DEFAULT_OPTIONS.ext, pad: x.pad ?? DEFAULT_OPTIONS.pad, pux: x.pux ?? DEFAULT_OPTIONS.pux, acc: x.acc ?? [], alu: x.alu ?? [],
    pay: x.pay ?? DEFAULT_OPTIONS.pay, prz: x.prz ?? DEFAULT_OPTIONS.prz, hdr: x.hdr || DEFAULT_OPTIONS.hdr, logo: x.logo, logoLight: x.logoLight, ct: x.ct, calc: x.calc, look: x.look,
  };
}

// ---------- Contas ----------

export const accT = (i: Item) => r2((i.accs ?? []).reduce((a, x) => a + num(x.v) * (num(x.q) || 0), 0));
/** Valor do ambiente: o valor digitado mais o acréscimo de negociação (para dar o desconto depois) e os acessórios. */
export function sub(i: Item) {
  const v = num(i.valor), a = num(i.acr);
  return r2((a > 0 && a < 100 ? v / (1 - a / 100) : v) + accT(i));
}
export const tot = (v: Versao) => r2(v.items.reduce((a, i) => a + sub(i), 0));

export function pay(f: Pag, t: number) {
  const d = Math.max(-99, Math.min(99, num(f.desc)));
  const base = r2(d < 0 ? t / (1 + d / 100) : t * (1 - d / 100));
  const en = r2((base * num(f.ent)) / 100), sd = r2(base - en), n = Math.max(1, Math.round(num(f.parc)) || 1), pc = r2(sd / n);
  return { base, en, sd, n, pc, tc: r2(en + pc * n) };
}
export function payC(f: Pag, t: number) {
  const d = Math.max(-99, Math.min(99, num(f.desc)));
  const base = r2(d < 0 ? t / (1 + d / 100) : t * (1 - d / 100));
  const nn = (x: Mom) => Math.max(1, Math.round(num(x.n)) || 1);
  const ms = (f.moms ?? []).map((x) => {
    const n = nn(x);
    const a = x.t === '%' ? r2((base * num(x.v)) / 100) : x.t === 'R$ por parcela' ? r2(num(x.v) * n) : x.t === 'Saldo restante' ? 0 : r2(num(x.v));
    return { m: x.m, t: x.t, n, p: x.t === '%' ? num(x.v) : null, a };
  });
  const so = r2(ms.reduce((a, x) => a + x.a, 0));
  ms.forEach((x) => { if (x.t === 'Saldo restante') x.a = Math.max(0, r2(base - so)); });
  const tc = r2(ms.reduce((a, x) => a + x.a, 0));
  return { base, ms, tc, dif: r2(base - tc) };
}
export const payTotal = (f: Pag, t: number) => (f.tipo === 'custom' ? payC(f, t).tc : pay(f, t).tc);
export const momLab = (x: { m: string; p: number | null }) => (x.m || 'Pagamento') + (x.p !== null ? ` (${String(x.p).replace('.', ',')}%)` : '');
export const momVal = (x: { n: number; a: number }) => (x.n > 1 ? `${x.n} x de ${R(r2(x.a / x.n))}` : R(x.a));
const difTxt = (y: { dif: number }) => (Math.abs(y.dif) < 0.01 ? 'A soma fecha com o total.' : y.dif > 0 ? `Faltam ${R(y.dif)} para fechar o total.` : `Passou ${R(-y.dif)} do total.`);

/** Linhas da tabela de cada forma de pagamento: [texto, valor (número ou texto), negrito]. */
export function payRows(f: Pag, t: number): [string, number | string, boolean?][] {
  const r: [string, number | string, boolean?][] = [];
  const d = num(f.desc), ab = String(f.desc).replace('-', '');
  if (f.tipo === 'custom') {
    const y = payC(f, t);
    if (d) r.push([d > 0 ? `Total com ${ab}% de desconto` : `Total com acréscimo de ${ab}%`, y.base]);
    y.ms.forEach((x) => r.push([momLab(x), x.n > 1 ? momVal(x) : x.a]));
    r.push(['TOTAL', y.tc, true]);
    return r;
  }
  const y = pay(f, t);
  if (num(f.ent) >= 100) {
    r.push(['Total à vista' + (d > 0 ? ` (${ab}% de desconto)` : d < 0 ? ` (acréscimo de ${ab}%)` : ''), y.tc, true]);
    return r;
  }
  if (d) r.push([d > 0 ? `Total com ${ab}% de desconto` : `Total com acréscimo de ${ab}%`, y.base]);
  if (num(f.ent) > 0) r.push([`Entrada ${f.ent}%`, y.en]);
  r.push([`Saldo em ${y.n}x ${f.meio ?? ''}`.trim(), `${y.n} x de ${R(y.pc)}`]);
  r.push(['TOTAL', y.tc, true]);
  return r;
}

export function calcI(it: Item) {
  const v = num(it.valor), a = num(it.acr);
  let s: string;
  if (!v) s = 'Informe o valor do ambiente.';
  else if (a <= 0) s = 'Sem acréscimo: o ambiente entra por ' + R(v) + '.';
  else if (a >= 100) s = 'O acréscimo precisa ser menor que 100%.';
  else {
    const f = r2(v / (1 - a / 100) );
    s = `${R(v)} ÷ ${pct((100 - a) / 100)} = ${R(f)} (acréscimo de ${R(r2(f - v))}). Conferência: ${pct(a)}% de desconto sobre ${R(f)} = ${R(r2(f * (1 - a / 100)))}.`;
  }
  return s + (accT(it) > 0 ? ` Acessórios: ${R(accT(it))} (valor de venda, sem acréscimo). Total do ambiente: ${R(sub(it))}.` : '');
}
export function calcF(f: Pag, t: number) {
  if (f.tipo === 'custom') {
    if (!t) return 'Informe os valores dos ambientes.';
    const y = payC(f, t);
    return `Total da forma: ${R(y.base)}. Soma dos momentos: ${R(y.tc)}. ${difTxt(y)}`;
  }
  const y = pay(f, t), d = num(f.desc);
  const h = !t ? 'Informe os valores dos ambientes.' : d < 0 ? `${R(t)} ÷ ${pct((100 + d) / 100)} = ${R(y.base)} (acréscimo de ${R(r2(y.base - t))})` : d > 0 ? `${R(t)} − ${pct(d)}% = ${R(y.base)}` : `Sem desconto nem acréscimo: ${R(y.base)}`;
  return h + (t ? ` · o cliente paga ${R(y.tc)} no total.` : '');
}

/** Texto guardado todo em maiúsculas (resumo da calculadora) para letras normais, mantendo as siglas. */
export function soft(s: string) {
  if (s.length < 4 || s !== s.toUpperCase()) return s;
  return s.toLowerCase()
    .replace(/\b(mdf|mdp|led|abs|pvc|tv|tx|cnc|rgb)\b/g, (x) => x.toUpperCase())
    .replace(/(\d)x(?=\d)/g, '$1 × ')
    .replace(/(^|[;.] | - )(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());
}

/** Texto de cada ambiente na proposta: em maiúsculas, como no app original, ou em letras normais. */
export function desc(i: Item, caps = true) {
  const k = caps ? U : (s: unknown) => soft(String(s ?? '').trim());
  const ex = [i.ext].concat(i.exts ?? []).filter((x) => x && x !== NEN).map(k);
  const hi = !!i.int && i.int !== INT0 && i.int !== NEN && i.int !== i.ext;
  const f1 = ex.length ? 'MDF ' + ex.join(' e ') + (hi ? ' (interno ' + k(i.int) + ')' : '') : hi ? 'Interno ' + k(i.int) : '';
  const p = f1 ? [f1] : [];
  if (i.fita && i.fita !== FITA[0]) p.push(k(i.fita));
  if (i.pad && i.pad !== NEN) p.push(k(i.pad));
  i.gavs.forEach((g) => { if (g !== COR[0]) p.push('Gavetas com ' + (caps ? g : g.charAt(0).toLowerCase() + g.slice(1))); });
  i.portas.forEach((o) => {
    if (o.tipo === PT[0]) return;
    let t = (o.tipo === PT[1] ? 'Portas de giro' : o.tipo === PT[2] ? 'Portas de correr' : 'Portas basculantes') + (o.mat === MATP[1] ? ' com esquadria de alumínio e vidro' + (o.acab ? ' (' + k(o.acab) + ')' : '') : '');
    if (o.tipo === PT[1] && o.dob !== DOB[0]) t += ', dobradiças ' + k(o.dob);
    if (o.tipo === PT[2] && o.amort) t += ', com abertura e fechamento amortecidos';
    if (o.tipo === PT[3] && o.acess) t += ', ' + k(o.acess);
    p.push(t);
  });
  if (i.puxs.length) p.push('Puxadores ' + i.puxs.map(k).join(' e '));
  if (i.led && i.led !== LED[0]) p.push(k(i.led));
  if (i.ext2) p.push(k(i.ext2));
  const ac = (i.accs ?? []).filter((x) => x.n && num(x.q) > 0);
  if (ac.length) p.push('Acessórios: ' + ac.map((x) => num(x.q) + 'x ' + k(x.n)).join(', '));
  const r = p.join(' - ');
  return { n: k(i.amb), r: caps ? U(r) : r };
}

export function until(d: Doc, v: Versao) {
  const x = new Date((v.data || d.data) + 'T12:00:00');
  if (isNaN(x.getTime())) return '';
  x.setDate(x.getDate() + Math.round(num(d.val)));
  return x.toISOString().slice(0, 10);
}

/** Itens que o sistema guarda (lista, aprovação, valor do cartão): os ambientes da versão escolhida. */
export function toItems(d: Doc) {
  const v = d.vers[d.av] ?? d.vers[0];
  if (!v) return [];
  return v.items
    .filter((it) => it.amb.trim() || num(it.valor) || accT(it))
    .map((it, k) => { const x = desc(it); return { title: it.amb.trim() || `Item ${k + 1}`, description: x.r || null, quantity: 1, unitPrice: sub(it) }; });
}

/** Texto para colar no WhatsApp (botão "Copiar texto"). */
export function plain(d: Doc, cliente: string, empresa: string) {
  const v = d.vers[d.av], t = tot(v);
  let s = `*${U(empresa)}* - Orçamento\nCliente: ${cliente}\nData: ${fd(v.data || d.data)}\n${v.nome ? 'Versão: ' + v.nome + '\n' : ''}\n`;
  v.items.forEach((it, i) => { const x = desc(it); s += `${i + 1}. ${x.n} - ${x.r}\n   ${R(sub(it))}\n`; });
  s += `\n*TOTAL: ${R(t)}*\n\n`;
  v.pags.forEach((f, k) => {
    if (f.tipo === 'custom') {
      const y = payC(f, t);
      s += `Opção ${k + 1} - ${f.nome}:\n` + y.ms.map((x) => `  - ${x.m || 'Pagamento'}: ${R(x.a)}`).join('\n') + `\n  Total: ${R(y.tc)}\n`;
      return;
    }
    const y = pay(f, t);
    s += `Opção ${k + 1} - ${f.nome}: ` + (num(f.ent) >= 100 ? R(y.base) : (num(f.ent) > 0 ? 'entrada ' + R(y.en) + ' + ' : '') + y.n + 'x de ' + R(y.pc) + ' ' + (f.meio ?? '') + ' (total ' + R(y.tc) + ')') + '\n';
  });
  s += `\n${d.prazo}\nValidade: ${d.val} dias`;
  return s;
}

// ---------- Dados antigos e importação do backup do app ----------

const OLD: Record<string, string> = { Telescópica: COR[1], Oculta: COR[2] };
const POR = ['Nenhuma', 'Porta de correr em alumínio com vidro', 'Porta de abrir com esquadria de alumínio e vidro'];

/** Arruma um ambiente salvo pelas versões antigas do app (mesmas regras do app original). */
export function normItem(raw: any, v2: boolean): Item {
  const i = { ...raw };
  if (OLD[i.corr]) i.corr = OLD[i.corr];
  if (i.pc === undefined) { i.pc = i.porta === POR[1]; i.pcAl = i.pc; i.pg = i.porta === POR[2]; i.pcAc = ''; i.pgAc = ''; }
  if (!i.puxs) i.puxs = i.pux ? [i.pux] : [];
  if (!v2) { const a = num(i.acr), b = num(i.valor); if (a && a + b > 0) i.acr = String(r2((a / (a + b)) * 100)).replace('.', ','); }
  if (!i.portas) {
    const L: Porta[] = [];
    if (i.dob && i.dob !== DOB[0]) L.push({ ...nPorta(), tipo: PT[1], dob: i.dob });
    if (i.pc) L.push({ ...nPorta(), tipo: PT[2], mat: i.pcAl ? MATP[1] : MATP[0], acab: i.pcAc || '', amort: i.amort !== false });
    if (i.pg) L.push({ ...nPorta(), tipo: PT[1], mat: MATP[1], acab: i.pgAc || '', dob: DOB[0] });
    i.portas = L.length ? L : [nPorta()];
  }
  if (!i.gavs) i.gavs = [i.corr && i.corr !== 'Nenhuma' && i.corr !== COR[0] ? i.corr : COR[0]];
  return {
    amb: String(i.amb ?? ''), fita: i.fita ?? FITA[0], ext: i.ext ?? NEN, exts: Array.isArray(i.exts) ? i.exts : [], int: i.int ?? INT0, pad: i.pad ?? NEN,
    portas: i.portas, gavs: i.gavs, puxs: i.puxs, accs: Array.isArray(i.accs) ? i.accs : [], led: i.led ?? LED[0], ext2: String(i.ext2 ?? ''),
    valor: String(i.valor ?? ''), acr: String(i.acr ?? ''),
  };
}

/** Um orçamento do backup do app ("state.quotes[]") no formato do sistema. */
export function fromBackup(q: any, v2: boolean): { cliente: string; doc: Doc } {
  const vers: Versao[] = (Array.isArray(q.vers) ? q.vers : []).map((v: any) => {
    const pags: Pag[] = v.pags ?? (() => { const p = v.pag || { avista: '7', entrada: '50', parc: '12' }; return [{ nome: 'À vista', desc: p.avista, ent: '100', parc: '1', meio: '' }, { nome: 'Entrada + saldo no cartão', desc: '0', ent: p.entrada, parc: p.parc, meio: 'Cartão' }]; })();
    return { id: v.id || uid(), nome: v.nome ?? '', data: v.data || q.data || tdy(), items: (v.items ?? []).map((i: any) => normItem(i, v2)), pags };
  });
  const doc: Doc = {
    mdId: q.id, proj: q.proj ?? '', contato: q.contato ?? '', vend: q.vend ?? '', vtel: q.vtel ?? '', data: q.data || tdy(), val: String(q.val ?? '15'),
    prazo: q.prazo ?? PRZB, obs: q.obs ?? '', vers: vers.length ? vers : [], av: Math.min(Math.max(0, q.av ?? 0), Math.max(0, vers.length - 1)),
  };
  for (const k of ['doc', 'end', 'tend', 'obm', 'ob_rua', 'ob_num', 'ob_cond', 'ob_cid', 'ob_cep', 'rep', 'repdoc'] as const) if (q[k]) doc[k] = String(q[k]);
  if (q.ct) doc.ct = q.ct;
  return { cliente: String(q.cliente ?? '').trim(), doc };
}

/** Orçamento antigo do sistema (só itens com descrição): vira uma versão com um ambiente por item. */
export function fromItems(items: { title: string; description: string | null; quantity: number; unitPrice: number }[], o: Options, vend: string, vtel: string): Doc {
  const d = nDoc(o, vend, vtel);
  if (items.length) {
    d.vers[0].items = items.map((i) => ({
      ...nIt(o), amb: i.title, ext: NEN, int: NEN, pad: NEN, ext2: (i.description ?? '').replace(/\s*\n\s*/g, ' - '),
      valor: String(r2(i.quantity * i.unitPrice)).replace('.', ','),
    }));
  }
  return d;
}

/** Junta as listas do backup com as da empresa (sem repetir). */
export function mergeOptions(cur: Options, st: any): Options {
  const o = clone(cur);
  const add = <T,>(L: T[], xs: T[] | undefined) => (xs ?? []).forEach((x) => { if (!L.some((y) => JSON.stringify(y) === JSON.stringify(x))) L.push(x); });
  const so = st?.opt ?? {};
  add(o.ext, so.ext); add(o.pad, so.pad); add(o.pux, so.pux); add(o.acc, so.acc); add(o.alu, so.alu); add(o.pay, so.pay); add(o.prz, so.prz);
  if (st?.cfg?.hdr) o.hdr = st.cfg.hdr;
  if (so.ct && !o.ct) o.ct = so.ct;
  return o;
}

/** Contraste: cabeçalho claro usa logo escura. */
export const isLight = (c: string) => {
  const n = parseInt(c.slice(1), 16);
  return ((((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) / 255) > 0.6;
};

export const waLink = (n: string, t?: string) => {
  let d = String(n || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length && d.length <= 11 && !d.startsWith('55')) d = '55' + d;
  return d.length >= 10 ? 'https://wa.me/' + d + (t ? '?text=' + encodeURIComponent(t) : '') : '';
};
