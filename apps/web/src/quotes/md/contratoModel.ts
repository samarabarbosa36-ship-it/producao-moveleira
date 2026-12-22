/**
 * Contrato no jeito do app da MD: cláusulas editáveis com campos automáticos ({VALOR_TOTAL}, {PAGAMENTO}...),
 * quadro de garantia, testemunhas, pré-confirmação por WhatsApp e o espelho do orçamento como anexo.
 *
 * Importante: o repositório é público. Nada de CNPJ, CPF, conta ou PIX aqui: esses dados ficam no contrato
 * padrão de cada empresa (Configurações › Contrato padrão), gravado no banco.
 */
import { footerImg, imagesReady, imgRatio } from './files';
import { Look, lookCss } from './look';
import { Doc, fd, Item, NEN, INT0, num, Options, Pag, pay, payC, r2, R, tdy, tot, Versao } from './model';

export type Clausula = { t: string; b: string };
export type Template = {
  titulo: string; abertura: string; cidade: string; banco?: string;
  emp: { nome: string; cnpj: string; end: string; rep: string; repdoc: string };
  gar: string; cls: Clausula[]; mv?: number;
};
export type Testemunha = { n?: string; d?: string; x?: string };
export type CtState = {
  vid?: string; pi?: number; data?: string; fab?: string; mont?: string; skip?: number[]; skipV?: string;
  cls?: Clausula[]; gar?: string; wit?: Testemunha[]; witOn?: boolean; ok?: string; gen?: { d: string; t: number };
};

export const BL = '______________________';
export const TEND = ['Residencial', 'Comercial'];
export const OBM = ['Informar abaixo', 'Mesmo endereço do contratante'];
export const VARS = ['VALOR_TOTAL', 'PAGAMENTO', 'MATERIAIS', 'ACABAMENTOS', 'PRAZO_FABRICACAO', 'PRAZO_MONTAGEM', 'TABELA_GARANTIA', 'GARANTIA_PRAZO', 'ENDERECO_OBRA', 'CLIENTE', 'EMPRESA', 'CIDADE', 'DADOS_BANCARIOS'];

