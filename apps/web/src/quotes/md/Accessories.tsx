import { useRef, useState } from 'react';
import { Modal } from '../../ui';
import { saveFile } from './files';
import { Doc, fd, num, r2, R, U, Versao } from './model';

type Row = { amb: string; n: string; q: number; vu: number; t: number };
type Cons = { n: string; vu: number; q: number; t: number };

/** Acessórios lançados nos ambientes de uma versão (uma linha por ambiente). */
export const accRows = (v: Versao): Row[] => {
  const L: Row[] = [];
  v.items.forEach((i) => (i.accs ?? []).forEach((x) => { const q = num(x.q); if (x.n && q > 0) L.push({ amb: i.amb || 'Sem nome', n: x.n, q, vu: num(x.v), t: r2(q * num(x.v)) }); }));
  return L;
};
/** Soma por acessório (mesmo nome e mesmo valor unitário). */
const accCons = (L: Row[]): Cons[] => {
  const m = new Map<string, Cons>();
  L.forEach((x) => { const k = x.n + '|' + x.vu, o = m.get(k) ?? { n: x.n, vu: x.vu, q: 0, t: 0 }; o.q += x.q; o.t = r2(o.t + x.t); m.set(k, o); });
  return [...m.values()].sort((a, b) => a.n.localeCompare(b.n));
};
const qn = (n: number) => String(n).replace('.', ',');
const vName = (d: Doc, v: Versao) => v.nome || 'Versão ' + (d.vers.indexOf(v) + 1);

function List({ d, vs }: { d: Doc; vs: Versao[] }) {
  return (
    <>
      {vs.map((v) => {
        const L = accRows(v), C = accCons(L), T = r2(L.reduce((a, x) => a + x.t, 0));
        return (
          <div key={v.id}>
            <h3 className="mdq-acc-h">{vName(d, v)} · {fd(v.data || d.data)}</h3>
            {!L.length ? <p className="mdq-acc-empty">Nenhum acessório adicionado nesta versão.</p> : <>
              <table className="mdq-acc">
                <thead><tr><th>Ambiente</th><th>Acessório</th><th>Qtd</th><th>Valor unit.</th><th>Total</th></tr></thead>
                <tbody>{L.map((x, k) => <tr key={k}><td>{x.amb}</td><td>{x.n}</td><td className="r">{qn(x.q)}</td><td className="r">{R(x.vu)}</td><td className="r">{R(x.t)}</td></tr>)}</tbody>
              </table>
              <div className="mdq-acc-sub">Total por acessório</div>
              <table className="mdq-acc">
                <thead><tr><th>Acessório</th><th>Qtd total</th><th>Valor unit.</th><th>Total</th></tr></thead>
                <tbody>
                  {C.map((x, k) => <tr key={k}><td>{x.n}</td><td className="r">{qn(x.q)}</td><td className="r">{R(x.vu)}</td><td className="r">{R(x.t)}</td></tr>)}
                  <tr><td colSpan={3}><b>TOTAL DE ACESSÓRIOS</b></td><td className="r tot">{R(T)}</td></tr>
                </tbody>
              </table>
            </>}
          </div>
        );
      })}
    </>
  );
}

