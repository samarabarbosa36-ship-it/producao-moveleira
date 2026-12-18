import { desc, Doc, fd, isLight, Options, Pag, payRows, sub, tot, Versao } from './model';
import type { Head } from './Proposal';
import { logoFor } from './Proposal';

/** Páginas A4 (794 × 1122 px) montadas a partir da proposta na tela, como no app da MD. */
const SW = 794, SH = 1122, PADD = 14;

export async function buildSheets(host: HTMLElement, srcEl: HTMLElement): Promise<HTMLElement[]> {
  if (document.fonts?.ready) await document.fonts.ready;
  const src = srcEl.cloneNode(true) as HTMLElement;
  const kids = [...src.children] as HTMLElement[];
  const itT = kids.find((n) => n.tagName === 'TABLE' && n.querySelector('.tt'))!;
  const ix = kids.indexOf(itT);
  const top = kids.slice(0, ix), bottom = kids.slice(ix + 1);
  const trs = [...itT.querySelectorAll('tr')];
  const head = trs.slice(0, 2), totalTr = trs[trs.length - 1], pend = trs.slice(2, -1);
  const mkS = (): [HTMLElement, HTMLElement] => {
    const sh = document.createElement('div');
    sh.className = 'mdq-sheet';
    sh.style.cssText = `width:${SW}px;height:${SH}px;padding:${PADD}px;background:#fff;box-sizing:border-box;overflow:hidden`;
    const fr = document.createElement('div');
    fr.className = 'mdq-paper';
    fr.style.cssText = 'min-width:0;max-width:none;margin:0;height:100%;display:flex;flex-direction:column;box-sizing:border-box;overflow:hidden';
    sh.appendChild(fr);
    return [sh, fr];
  };
  const mkB = () => { const w = document.createElement('div'); w.style.display = 'flow-root'; bottom.forEach((b) => w.appendChild(b.cloneNode(true))); return w; };
  const out: HTMLElement[] = [], notes: HTMLElement[] = [];
  let first = true, fin = false, guard = 0, mode = 0;
  while (!fin && guard++ < 60) {
    const [sh, fr] = mkS();
    host.appendChild(sh);
    if (mode) {
      if (mode === 2) { const t2 = document.createElement('table'); t2.style.cssText = 'table-layout:fixed;width:100%'; t2.appendChild(totalTr.cloneNode(true)); fr.appendChild(t2); }
      fr.appendChild(mkB());
      out.push(sh);
      fin = true;
      break;
    }
    if (first) top.forEach((x) => fr.appendChild(x.cloneNode(true)));
    const t = document.createElement('table');
    t.style.cssText = 'table-layout:fixed;width:100%';
    head.forEach((h) => t.appendChild(h.cloneNode(true)));
    fr.appendChild(t);
    const sp = document.createElement('div');
    sp.style.flex = '1';
    fr.appendChild(sp);
    const nt = document.createElement('div');
    nt.style.cssText = 'height:30px;flex:none;box-sizing:border-box;border-top:1px solid #737373;text-align:center;font:italic 400 11px/28px Raleway,system-ui,sans-serif;color:#000';
    nt.textContent = 'continua na próxima página →';
    fr.appendChild(nt);
    const over = () => fr.scrollHeight > fr.clientHeight + 1;
    const pe: Node[] = [];
    while (pend.length) {
      const r = pend[0].cloneNode(true);
      t.appendChild(r);
      if (over() && pe.length) { t.removeChild(r); break; }
      pend.shift();
      pe.push(r);
    }
    if (!pend.length) {
      fr.removeChild(nt);
      const tr = t.appendChild(totalTr.cloneNode(true));
      const bw = mkB();
      fr.appendChild(bw);
      if (!over()) fin = true;
      else {
        fr.removeChild(bw);
        if (over()) { t.removeChild(tr); mode = 2; } else mode = 1;
        fr.appendChild(nt);
      }
    }
    if (!fin) notes.push(nt);
    out.push(sh);
    first = false;
  }
  notes.forEach((n, i) => { n.textContent = `Página ${i + 1} de ${out.length} · continua na próxima página →`; });
  return out;
}

/** Imprimir: as páginas montadas vão para a impressora (o resto da tela some na impressão). */
export async function printSheets(src: HTMLElement, title: string) {
  const host = document.createElement('div');
  host.id = 'mdq-ps';
  document.body.appendChild(host);
  const old = document.title;
  const page = document.createElement('style');
  page.textContent = '@page { size: A4 portrait; margin: 0; }';
  document.head.appendChild(page);
  const done = () => { host.remove(); page.remove(); document.body.classList.remove('mdq-printing'); document.title = old; window.removeEventListener('afterprint', done); };
  try {
    await buildSheets(host, src);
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
export const makePdf = (src: HTMLElement) => sheetsToPdf((host) => buildSheets(host, src));

async function toDataUrl(url: string) {
  if (url.startsWith('data:')) return url;
  const b = await (await fetch(url)).blob();
  return await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(b); });
}