/** Contrato que já vem pronto (mesmas cláusulas do app da MD, sem os dados da empresa). */
export const CT_DEFAULT: Template = {
  titulo: 'CONTRATO COMERCIAL DE FABRICAÇÃO DE MÓVEIS SOB MEDIDA',
  emp: { nome: '', cnpj: '', end: '', rep: '', repdoc: '' },
  cidade: '',
  banco: '',
  abertura: 'As partes acima identificadas firmam o presente Contrato de Fabricação de Móveis Sob Medida, mediante as cláusulas seguintes:',
  gar: `Montagem/Regulagem | 90 dias | 5 anos | 5 anos | Fábrica
Projeto/Manutenção | 90 dias | 5 anos | 5 anos | Fábrica
Estrutura com vício ou defeito de fabricação | 90 dias | 5 anos | 5 anos | Fábrica
Puxadores | 180 dias | 5 anos | 5 anos | Fábrica
Dobradiças | 180 dias | 5 anos | 5 anos | Fábrica
Corrediças | 180 dias | 5 anos | 5 anos | Fábrica
Acessórios: kits para portas de correr | 180 dias | 5 anos | 5 anos | Fábrica`,
  cls: [
    { t: 'CLÁUSULA PRIMEIRA – DO OBJETO E DAS CONDIÇÕES DE PAGAMENTO', b: `1.1. Este contrato se refere à fabricação de móveis planejados a serem instalados em {ENDERECO_OBRA}.
1.2. O valor total contratado é de {VALOR_TOTAL}, pago da seguinte forma: {PAGAMENTO}.
1.3. Dados bancários para transferência e PIX:
{DADOS_BANCARIOS}
1.4. A Contratada poderá, por necessidade operacional ou conveniência administrativa, solicitar que o pagamento seja realizado em outra conta bancária de sua titularidade, previamente informada ao Contratante.` },
    { t: 'CLÁUSULA SEGUNDA – ESPECIFICAÇÕES DO MATERIAL', b: `2.1. Os móveis serão confeccionados em MDF melamínico, com rodapés em madeira de lei, conforme o padrão de construção de cada ambiente:
{MATERIAIS}
2.2. Puxadores, modelos e demais detalhes seguirão fielmente o projeto executivo aprovado.
2.3. Acabamentos de cada ambiente:
{ACABAMENTOS}
2.4. As cores e acabamentos seguirão fielmente o projeto executivo aprovado.
2.5. Estão inclusos no presente contrato apenas os itens expressamente previstos na Proposta Comercial e no Projeto Executivo aprovado pelo Contratante. Os vidros estarão inclusos exclusivamente quando especificados no Projeto Executivo e constantes no orçamento contratado. Quanto à iluminação, estão inclusos, como padrão, apenas os perfis metálicos destinados à futura instalação de fitas de LED, quando previstos no projeto. O fornecimento das fitas de LED, fontes, controladores, demais componentes elétricos e os respectivos serviços de instalação somente estarão inclusos quando expressamente especificados no Projeto Executivo e discriminados na Proposta Comercial. Da mesma forma, puxadores, corrediças, ferragens, portas com perfil de alumínio e quaisquer outros acessórios serão fornecidos exclusivamente quando previstos no Projeto Executivo e incluídos no orçamento aprovado pelo Contratante.
2.6. Não estão inclusos: eletrodomésticos, móveis soltos (camas, sofás, mesas etc.) e itens decorativos.
**Parágrafo único:** Alterações estruturais necessárias serão previamente informadas ao Contratante. Qualquer modificação solicitada pelo Contratante poderá gerar custo adicional, desde que aprovado previamente. O projeto executivo assinado integra este contrato para todos os fins.` },
    { t: 'CLÁUSULA TERCEIRA – ENCARGOS FISCAIS', b: '3.1. Todos os encargos fiscais oriundos desta contratação ficam de inteira responsabilidade da Contratada.' },
    { t: 'CLÁUSULA QUARTA – PRAZOS DE ENTREGA E EXECUÇÃO', b: `4.1. O processo ocorrerá nas seguintes fases:
    • **Fase 1 — Medição Técnica:** até 7 dias úteis após a confirmação de que a obra está apta para medição e após o envio das medidas dos eletrodomésticos.
    • **Fase 2 — Projeto Executivo:** prazo de até 15 dias após a medição técnica. O Contratante poderá solicitar alterações; cada rodada acrescenta até 10 dias úteis ao prazo total. A fabricação só será iniciada após aprovação final e assinatura do projeto executivo.
    • **Fase 3 — Fabricação:** prazo de até {PRAZO_FABRICACAO} dias úteis após a assinatura do projeto executivo. O prazo segue o calendário de feriados da cidade de {CIDADE}. A Contratada não se responsabiliza por paralisações decorrentes de eventos internos da fábrica, como greves ou interrupções técnicas.
    • **Fase 4 — Entrega:** até 7 dias úteis após o término da fabricação.
    • **Fase 5 — Montagem:** prazo de até {PRAZO_MONTAGEM} dias úteis por ambiente.
    • **Fase 6 — Pós-Montagem:** prazo de 30 dias úteis para ajustes finais. A conclusão será formalizada mediante assinatura do termo de entrega e conformidade.` },
    { t: 'CLÁUSULA QUINTA – MATERIAIS E FERRAMENTAS', b: '5.1. Todos os equipamentos, materiais e ferramentas necessários à execução serão fornecidos pela Contratada.' },
    { t: 'CLÁUSULA SEXTA – GARANTIAS', b: `6.1. A garantia segue o Código de Defesa do Consumidor (Lei 8.078/90).
6.2. {GARANTIA_PRAZO}
6.3. A garantia cobre exclusivamente o reparo gratuito de defeitos de fabricação, conforme quadro abaixo.
{TABELA_GARANTIA}` },
    { t: 'CLÁUSULA SÉTIMA – EXCLUSÕES DE GARANTIA', b: `7.1. Não haverá garantia nos seguintes casos:
    • Danos por acidentes, quedas, fogo, infiltrações, intempéries ou uso inadequado;
    • Modificações, reparos ou ajustes realizados por terceiros;
    • Uso incorreto, excesso de peso ou emprego diverso da finalidade do móvel;
    • Violação de componentes;
    • Alterações não previstas no pedido aprovado;
    • Manutenção e limpeza;
    • Danos provocados por objetos apoiados ou colocados indevidamente sobre o mobiliário.` },
    { t: 'CLÁUSULA OITAVA – DO FORO', b: '8.1. Fica eleito o foro da Comarca de {CIDADE} para solução de quaisquer questões oriundas deste contrato.' },
    { t: 'CLÁUSULA NONA – DA DESISTÊNCIA, RESCISÃO E PENALIDADES CONTRATUAIS', b: `9.1. Direito de Arrependimento (Art. 49 do CDC): Para contratações realizadas fora do estabelecimento comercial (on-line, ambiente virtual ou via WhatsApp), o Contratante poderá exercer o direito de arrependimento no prazo de até 7 (sete) dias corridos a contar da assinatura, com reembolso integral dos valores pagos, desde que a medição final e a ordem de produção não tenham sido autorizadas.
9.2. Rescisão por Iniciativa do Contratante (Sem Culpa da Contratada):
    9.2.1. Antes da Aprovação do Projeto Executivo e Medição Final: Retenção de 10% (dez por cento) sobre o valor total do contrato, a título de taxa administrativa e custos com elaboração de layout preliminar.
    9.2.2. Após Aprovação do Projeto Executivo e Antes do Início da Produção: Retenção de 20% (vinte por cento) sobre o valor total do contrato, destinada a cobrir despesas administrativas, comissionamento de vendas, reserva de taxa de cartão/meio de pagamento e detalhamento técnico executivo.
    9.2.3. Com a Produção Iniciada (Corte de Chapas, Encomenda ou Compra de Insumos Sob Medida): Retenção fixada em 50% (cinquenta por cento) do valor total do contrato ou cobrança integral dos custos industriais e operacionais efetivamente incorridos pela Contratada até a data do cancelamento (o que for maior). Na hipótese de optar pela cobrança dos custos incorridos excedentes a 50%, a Contratada apresentará ao Contratante as relativas ordens de corte, notas fiscais de compra de insumos e comprovantes de custos fabris.
    9.2.4. Após Entrega Parcial dos Materiais ou Início da Montagem: O cancelamento não desobrigará o Contratante do pagamento integral dos custos totais de fabricação, logística de transporte, horas de montagem efetuadas e eventuais despesas de desmontagem e recolhimento de materiais.
9.3. Procedimento Formal de Cancelamento: O pedido de desistência ou cancelamento deverá ser formalizado por escrito via e-mail oficial ou WhatsApp corporativo da {EMPRESA}. A solicitação formal só terá validade após a confirmação de recebimento e a consequente emissão do Termo de Distrato e Protocolo de Cancelamento por parte da Contratada.
9.4. Prazos para Reembolso: O estorno ou devolução dos saldos credores remanescentes (após aplicadas as deduções e retenções cabíveis) ocorrerá pela mesma modalidade de pagamento utilizada na compra, respeitados os seguintes prazos operacionais:
    a) Até 15 (quinze) dias úteis para cancelamentos ocorridos antes da elaboração do Projeto Executivo;
    b) Até 20 (vinte) dias úteis para cancelamentos ocorridos pós-projeto e pré-produção;
    c) Até 30 (trinta) dias úteis para cancelamentos com produção iniciada ou que dependam de estorno operacional perante credenciadoras de cartão de crédito.
9.5. Rescisão por Inadimplência do Contratante: Caso o Contratante permaneça inadimplente com o pagamento de qualquer parcela ou sinal acordado por prazo superior a 15 (quinze) dias corridos, a {EMPRESA} poderá rescindir o contrato de pleno direito, paralisar imediatamente as etapas de fabricação/montagem e aplicar a retenção estipulada na subcláusula 9.2 correspondente ao estágio em que o pedido se encontrar.
9.6. Rescisão e Penalidades por Descumprimento da Contratada:
    9.6.1. Rescisão Integral: Em caso de atraso injustificado na entrega e conclusão da montagem superior a 30 (trinta) dias úteis contados da data limite global de conclusão, o Contratante poderá optar pela rescisão do contrato por culpa da Contratada, fazendo jus à restituição integral dos valores pagos, corrigidos monetariamente, sem qualquer retenção.
    9.6.2. Multa Moratória por Atraso (Cláusula Penal Simétrica): Caso o Contratante prefira manter o contrato em caso de atraso na conclusão (englobando entrega e montagem), a Contratada arcará com multa moratória de 0,5% (meio por cento) por semana completa de atraso, calculada proporcionalmente sobre o valor total do contrato, limitada ao teto de 10% (dez por cento) do valor contratado.
9.7. Força Maior e Caso Fortuito: Motivos de força maior ou caso fortuito (como catástrofes naturais, greves gerais de transporte, pandemias ou interrupções graves no fornecimento de matéria-prima pelas usinas fabris devidamente comprovadas) suspenderão a contagem dos prazos contratuais sem a incidência de penalidades para nenhuma das partes.
9.8. Suspensão de Prazos por Inadequação do Local (Paralisação pelo Cliente): Os prazos de entrega e montagem serão automaticamente suspensos e prorrogados, sem ônus para a Contratada, caso o imóvel não apresente condições mínimas de recebimento (obra inacabada, ausência de pontos de água/energia elétrica, impedimento de acesso por regras de condomínio ou ausência do responsável no local para liberação do espaço).` },
    { t: 'CLÁUSULA DÉCIMA – DA FINALIZAÇÃO', b: '10.1. Considera-se o contrato finalizado após a assinatura do Termo de Aceite Final, confirmando que todo o mobiliário foi entregue e instalado corretamente.' },
    { t: 'CLÁUSULA DÉCIMA PRIMEIRA – ASSINATURAS', b: '' },
  ],
};