async function accXlsx(d: Doc, vs: Versao[], cliente: string) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const thin = { style: 'thin' as const, color: { argb: 'FF737373' } }, bd = { top: thin, left: thin, bottom: thin, right: thin }, MONEY = '"R$" #,##0.00', used = new Set<string>();
  vs.forEach((v) => {
    let nm = vName(d, v).replace(/[\\/?*[\]:]/g, '').slice(0, 28) || 'Versão';
    const b0 = nm; let n = 2;
    while (used.has(nm)) nm = b0.slice(0, 26) + ' ' + n++;
    used.add(nm);
    const ws = wb.addWorksheet(nm, { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    ws.columns = [{ width: 30 }, { width: 46 }, { width: 10 }, { width: 16 }, { width: 18 }];
    const L = accRows(v), C = accCons(L);
    let r = 1;
    ws.getCell(r, 1).value = 'LISTA DE ACESSÓRIOS - ' + U(cliente) + ' - ' + vName(d, v) + ' - ' + fd(v.data || d.data);
    ws.getCell(r, 1).font = { bold: true, size: 13 };
    r += 2;
    const hd = (a: string[]) => { a.forEach((t, i) => { const c = ws.getCell(r, i + 1); c.value = t; c.font = { bold: true }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAE5DC' } }; c.border = bd; }); r++; };
    if (!L.length) { ws.getCell(r, 1).value = 'Nenhum acessório adicionado nesta versão.'; return; }
    hd(['Ambiente', 'Acessório', 'Qtd', 'Valor unit.', 'Total']);
    const a0 = r;
    L.forEach((x) => {
      [x.amb, x.n, x.q, x.vu, null].forEach((val, i) => { const c = ws.getCell(r, i + 1); c.value = val; c.border = bd; if (i === 3 || i === 4) c.numFmt = MONEY; });
      ws.getCell(r, 5).value = { formula: `C${r}*D${r}`, result: x.t };
      r++;
    });
    const a1 = a0 + L.length - 1;
    r++;
    ws.getCell(r, 1).value = 'Total por acessório';
    ws.getCell(r, 1).font = { bold: true };
    r++;
    hd(['Acessório', '', 'Qtd total', 'Valor unit.', 'Total']);
    const c0 = r;
    C.forEach((x) => {
      [x.n, '', null, x.vu, null].forEach((val, i) => { const c = ws.getCell(r, i + 1); c.value = val; c.border = bd; if (i === 3 || i === 4) c.numFmt = MONEY; });
      ws.getCell(r, 3).value = { formula: `SUMIFS(C$${a0}:C$${a1},B$${a0}:B$${a1},A${r},D$${a0}:D$${a1},D${r})`, result: x.q };
      ws.getCell(r, 5).value = { formula: `C${r}*D${r}`, result: x.t };
      r++;
    });
    const T = r2(L.reduce((a, x) => a + x.t, 0));
    ws.getCell(r, 1).value = 'TOTAL DE ACESSÓRIOS';
    ws.getCell(r, 1).font = { bold: true };
    const tc = ws.getCell(r, 5);
    tc.value = { formula: `SUM(E${c0}:E${r - 1})`, result: T };
    tc.numFmt = MONEY;
    tc.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    tc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF975243' } };
    [1, 2, 3, 4, 5].forEach((i) => { ws.getCell(r, i).border = bd; });
  });
  return new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** PDF A4: a lista inteira vira uma imagem e é cortada em páginas sem partir linha de tabela. */
async function accPdf(src: HTMLElement) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px';
  const el = src.cloneNode(true) as HTMLElement;
  el.classList.add('pdf');
  host.appendChild(el);
  document.body.appendChild(host);
  try {
    if (document.fonts?.ready) await document.fonts.ready;
    const cv = await html2canvas(el, { scale: 2, backgroundColor: '#fff', logging: false });
    const H = el.scrollHeight, pH = Math.floor((794 * 841.89) / 595.28), top = el.getBoundingClientRect().top;
    const cuts = [...el.querySelectorAll('tr,h3')].map((e) => Math.round(e.getBoundingClientRect().bottom - top));
    const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
    let y0 = 0, pg = 0;
    while (y0 < H - 2) {
      let y1 = Math.min(H, y0 + pH);
      if (y1 < H) { const c = cuts.filter((x) => x > y0 + 40 && x <= y1); if (c.length) y1 = Math.max(...c); }
      const sl = document.createElement('canvas');
      sl.width = cv.width;
      sl.height = Math.round((y1 - y0) * 2);
      const g = sl.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, sl.width, sl.height);
      g.drawImage(cv, 0, y0 * 2, cv.width, sl.height, 0, 0, sl.width, sl.height);
      if (pg++) pdf.addPage();
      pdf.addImage(sl.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 595.28, ((y1 - y0) * 595.28) / 794);
      y0 = y1;
    }
    return pdf.output('blob');
  } finally { host.remove(); }
}

/** Lista de acessórios (uso interno: compras e conferência), por versão ou de todas, em PDF e Excel. */
export function Accessories({ d, cliente, proj, onClose, say }: { d: Doc; cliente: string; proj: string; onClose: () => void; say: (m: string) => void }) {
  const [k, setK] = useState(d.vers[d.av]?.id ?? 'all');
  const [busy, setBusy] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const vs = k === 'all' ? d.vers : d.vers.filter((v) => v.id === k);
  const one = k === 'all' ? null : vs[0];
  const name = ((cliente || 'cliente') + ' - Acessórios - ' + (one ? vName(d, one) : 'todas as versões') + ' - ' + fd((one ?? d.vers[d.av]).data || d.data).replace(/\//g, '-')).replace(/[\\/:*?"<>|]/g, '');
  async function go(kind: 'xl' | 'pdf') {
    if (!vs.some((v) => accRows(v).length)) { say('Nenhum acessório adicionado.'); return; }
    setBusy(kind);
    try {
      const ok = kind === 'xl' ? await saveFile(name + '.xlsx', await accXlsx(d, vs, cliente)) : await saveFile(name + '.pdf', await accPdf(box.current!));
      if (ok) say('Arquivo salvo');
    } catch (x) { say('Não foi possível gerar: ' + ((x as Error).message || 'tente de novo')); } finally { setBusy(''); }
  }
  return (
    <Modal title="Lista de acessórios" wide onClose={onClose} actions={<>
      <button className="primary" disabled={!!busy} onClick={() => go('xl')}>{busy === 'xl' ? 'Gerando…' : 'Baixar Excel'}</button>
      <button className="primary" disabled={!!busy} onClick={() => go('pdf')}>{busy === 'pdf' ? 'Gerando…' : 'Baixar PDF'}</button>
      <button onClick={onClose}>✕ Fechar</button>
    </>}>
      <label className="mdq-l">Versão
        <select value={k} onChange={(e) => setK(e.target.value)}>
          {d.vers.map((v) => <option key={v.id} value={v.id}>{vName(d, v)} · {fd(v.data || d.data)}</option>)}
          {d.vers.length > 1 && <option value="all">Todas as versões</option>}
        </select>
      </label>
      <div className="mdq-accbox" ref={box}>
        <div className="mdq-acc-pdfh">
          <div className="t">LISTA DE ACESSÓRIOS</div>
          <div className="s">{U(cliente || 'Cliente')}{proj ? ' · ' + proj : ''}</div>
        </div>
        <List d={d} vs={vs} />
      </div>
      <p className="mdq-calc">Lista de uso interno (compras e conferência): não faz parte da proposta do cliente. Os valores são os de venda lançados em cada ambiente.</p>
    </Modal>
  );
}
