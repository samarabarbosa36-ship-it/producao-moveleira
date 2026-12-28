import { tintasNasParedes } from '../../../api/src/design3d/formas';
import { vaosNasParedes } from '../../../api/src/design3d/vaos';
import { useEffect, useMemo, useRef, useState } from 'react';
import { inverter, ladoCerto, medirParede, paredes, type Ponto, type Projeto3D, reencaixar, type Sala } from '../../../api/src/design3d/engine';
import { Modal } from '../ui';
import { lerMm, Num } from './Num';
import { porFora } from './scene';
import { Ic } from './icones';

/**
 * Telinha das paredes: escolhe altura e espessura, desenha a planta digitando as medidas e o ambiente inteiro
 * sai de uma vez. Dá para desenhar com o mouse, com o teclado (medida + seta) ou com os botões (celular).
 */
const SETAS: { k: string; t: string; nome: string; v: Ponto }[] = [
  { k: 'ArrowLeft', t: '←', nome: 'para a esquerda', v: { x: -1, y: 0 } }, { k: 'ArrowUp', t: '↑', nome: 'para cima', v: { x: 0, y: -1 } },
  { k: 'ArrowDown', t: '↓', nome: 'para baixo', v: { x: 0, y: 1 } }, { k: 'ArrowRight', t: '→', nome: 'para a direita', v: { x: 1, y: 0 } },
];
const PRONTOS: { nome: string; pts: Ponto[]; fechado: boolean }[] = [
  { nome: 'Uma parede', fechado: false, pts: [{ x: 0, y: 0 }, { x: 3000, y: 0 }] },
  { nome: 'Em L', fechado: false, pts: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2500 }] },
  { nome: 'Em U', fechado: false, pts: [{ x: 0, y: 2500 }, { x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2500 }] },
  { nome: 'Fechado', fechado: true, pts: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2500 }, { x: 0, y: 2500 }] },
];
const girar = (v: Ponto): Ponto => ({ x: -v.y, y: v.x }); // 90° no sentido do relógio
const dist = (a: Ponto, b: Ponto) => Math.hypot(a.x - b.x, a.y - b.y);
type Est = { pts: Ponto[]; fechado: boolean };

/** Fecha o ambiente; se faltar um canto, cria (paredes no esquadro). */
export function fechar(pts: Ponto[]): Est | null {
  if (pts.length < 3) return null;
  const f = pts[0], p = pts[pts.length - 1], a = pts[pts.length - 2];
  if (dist(p, f) < 30) return pts.length > 3 ? { pts: pts.slice(0, -1), fechado: true } : null;
  const L = dist(p, a), d = { x: (p.x - a.x) / L, y: (p.y - a.y) / L }, q = girar(d);
  const reto = (v: Ponto) => Math.abs(v.x) < 1e-6 || Math.abs(v.y) < 1e-6;
  const ao = (f.x - p.x) * d.x + (f.y - p.y) * d.y, lado = (f.x - p.x) * q.x + (f.y - p.y) * q.y;
  if (reto(d) && Math.abs(ao) > 1 && Math.abs(lado) > 1) return { pts: [...pts, { x: Math.round(p.x + q.x * lado), y: Math.round(p.y + q.y * lado) }], fechado: true };
  return { pts, fechado: true };
}