export const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o));

/** Contrato padrão da empresa (o do backup do app, se foi importado), completado com o que faltar. */
export function tplOf(o: Options): Template {
  const t = (o.ct ?? null) as Partial<Template> | null;
  if (!t || !Array.isArray(t.cls)) return clone(CT_DEFAULT);
  return { ...clone(CT_DEFAULT), ...t, emp: { ...CT_DEFAULT.emp, ...(t.emp ?? {}) } } as Template;
}

// ---------- números e datas por extenso ----------
const EU = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const ET = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const EH = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
const e999 = (n: number) => {
  if (n === 100) return 'cem';
  const h = Math.floor(n / 100), r = n % 100, o: string[] = [];
  if (h) o.push(EH[h]);
  if (r) o.push(r < 20 ? EU[r] : ET[Math.floor(r / 10)] + (r % 10 ? ' e ' + EU[r % 10] : ''));
  return o.join(' e ');
};
const eInt = (n: number) => {
  if (!n) return 'zero';
  const g = [n % 1000, Math.floor(n / 1000) % 1000, Math.floor(n / 1e6) % 1000], p: string[] = [];
  if (g[2]) p.push(g[2] === 1 ? 'um milhão' : e999(g[2]) + ' milhões');
  if (g[1]) p.push(g[1] === 1 ? 'mil' : e999(g[1]) + ' mil');
  if (g[0]) p.push(e999(g[0]));
  if (p.length < 2) return p.join('');
  const last = g[0] || g[1];
  const sep = last < 100 || last % 100 === 0 ? ' e ' : ' ';
  return p.slice(0, -1).join(' ') + sep + p[p.length - 1];
};
export const extenso = (v: number) => {
  v = r2(v);
  const i = Math.floor(v + 1e-9), c = Math.round((v - i) * 100), p: string[] = [];
  if (i) p.push(eInt(i) + (i === 1 ? ' real' : i % 1e6 === 0 ? ' de reais' : ' reais'));
  if (c) p.push(eInt(c) + (c === 1 ? ' centavo' : ' centavos'));
  return p.join(' e ') || 'zero reais';
};
export const RX = (v: number) => R(v) + ' (' + extenso(v) + ')';
const MESX = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const dExt = (s?: string) => { if (!s) return ''; const [y, m, d] = s.split('-'); return d + ' de ' + MESX[+m - 1] + ' de ' + y; };
const lst = (a: string[]) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' e ' + a[a.length - 1]);
export const digs = (s: unknown) => String(s ?? '').replace(/\D/g, '');
export const isPJ = (d: Doc) => digs(d.doc).length === 14;
export const tendOf = (d: Doc) => d.tend || (isPJ(d) ? 'Comercial' : 'Residencial');

