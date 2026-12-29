import { guardarPuxadores } from '../../../api/src/design3d/engine';
import type { Puxador3D } from '../../../api/src/design3d/puxadores';
import { useEffect, useRef, useState } from 'react';
import { type Mat3D, type Modulo3D, type Padroes3D, type Projeto3D, SOLTO } from '../../../api/src/design3d/engine';
import { type Calc, ListaPecas } from './pecas';
import { criarPalco, type Palco } from './scene';
import { Ic } from './icones';

/** Projeto de um módulo só, encostado numa parede, para ver o padrão ou o modelo em 3D. Sem chapa padrão, usa a primeira de 15 mm. */
export function projetoAmostra(m: Modulo3D, p: Padroes3D, mats: Mat3D[], puxs: Puxador3D[] = []): Projeto3D {
  const uma = mats.find((x) => x.esp === 15)?.id ?? '';
  return guardarPuxadores({
    ...(p.pux ? { pux: p.pux } : {}), ...(p.puxPos ? { puxPos: p.puxPos } : {}),
    sala: { alt: Math.max(1200, m.rodape + m.a + 300), esp: 100, pts: [{ x: -300, y: 0 }, { x: m.l + 300, y: 0 }], fechado: false },
    mods: [{ ...m, parede: SOLTO, s: 0, x: 0, y: 0, r: 0 }], mats: { ...p.mats, caixa: p.mats.caixa || uma, frente: p.mats.frente || uma }, ferr: p.ferr, regras: p.regras,
  }, puxs);
}

export function Amostra({ d, calc, mats, peca, onPeca, aberto: abre = false, lista = true }: { d: Projeto3D; calc: Calc; mats: Mat3D[]; peca?: string; onPeca?: (k: string | undefined) => void; aberto?: boolean; lista?: boolean }) {
  const m = d.mods[0], host = useRef<HTMLDivElement>(null), palco = useRef<Palco | null>(null), clique = useRef<{ x: number; y: number } | null>(null);
  const [aberto, setAberto] = useState(abre), [explodir, setExplodir] = useState(false);
  useEffect(() => setAberto(abre), [abre]);
  useEffect(() => { const s = criarPalco(host.current!); palco.current = s; return () => { s.fim(); palco.current = null; }; }, []);
  // Enquadra de novo só quando muda o tamanho ou o móvel, para não perder a vista a cada campo.
  const quadro = [m.id, m.l, m.a, m.p, m.rodape].join();
  useEffect(() => { void palco.current?.mostrar(d, mats, { aberto, explodir: explodir ? 0.35 : 0, puxador: !!d.ferr.puxador }).then(() => palco.current?.destacar(peca ? [{ mod: m.id, ref: peca }] : [])); }, [d, aberto, explodir]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void palco.current?.mostrar(d, mats, { aberto, explodir: explodir ? 0.35 : 0, puxador: !!d.ferr.puxador }).then(() => palco.current?.perto(m.id)); }, [quadro]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { palco.current?.destacar(peca ? [{ mod: m.id, ref: peca }] : []); }, [peca]); // eslint-disable-line react-hooks/exhaustive-deps
  const avisos = calc.flatMap((r) => r.avisos);
  return (
    <>
      <div className="p3-palco">
        <div ref={host} className="p3-tela" onPointerDown={(e) => { clique.current = { x: e.clientX, y: e.clientY }; }}
          onPointerUp={(e) => { const c = clique.current; if (onPeca && c && Math.hypot(e.clientX - c.x, e.clientY - c.y) < 6) onPeca(palco.current?.pegar(e.clientX, e.clientY)?.ref); }} />
        <div className="p3-modo">
          <button type="button" className={aberto ? 'on' : ''} onClick={() => { setAberto(!aberto); setExplodir(false); }}><Ic n="porta" />{aberto ? 'Fechar' : 'Abrir'}</button>
          <button type="button" className={explodir ? 'on' : ''} onClick={() => { setExplodir(!explodir); setAberto(false); }}><Ic n="separar" />Separar peças</button>
        </div>
      </div>
      {avisos.map((a, i) => <div key={i} className={`alert small ${a.nivel === 'erro' ? 'err' : 'warn'}`}>{a.txt}</div>)}
      {lista && <ListaPecas calc={calc} mats={mats} mod={m.id} peca={peca} onPeca={(_, k) => onPeca?.(k)} />}
    </>
  );
}
