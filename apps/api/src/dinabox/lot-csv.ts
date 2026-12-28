/**
 * Gera, a partir do JSON de projetos do Dinabox, o mesmo CSV de corte que o Speedy exporta
 * (modelo "Lacut" do Speedy, tabela templates_lista). Conferido peça a peça com o "Lote 83_Corte.csv"
 * (projeto 0717815036): medidas, material, fitas, usinagens, módulo, peça e observação iguais.
 * O que o Speedy inventa por conta própria e aqui é nosso: o código da peça ("Nome do Ficheiro").
 */

export const LACUT_HEADER = [
  'Nome do Ficheiro', 'Nome da Peca', 'Comprimento', 'Largura', 'Espessura', 'Material', 'Numero do Movel', 'Quantidade',
  'Rotacao Permitida (0,90)', 'Rotacao Permitida (0,1)', 'Nome do Movel', 'Ambiente', 'Nome Obra', 'Observacao', 'Lote',
  'Furacao B', 'Usinagem', 'Top', 'Left', 'Right', 'Bottom', 'ID Modulo', 'ID grupo projeto', 'QRCODE', 'Fabricante', 'Linha', 'IdPeca',
];

/** Configuração do plugin Dinabox no Speedy ("corrige medidas"): espessuras do Dinabox trocadas pela real da chapa. */
export const THICKNESS_FIX: Record<string, number> = { '15.5': 15, '18.5': 18, '25.5': 25 };

const n = (v: unknown) => {
  const x = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(x) ? x : 0;
};
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));
/** O CSV do Speedy sai sem acentos (ASCII). */
export const ascii = (v: unknown) => s(v).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[;\r\n]/g, ' ');
const thick = (v: unknown) => THICKNESS_FIX[String(n(v))] ?? n(v);

const SIDES = ['top', 'left', 'right', 'bottom'] as const;

/** Observação que o Speedy escreve na peça: laminação (fita), cor da fita diferente da chapa, furos e encaminhamento. */
export function pieceNote(p: any, preMontagem: boolean, extra: string[] = []): string {
  const has = (side: string) => !!s(p[`edge_${side}`]).trim();
  const c = ['left', 'right'].filter(has).length; // lados do comprimento
  const l = ['top', 'bottom'].filter(has).length; // lados da largura
  // Encaminhamento que vem antes da laminação no Speedy ("Enc. p/ duplagem., Lam. 2C, enc. p/ Pre Montagem").
  const parts: string[] = extra.map((x) => ascii(x).trim()).filter(Boolean);
  if (c || l) {
    let lam = c === 2 && l === 2 ? 'Lam. 4L' : `Lam. ${[c ? `${c}C` : '', l ? `${l}L` : ''].filter(Boolean).join(' e ')}`;
    const colors = [...new Set(SIDES.filter(has).map((x) => s(p[`edge_${x}`]).trim()))];
    if (colors.length && colors.some((x) => x !== s(p.material_name).trim())) lam += ` (${colors.join(', ')})`;
    const h = p.holes ?? {};
    const faces = ['A', 'B', 'C', 'D', 'E', 'F'].filter((f) => Array.isArray(h[f]) && h[f].length);
    if (faces.length) lam += h.A?.length && h.B?.length ? ' c/ furos (AB)' : ' c/ furos';
    parts.push(lam);
  } else {
    const h = p.holes ?? {};
    if (['A', 'B', 'C', 'D', 'E', 'F'].some((f) => Array.isArray(h[f]) && h[f].length)) {
      const t = h.A?.length && h.B?.length ? 'c/ furos (AB)' : 'c/ furos';
      parts.push(parts.length ? t : t[0].toUpperCase() + t.slice(1));
    }
  }
  if (preMontagem) parts.push(parts.length ? 'enc. p/ Pre Montagem' : 'Enc. p/ Pre Montagem');
  return parts.join(', ');
}

export interface LotCsvOptions {
  lotCode: string;
  /** Próximo código de peça (Nome do Ficheiro). */
  nextCode: () => string;
  /** Módulo (mid) vai para a Pré Montagem? (roteiro do cadastro, depois das regras) */
  preMontagem: (projectId: string, mid: string) => boolean;
  /** Observações do roteiro da peça (ex.: "Enc. p/ duplagem."), pelo id da peça no Dinabox. */
  routeNotes?: (projectId: string, partId: string) => string[];
}

/**
 * Encaminhamento escrito pelo projetista na peça do Dinabox ("encaminha para duplagem", "engrossamento"). Só esse
 * texto entra na observação: outros avisos da peça (ex.: "COM RASGO") o Speedy não leva para o CSV.
 */
export function partRouting(p: any): string[] {
  const t = s(p.note).trim();
  return /duplag|engross/.test(t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()) ? [t] : [];
}

export function lotCsvRows(projects: any[], o: LotCsvOptions): string[][] {
  const rows: string[][] = [];
  for (const raw of projects) {
    const pid = s(raw.project_id);
    const customer = s(raw.project_customer_name).trim();
    const ambiente = [s(raw.project_description).trim(), customer].filter(Boolean).join(' ');
    for (const m of Array.isArray(raw.woodwork) ? raw.woodwork : []) {
      const pre = o.preMontagem(pid, s(m.mid));
      for (let mi = 0; mi < (n(m.qt) || 1); mi++) {
        for (const p of Array.isArray(m.parts) ? m.parts : []) {
          for (let pi = 0; pi < (n(p.count) || 1); pi++) {
            const code = o.nextCode();
            const t = thick(p.thickness);
            const h = p.holes ?? { A: null, B: null, C: null, D: null, E: null, F: null, invert: false };
            const edge = (x: string) => (s(p[`edge_${x}`]).trim() ? `${s(p[`edge_${x}_abs`])} ${s(p[`edge_${x}`]).trim()}` : ' ');
            rows.push([
              code, ascii(p.name).trim(), n(p.height).toFixed(3), n(p.width).toFixed(3), t.toFixed(1),
              ascii(`${s(p.material_name).trim()} ${t}mm`), ascii(m.ref), '1', '1', '1', ascii(m.name), ascii(ambiente), ascii(customer),
              pieceNote(p, pre, [...new Set([...(o.routeNotes?.(pid, s(p.id)) ?? []), ...partRouting(p)])]), o.lotCode, h.A?.length && h.B?.length ? `b${code}` : '', JSON.stringify(h),
              ascii(edge('top')), ascii(edge('left')), ascii(edge('right')), ascii(edge('bottom')),
              ascii(m.ref), 'A', `${s(raw.viewer_url) || 'https://www.dinabox.app/apps/3d/module-viewer/'}?qrcode=${pid}-${s(m.mid)}-${s(p.id)}-${s(raw.project_author)}`,
              // No CSV do Speedy, "Fabricante" recebe a coleção e "Linha" o fabricante do Dinabox.
              ascii(p.material_collection), ascii(p.material_manufacturer), ascii(p.ref),
            ]);
          }
        }
      }
    }
  }
  return rows;
}

export function toCsv(rows: string[][]): Buffer {
  return Buffer.from([LACUT_HEADER, ...rows].map((r) => r.join(';')).join('\r\n') + '\r\n', 'utf8');
}