// ---------- estado do contrato de cada orçamento ----------
const autoSkip = (v: Versao) => v.items.map((it, i) => (it.pad === NEN || /frete|transporte|deslocamento/i.test(it.amb || '') ? i : -1)).filter((i) => i >= 0);

/** Completa o estado do contrato (versão, forma de pagamento, prazos tirados do texto do prazo...). Não muda o original. */
export function ctOf(d: Doc): CtState {
  const c: CtState = clone((d.ct as CtState | undefined) ?? {});
  if (!d.vers.some((v) => v.id === c.vid)) c.vid = d.vers[d.av]?.id;
  if (!c.data) c.data = tdy();
  if (c.fab === undefined) { const m = /ENTREGA\D{0,12}(\d+)/i.exec(d.prazo || ''); c.fab = m ? m[1] : '60'; }
  if (c.mont === undefined) { const m = /MONTAGEM\D{0,12}(\d+)/i.exec(d.prazo || ''); c.mont = m ? m[1] : '5'; }
  const v = ctV(d, c);
  if (c.pi === undefined || c.pi >= v.pags.length) c.pi = 0;
  if (!c.skip || c.skipV !== v.id) { c.skip = autoSkip(v); c.skipV = v.id; }
  return c;
}
export const ctV = (d: Doc, c: CtState) => d.vers.find((v) => v.id === c.vid) ?? d.vers[d.av];
export const ctF = (d: Doc, c: CtState): Pag | undefined => ctV(d, c).pags[c.pi ?? 0];
export const fTot = (f: Pag, t: number) => (f.tipo === 'custom' ? payC(f, t).tc : pay(f, t).tc);
export const ctTot = (d: Doc, c: CtState) => { const v = ctV(d, c), f = ctF(d, c), t = tot(v); return f ? fTot(f, t) : t; };

