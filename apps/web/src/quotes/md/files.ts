import { desc, Doc, fd, Options, Pag, payRows, soft, sub, tot, Versao } from './model';
import type { Head } from './Proposal';
import { inkOn, logoFor, Look, lookOf } from './look';

/** Páginas A4 (794 × 1122 px) montadas a partir da proposta na tela. */
const SW = 794, SH = 1122, PADD = 14, NOTE = 22;

/** Espera as imagens da página (cabeçalho, logo, fotos) abrirem, para o PDF e a impressão não saírem sem elas. */
export const imagesReady = (el: HTMLElement) => Promise.all([...el.querySelectorAll('img')].map((i) => i.decode().catch(() => undefined)));

/** Rodapé da empresa (imagem copiada do modelo dela), colado embaixo da folha. */
export function footerImg(src: string, side: number) {
  const f = document.createElement('img');
  f.src = src;
  f.style.cssText = `position:absolute;left:${side}px;bottom:${PADD}px;width:${SW - 2 * side}px;display:block`;
  return f;
}
export async function imgRatio(src?: string) {
  if (!src) return 0;
  const i = new Image();
  i.src = src;
  await i.decode().catch(() => undefined);
  return i.naturalWidth ? i.naturalHeight / i.naturalWidth : 0;
}

/**
 * Divide a proposta em folhas: o cabeçalho repete em todas, linha de ambiente, forma de pagamento e foto nunca são
 * cortadas no meio, e título nunca fica sozinho no fim da folha.
 */
export async function buildSheets(host: HTMLElement, srcEl: HTMLElement, look: Look): Promise<HTMLElement[]> {
  if (document.fonts?.ready) await document.fonts.ready;
  const kids = [...srcEl.children] as HTMLElement[];
  const itT = kids.find((n) => n.classList.contains('its'))!;
  const ix = kids.indexOf(itT);
  const top = kids.slice(0, ix), bottom = kids.slice(ix + 1);
  const ph = kids.find((n) => n.classList.contains('mdq-ph'))!;
  const trs = [...itT.querySelectorAll('tr')];
  const footH = Math.ceil((await imgRatio(look.footer)) * (SW - 2 * PADD));
  const max = SH - 2 * PADD - NOTE - (footH ? footH + 6 : 0);

  // A cópia de uma foto ainda não tem tamanho: usa a proporção da que já está aberta na tela.
  const copy = (el: HTMLElement) => {
    const c = el.cloneNode(true) as HTMLElement;
    const from = [...el.querySelectorAll('img')], to = [...c.querySelectorAll('img')];
    from.forEach((i, k) => { if (i.naturalWidth) to[k].style.aspectRatio = `${i.naturalWidth} / ${i.naturalHeight}`; });
    return c;
  };
  const out: HTMLElement[] = [];
  let fr!: HTMLElement, table: HTMLElement | null = null, used = 0;
  const page = () => {
    const sh = document.createElement('div');
    sh.className = 'mdq-sheet';
    sh.style.cssText = `width:${SW}px;height:${SH}px;padding:${PADD}px;background:#fff;box-sizing:border-box;overflow:hidden;position:relative`;
    fr = document.createElement('div');
    fr.className = 'mdq-paper';
    fr.style.cssText = `${srcEl.style.cssText};min-width:0;max-width:none;margin:0;display:flow-root;box-sizing:border-box;padding-bottom:12px`;
    sh.appendChild(fr);
    if (look.footer && footH) sh.appendChild(footerImg(look.footer, PADD));
    host.appendChild(sh);
    (out.length ? [ph] : top).forEach((x) => fr.appendChild(copy(x)));
    out.push(sh);
    table = null;
    used = 0;
  };
  const over = () => fr.offsetHeight > max;
  const addRow = (tr: HTMLElement) => {
    const put = () => {
      let made: HTMLElement | null = null;
      if (!table) {
        made = document.createElement('table');
        made.className = 'its';
        trs.slice(0, 2).forEach((h) => made!.appendChild(h.cloneNode(true)));
        fr.appendChild(made);
        table = made;
      }
      const r = table.appendChild(tr.cloneNode(true)) as HTMLElement;
      return () => { r.remove(); if (made) { made.remove(); table = null; } };
    };
    const undo = put();
    if (over() && used) { undo(); page(); put(); }
    used++;
  };
  page();
  trs.slice(2).forEach((tr) => addRow(tr));
  for (let i = 0; i < bottom.length; i++) {
    const grp = [bottom[i]];
    while (grp[grp.length - 1].classList.contains('mdq-pt') && i + 1 < bottom.length) grp.push(bottom[++i]);
    const put = () => grp.map((b) => fr.appendChild(copy(b)));
    const nodes = put();
    if (over() && used) { nodes.forEach((n) => n.remove()); page(); put(); }
    used++;
  }
  if (out.length > 1) {
    out.forEach((sh, i) => {
      const nt = document.createElement('div');
      nt.style.cssText = `position:absolute;left:0;right:0;bottom:${PADD + (footH ? footH + 4 : 0)}px;text-align:center;font:400 10px/14px Inter,system-ui,sans-serif;color:#555`;
      nt.textContent = `Página ${i + 1} de ${out.length}${i + 1 < out.length ? ' · continua na próxima página' : ''}`;
      sh.appendChild(nt);
    });
  }
  await imagesReady(host);
  return out;
}