export function Paredes({ d, novo, onClose, onSave }: { d: Projeto3D; novo: boolean; onClose: () => void; onSave: (d: Projeto3D) => void }) {
  const [alt, setAlt] = useState(d.sala.alt);
  const [esp, setEsp] = useState(d.sala.esp);
  const [hist, setHist] = useState<Est[]>([novo ? { pts: [], fechado: false } : { pts: d.sala.pts, fechado: d.sala.fechado }]);
  const { pts, fechado } = hist[hist.length - 1];
  const [inv, setInv] = useState(() => !novo && ladoCerto(d) !== d);
  const [med, setMed] = useState('');
  const [livre, setLivre] = useState(false);
  const [rumo, setRumo] = useState<Ponto>({ x: 1, y: 0 });
  const [mouse, setMouse] = useState<Ponto | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null), campo = useRef<HTMLInputElement>(null);
  const muda = (e: Est) => { setHist([...hist, e]); setMsg(null); };

  const ult = pts[pts.length - 1] ?? null;
  const digitada = Math.round(lerMm(med) ?? 0);

  // O que o mouse está propondo: direção (de 90 em 90 graus, ou de 15 em 15) e medida.
  const alvo = useMemo(() => {
    if (!ult || !mouse || fechado) return null;
    if (pts.length > 2 && dist(mouse, pts[0]) < Math.max(200, vista(pts).w / 45)) return { fecha: true as const, dir: rumo, comp: 0 };
    const dx = mouse.x - ult.x, dy = mouse.y - ult.y;
    if (Math.hypot(dx, dy) < 60) return null;
    const passo = livre ? Math.PI / 12 : Math.PI / 2, ang = Math.round(Math.atan2(dy, dx) / passo) * passo;
    const dir = { x: Math.round(Math.cos(ang) * 1e6) / 1e6, y: Math.round(Math.sin(ang) * 1e6) / 1e6 };
    return { fecha: false as const, dir, comp: Math.max(50, Math.round((dx * dir.x + dy * dir.y) / 10) * 10) };
  }, [mouse, ult, livre, fechado, pts, rumo]);

  const por = (dir: Ponto, comp: number) => {
    if (fechado) return;
    if (!(comp >= 50 && comp <= 30000)) { setMsg('Digite a medida da parede em milímetros (ex.: 3200).'); campo.current?.focus(); return; }
    const a = ult ?? { x: 0, y: 0 }, b = { x: Math.round((a.x + dir.x * comp) * 10) / 10, y: Math.round((a.y + dir.y * comp) * 10) / 10 };
    const ant = pts[pts.length - 2];
    if (ant && Math.abs((a.x - ant.x) * dir.y - (a.y - ant.y) * dir.x) < 1 && (a.x - ant.x) * dir.x + (a.y - ant.y) * dir.y < 0) { setMsg('Essa parede voltaria em cima da anterior. Escolha outra direção.'); return; }
    const np = [...(ult ? pts : [a]), b];
    muda(np.length > 3 && dist(b, np[0]) < 30 ? { pts: np.slice(0, -1), fechado: true } : { pts: np, fechado: false });
    setRumo(girar(dir));
    setMed('');
    setMouse(null);
    campo.current?.focus();
  };
  const fecha = () => { const e = fechar(pts); if (e) { muda(e); setMouse(null); } else setMsg('Desenhe pelo menos duas paredes antes de fechar.'); };

  useEffect(() => { campo.current?.focus({ preventScroll: true }); }, []);
  const tecla = (e: React.KeyboardEvent) => {
    const s = SETAS.find((x) => x.k === e.key);
    if (s && med) { e.preventDefault(); por(s.v, digitada); return; }
    if (e.key === 'Enter') { e.preventDefault(); if (med) por(alvo && !alvo.fecha ? alvo.dir : rumo, digitada); }
  };
  const ponto = (e: { clientX: number; clientY: number }): Ponto => {
    const m = svg.current!.getScreenCTM()!.inverse(), p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: p.x, y: p.y };
  };
  const clica = (e: React.PointerEvent) => {
    if (fechado) return;
    if (!ult) { const p = ponto(e); muda({ pts: [{ x: Math.round(p.x / 100) * 100, y: Math.round(p.y / 100) * 100 }], fechado: false }); setTimeout(() => campo.current?.focus()); return; }
    if (!alvo) return;
    if (alvo.fecha) fecha(); else por(alvo.dir, digitada || alvo.comp);
  };

  const sala: Sala = { alt, esp, pts, fechado };
  // Como vai ficar: virado para o lado certo (a parede grossa aparece do lado de fora).
  const pronto = (() => { const a = ladoCerto({ sala, mods: d.mods }); return inv && !fechado ? inverter(a) : a; })();
  const ws = paredes(sala);
  const V = vista(pts);
  const u = V.w / 100; // 1% da largura do desenho: letras e linhas sempre do mesmo tamanho na tela
  const fora = pts.length > 1 ? porFora(pronto.sala) : [];
  const mede = (i: number, v: number) => { const p = medirParede(sala, i, v); if (p) muda({ pts: p, fechado }); else setMsg('Com essa medida o ambiente não fecha.'); };
  const ghost = alvo && !alvo.fecha && ult ? { x: ult.x + alvo.dir.x * (digitada || alvo.comp), y: ult.y + alvo.dir.y * (digitada || alvo.comp) } : null;
  const sugere = !alvo && !!digitada && !fechado ? { a: ult ?? { x: 0, y: 0 }, b: { x: (ult?.x ?? 0) + rumo.x * digitada, y: (ult?.y ?? 0) + rumo.y * digitada } } : null;
  const area = fechado ? Math.abs(pts.reduce((s, a, i) => { const b = pts[(i + 1) % pts.length]; return s + (a.x * b.y - b.x * a.y) / 2; }, 0)) / 1e6 : 0;

  const vaos = d.vaos?.length && pts.length > 1 ? vaosNasParedes(d.sala, pronto.sala, d.vaos) : undefined;
  const salvar = () => onSave(reencaixar({ ...d, ...pronto, vaos, ...(d.tintas ? { tintas: tintasNasParedes(d.sala, pronto.sala, d.tintas) } : {}) }));
  return (
    <Modal wide title="Paredes do ambiente" onClose={onClose} actions={<><button onClick={onClose}>Cancelar</button><button className="primary" disabled={ws.length < 1} onClick={salvar}>Criar o ambiente</button></>}>
      <div className="p3w">
        <div className="p3w-form">
          <div className="p3w-duas">
            <label className="f">Altura das paredes (mm)<Num value={alt} min={1000} max={6000} onChange={setAlt} /></label>
            <label className="f">Espessura (mm)<Num value={esp} min={20} max={600} onChange={setEsp} /></label>
          </div>
          <div className="p3-chips">{[100, 150, 200].map((v) => <button key={v} type="button" className={esp === v ? 'on' : ''} onClick={() => setEsp(v)}>{v} mm</button>)}</div>
          {!fechado && (
            <div className="p3w-nova">
              <b>{pts.length > 1 ? `Parede ${pts.length}` : 'Primeira parede'}</b>
              <label className="f">Medida (mm)<input ref={campo} inputMode="decimal" value={med} placeholder="ex.: 3200" onChange={(e) => { setMed(e.target.value.replace(/[^\d.,]/g, '')); setMsg(null); }} onKeyDown={tecla} /></label>
              <span className="small muted">Depois toque na direção (ou use as setas do teclado):</span>
              <div className="p3w-setas">{SETAS.map((s) => <button key={s.k} type="button" title={`Parede ${s.nome}`} aria-label={`Parede ${s.nome}`} onClick={() => por(s.v, digitada)}>{s.t}</button>)}</div>
              <label className="p3-ck"><input type="checkbox" checked={livre} onChange={(e) => setLivre(e.target.checked)} />Parede inclinada (de 15 em 15 graus, com o mouse)</label>
              <button type="button" disabled={pts.length < 3} onClick={fecha}><Ic n="quadro" />Fechar o ambiente</button>
            </div>
          )}
          {msg && <div className="alert warn small">{msg}</div>}
          {ws.length > 0 && (
            <div className="p3w-lista">
              <b>Medidas{fechado ? ` · ${area.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m²` : ''}</b>
              {ws.map((w) => <label key={w.i}><span>Parede {w.i + 1}</span><Num value={Math.round(w.comp * 10) / 10} min={50} max={30000} onChange={(v) => mede(w.i, v)} /></label>)}
            </div>
          )}
          <div className="p3-linha">
            <button type="button" disabled={hist.length < 2} onClick={() => { setHist(hist.slice(0, -1)); setMsg(null); }}><Ic n="desfazer" />Desfazer</button>
            <button type="button" disabled={!pts.length} onClick={() => { muda({ pts: [], fechado: false }); setRumo({ x: 1, y: 0 }); setInv(false); }}><Ic n="lixo" />Começar de novo</button>
            {!fechado && ws.length > 0 && <button type="button" onClick={() => setInv(!inv)} title="Os móveis ficam do lado de dentro"><Ic n="lados" />Trocar o lado de dentro</button>}
          </div>
        </div>
        <div className="p3w-des">
          <div className="p3-chips"><span className="small muted">Começar de um pronto:</span>{PRONTOS.map((p) => <button key={p.nome} type="button" onClick={() => { muda({ pts: p.pts, fechado: p.fechado }); setInv(false); }}>{p.nome}</button>)}</div>
          <svg ref={svg} viewBox={`${V.x} ${V.y} ${V.w} ${V.h}`} onPointerMove={(e) => e.pointerType !== 'touch' && setMouse(ponto(e))} onPointerLeave={() => setMouse(null)} onPointerDown={clica} role="img" aria-label="Planta do ambiente, vista de cima">
            <defs><pattern id="p3grade" width={500} height={500} patternUnits="userSpaceOnUse"><path d="M500 0H0V500" className="p3w-grade" strokeWidth={u / 8} /></pattern></defs>
            <rect x={V.x - V.w} y={V.y - V.h} width={V.w * 3} height={V.h * 3} fill="url(#p3grade)" />
            {fechado && <polygon points={pts.map((p) => `${p.x},${p.y}`).join(' ')} className="p3w-chao" />}
            {pts.length > 1 && paredes(pronto.sala).map((w) => {
              const j = (w.i + 1) % pts.length, P = pronto.sala.pts;
              return <polygon key={w.i} points={[P[w.i], P[j], fora[j], fora[w.i]].map((p) => `${p.x},${p.y}`).join(' ')} className="p3w-par" strokeWidth={u / 6} />;
            })}
            {vaos?.map((v) => { const w = paredes(pronto.sala).find((x) => x.i === v.parede); if (!w) return null; const em = (s: number) => ({ x: w.a.x + w.dir.x * s - (w.dentro.x * esp) / 2, y: w.a.y + w.dir.y * s - (w.dentro.y * esp) / 2 }), a = em(v.s), b = em(v.s + v.l); return <line key={v.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="p3w-vao" strokeWidth={esp} />; })}
            {ghost && ult && <line x1={ult.x} y1={ult.y} x2={ghost.x} y2={ghost.y} className="p3w-gh" strokeWidth={u / 2} strokeDasharray={`${u * 1.2} ${u}`} />}
            {sugere && <line x1={sugere.a.x} y1={sugere.a.y} x2={sugere.b.x} y2={sugere.b.y} className="p3w-gh" strokeWidth={u / 2} strokeDasharray={`${u * 1.2} ${u}`} />}
            {ghost && ult && <Rotulo a={ult} b={ghost} u={u} txt={String(digitada || alvo!.comp)} fora={{ x: 0, y: 0 }} vivo />}
            {ws.map((w) => { const k = pronto.sala.pts[0] === pts[0] ? 1 : -1; return <Rotulo key={w.i} a={w.a} b={w.b} u={u} txt={Math.round(w.comp).toLocaleString('pt-BR')} fora={{ x: w.dentro.x * k, y: w.dentro.y * k }} n={w.i + 1} />; })}
            {pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={!fechado && (i === 0 || i === pts.length - 1) ? u * 0.9 : u * 0.5} className={!fechado && i === pts.length - 1 ? 'p3w-pt on' : 'p3w-pt'} />)}
            {alvo?.fecha && <circle cx={pts[0].x} cy={pts[0].y} r={u * 2} className="p3w-fecha" strokeWidth={u / 3} />}
          </svg>
          <p className="small muted">{fechado ? 'Ambiente fechado. Clique numa medida para mudar: a parede da frente acompanha.' : !pts.length ? 'Digite a primeira medida e toque numa seta, ou clique no desenho para começar.' : 'Aponte com o mouse para onde a parede vai, digite a medida e aperte Enter. Para terminar, clique no primeiro ponto ou em Fechar o ambiente (pode deixar aberto também).'}</p>
        </div>
      </div>
    </Modal>
  );
}

function Rotulo({ a, b, u, txt, fora, n, vivo }: { a: Ponto; b: Ponto; u: number; txt: string; fora: Ponto; n?: number; vivo?: boolean }) {
  const x = (a.x + b.x) / 2 + fora.x * u * 3.2, y = (a.y + b.y) / 2 + fora.y * u * 3.2;
  let g = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  if (g > 90.5 || g < -89.5) g += 180;
  return <text x={x} y={y} fontSize={u * 2.7} transform={`rotate(${g} ${x} ${y})`} textAnchor="middle" dominantBaseline="central" className={vivo ? 'p3w-tx vivo' : 'p3w-tx'} strokeWidth={u * 0.7}>{txt}{n != null && <tspan className="p3w-n" fontSize={u * 1.8}>{`  (${n})`}</tspan>}</text>;
}
/** Parte da planta que aparece: tudo que foi desenhado, com folga para a próxima parede. */
function vista(pts: Ponto[]) {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(0, ...xs), x1 = Math.max(0, ...xs), y0 = Math.min(0, ...ys), y1 = Math.max(0, ...ys);
  const w = Math.max(x1 - x0 + 2400, (y1 - y0 + 2000) * 1.5, 6000), h = w / 1.5;
  return { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h };
}
