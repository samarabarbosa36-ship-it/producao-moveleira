import { MouseEvent as ReactMouseEvent, ReactNode, useEffect, useRef, useState } from 'react';

const INTERACTIVE = '.tile, button, a, input, select, textarea, label';

/**
 * Área que rola para os lados como o Trello: arrastar o fundo com o mouse, roda do mouse vira rolagem lateral,
 * setas ◀ ▶ nas bordas, setas do teclado, e rolagem sozinha ao arrastar um cartão perto da borda.
 * A posição fica guardada ao voltar para a tela.
 */
export default function HScroll({ className, children, storeKey, jumpTo, onAt }: {
  className: string; children: ReactNode; storeKey: string; jumpTo?: string | null; /** Avisa qual coluna (data-col) está na frente. */ onAt?: (col: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const pan = useRef<{ x: number; left: number } | null>(null);
  const [grab, setGrab] = useState(false);
  const [edges, setEdges] = useState({ left: false, right: false });

  const update = () => {
    const el = ref.current;
    if (!el) return;
    setEdges({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    sessionStorage.setItem(storeKey, String(el.scrollLeft));
    if (!onAt) return;
    const x = el.getBoundingClientRect().left;
    let at: HTMLElement | null = null;
    let best = Infinity;
    for (const col of el.querySelectorAll<HTMLElement>('[data-col]')) {
      const d = Math.abs(col.getBoundingClientRect().left - x);
      if (d < best) { best = d; at = col; }
    }
    if (at) onAt(at.dataset.col!);
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollLeft = Number(sessionStorage.getItem(storeKey) ?? 0);
    update();
    // Roda do mouse: vertical vira lateral, a não ser que esteja sobre uma coluna que ainda pode rolar para baixo/cima.
    // Na faixa de baixo a roda sempre anda para os lados.
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.ctrlKey) return;
      const onBar = !!(e.target as HTMLElement).closest('.hscroll-bar');
      const list = onBar ? null : (e.target as HTMLElement).closest('.board-list') as HTMLElement | null;
      if (list && list.scrollHeight > list.clientHeight) {
        const atTop = list.scrollTop <= 0 && e.deltaY < 0;
        const atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 1 && e.deltaY > 0;
        if (!atTop && !atBottom) return;
      }
      if (el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    const wrap = wrapRef.current ?? el;
    wrap.addEventListener('wheel', wheel, { passive: false });
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable], .modal')) return;
      if (e.key === 'ArrowRight') el.scrollBy({ left: 300, behavior: 'smooth' });
      if (e.key === 'ArrowLeft') el.scrollBy({ left: -300, behavior: 'smooth' });
    };
    window.addEventListener('keydown', key);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => { wrap.removeEventListener('wheel', wheel); window.removeEventListener('keydown', key); ro.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pular para uma coluna (escolhida na lista de etapas).
  useEffect(() => {
    if (!jumpTo || !ref.current) return;
    const col = ref.current.querySelector(`[data-col="${jumpTo}"]`) as HTMLElement | null;
    if (col) ref.current.scrollLeft = col.offsetLeft - ref.current.offsetLeft - 12;
  }, [jumpTo]);

  const startPan = (e: ReactMouseEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(INTERACTIVE)) return;
    pan.current = { x: e.clientX, left: ref.current!.scrollLeft };
    setGrab(true);
    const move = (ev: MouseEvent) => { if (pan.current && ref.current) ref.current.scrollLeft = pan.current.left - (ev.clientX - pan.current.x); };
    const up = () => { pan.current = null; setGrab(false); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    e.preventDefault();
  };

  const by = (d: number) => ref.current?.scrollBy({ left: d * Math.max(300, (ref.current?.clientWidth ?? 600) * 0.8), behavior: 'smooth' });

  return (
    <div className="hscroll-wrap" ref={wrapRef}>
      {edges.left && <button className="hscroll-arrow left" onClick={() => by(-1)} aria-label="Rolar para a esquerda">‹</button>}
      <div
        ref={ref}
        className={`${className}${grab ? ' grabbing' : ''}`}
        onScroll={update}
        onMouseDown={startPan}
        onDragOver={(e) => {
          // Arrastando um cartão perto da borda: o quadro anda sozinho.
          const el = ref.current;
          if (!el) return;
          const r = el.getBoundingClientRect();
          if (e.clientX < r.left + 90) el.scrollLeft -= 24;
          else if (e.clientX > r.right - 90) el.scrollLeft += 24;
        }}
      >
        {children}
      </div>
      {(edges.left || edges.right) && (
        <div className={`hscroll-bar${grab ? ' grabbing' : ''}`} onMouseDown={startPan} title="Arraste para os lados ou use a roda do mouse aqui">
          ⟷ arraste aqui ou use a roda do mouse para andar para os lados
        </div>
      )}
      {edges.right && <button className="hscroll-arrow right" onClick={() => by(1)} aria-label="Rolar para a direita">›</button>}
    </div>
  );
}
