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
  checklists: { id: string; idCard: string; name: string; pos: number; checkItems: { name: string; state: string; pos: number }[] }[];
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
