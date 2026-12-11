/**
 * Puxador cava: o mesmo caminho que o Aspire gera para a fábrica (arquivos "PORTA PUXADOR DO LADO DIREITO" e
 * "ESQUERDO" que o Michael mandou em 08/12), esticado para o comprimento de cada porta.
 *
 * O que foi copiado dos dois .nc (porta de 400 mm de largura, chapa de 15 mm, Z0 = mesa):
 * - linha de centro da cava a 45 mm da borda (esquerda X 45; direita X 355);
 * - desbaste com a fresa de 8 mm (T16): mergulho no começo da linha, a linha de centro com os "biquinhos" de
 *   0,328 mm nas pontas, depois voltas a ±4,4 / ±11,6 / ±18,8 mm com laço de 3,128 mm em cada canto e a última
 *   volta a ±26 mm sem laço (porta esquerda; a direita só tinha as duas primeiras voltas);
 * - acabamento com a ferramenta de forma da cava (T5): retângulo a ±20,1 mm da linha de centro, entrando em
 *   rampa de 50 mm de Z (espessura + 0,2) até o fundo, volta inteira e repasse dos 9,8 mm do primeiro canto;
 * - fundo 9,8 mm abaixo do topo (Z 5,2 na chapa de 15); avanços 2500 (mergulho/rampa), 8500 (desbaste),
 *   5000 (acabamento).
 * Tudo isso é configurável em Máquina e ferramentas > usinagem.
 *
 * Medidas como o Michael desenha no Aspire (10/12): o vetor da cava é o retângulo da T5 (40,2 mm de largura) e as
 * distâncias e o comprimento são desse vetor. Distância de cada ponta escolhida em cada porta; 0 = rente: o vetor
 * começa 50 mm fora da peça "para a fresa não estragar a peça" (no print do Michael, cava de 100 mm em que só 50
 * ficam na peça). Comprimento (opcional) = quanto da cava fica na peça, a partir da ponta de baixo/esquerda.
 */
export type Pt = [number, number];

export type CavaSide = 'esquerda' | 'direita' | 'baixo' | 'cima';
export const CAVA_SIDES: CavaSide[] = ['esquerda', 'direita', 'baixo', 'cima'];

export interface Cava {
  side: CavaSide;
  /** Lateral: distância da ponta de baixo (Y 0). Em cima/embaixo: do lado esquerdo (X 0). Em mm; 0 = rente. */
  start: number;
  /** Lateral: da ponta de cima (Y L). Em cima/embaixo: do lado direito (X W). */
  end: number;
  /** Comprimento da cava na peça, a partir de start (mm). Vazio = vai até `end` da outra ponta. */
  length?: number;
}

export interface CavaSettings {
  cavaEdgeMm: number; // linha de centro até a borda (Aspire: 45)
  cavaEndOffsetMm: number; // ajuste extra nas pontas da linha de centro (0 = medida igual ao vetor do Aspire)
  cavaRenteOutMm: number; // cava rente: o vetor começa este tanto fora da peça (Michael: 50)
  cavaDepthMm: number; // fundo abaixo do topo (Aspire: 9,8)
  cavaRoughTool: number; // T do desbaste (fábrica: 16, fresa 8x32)
  cavaFinishTool: number; // T do acabamento (fábrica: 5, cava)
  cavaFinishOffsetMm: number; // acabamento a ± deste valor da linha de centro (Aspire: 20,1)
  cavaPlungeFeed: number; // 2500
  cavaRoughFeed: number; // 8500
  cavaFinishFeed: number; // 5000
}

export const CAVA_DEFAULTS: CavaSettings = {
  cavaEdgeMm: 45,
  cavaEndOffsetMm: 0,
  cavaRenteOutMm: 50,
  cavaDepthMm: 9.8,
  cavaRoughTool: 16,
  cavaFinishTool: 5,
  cavaFinishOffsetMm: 20.1,
  cavaPlungeFeed: 2500,
  cavaRoughFeed: 8500,
  cavaFinishFeed: 5000,
};

const NIB = 0.328; // "biquinho" nas pontas da linha de centro (Aspire)
const LOOP = 3.128; // laço nos cantos das voltas (Aspire)
const RINGS = [4.4, 11.6, 18.8]; // voltas com laço
const LAST_RING = 26; // última volta, sem laço
const RAMP = 50;

