/**
 * Programa do Aspire por peça (decisão do Michael 11/12: desenhos especiais no Aspire, o sistema leva para o plano,
 * o G-code da chapa e as etiquetas).
 *
 * Como o Aspire deve salvar (combinado com o Michael): a peça desenhada com o canto de baixo à esquerda em X0 Y0,
 * X = largura, Y = comprimento (porta em pé, face de cima), Z0 = mesa, em mm. Os .nc da fábrica (porta puxador
 * direita/esquerda, puxador a 50 mm) vêm assim: "T16M6", "G0Z65.200H16", "G0X0.000Y0.000S20000M3", coordenadas
 * modais, "M5", "T5M6", "G43H5", "S20000M03", ..., "M30".
 *
 * Aqui o arquivo é lido e conferido; no G-code da chapa cada movimento é levado para a posição da peça (com giro)
 * e cada troca de ferramenta sai no formato do Lacut, com a rotação (S) que veio do Aspire.
 */
export type Pt = [number, number];

export interface NcMove {
  g: 0 | 1 | 2 | 3;
  x: number;
  y: number;
  z: number;
  i?: number; // centro do arco, relativo ao ponto de partida (I/J incrementais, padrão do Aspire)
  j?: number;
  f?: number; // avanço em vigor (G1/G2/G3)
}

export interface NcSegment {
  tool: number; // T do Aspire = posição na troca automática
  rpm: number | null; // S do Aspire
  moves: NcMove[];
}

export interface ParsedNc {
  segments: NcSegment[];
  errors: string[];
  warnings: string[];
  tools: number[];
  minZ: number;
  /** Caixa do que corta (abaixo do topo da peça), no sistema da peça. */
  cutBox: { x0: number; y0: number; x1: number; y1: number } | null;
}

const IGNORED_G = new Set([17, 21, 40, 49, 54, 80, 90, 94]);
const IGNORED_M = new Set([3, 5, 8, 9, 30, 2]);

/** Lê o .nc do Aspire. T = espessura da peça (para saber o que é corte). */
export function parseAspireNc(text: string, T: number): ParsedNc {
  const errors: string[] = [];
  const warnings: string[] = [];
  const segments: NcSegment[] = [];
  let cur: NcSegment | null = null;
  let x = 0, y = 0, z = 0, f: number | undefined;
  // Altura depois da troca de ferramenta: desconhecida até o arquivo dizer um Z. O Aspire às vezes troca a
  // ferramenta direto do fundo do corte (sem subir) e manda "G0 X Y" antes do Z; a troca na máquina sobe sozinha.
  let zKnown = false;
  let motion: 0 | 1 | 2 | 3 | null = null;
  let pendingS: number | null = null;
  let minZ = Infinity;
  let box: ParsedNc['cutBox'] = null;
  const unknown = new Set<string>();
  const lines = text.split(/\r?\n/);
  if (lines.length > 400_000) errors.push('Arquivo grande demais (mais de 400 mil linhas).');
  lines.slice(0, 400_000).forEach((raw, n) => {
    const line = raw.replace(/\(.*?\)/g, '').replace(/;.*$/, '').toUpperCase().replace(/\s+/g, '');
    if (!line || line === '%') return;
    const words = [...line.matchAll(/([A-Z])([-+]?\d*\.?\d+)/g)].map((m) => [m[1], Number(m[2])] as [string, number]);
    if (words.map((w) => w[0]).join('').length === 0 || line.replace(/([A-Z])([-+]?\d*\.?\d+)/g, '') !== '') {
      unknown.add(`linha ${n + 1}: "${raw.trim().slice(0, 40)}"`);
      return;
    }
    const get = (k: string) => words.find((w) => w[0] === k)?.[1];
    for (const [k, v] of words) {
      if (k === 'G') {
        if (v === 20) errors.push(`Linha ${n + 1}: G20 (polegadas). Salve o arquivo do Aspire em milímetros.`);
        else if (v === 91) errors.push(`Linha ${n + 1}: G91 (coordenadas incrementais). Use o pós-processador de sempre, com coordenadas absolutas.`);
        else if (v === 18 || v === 19) errors.push(`Linha ${n + 1}: G${v} (arco fora do plano XY) não é aceito.`);
        else if (v === 0 || v === 1 || v === 2 || v === 3) motion = v;
        else if (v === 43) { /* G43 Hn: compensação da ferramenta; sai no cabeçalho do Lacut */ }
        else if (!IGNORED_G.has(v)) unknown.add(`G${v}`);
      } else if (k === 'M') {
        if (v === 6) {
          const t = get('T');
          if (t === undefined || !Number.isInteger(t) || t < 1) errors.push(`Linha ${n + 1}: troca de ferramenta sem T.`);
          else {
            cur = { tool: t, rpm: null, moves: [] };
            segments.push(cur);
            zKnown = false;
          }
        } else if (!IGNORED_M.has(v)) unknown.add(`M${v}`);
      } else if (k === 'S') pendingS = v;
      else if (k === 'F') f = v;
      else if (k === 'R') errors.push(`Linha ${n + 1}: arco com R. Use arcos com I/J (padrão do Aspire) ou arcos em linhas.`);
      else if (!'XYZIJTHN'.includes(k)) unknown.add(k);
    }
    if (pendingS !== null && cur) {
      (cur as NcSegment).rpm = pendingS;
      pendingS = null;
    }
    const nx = get('X'), ny = get('Y'), nz = get('Z');
    if (nx === undefined && ny === undefined && nz === undefined) return;
    if (!cur) {
      // O Aspire põe "G0Z..." antes do primeiro T em alguns pós; sem ferramenta, só aceita subida.
      if (nx !== undefined || ny !== undefined) errors.push(`Linha ${n + 1}: movimento antes da troca de ferramenta (T..M6).`);
      if (nz !== undefined) z = nz;
      return;
    }
    if (nz !== undefined) zKnown = true;
    if (motion === null) {
      errors.push(`Linha ${n + 1}: movimento sem G0/G1/G2/G3.`);
      return;
    }
    const sx = x, sy = y;
    x = nx ?? x;
    y = ny ?? y;
    z = nz ?? z;
    const mv: NcMove = { g: motion, x, y, z: zKnown ? z : Infinity };
    if (!zKnown) {
      // Sem Z conhecido só vale andar no rápido (fica na altura segura); cortar assim seria adivinhar a altura.
      if (motion !== 0) {
        errors.push(`Linha ${n + 1}: corte depois da troca de ferramenta sem dizer o Z.`);
        return;
      }
      (cur as NcSegment).moves.push(mv);
      return;
    }
    if (motion !== 0) {
      if (f === undefined) errors.push(`Linha ${n + 1}: corte sem avanço (F).`);
      mv.f = f;
    }
    if (motion === 2 || motion === 3) {
      const i = get('I') ?? 0, j = get('J') ?? 0;
      if (get('I') === undefined && get('J') === undefined) errors.push(`Linha ${n + 1}: arco sem I/J.`);
      mv.i = i;
      mv.j = j;
    }
    (cur as NcSegment).moves.push(mv);
    minZ = Math.min(minZ, z);
    if (motion !== 0 && z < T - 1e-6) {
      const pts: Pt[] = [[sx, sy], [x, y]];
      if (motion === 2 || motion === 3) {
        const r = Math.hypot(mv.i!, mv.j!);
        const cx = sx + mv.i!, cy = sy + mv.j!;
        pts.push([cx - r, cy - r], [cx + r, cy + r]); // caixa do círculo inteiro (folgado)
      }
      for (const [px, py] of pts) {
        box = box ? { x0: Math.min(box.x0, px), y0: Math.min(box.y0, py), x1: Math.max(box.x1, px), y1: Math.max(box.y1, py) } : { x0: px, y0: py, x1: px, y1: py };
      }
    }
  });
  if (unknown.size) errors.push(`Comandos que o sistema não conhece (não vou adivinhar): ${[...unknown].slice(0, 8).join(', ')}${unknown.size > 8 ? '…' : ''}.`);
  if (!segments.length) errors.push('O arquivo não tem troca de ferramenta (T..M6).');
  if (segments.length && !segments.some((s) => s.moves.some((m) => m.g !== 0 && m.z < T))) warnings.push('O arquivo não corta nada abaixo do topo da peça.');
  for (const s of segments) if (s.rpm === null) errors.push(`T${s.tool}: sem rotação (S) no arquivo.`);
  return { segments, errors, warnings, tools: [...new Set(segments.map((s) => s.tool))], minZ: Number.isFinite(minZ) ? minZ : 0, cutBox: box };
}

