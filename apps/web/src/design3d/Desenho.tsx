import type { ReactNode } from 'react';

/** Desenhos das telas de padrões: cada medida tem uma letra, a mesma do campo. A letra do campo em uso fica destacada. */
export type Qual = 'balcao' | 'aereo' | 'porta' | 'gaveta' | 'rodape' | 'furos';
export function Desenho({ qual, foco }: { qual: Qual; foco: string }) {
  /** Cota de um ponto a outro, com a letra no meio. */
  const C = (l: string, x1: number, y1: number, x2: number, y2: number, dx = 0, dy = 0) => {
    const v = Math.abs(y2 - y1) > Math.abs(x2 - x1), t = 3.5, mx = (x1 + x2) / 2 + dx, my = (y1 + y2) / 2 + dy;
    return (
      <g key={l} className={`cota${foco === l ? ' on' : ''}`}>
        <path d={v ? `M${x1} ${y1}V${y2}M${x1 - t} ${y1}h${2 * t}M${x1 - t} ${y2}h${2 * t}` : `M${x1} ${y1}H${x2}M${x1} ${y1 - t}v${2 * t}M${x2} ${y1 - t}v${2 * t}`} />
        <circle cx={mx} cy={my} r={8.5} /><text x={mx} y={my + 3.6}>{l}</text>
      </g>
    );
  };
  const R = (x: number, y: number, w: number, h: number, c = 'ch') => <rect key={`${x},${y},${w},${h}`} x={x} y={y} width={w} height={h} className={c} />;
  const T = (x: number, y: number, t: string) => <text key={t} x={x} y={y} className="tx">{t}</text>;
  const D: Record<Qual, ReactNode> = {
    // De lado: a parede à esquerda, a frente à direita.
    balcao: <>
      <path className="ar" d="M34 10V226M20 226H300" />
      {R(38, 30, 190, 160, 'in')}{R(38, 182, 190, 8)}{R(218, 30, 10, 26, 'fr')}{R(38, 30, 26, 8)}{R(38, 108, 158, 7, 'pr')}{R(230, 33, 8, 154, 'fr')}{R(38, 191, 162, 35, 'ma')}
      {C('A', 268, 30, 268, 190)}{C('B', 38, 16, 228, 16)}{C('C', 16, 191, 16, 226)}{C('D', 250, 20, 250, 33, 14, -4)}{C('E', 250, 187, 250, 200, 14, 8)}{C('F', 204, 30, 204, 56, -12)}{C('G', 196, 111, 228, 111, 0, 14)}{C('H', 200, 210, 228, 210, 0, -8)}
      {T(120, 80, 'lateral')}
    </>,
    aereo: <>
      <path className="ar" d="M34 10V226M20 226H300" />
      {R(38, 30, 170, 130, 'in')}{R(38, 30, 170, 8)}{R(38, 152, 170, 8)}{R(48, 35, 4, 120, 'fu')}{R(52, 92, 124, 7, 'pr')}{R(210, 33, 8, 124, 'fr')}
      {C('A', 250, 30, 250, 160)}{C('B', 38, 16, 208, 16)}{C('C', 90, 160, 90, 226)}{C('D', 230, 20, 230, 33, 14, -4)}{C('E', 230, 157, 230, 170, 14, 8)}{C('G', 176, 95, 208, 95, 0, 14)}
      {T(100, 70, 'lateral')}
    </>,
    // Porta por dentro, com os canecos, e a vizinha.
    porta: <>
      {R(40, 14, 120, 212, 'fr')}{R(168, 14, 110, 212, 'fr')}
      <circle cx={62} cy={54} r={13} className="fu" /><circle cx={62} cy={186} r={13} className="fu" />
      {[40, 68, 172, 200].map((y) => <circle key={y} cx={70} cy={y} r={2} className="pt" />)}
      {C('A', 160, 120, 168, 120, 4, -16)}{C('B', 100, 14, 100, 54)}{C('C', 40, 88, 62, 88, 0, 13)}{C('D', 49, 186, 75, 186, 34)}
      {T(112, 130, 'porta por dentro')}
    </>,
    // De lado (esquerda) e de frente (direita).
    gaveta: <>
      {R(16, 36, 128, 80, 'in')}{R(30, 60, 108, 34, 'cx')}{R(140, 44, 8, 66, 'fr')}
      <circle cx={54} cy={77} r={2.4} className="pt" /><circle cx={122} cy={77} r={2.4} className="pt" />
      {C('A', 30, 140, 138, 140)}{C('B', 122, 24, 144, 24, -16)}{C('C', 54, 164, 144, 164)}{C('D', 160, 94, 160, 110, 10, 10)}{C('E', 160, 44, 160, 60, 10, -10)}
      {R(196, 36, 104, 80, 'in')}{R(196, 36, 7, 80)}{R(293, 36, 7, 80)}{R(210, 60, 76, 34, 'cx')}
      {C('F', 203, 76, 210, 76, 24)}{T(62, 200, 'gaveta de lado')}{T(248, 200, 'de frente (sem a frente)')}
    </>,
    // Quadro visto de cima; a frente embaixo.
    rodape: <>
      {R(20, 30, 280, 150, 'in')}{R(24, 34, 272, 10, 'ma')}{R(24, 126, 272, 10, 'ma')}{R(24, 44, 10, 82, 'ma')}{R(286, 44, 10, 82, 'ma')}{R(112, 44, 10, 82, 'ma')}{R(200, 44, 10, 82, 'ma')}
      {C('A', 160, 136, 160, 180)}{C('B', 34, 84, 112, 84)}{C('C', 24, 14, 296, 14)}{C('D', 244, 126, 244, 136, 16, -6)}
      {T(80, 168, 'frente do balcão')}
    </>,
    // Ponta de uma chapa parafusada em outra.
    furos: <>
      {R(30, 40, 250, 110, 'in')}{R(30, 40, 250, 12)}
      {[60, 155, 250].map((x) => <circle key={x} cx={x} cy={46} r={3.4} className="pt" />)}
      {C('A', 30, 74, 60, 74, 0, 0)}{C('C', 30, 176, 280, 176)}{T(155, 118, 'junção comprida')}
      {R(30, 196, 60, 10)}{[42, 78].map((x) => <circle key={x} cx={x} cy={201} r={2.6} className="pt" />)}{C('B', 30, 222, 42, 222, 18)}{T(130, 205, 'junção curta')}
      {C('D', 247, 26, 253, 26, 16, -4)}
    </>,
  };
  return <svg viewBox="0 0 312 236" className="p3-des" aria-hidden>{D[qual]}</svg>;
}