export function payTxt(f: Pag | undefined, t: number) {
  if (!f) return 'conforme acordado entre as partes';
  const lc = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : '');
  if (f.tipo === 'custom') {
    const y = payC(f, t);
    return y.ms.map((x) => (x.n > 1 ? `${x.n} parcelas de ${RX(r2(x.a / x.n))}` : RX(x.a)) + (x.m ? ', ' + lc(x.m) : '')).join('; ');
  }
  const y = pay(f, t), m = f.meio ? ', via ' + f.meio : '';
  if (num(f.ent) >= 100) return RX(y.tc) + ', à vista, no ato da assinatura deste contrato' + m;
  if (num(f.ent) > 0) return `${RX(y.en)} de entrada, no ato da assinatura deste contrato; e o saldo de ${RX(r2(y.pc * y.n))} em ${y.n > 1 ? y.n + ' parcelas de ' + RX(y.pc) : '1 parcela'}${m}`;
  return `${y.n > 1 ? y.n + ' parcelas de ' + RX(y.pc) : RX(y.pc)}${m}`;
}

function groups(d: Doc, c: CtState, key: (it: Item) => string) {
  const v = ctV(d, c), sk = c.skip ?? [], G = new Map<string, string[]>();
  v.items.forEach((it, i) => {
    if (sk.includes(i) || !it.amb) return;
    const k = key(it);
    if (!k) return;
    if (!G.has(k)) G.set(k, []);
    G.get(k)!.push(it.amb.trim());
  });
  return [...G.entries()];
}
const abc = (j: number) => String.fromCharCode(97 + j);
const ctMat = (d: Doc, c: CtState) => {
  const g = groups(d, c, (it) => (it.pad && it.pad !== NEN ? it.pad : ''));
  return g.length ? g.map(([k, a], j) => `    ${abc(j)}) ${lst(a)}: ${k}.`).join('\n') : '    Conforme o projeto executivo aprovado.';
};
const ctAcab = (d: Doc, c: CtState) => {
  const g = groups(d, c, (it) => {
    const e = [it.ext].concat(it.exts ?? []).filter((x) => x && x !== NEN);
    if (!e.length) return '';
    let s = 'externo em MDF ' + lst(e);
    if (it.int === INT0 || it.int === it.ext) s += ', interno no mesmo acabamento';
    else if (it.int && it.int !== NEN) s += ', interno em MDF ' + it.int;
    return s;
  });
  return g.length ? g.map(([k, a], j) => `    ${abc(j)}) ${lst(a)}: acabamento ${k}.`).join('\n') : '    Conforme o projeto executivo aprovado.';
};
export const garSrc = (c: CtState, T: Template) => (c.gar !== undefined ? c.gar : T.gar);
export const garRows = (t: string) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean).map((x) => { const a = x.split('|').map((y) => y.trim()); while (a.length < 5) a.push(''); return a; });
export const garStr = (rows: string[][]) => rows.map((r) => r.map((x) => String(x).replace(/\|/g, '/').replace(/\n/g, ' ')).join(' | ')).join('\n');
function garFrase(c: CtState, T: Template) {
  const tt = [...new Set(garRows(garSrc(c, T)).map((r) => r[3]).filter(Boolean))];
  return tt.length === 1 ? `O período total de garantia é de ${tt[0]}, contado a partir da entrega, conforme o quadro abaixo.` : 'O período total de garantia de cada item consta do quadro abaixo, contado a partir da entrega.';
}
export function obraStr(d: Doc) {
  if (d.obm === OBM[1]) return d.end || BL;
  const p: string[] = [];
  if (d.ob_rua) p.push(d.ob_rua + (d.ob_num ? ', nº ' + d.ob_num : ''));
  else if (d.ob_num) p.push('nº ' + d.ob_num);
  if (d.ob_cond) p.push(d.ob_cond);
  if (d.ob_cid) p.push(d.ob_cid);
  if (d.ob_cep) p.push('CEP ' + d.ob_cep);
  return p.length ? p.join(', ') : BL;
}
export function ctVars(d: Doc, c: CtState, T: Template, cliente: string): Record<string, string> {
  const v = ctV(d, c);
  return {
    VALOR_TOTAL: RX(ctTot(d, c)), PAGAMENTO: payTxt(ctF(d, c), tot(v)), MATERIAIS: ctMat(d, c), ACABAMENTOS: ctAcab(d, c),
    PRAZO_FABRICACAO: c.fab || '___', PRAZO_MONTAGEM: c.mont || '___', CLIENTE: cliente || '___', GARANTIA_PRAZO: garFrase(c, T),
    ENDERECO_OBRA: obraStr(d), EMPRESA: T.emp.nome || 'Contratada', CIDADE: T.cidade || BL,
    DADOS_BANCARIOS: (T.banco || '').trim() ? (T.banco || '').split('\n').map((l) => '    ' + l.trim()).join('\n') : '    ' + BL,
  };
}