/** Caminhos de corte (abaixo do topo) em linhas, para desenhar na tela. Arcos viram segmentos. */
export function ncPreview(p: ParsedNc, T: number, maxPts = 4000): { tool: number; paths: Pt[][] }[] {
  const out: { tool: number; paths: Pt[][] }[] = [];
  let total = 0;
  for (const s of p.segments) {
    const paths: Pt[][] = [];
    let curPath: Pt[] | null = null;
    let px = 0, py = 0;
    for (const m of s.moves) {
      if (m.g !== 0 && m.z < T - 1e-6) {
        if (!curPath) curPath = [[px, py]];
        if (m.g === 2 || m.g === 3) curPath.push(...arcPoints([px, py], [m.x, m.y], m.i!, m.j!, m.g === 2).slice(1));
        else curPath.push([m.x, m.y]);
      } else if (curPath) {
        paths.push(curPath);
        curPath = null;
      }
      px = m.x;
      py = m.y;
    }
    if (curPath) paths.push(curPath);
    total += paths.reduce((a, q) => a + q.length, 0);
    out.push({ tool: s.tool, paths });
  }
  if (total > maxPts) {
    const step = Math.ceil(total / maxPts);
    for (const o of out) o.paths = o.paths.map((q) => q.filter((_, k) => k % step === 0 || k === q.length - 1));
  }
  return out;
}

/** Pontos de um arco (G2 horário, G3 anti-horário), centro = início + (I, J). */
export function arcPoints(a: Pt, b: Pt, i: number, j: number, cw: boolean): Pt[] {
  const cx = a[0] + i, cy = a[1] + j;
  const r = Math.hypot(i, j);
  let a0 = Math.atan2(a[1] - cy, a[0] - cx);
  let a1 = Math.atan2(b[1] - cy, b[0] - cx);
  if (cw) { while (a1 >= a0 - 1e-9) a1 -= 2 * Math.PI; } else { while (a1 <= a0 + 1e-9) a1 += 2 * Math.PI; }
  const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 36)));
  return Array.from({ length: n + 1 }, (_, k) => {
    const t = a0 + ((a1 - a0) * k) / n;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)] as Pt;
  });
}
