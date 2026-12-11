/** Vetores do desenho de usinagem (machining.cam) para desenhar na peça e no plano (X = comprimento, Y = largura). */
import type { CamVector } from './CamEditor';

type P = [number, number];
function samplePts(v: CamVector): { pts: P[]; closed: boolean } {
  if (v.kind === 'circle') {
    const r = v.d / 2;
    return { pts: Array.from({ length: 41 }, (_, i) => [v.cx + r * Math.cos((i / 40) * 2 * Math.PI), v.cy + r * Math.sin((i / 40) * 2 * Math.PI)] as P), closed: true };
  }
  if (v.kind === 'rect') {
    const r = Math.max(0, Math.min(v.r ?? 0, v.w / 2, v.h / 2));
    const x0 = v.x, x1 = v.x + v.w, y0 = v.y, y1 = v.y + v.h;
    if (!r) return { pts: [[x0, y0], [x0, y1], [x1, y1], [x1, y0], [x0, y0]], closed: true };
    const out: P[] = [];
    const corner = (cx: number, cy: number, a0: number) => {
      for (let i = 0; i <= 8; i++) {
        const a = a0 - (Math.PI / 2) * (i / 8);
        out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
    };
    corner(x0 + r, y1 - r, Math.PI);
    corner(x1 - r, y1 - r, Math.PI / 2);
    corner(x1 - r, y0 + r, 0);
    corner(x0 + r, y0 + r, -Math.PI / 2);
    out.push(out[0]);
    return { pts: out, closed: true };
  }
  return { pts: v.closed ? [...v.pts, v.pts[0]] : v.pts, closed: !!v.closed };
}

/** Polilinhas no sistema do desenho das usinagens (X = comprimento ly, Y = largura lx). */
export function camShapes(machining: any): { points: string; closed: boolean }[] {
  const cam = machining?.cam;
  if (!cam || !Array.isArray(cam.vectors)) return [];
  return (cam.vectors as CamVector[]).map((v) => {
    const s = samplePts(v);
    return { points: s.pts.map(([x, y]) => `${y},${x}`).join(' '), closed: s.closed };
  });
}