/** Uma linha do texto: troca {CAMPOS} e **negrito**. Devolve HTML já escapado. */
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
const fmtLine = (s: string, vars: Record<string, string>) =>
  esc(s).replace(/\{([A-Z_]+)\}/g, (m, k) => (vars[k] !== undefined ? esc(vars[k]) : m)).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

function garHTML(c: CtState, T: Template) {
  const L = garRows(garSrc(c, T));
  return `<table><tr><th style="text-align:left">Item</th><th>Garantia legal</th><th>Garantia contratual</th><th>Tempo total de garantia</th><th>Responsabilidade</th></tr>${L.map((r) => `<tr>${[0, 1, 2, 3, 4].map((k) => `<td${k ? '' : ' style="text-align:left"'}>${esc(r[k] || '')}</td>`).join('')}</tr>`).join('')}</table>`;
}

export type Block = { h: string; keep?: boolean };
/** O contrato em blocos (o gerador de páginas não corta um bloco no meio; título de cláusula fica com a 1ª linha). */
export function ctBlocks(d: Doc, c: CtState, T: Template, cliente: string, logo: string | null): Block[] {
  const E = T.emp, vars = ctVars(d, c, T, cliente), B: Block[] = [], pj = isPJ(d);
  B.push({ h: `${logo ? `<img class="lgc" alt="" src="${esc(logo)}">` : ''}<h1>${esc(T.titulo)}</h1>` });
  B.push({ h: `<p><span class="pl">CONTRATANTE:</span> ${esc(cliente || BL)}, ${pj ? 'pessoa jurídica inscrita no CNPJ' : 'inscrito(a) no CPF'} sob o nº ${esc(d.doc || BL)}, ${tendOf(d) === 'Comercial' ? 'com endereço comercial em' : 'residente em'} ${esc(d.end || BL)}${pj ? `, neste ato representada por ${esc(d.rep || BL)}, CPF nº ${esc(d.repdoc || BL)}` : ''}.</p>` });
  B.push({ h: `<p><span class="pl">CONTRATADA:</span> ${esc(E.nome || BL)}, inscrita no CNPJ sob o nº ${esc(E.cnpj || BL)}, com sede em ${esc(E.end || BL)}, neste ato representada por ${esc(E.rep || BL)}, CPF nº ${esc(E.repdoc || BL)}.</p>` });
  if (T.abertura) B.push({ h: `<p>${esc(T.abertura)}</p>` });
  (c.cls ?? T.cls).forEach((cl) => {
    B.push({ h: `<h3>${esc(cl.t)}</h3>`, keep: true });
    String(cl.b || '').split('\n').forEach((ln) => {
      if (ln.trim() === '{TABELA_GARANTIA}') { B.push({ h: garHTML(c, T) }); return; }
      ln.replace(/\{(MATERIAIS|ACABAMENTOS|DADOS_BANCARIOS)\}/g, (_m, k) => vars[k]).split('\n').forEach((x) => {
        if (!x.trim()) return;
        const ind = /^\s*/.exec(x)![0].length;
        B.push({ h: `<p${ind ? ` style="padding-left:${Math.min(4, Math.ceil(ind / 4)) * 18}px"` : ''}>${fmtLine(x.trim(), vars)}</p>` });
      });
    });
  });
  const wit = c.witOn === false ? '' : `<div class="wt">TESTEMUNHAS</div><div class="sig wg">${[0, 1].map((k) => { const w = (c.wit ?? [])[k] ?? {}; return `<div><b>TESTEMUNHA ${k + 1}</b><br>Nome: ${w.n ? esc(w.n) : BL}<br>CPF: ${w.d ? esc(w.d) : BL}${w.x ? '<br>' + esc(w.x) : ''}</div>`; }).join('')}</div>`;
  B.push({ h: `<p class="dt">${esc(T.cidade || BL)}, ${dExt(c.data)}.</p><div class="sig"><div><b>CONTRATANTE</b><br>${esc(cliente)}<br>${pj ? 'CNPJ' : 'CPF'}: ${esc(d.doc || '')}</div><div><b>CONTRATADA</b><br>${esc(E.nome)}<br>CNPJ: ${esc(E.cnpj)}</div></div>${wit}` });
  return B;
}