/** Imprimir: as páginas montadas vão para a impressora (o resto da tela some na impressão). */
export async function printSheets(src: HTMLElement, title: string, look: Look) {
  const host = document.createElement('div');
  host.id = 'mdq-ps';
  document.body.appendChild(host);
  const old = document.title;
  const page = document.createElement('style');
  page.textContent = '@page { size: A4 portrait; margin: 0; }';
  document.head.appendChild(page);
  const done = () => { host.remove(); page.remove(); document.body.classList.remove('mdq-printing'); document.title = old; window.removeEventListener('afterprint', done); };
  try {
    await buildSheets(host, src, look);
    document.body.classList.add('mdq-printing');
    document.title = title;
    window.addEventListener('afterprint', done);
    window.print();
  } catch (e) {
    done();
    throw e;
  }
}

/** Liga as páginas (fora da tela) em fotos e monta o PDF A4. */
export async function sheetsToPdf(make: (host: HTMLElement) => Promise<HTMLElement[]>) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;top:0';
  document.body.appendChild(host);
  try {
    const sh = await make(host);
    const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
    for (let i = 0; i < sh.length; i++) {
      const cv = await html2canvas(sh[i], { scale: 2, backgroundColor: '#fff', useCORS: true, logging: false });
      if (i) pdf.addPage();
      pdf.addImage(cv.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 595.28, 841.89);
    }
    return pdf.output('blob');
  } finally {
    host.remove();
  }
}
export const makePdf = (src: HTMLElement, look: Look) => sheetsToPdf((host) => buildSheets(host, src, look));

async function toDataUrl(url: string) {
  if (url.startsWith('data:')) return url;
  const b = await (await fetch(url)).blob();
  return await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(b); });
}

