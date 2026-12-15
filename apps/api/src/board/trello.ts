/**
 * Leitura do JSON exportado do Trello (Menu do quadro › Imprimir, exportar e compartilhar › Exportar como JSON).
 * Só transforma os dados; quem grava no banco é o BoardService.
 */

export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Lista de concluídos: "CONCLUIDO 01/2024", "Concluído em 11/26", "conlcuido 07/222", "Cocluido 11/24"... */
export const isDoneList = (name: string) => /^(conc|conl|cocl)/.test(norm(name));

/** Mês da lista de concluídos (dia 15 do mês), ou null. */
export function doneListMonth(name: string): Date | null {
  const m = /(\d{1,2})\s*\/\s*(\d{2,4})/.exec(name);
  if (!m) return null;
  const month = Number(m[1]);
  let y = m[2];
  if (y.length === 3) y = y.slice(0, 2); // "07/222" = 07/22
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  if (month < 1 || month > 12 || year < 2015 || year > 2100) return null;
  return new Date(Date.UTC(year, month - 1, 15));
}

/** Data em que o cartão foi criado no Trello (os 8 primeiros dígitos do id são o horário em segundos). */
export function trelloCreatedAt(id: string | null | undefined): Date | null {
  if (!id || !/^[0-9a-f]{24}$/i.test(id)) return null;
  return new Date(parseInt(id.slice(0, 8), 16) * 1000);
}

/**
 * Mês de conclusão pelo nome da lista ("Concluídos 10/2019"), mas só se o cartão já existia nesse mês:
 * a equipe às vezes joga um cartão novo numa lista antiga de concluídos, e aí ele ficaria "concluído em 2019".
 */
export function doneMonthFor(listName: string, trelloId: string | null | undefined): Date | null {
  const m = doneListMonth(listName);
  const created = trelloCreatedAt(trelloId);
  if (m && created && m.getTime() < Date.UTC(created.getUTCFullYear(), created.getUTCMonth(), 1)) return null;
  return m;
}

/** "PROJETO EXECUTIVO (VITTOR)" -> nome "PROJETO EXECUTIVO", responsáveis ["VITTOR"]. */
export function splitListName(name: string): { name: string; owners: string[] } {
  const owners: string[] = [];
  const m = /\(([^)]*)\)/.exec(name);
  if (m) {
    for (const part of m[1].split(/,|\se\s|\+|\//i)) {
      const p = part.trim();
      if (p && !/^vendedor$/i.test(p)) owners.push(p);
    }
  }
  // Nome após o parêntese costuma ser lembrete ("Juntar c/ executivo"); tiramos só o parêntese.
  let clean = name.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  // "CADERNO DE MONTAGEM (JOÃO VICTOR)/Pablo": o nome depois da barra também é responsável.
  const slash = /\s*\/\s*([^/]+)$/.exec(clean);
  if (slash && m) {
    owners.push(slash[1].trim());
    clean = clean.slice(0, slash.index).trim();
  }
  return { name: clean || name.trim(), owners };
}