/** Planilha Excel do orçamento, no mesmo desenho do app (fórmula de soma no total geral). */
export async function makeXlsx(d: Doc, v: Versao, cliente: string, o: Options, head: Head) {
  const ExcelJS = (await import('exceljs')).default;
  const t = tot(v);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Orçamento', { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [{ width: 8 }, { width: 84 }, { width: 22 }];
  const hx = o.hdr.slice(1).toUpperCase(), hl = isLight(o.hdr);
  const thin = { style: 'thin' as const, color: { argb: 'FF737373' } }, bd = { top: thin, left: thin, bottom: thin, right: thin };
  const fl = (c: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FF' + c } });
  const MONEY = '"R$" #,##0.00';
  type St = { font?: object; fill?: string; al?: object; nf?: string };
  const st = (c: any, s: St) => { c.font = { name: 'Calibri', size: 11, ...(s.font ?? {}) }; if (s.fill) c.fill = fl(s.fill); c.alignment = { vertical: 'middle', wrapText: true, ...(s.al ?? {}) }; c.border = bd; if (s.nf) c.numFmt = s.nf; };
  let r = 1;
  ws.getRow(1).height = 66;
  [1, 2, 3].forEach((c) => { ws.getCell(1, c).fill = fl(hx); });
  ws.getCell(1, 2).value = head.lines.join('\n');
  ws.getCell(1, 2).font = { size: 11, color: { argb: hl ? 'FF000000' : 'FFFFFFFF' } };
  ws.getCell(1, 2).alignment = { horizontal: 'right', vertical: 'middle', wrapText: true };
  try {
    const data = await toDataUrl(logoFor(o));
    const ext = /^data:image\/jpe?g/.test(data) ? 'jpeg' : 'png';
    const img = new Image();
    await new Promise((ok) => { img.onload = ok; img.onerror = ok; img.src = data; });
    const h = 61, w = img.naturalHeight ? Math.round((img.naturalWidth / img.naturalHeight) * h) : 112;
    const id = wb.addImage({ base64: data, extension: ext });
    ws.addImage(id, { tl: { col: 0.15, row: 0.1 }, ext: { width: w, height: h } });
  } catch { /* sem logo */ }
  const row = (a: unknown, b: unknown, c: unknown, s: Record<number, St> = {}) => {
    r++;
    const w = ws.getRow(r);
    w.getCell(1).value = a as any; w.getCell(2).value = b as any; w.getCell(3).value = c as any;
    [1, 2, 3].forEach((i) => st(w.getCell(i), s[i] ?? {}));
    return w;
  };
  const black = { fill: '000000', font: { bold: true, color: { argb: 'FFFFFFFF' } }, al: { horizontal: 'center' } };
  row('CLIENTE:', cliente.toUpperCase(), 'DATA', { 1: { font: { bold: true } }, 3: black });
  row('VENDEDOR', d.vend.toUpperCase(), fd(v.data || d.data), { 1: { font: { bold: true } }, 3: black });
  row('CONTATO', 'Cliente: ' + (d.contato || '-') + '   |   Vendedor: ' + d.vtel, '', { 1: { font: { bold: true } } });
  if (v.nome) { r++; ws.mergeCells(r, 1, r, 3); const c = ws.getCell(r, 1); c.value = 'VERSÃO ' + v.nome.toUpperCase(); st(c, { font: { bold: true }, al: { horizontal: 'center' } }); ws.getRow(r).height = 22; }
  const hd = { fill: 'EAE5DC', font: { bold: true }, al: { horizontal: 'center' } };
  row('ITEM', 'DESCRIÇÃO', 'SUBTOTAL', { 1: hd, 2: hd, 3: hd });
  r++; ws.mergeCells(r, 1, r, 3); ws.getCell(r, 1).value = 'AMBIENTES'; st(ws.getCell(r, 1), { fill: 'DDD6CA', font: { bold: true }, al: { horizontal: 'center' } });
  const a0 = r + 1;
  v.items.forEach((it, i) => {
    const x = desc(it);
    const w = row(i + 1, (x.n ? x.n + ' - ' : '') + x.r, sub(it), { 1: { al: { horizontal: 'center' } }, 3: { nf: MONEY, al: { horizontal: 'center' } } });
    w.height = Math.max(32, 16 * Math.ceil(((x.n ? x.n.length + 3 : 0) + x.r.length) / 78) + 10);
  });
  const a1 = r;
  r++;
  ws.getCell(r, 2).value = 'TOTAL GERAL';
  st(ws.getCell(r, 1), { fill: 'EAE5DC' });
  st(ws.getCell(r, 2), { fill: 'EAE5DC', font: { bold: true }, al: { horizontal: 'center' } });
  ws.getCell(r, 3).value = { formula: `SUM(C${a0}:C${a1})`, result: t } as any;
  st(ws.getCell(r, 3), { fill: '975243', font: { bold: true, color: { argb: 'FFFFFFFF' } }, nf: MONEY, al: { horizontal: 'center' } });
  ws.getRow(r).height = 24;
  if (v.pags.length) {
    r += 2; ws.mergeCells(r, 1, r, 3);
    ws.getCell(r, 1).value = 'FORMAS DE PAGAMENTO'; ws.getCell(r, 1).font = { bold: true, size: 12 }; ws.getCell(r, 1).alignment = { horizontal: 'center' };
    v.pags.forEach((f: Pag, k) => {
      r += 2; ws.mergeCells(r, 1, r, 3);
      const c = ws.getCell(r, 1); c.value = `OPÇÃO ${k + 1} - ${f.nome.toUpperCase()}`; st(c, { fill: 'EAE5DC', font: { bold: true } });
      payRows(f, t).forEach(([lab, val, bold]) => {
        row('', lab, val, { 2: { font: { bold: !!bold } }, 3: { nf: MONEY, font: { bold: !!bold }, al: { horizontal: 'right' } } });
        ws.mergeCells(r, 1, r, 2); ws.getCell(r, 1).value = lab; st(ws.getCell(r, 1), { font: { bold: !!bold } });
      });
    });
  }
  r += 2;
  [`1.1: ${d.prazo}`, `1.2: VALIDADE DA PROPOSTA ${d.val} DIAS`].concat(d.obs ? [d.obs] : []).forEach((x) => {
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