/** Planilha Excel do orçamento, no visual da empresa (fórmula de soma no total geral). */
export async function makeXlsx(d: Doc, v: Versao, cliente: string, o: Options, head: Head) {
  const ExcelJS = (await import('exceljs')).default;
  const t = tot(v);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Orçamento', { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [{ width: 13 }, { width: 80 }, { width: 22 }];
  const l = lookOf(o, head.name);
  const X = (c: string) => c.slice(1).toUpperCase(), ink = (c: string) => ({ argb: 'FF' + X(inkOn(c)) });
  const T = (s: string) => (l.caps ? s.toUpperCase() : s);
  const face = l.font === 'serif' ? 'Times New Roman' : 'Calibri';
  const thin = { style: 'thin' as const, color: { argb: 'FF' + X(l.line) } }, bd = { top: thin, left: thin, bottom: thin, right: thin };
  const fl = (c: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FF' + c } });
  const MONEY = '"R$" #,##0.00';
  type St = { font?: object; fill?: string; al?: object; nf?: string };
  const st = (c: any, s: St) => { c.font = { name: face, size: 11, ...(s.font ?? {}) }; if (s.fill) c.fill = fl(s.fill); c.alignment = { vertical: 'middle', wrapText: true, ...(s.al ?? {}) }; c.border = bd; if (s.nf) c.numFmt = s.nf; };
  let r = 1;
  const logo = l.banner ?? logoFor(o, l, head.name);
  const WPX = 820; // largura das três colunas em pixels
  const im = logo ? await toDataUrl(logo).then(async (data) => ({ data, ratio: await imgRatio(data) })).catch(() => null) : null;
  const bh = l.banner && im?.ratio ? Math.min(180, Math.round(WPX * im.ratio)) : 88;
  ws.getRow(1).height = bh * 0.75;
  if (l.banner) ws.mergeCells(1, 1, 1, 3);
  else {
    [1, 2, 3].forEach((c) => { ws.getCell(1, c).fill = fl(X(l.hdr)); });
    ws.mergeCells(1, 2, 1, 3);
    ws.getCell(1, 2).value = (im ? head.lines : [head.name, ...head.lines]).join('\n');
    ws.getCell(1, 2).font = { name: face, size: 11, color: ink(l.hdr) };
    ws.getCell(1, 2).alignment = { horizontal: 'right', vertical: 'middle', wrapText: true };
  }
  if (im?.ratio) {
    const id = wb.addImage({ base64: im.data, extension: /^data:image\/jpe?g/.test(im.data) ? 'jpeg' : 'png' });
    const h = l.banner ? bh : 61, w = Math.round(h / im.ratio);
    ws.addImage(id, { tl: l.banner ? { col: 0, row: 0 } : { col: 0.15, row: 0.15 }, ext: { width: l.banner ? Math.min(WPX, w) : w, height: h } });
  }
  const row = (a: unknown, b: unknown, c: unknown, s: Record<number, St> = {}) => {
    r++;
    const w = ws.getRow(r);
    w.getCell(1).value = a as any; w.getCell(2).value = b as any; w.getCell(3).value = c as any;
    [1, 2, 3].forEach((i) => st(w.getCell(i), s[i] ?? {}));
    return w;
  };
  const black = { fill: X(l.date), font: { bold: true, color: ink(l.date) }, al: { horizontal: 'center' } };
  row('CLIENTE:', T(cliente), 'DATA', { 1: { font: { bold: true } }, 3: black });
  row('VENDEDOR', T(d.vend), fd(v.data || d.data), { 1: { font: { bold: true } }, 3: black });
  row('CONTATO', 'Cliente: ' + (d.contato || '-') + '   |   Vendedor: ' + d.vtel, '', { 1: { font: { bold: true } } });
  if (v.nome) { r++; ws.mergeCells(r, 1, r, 3); const c = ws.getCell(r, 1); c.value = 'VERSÃO ' + v.nome.toUpperCase(); st(c, { font: { bold: true }, al: { horizontal: 'center' } }); ws.getRow(r).height = 22; }
  const hd = { fill: X(l.bar), font: { bold: true, color: ink(l.bar) }, al: { horizontal: 'center' } };
  row('ITEM', 'DESCRIÇÃO', 'SUBTOTAL', { 1: hd, 2: hd, 3: hd });
  r++; ws.mergeCells(r, 1, r, 3); ws.getCell(r, 1).value = 'AMBIENTES'; st(ws.getCell(r, 1), { fill: X(l.sec), font: { bold: true, color: ink(l.sec) }, al: { horizontal: 'center' } });
  const a0 = r + 1;
  v.items.forEach((it, i) => {
    const x = desc(it, l.caps);
    const w = row(i + 1, [x.n, x.r].filter(Boolean).join(' - '), sub(it), { 1: { al: { horizontal: 'center' } }, 2: { al: { horizontal: l.center ? 'center' : 'left' } }, 3: { nf: MONEY, al: { horizontal: 'center' } } });
    w.height = Math.max(32, 16 * Math.ceil(((x.n ? x.n.length + 3 : 0) + x.r.length) / 78) + 10);
  });
  const a1 = r;
  r++;
  ws.getCell(r, 2).value = 'TOTAL GERAL';
  st(ws.getCell(r, 1), { fill: X(l.sec) });
  st(ws.getCell(r, 2), { fill: X(l.sec), font: { bold: true, color: ink(l.sec) }, al: { horizontal: 'center' } });
  ws.getCell(r, 3).value = { formula: `SUM(C${a0}:C${a1})`, result: t } as any;
  st(ws.getCell(r, 3), { fill: X(l.tot), font: { bold: true, color: ink(l.tot) }, nf: MONEY, al: { horizontal: 'center' } });
  ws.getRow(r).height = 24;
  if (v.pags.length) {
    r += 2; ws.mergeCells(r, 1, r, 3);
    ws.getCell(r, 1).value = 'FORMAS DE PAGAMENTO'; ws.getCell(r, 1).font = { name: face, bold: true, size: 12 }; ws.getCell(r, 1).alignment = { horizontal: 'center' };
    v.pags.forEach((f: Pag, k) => {
      r += 2; ws.mergeCells(r, 1, r, 3);
      const c = ws.getCell(r, 1); c.value = `OPÇÃO ${k + 1} - ${T(f.nome)}`; st(c, { fill: X(l.bar), font: { bold: true, color: ink(l.bar) } });
      payRows(f, t).forEach(([lab, val, bold]) => {
        row('', lab, val, { 2: { font: { bold: !!bold } }, 3: { nf: MONEY, font: { bold: !!bold }, al: { horizontal: 'right' } } });
        ws.mergeCells(r, 1, r, 2); ws.getCell(r, 1).value = lab; st(ws.getCell(r, 1), { font: { bold: !!bold } });
      });
    });
  }
  r += 2;
  [`1.1: ${l.caps ? d.prazo : soft(d.prazo)}`, `1.2: ${T('Validade da proposta')} ${d.val} ${T('dias')}`].concat(d.obs ? [d.obs] : []).forEach((x) => {
    ws.mergeCells(r, 1, r, 3); const c = ws.getCell(r, 1); c.value = x; st(c, {}); ws.getRow(r).height = Math.max(20, 16 * Math.ceil(x.length / 100) + 6); r++;
  });
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** Baixa o arquivo (Chrome/Edge perguntam a pasta; nos outros vai para Downloads). */
export async function saveFile(name: string, blob: Blob) {
  const w = window as any;
  if (w.showSaveFilePicker) {
    try {
      const ext = name.split('.').pop()!;
      const h = await w.showSaveFilePicker({ suggestedName: name, id: 'orcamentos', types: [{ description: ext.toUpperCase(), accept: { [blob.type]: ['.' + ext] } }] });
      const s = await h.createWritable();
      await s.write(blob);
      await s.close();
      return true;
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return false;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}

export const fileName = (cliente: string, d: Doc, v: Versao) =>
  ((cliente || 'cliente') + ' - ' + (v.nome || 'versão ' + (d.av + 1)) + ' - ' + fd(v.data || d.data).replace(/\//g, '-')).replace(/[\\/:*?"<>|]/g, '');
