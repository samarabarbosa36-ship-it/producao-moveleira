/**
 * Ajustes de tela pequena que o CSS sozinho não alcança (o visual fica no phone.css):
 * - tabela com muitas colunas vira uma lista de cartões, com o nome da coluna em cima de cada valor;
 * - o título da tela, que já aparece na barra do topo, não se repete embaixo.
 * Só escreve atributos data-ph-*, nunca mexe no conteúdo; no computador esses atributos não têm efeito.
 */
const PHONE = '(max-width: 640px)';
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

function set(el: Element, name: string, value: string | null) {
  if (value === null) { if (el.hasAttribute(name)) el.removeAttribute(name); }
  else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

const FIELDS = 'input:not([type=checkbox]):not([type=radio]), select, textarea';

/** Folhas de impressão e editores têm desenho próprio: não viram cartão. */
const OWN = '.mdq-page, .mdq-ctw, .no-cards, svg';
const PLAIN = new Set(['', 'tbl', 'table', 'clickable', 'stock-prices', 'fin-table']);

function cell(td: HTMLTableCellElement, label: string, columns: number, state: { title: boolean }) {
  const field = td.querySelector(FIELDS);
  const text = field ? '' : td.textContent?.trim() ?? '';
  const control = td.querySelector('button, a.btn, input, select, textarea, img, svg, video');
  let kind = '';
  if (!text && !control) kind = 'vazio';
  else if (td.colSpan > 1 && td.colSpan >= columns) kind = 'inteiro';
  else if (!text && td.querySelector('input[type=checkbox], img')) kind = 'marca';
  else if (!state.title && text && !/^#?\d{1,5}$/.test(text)) { kind = 'titulo'; state.title = true; }
  else if (!label && td.querySelector('button, a')) kind = 'acoes';
  else if (text.length > 34 || td.querySelectorAll('button, a.btn').length > 1) kind = 'inteiro';
  set(td, 'data-ph', kind);
  set(td, 'data-ph-l', kind === 'titulo' || kind === 'marca' ? null : label || null);
}

function tables() {
  for (const table of document.querySelectorAll<HTMLTableElement>('.main table, .modal table')) {
    if (!table.className.split(' ').every((c) => PLAIN.has(c)) || table.closest(OWN)) continue;
    const head = table.tHead?.rows[table.tHead.rows.length - 1];
    const first = table.tBodies[0]?.rows[0];
    // Poucas colunas cabem na tela; linha cheia de campos para digitar é planilha: essas só rolam para o lado (na janela viram cartão, para a janela não alargar).
    if (!head || !first || head.cells.length < 4 || (!table.closest('.modal') && first.querySelectorAll(FIELDS).length > 2)) {
      set(table, 'data-ph-cards', null);
      if (!table.closest('.table-wrap') && table.parentElement && table.scrollWidth > table.parentElement.clientWidth + 1) set(table, 'data-ph-roll', '');
      continue;
    }
    const labels: string[] = [];
    for (const th of head.cells) for (let i = 0; i < th.colSpan; i++) labels.push(th.textContent?.trim() ?? '');
    set(table, 'data-ph-cards', '');
    for (const part of [...table.tBodies, ...(table.tFoot ? [table.tFoot] : [])]) {
      for (const tr of part.rows) {
        const state = { title: !!tr.querySelector(FIELDS) }; // linha de digitar não tem título
        let col = 0;
        for (const td of tr.cells) { cell(td, td.colSpan > 1 ? '' : labels[col] ?? '', labels.length, state); col += td.colSpan; }
      }
    }
  }
}

function heading() {
  const page = norm(document.querySelector('.mob-page')?.textContent);
  for (const h1 of document.querySelectorAll('.main h1')) {
    if (h1.closest('.ez-head')) continue;
    const t = norm(h1.textContent);
    const same = !!page && !!t && !h1.querySelector('input, button, a, .badge') && (t === page || t.startsWith(`${page} `) || page.startsWith(`${t} `) || page.endsWith(` ${t}`));
    set(h1, 'data-ph-dup', same ? '' : null);
    const p = h1.nextElementSibling;
    if (p?.matches('p.muted')) set(p, 'data-ph-dup', same && (p.textContent?.length ?? 0) > 60 && !p.querySelector('a, button') ? '' : null);
  }
}

/** Número comprido (dinheiro) no quadro de resumo: letra menor e sem quebrar no meio. */
function numbers() {
  for (const v of document.querySelectorAll('.main .ov-kpi-v')) set(v, 'data-ph-long', (v.textContent?.trim().length ?? 0) > 8 ? '' : null);
}

export function startPhone() {
  const mq = window.matchMedia(PHONE);
  let queued = false;
  const run = () => { queued = false; if (mq.matches) { tables(); heading(); numbers(); } };
  const ask = () => { if (!queued && mq.matches) { queued = true; requestAnimationFrame(run); } };
  new MutationObserver(ask).observe(document.body, { childList: true, subtree: true, characterData: true });
  mq.addEventListener('change', ask);
  // Aba tocada na beirada desliza para dentro da tela.
  document.addEventListener('click', (e) => {
    if (!mq.matches) return;
    (e.target as Element | null)?.closest?.('.stock-tabs button, .lot-tabs button, .cm-tabs button, .tabs button, .seg button')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  });
  ask();
}