/** Título com cada palavra em maiúscula só na primeira letra (as listas do Trello vêm em CAIXA ALTA). */
export function niceTitle(s: string) {
  const small = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o', 'no', 'na', 'em', 'p', 'c', 'ou', 'para']);
  return s
    .toLowerCase()
    .split(' ')
    .map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

/** Número do Dinabox escrito na descrição ("NUMERO DINABOX **0169514242**"). */
export function dinaboxFromText(s: string | null | undefined): string | null {
  if (!s) return null;
  const m = /dinabox\D{0,20}(\d{6,})/i.exec(s);
  return m ? m[1] : null;
}

/** Texto do modelo de descrição do Trello que ninguém preencheu: não vale a pena trazer. */
export function isTemplateDesc(s: string) {
  const t = norm(s);
  return t.includes('preencher com o nome do vendedor') || /^\*?adicionar vendedor ao projeto/.test(t) || /^forma de pagamento:\s*pagamento 1: valor - data\s*$/.test(t);
}

export interface TrelloBoard {
  name: string;
  lists: { id: string; name: string; closed: boolean; pos: number }[];
  cards: {
    id: string; name: string; desc: string; closed: boolean; idList: string; pos: number; due: string | null; dueComplete?: boolean;
    idMembers: string[]; idLabels: string[]; idChecklists: string[]; shortUrl?: string; url?: string; dateLastActivity?: string;
    attachments?: { name: string; url: string; mimeType?: string | null; bytes?: number | null; date?: string }[];
  }[];
  labels: { id: string; name: string; color: string | null }[];
  members: { id: string; fullName: string; username: string }[];
  checklists: { id: string; idCard: string; name: string; pos: number; checkItems: { id?: string; name: string; state: string; pos: number }[] }[];
  actions: { type: string; date: string; data: any; memberCreator?: { fullName?: string } }[];
}

export function parseTrello(buf: Buffer): TrelloBoard {
  let d: any;
  try {
    d = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new Error('O arquivo não é um JSON válido.');
  }
  if (!d || !Array.isArray(d.lists) || !Array.isArray(d.cards)) throw new Error('Este JSON não parece ser um quadro exportado do Trello (faltam "lists" e "cards").');
  return {
    name: String(d.name ?? ''),
    lists: d.lists,
    cards: d.cards,
    labels: d.labels ?? [],
    members: d.members ?? [],
    checklists: d.checklists ?? [],
    actions: d.actions ?? [],
  };
}

/** Valor escrito no título do cartão ("... R$ 58.000,00 ..."); o primeiro que aparecer. */
export function valueFromText(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = /R\$\s*(\d{1,3}(?:\.\d{3})+(?:,\d{2})?|\d+(?:,\d{2})?)(?![\d,.])/.exec(s);
  if (!m) return null;
  const n = Number(m[1].replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Data da compra/pedido escrita no título ("data da compra 22/07/2026", "pedido de compra de 18/09/2026"). Ignora datas de entrega/prazo. */
export function saleDateFromText(s: string | null | undefined): Date | null {
  if (!s) return null;
  const m = /(?:compra|pedido|venda)(.{0,80}?)(\d{1,2})\/(\d{1,2})\/(20\d{2})/i.exec(s);
  if (!m || /entrega|prazo|previs/i.test(m[1])) return null;
  const [d, mo, y] = [Number(m[2]), Number(m[3]), Number(m[4])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCMonth() === mo - 1 ? dt : null;
}

/** Quando o cartão foi criado no Trello (os 8 primeiros dígitos do id são o horário). */
export function trelloCreated(id: string | null | undefined): Date | null {
  if (!id || !/^[0-9a-f]{24}$/.test(id)) return null;
  return new Date(parseInt(id.slice(0, 8), 16) * 1000);
}

export type TrelloSnap = { name: string; desc: string; due: string | null; idLabels: string[]; items: Record<string, string> };
/** O que guardamos do cartão do Trello para saber, na próxima sincronização, o que mudou lá. */
export function trelloSnap(c: TrelloBoard['cards'][number], checklists: TrelloBoard['checklists']): TrelloSnap {
  const items: Record<string, string> = {};
  for (const cl of checklists) if (cl.idCard === c.id) for (const it of cl.checkItems) items[it.id ?? `${cl.name}|${it.name}`] = it.state;
  return { name: c.name, desc: c.desc ?? '', due: c.due ? c.due.slice(0, 10) : null, idLabels: [...c.idLabels].sort(), items };
}

/** Etiquetas do Trello: urgência vira prioridade; atrasado/prazo próximo/concluído o sistema calcula sozinho. */
export function labelsToPriority(names: string[]): { priority: 'BAIXA' | 'NORMAL' | 'URGENTE'; labels: string[] } {
  let priority: 'BAIXA' | 'NORMAL' | 'URGENTE' = 'NORMAL';
  const labels: string[] = [];
  for (const n of names) {
    const k = norm(n);
    if (k.includes('urgente')) priority = 'URGENTE';
    else if (k.includes('prioridade: baixa') || k.includes('prioridade baixa')) priority = priority === 'URGENTE' ? priority : 'BAIXA';
    else if (k.includes('atrasado') || k.includes('prazo proximo') || k === 'concluido') continue;
    else labels.push(niceTitle(n.replace(/[⚠️]/g, '').trim()).slice(0, 40));
  }
  return { priority, labels: [...new Set(labels)] };
}
