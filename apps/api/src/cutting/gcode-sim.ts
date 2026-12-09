/**
 * Leitura de um G-code (o mesmo texto que vai para a máquina) para a simulação na tela e os números do caminho.
 * Não muda nada no arquivo: só lê linha por linha, como a máquina leria (G0/G1 modais, eixos que não aparecem ficam).
 */

export type MoveKind = 'rapid' | 'down' | 'up' | 'entry' | 'cut';

export interface SimMove {
  k: MoveKind;
  a: [number, number, number]; // de X, Y, Z
  b: [number, number, number]; // para X, Y, Z
  f: number | null; // avanço (mm/min) do G1
  t: number | null; // ferramenta (T) em uso
  blk: number; // índice do bloco (comentário "(#### ... ####)")
  line: number; // nº da linha no arquivo (1 = primeira)
}

export interface SimSummary {
  lines: number;
  toolChanges: number;
  blocks: { name: string; tool: number | null; cutMm: number; airMm: number; lifts: number }[];
  cutMm: number; // G1 (corte, rampas e mergulhos), em X/Y/Z
  airMm: number; // G0 em X/Y (andando no ar)
  lifts: number; // subidas (G0 que sobe Z)
  entries: number; // descidas cortando (rampa ou mergulho)
  feedMinutes: number; // tempo dos G1 pelo avanço do próprio arquivo
}

const num = (line: string, a: string) => {
  const m = new RegExp(`${a}(-?[0-9]*\\.?[0-9]+)`).exec(line);
  return m ? Number(m[1]) : undefined;
};

export function simulateGcode(text: string | string[]): { moves: SimMove[]; summary: SimSummary } {
  const lines = Array.isArray(text) ? text : text.split(/\r?\n/);
  const pos: [number, number, number] = [0, 0, 0];
  let started = false;
  let feed: number | null = null;
  let tool: number | null = null;
  let blk = -1;
  const moves: SimMove[] = [];
  const blocks: SimSummary['blocks'] = [];
  let toolChanges = 0;
  lines.forEach((raw, i) => {
    const line = raw.trim().toUpperCase();
    const title = /^\(#### (.*) ####\)$/.exec(raw.trim());
    if (title && !/^TROCA DE FERRAMENTAS|^FERRAMENTA:/i.test(title[1])) {
      blocks.push({ name: title[1], tool, cutMm: 0, airMm: 0, lifts: 0 });
      blk = blocks.length - 1;
      return;
    }
    if (line.startsWith('(') || !line) return;
    const t = /(?:^|\s)T(\d+)\s*M6/.exec(line);
    if (t) {
      tool = Number(t[1]);
      toolChanges++;
      if (blk >= 0) blocks[blk].tool = tool;
      return;
    }
    const g = /^G0?([01])(?:\s|$)/.exec(line);
    if (!g) return;
    const isG1 = g[1] === '1';
    const x = num(line, 'X'), y = num(line, 'Y'), z = num(line, 'Z'), f = num(line, 'F');
    if (f !== undefined) feed = f;
    const b: [number, number, number] = [x ?? pos[0], y ?? pos[1], z ?? pos[2]];
    const a: [number, number, number] = [pos[0], pos[1], pos[2]];
    pos[0] = b[0]; pos[1] = b[1]; pos[2] = b[2];
    // Primeiro movimento: não se sabe de onde a máquina vem; só registra a posição.
    if (!started) { started = true; if (z !== undefined && x === undefined && y === undefined) return; }
    const dz = b[2] - a[2];
    const xy = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let k: MoveKind;
    if (!isG1) k = dz > 1e-6 ? 'up' : dz < -1e-6 && xy < 1e-6 ? 'down' : 'rapid';
    else k = dz < -1e-6 ? 'entry' : 'cut';
    moves.push({ k, a, b, f: isG1 ? feed : null, t: tool, blk, line: i + 1 });
    if (blk >= 0) {
      if (k === 'rapid') blocks[blk].airMm += xy;
      else if (k === 'cut' || k === 'entry') blocks[blk].cutMm += Math.hypot(xy, dz);
      else if (k === 'up') blocks[blk].lifts++;
    }
  });
  let cutMm = 0, airMm = 0, lifts = 0, entries = 0, feedMinutes = 0;
  for (const m of moves) {
    const xy = Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]);
    const len = Math.hypot(xy, m.b[2] - m.a[2]);
    if (m.k === 'rapid') airMm += xy;
    else if (m.k === 'up') lifts++;
    else if (m.k === 'cut' || m.k === 'entry') {
      cutMm += len;
      if (m.k === 'entry') entries++;
      if (m.f) feedMinutes += len / m.f;
    }
  }
  // Rampa: vários G1 seguidos descendo contam como uma entrada.
  entries = moves.filter((m, i) => m.k === 'entry' && moves[i - 1]?.k !== 'entry').length;
  const r = (v: number) => Math.round(v * 10) / 10;
  return {
    moves,
    summary: {
      lines: lines.filter((l) => l.trim()).length, toolChanges,
      blocks: blocks.map((b) => ({ ...b, cutMm: r(b.cutMm), airMm: r(b.airMm) })),
      cutMm: r(cutMm), airMm: r(airMm), lifts, entries, feedMinutes: Math.round(feedMinutes * 100) / 100,
    },
  };
}