/** Mensagem para o cliente confirmar valor, pagamento e prazos antes do contrato. */
export function ctMsg(d: Doc, c: CtState, cliente: string, empresa: string) {
  const v = ctV(d, c), f = ctF(d, c), nm = (cliente || '').trim().split(/\s+/)[0] || 'tudo bem';
  const amb = v.items.filter((it, i) => it.amb && !(c.skip ?? []).includes(i)).map((it) => it.amb.trim());
  const falta: string[] = [];
  if (!cliente) falta.push('nome completo');
  if (!d.doc) falta.push('CPF (ou CNPJ, se for no nome da empresa)');
  if (!d.end) falta.push('endereço completo com CEP');
  if (obraStr(d) === BL) falta.push('endereço da obra (rua, número, condomínio, cidade e CEP)');
  return `Olá, ${nm}! Para prepararmos o seu contrato, confirme por favor os termos combinados:\n\n*Valor total:* ${R(ctTot(d, c))}\n*Forma de pagamento:* ${f ? f.nome + ' – ' + payTxt(f, tot(v)).replace(/ \([^)]*\)/g, '') : 'a definir'}\n${amb.length ? '*Ambientes:* ' + lst(amb) + '\n' : ''}*Prazos:* fabricação em até ${c.fab} dias úteis após a assinatura do projeto executivo e montagem em até ${c.mont} dias úteis por ambiente.\n${falta.length ? '\nPara o contrato, preciso também do seu ' + lst(falta) + '.\n' : ''}\nSe estiver tudo certo, é só responder *CONFIRMO*. Obrigado!\n${d.vend || ''} · ${empresa}`;
}