/** Lê as cavas salvas na usinagem da peça (machining.cavas). */
export function cavasOf(machining: unknown): Cava[] {
  const m = machining && typeof machining === 'object' ? (machining as Record<string, unknown>) : {};
  const list = Array.isArray(m.cavas) ? m.cavas : [];
  return list
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
    .map((c) => {
      const len = c.length === null || c.length === undefined || c.length === '' ? undefined : Number(c.length);
      return { side: c.side as CavaSide, start: Number(c.start), end: Number(c.end ?? 0), ...(len !== undefined ? { length: len } : {}) };
    })
    .filter((c) => CAVA_SIDES.includes(c.side) && Number.isFinite(c.start) && Number.isFinite(c.end) && (c.length === undefined || Number.isFinite(c.length)));
}

/**
 * Caminhos da cava no sistema da peça (lx = ao longo da largura, ly = ao longo do comprimento, como o Speedy).
 * Gera no sistema "do Aspire" (porta em pé: v = atravessado, u = ao longo) e gira para cima/baixo (só giro, sem
 * espelhar, para a fresa andar no mesmo sentido do arquivo do Aspire).
 */
export function cavaPaths(c: Cava, W: number, L: number, s: CavaSettings) {
  const along = c.side === 'esquerda' || c.side === 'direita' ? L : W;
  const across = c.side === 'esquerda' || c.side === 'direita' ? W : L;
  // Vetor da cava (retângulo da T5) ao longo da porta: de a até b. Rente = começa/termina fora da peça.
  const out = s.cavaRenteOutMm;
  const a = c.start > 0 ? c.start : -out;
  const b = c.length !== undefined && c.length > 0 ? c.start + c.length : c.end > 0 ? along - c.end : along + out;
  const f0 = s.cavaFinishOffsetMm + s.cavaEndOffsetMm;
  const u0 = a + f0;
  const u1 = b - f0;
  // Porta em pé como no Aspire (X = largura, Y = comprimento): esquerda perto de X 0, direita perto de X W,
  // embaixo perto de Y 0, em cima perto de Y L.
  // Em cima/embaixo o giro leva v para ly = L − v: a de cima fica em v = borda, a de baixo em v = L − borda.
  const vc = c.side === 'esquerda' || c.side === 'cima' ? s.cavaEdgeMm : across - s.cavaEdgeMm;
  // Ponto no sistema do Aspire (v = X, u = Y) → peça. Cima/baixo: giro de 90° (v, u) → (u, across - v) mantém o
  // sentido da volta.
  const toPiece = ([v, u]: Pt): Pt => (c.side === 'esquerda' || c.side === 'direita' ? [v, u] : [u, across - v]);
  const P = (v: number, u: number): Pt => toPiece([v, u]);

  const rough: Pt[] = [P(vc - NIB, u0 - NIB)];
  rough.push(P(vc, u0), P(vc + NIB, u0 - NIB), P(vc, u0), P(vc, u1), P(vc + NIB, u1 + NIB), P(vc, u1), P(vc - NIB, u1 + NIB), P(vc, u1), P(vc, u0), P(vc - NIB, u0 - NIB));
  for (const o of RINGS) {
    const a = vc - o, b = vc + o, y0 = u0 - o, y1 = u1 + o;
    rough.push(
      P(a, y0), P(b, y0), P(b + LOOP, y0 - LOOP), P(b, y0),
      P(b, y1), P(b + LOOP, y1 + LOOP), P(b, y1),
      P(a, y1), P(a - LOOP, y1 + LOOP), P(a, y1),
      P(a, y0), P(a - LOOP, y0 - LOOP), P(a, y0),
    );
  }
  {
    const o = LAST_RING, a = vc - o, b = vc + o, y0 = u0 - o, y1 = u1 + o;
    rough.push(P(a, y0), P(b, y0), P(b, y1), P(a, y1), P(a, y0));
  }
  const f = s.cavaFinishOffsetMm;
  const finish: Pt[] = [P(vc - f, u0 - f), P(vc + f, u0 - f), P(vc + f, u1 + f), P(vc - f, u1 + f), P(vc - f, u0 - f)];
  return { rough, finish, length: u1 - u0, ok: u1 > u0 };
}

/** Rampa do acabamento: 50 mm ao longo da volta, de zTop até zBottom (Aspire: Z15,2 → Z7,16 → Z5,2). */
export function rampPoints(path: Pt[], zTop: number, zBottom: number): { p: Pt; z: number }[] {
  const out: { p: Pt; z: number }[] = [];
  let done = 0;
  for (let i = 1; i < path.length && done < RAMP - 1e-9; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const take = Math.min(seg, RAMP - done);
    done += take;
    const p: Pt = [a[0] + ((b[0] - a[0]) * take) / seg, a[1] + ((b[1] - a[1]) * take) / seg];
    out.push({ p, z: zTop - ((zTop - zBottom) * done) / RAMP });
  }
  return out;
}