/**
 * Confere que dois arquivos fazem exatamente os mesmos cortes (só em outra ordem): mesmos trechos de G1 na
 * profundidade (sem importar o sentido), mesmo número de entradas, mesmas trocas de ferramenta na mesma ordem,
 * mesmo cabeçalho e mesmo fim. A rampa de um caminho aberto feito no outro sentido desce pela outra ponta.
 */
export function sameCuts(a: string[], b: string[]): { ok: boolean; why: string | null } {
  const header = (l: string[]) => l.slice(0, l.findIndex((x) => /^G[01] /.test(x)));
  const footer = (l: string[]) => l.slice(-4);
  const tools = (l: string[]) => l.filter((x) => /^T\d+ M6|^S\d+ M3|^G43 /.test(x)).join('|');
  if (header(a).join('|') !== header(b).join('|')) return { ok: false, why: 'cabeçalho diferente' };
  if (footer(a).join('|') !== footer(b).join('|')) return { ok: false, why: 'fim do arquivo diferente' };
  if (tools(a) !== tools(b)) return { ok: false, why: 'trocas de ferramenta diferentes' };
  const sa = simulateGcode(a), sb = simulateGcode(b);
  if (sa.summary.entries !== sb.summary.entries) return { ok: false, why: 'número de entradas diferente' };
  if (sa.summary.lifts !== sb.summary.lifts) return { ok: false, why: 'número de subidas diferente' };
  // Forma canônica do que é cortado: por ferramenta, bloco e profundidade; trechos retos em X ou em Y viram a união
  // dos intervalos na mesma linha (o corte único pode dividir a mesma linha em pedaços diferentes conforme a ordem).
  const canon = (sim: { moves: SimMove[] }) => {
    const groups = new Map<string, [number, number][]>();
    const other: string[] = [];
    const r2 = (v: number) => v.toFixed(2);
    for (const m of sim.moves) {
      if (m.k !== 'cut') continue;
      const base = `${m.t}|${m.blk}|${r2(m.b[2])}`;
      const [x1, y1] = m.a, [x2, y2] = m.b;
      if (Math.abs(y1 - y2) < 1e-3) add(groups, `${base}|H|${r2(y1)}`, Math.min(x1, x2), Math.max(x1, x2));
      else if (Math.abs(x1 - x2) < 1e-3) add(groups, `${base}|V|${r2(x1)}`, Math.min(y1, y2), Math.max(y1, y2));
      else other.push(`${base}|${[[x1, y1], [x2, y2]].map((v) => v.map(r2).join(',')).sort().join('>')}`);
    }
    const lines: string[] = [];
    for (const [k, iv] of groups) {
      iv.sort((a, b) => a[0] - b[0]);
      let [s0, e0] = iv[0];
      for (const [s1, e1] of iv.slice(1)) {
        if (s1 <= e0 + 1e-3) e0 = Math.max(e0, e1);
        else { lines.push(`${k}|${r2(s0)}-${r2(e0)}`); [s0, e0] = [s1, e1]; }
      }
      lines.push(`${k}|${r2(s0)}-${r2(e0)}`);
    }
    return [...lines, ...other].sort();
  };
  if (Math.abs(sa.summary.cutMm - sb.summary.cutMm) > 1) return { ok: false, why: `comprimento de corte diferente (${sa.summary.cutMm} e ${sb.summary.cutMm} mm)` };
  const ca = canon(sa), cb = canon(sb);
  if (ca.length !== cb.length) return { ok: false, why: `trechos de corte diferentes (${ca.length} e ${cb.length})` };
  for (let i = 0; i < ca.length; i++) if (ca[i] !== cb[i]) return { ok: false, why: 'um trecho de corte mudou' };
  return { ok: true, why: null };
}

function add(g: Map<string, [number, number][]>, k: string, a: number, b: number) {
  if (!g.has(k)) g.set(k, []);
  g.get(k)!.push([a, b]);
}