export const ctFileName = (cliente: string, c: CtState) => ('Contrato - ' + (cliente || 'cliente') + ' - ' + fd(c.data).replace(/\//g, '-')).replace(/[\\/:*?"<>|]/g, '');

/** Páginas A4 do contrato (rodapé com rubricas e número da página). O anexo é montado à parte. */
export async function ctSheets(host: HTMLElement, B: Block[], look: Look) {
  if (document.fonts?.ready) await document.fonts.ready;
  // Papel timbrado: o cabeçalho e o rodapé da empresa saem em todas as folhas.
  const side = 40, inner = 794 - 2 * side;
  const bh = Math.ceil((await imgRatio(look.banner)) * inner), fh = Math.ceil((await imgRatio(look.footer)) * inner);
  const topY = bh ? 24 + bh + 18 : 54, botY = fh ? fh + 22 : 26;
  const out: [HTMLElement, HTMLElement][] = [];
  let i = 0, guard = 0;
  const mk = () => {
    const sh = document.createElement('div');
    sh.className = 'mdq-sheet';
    sh.style.cssText = `width:794px;height:1122px;padding:${topY}px 64px 0;background:#fff;box-sizing:border-box;position:relative;overflow:hidden`;
    if (look.banner && bh) {
      const b = document.createElement('img');
      b.src = look.banner;
      b.style.cssText = `position:absolute;left:${side}px;top:24px;width:${inner}px;display:block`;
      sh.appendChild(b);
    }
    if (look.footer && fh) sh.appendChild(footerImg(look.footer, side));
    const ct = document.createElement('div');
    ct.className = 'mdq-ctd';
    ct.style.cssText = `${lookCss(look)};height:${1122 - topY - botY - 42}px;overflow:hidden`;
    sh.appendChild(ct);
    const ft = document.createElement('div');
    ft.style.cssText = `position:absolute;left:64px;right:64px;bottom:${botY}px;display:flex;justify-content:space-between;font:400 10px Inter,sans-serif;color:#737373;border-top:1px solid #ddd;padding-top:6px`;
    sh.appendChild(ft);
    host.appendChild(sh);
    return [sh, ct, ft] as const;
  };
  const add = (ct: HTMLElement, b: Block) => { const t = document.createElement('div'); t.innerHTML = b.h; const n = [...t.childNodes]; n.forEach((x) => ct.appendChild(x)); return n; };
  while (i < B.length && guard++ < 200) {
    const [sh, ct, ft] = mk();
    out.push([sh, ft]);
    let put = 0;
    while (i < B.length) {
      const grp = B[i].keep && i + 1 < B.length ? [B[i], B[i + 1]] : [B[i]];
      const nodes = grp.flatMap((b) => add(ct, b));
      if (ct.scrollHeight > ct.clientHeight + 1 && put) { nodes.forEach((x) => (x as ChildNode).remove()); break; }
      put += grp.length;
      i += grp.length;
    }
  }
  out.forEach(([, ft], k) => { ft.innerHTML = `<span>Rubricas: ________ ________</span><span>Contrato · página ${k + 1} de ${out.length}</span>`; });
  await imagesReady(host);
  return out.map((x) => x[0]);
}
