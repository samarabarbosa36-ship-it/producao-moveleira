import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { ErrorBox, Loading } from './ui';

/**
 * Simulação do caminho da fresa de uma chapa, lida do próprio arquivo .nc (o mesmo que vai para a máquina).
 * Compara a ordem de sempre com a ordem otimizada. Não substitui o Simulate do NcStudio.
 */
type Kind = 'rapid' | 'down' | 'up' | 'entry' | 'cut';
type Move = [Kind, number, number, number, number, number, number, number | null, number, number];
type Summary = { lines: number; toolChanges: number; cutMm: number; airMm: number; lifts: number; entries: number; feedMinutes: number; blocks: { name: string; airMm: number }[] };
type Sim = {
  sheet: { widthMm: number; lengthMm: number; material: string };
  fileName: string; errors: string[]; active: 'padrao' | 'otimizada'; show: 'padrao' | 'otimizada';
  padrao: Summary | null; otimizada: Summary | null; sameCuts: { ok: boolean; why: string | null };
  moves: Move[]; blocks: { name: string; tool: number | null }[];
};

const m = (mm: number) => `${(mm / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} m`;
const pct = (a: number, b: number) => (a > 0 ? Math.round(((a - b) / a) * 1000) / 10 : 0);
const lessText = (p: number) => (p > 0 ? `${p.toLocaleString('pt-BR')}% menos` : 'igual');
const BLOCK_COLORS = ['#2563eb', '#c2410c', '#0891b2', '#db2777', '#4d7c0f', '#7c3aed']; // conferida para daltonismo (validador de paleta)

export default function GcodeSim({ planId, sheetIndex }: { planId: string; sheetIndex: number }) {
  const [ver, setVer] = useState<'padrao' | 'otimizada' | null>(null);
  const [data, setData] = useState<Sim | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(4);
  const [rapid, setRapid] = useState(() => localStorage.getItem('sim.rapid') ?? '');
  const timer = useRef<number | null>(null);

  useEffect(() => {
    setData(null);
    setErr(null);
    api.get<Sim>(`/cut-plans/${planId}/sheets/${sheetIndex}/simulacao${ver ? `?ver=${ver}` : ''}`).then((d) => {
      setData(d);
      setStep(d.moves.length);
      setPlaying(false);
    }, (e) => setErr((e as Error).message));
  }, [planId, sheetIndex, ver]);

  useEffect(() => {
    if (!playing || !data) return;
    timer.current = window.setInterval(() => setStep((s) => {
      if (s >= data.moves.length) { setPlaying(false); return s; }
      return Math.min(data.moves.length, s + speed);
    }), 60);
    return () => { if (timer.current) window.clearInterval(timer.current); };
  }, [playing, speed, data]);

  const W = data?.sheet.widthMm ?? 1840;
  const L = data?.sheet.lengthMm ?? 2750;
  const shown = useMemo(() => (data ? data.moves.slice(0, step) : []), [data, step]);
  const cur = shown[shown.length - 1];
  const blockName = cur && data ? data.blocks[cur[8]]?.name ?? '' : '';
  const rapidMmMin = Number(rapid.replace(',', '.'));
  const time = (s: Summary) => s.feedMinutes + (rapidMmMin > 0 ? s.airMm / rapidMmMin : 0);

  if (err) return <ErrorBox error={err} />;
  if (!data) return <Loading show />;
  if (data.errors.length) return <div className="alert err small">Chapa com erro no G-code; não há o que simular.</div>;
  const a = data.padrao!, b = data.otimizada!;
  const rows: [string, (s: Summary) => string, boolean][] = [
    ['Deslocamento no ar (G0 em X/Y)', (s) => m(s.airMm), true],
    ['Corte (G1, com rampas)', (s) => m(s.cutMm), false],
    ['Subidas da fresa (Z para cima)', (s) => String(s.lifts), false],
    ['Entradas na chapa (rampa ou mergulho)', (s) => String(s.entries), false],
    ['Trocas de ferramenta', (s) => String(s.toolChanges), false],
    ['Tempo cortando (pelo avanço F do arquivo)', (s) => `${s.feedMinutes.toLocaleString('pt-BR')} min`, false],
  ];
  if (rapidMmMin > 0) rows.push([`Tempo total estimado (G0 a ${rapidMmMin} mm/min)`, (s) => `${time(s).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} min`, true]);
  const gain = pct(a.airMm, b.airMm);

  return (
    <div className="sim">
      <div className="sim-compare">
        <table>
          <thead><tr><th>Chapa {sheetIndex}</th><th className="num">Ordem de sempre</th><th className="num">Ordem otimizada</th><th className="num">Diferença</th></tr></thead>
          <tbody>
            {rows.map(([label, f, diff]) => (
              <tr key={label}><td>{label}</td><td className="num">{f(a)}</td><td className="num">{f(b)}</td>
                <td className="num">{diff ? lessText(label.startsWith('Tempo') ? pct(time(a), time(b)) : pct(a.airMm, b.airMm)) : f(a) === f(b) ? 'igual' : 'diferente'}</td></tr>
            ))}
          </tbody>
        </table>
        <div className="sim-notes small">
          {data.sameCuts.ok
            ? <div className="alert ok small">✓ Conferido: as duas ordens fazem <b>os mesmos cortes</b>, com as mesmas trocas de ferramenta, rotação, profundidades, entradas e subidas. Só muda a ordem dentro de cada bloco.</div>
            : <div className="alert err small">As duas ordens não batem ({data.sameCuts.why}). A ordem otimizada não deve ser usada nesta chapa.</div>}
          <p>
            Em uso na máquina: <b>{data.active === 'otimizada' ? 'ordem otimizada' : 'ordem de sempre'}</b> (Configurações › Máquina e ferramentas › "Ordem de corte otimizada").
            {gain <= 0 && ' Nesta chapa a ordem de sempre já é a melhor; com a opção ligada o arquivo sai igual.'}
          </p>
          <p className="muted">A fresa sempre sobe ao Z seguro entre um trabalho e outro, como hoje: a otimização não corta caminho por baixo. O tempo do G0 depende da máquina; para estimar, informe a velocidade:
            {' '}<input style={{ width: 110 }} inputMode="numeric" placeholder="mm/min" value={rapid} onChange={(e) => { setRapid(e.target.value); localStorage.setItem('sim.rapid', e.target.value); }} /></p>
        </div>
      </div>

      <div className="row sim-controls">
        <div className="seg" style={{ margin: 0 }}>
          <button className={data.show === 'padrao' ? 'on' : ''} onClick={() => setVer('padrao')}>Ordem de sempre</button>
          <button className={data.show === 'otimizada' ? 'on' : ''} onClick={() => setVer('otimizada')}>Ordem otimizada</button>
        </div>
        <button onClick={() => { if (step >= data.moves.length) setStep(0); setPlaying(!playing); }}>{playing ? '⏸ Pausar' : '▶ Simular'}</button>
        <button onClick={() => { setPlaying(false); setStep(0); }}>⏮ Início</button>
        <label className="small">Velocidade <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{[1, 2, 4, 10, 25].map((v) => <option key={v} value={v}>{v}x</option>)}</select></label>
        <input type="range" min={0} max={data.moves.length} value={step} onChange={(e) => { setPlaying(false); setStep(Number(e.target.value)); }} style={{ flex: 1, minWidth: 160 }} aria-label="Passo da simulação" />
        <span className="small mono">{step}/{data.moves.length}</span>
      </div>
      <div className="small sim-now">
        {cur ? <>Linha <b>{cur[9]}</b> · {blockName}{cur[7] ? ` · T${cur[7]}` : ''} · X {cur[4].toFixed(1)} Y {cur[5].toFixed(1)} Z {cur[6].toFixed(1)}</> : 'Antes do primeiro movimento.'}
      </div>
      <div className="gc-wrap">
        <svg viewBox={`-40 -40 ${W + 80} ${L + 80}`} className="gc-svg" role="img" aria-label="Simulação do caminho da ferramenta">
          <g transform={`translate(0 ${L}) scale(1 -1)`}>
            <rect x={0} y={0} width={W} height={L} className="gc-sheet" />
            {shown.map((mv, i) => {
              const [k, x1, y1, , x2, y2] = mv;
              if (k === 'rapid') return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className="sim-rapid" />;
              if (k === 'cut') return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={BLOCK_COLORS[mv[8] % BLOCK_COLORS.length]} className="sim-cut" />;
              if (k === 'entry') return x1 === x2 && y1 === y2
                ? <circle key={i} cx={x1} cy={y1} r={8} className="sim-plunge" />
                : <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className="sim-entry" />;
              if (k === 'up') return <circle key={i} cx={x1} cy={y1} r={7} className="sim-exit" />;
              return null;
            })}
            {cur && <circle cx={cur[4]} cy={cur[5]} r={22} className={`sim-tool${cur[6] < 0.5 ? ' low' : ''}`} />}
            <circle cx={0} cy={0} r={18} className="gc-origin" />
          </g>
        </svg>
        <div className="small gc-legend">
          <div><b>Como na máquina</b>: X para a direita, Y para cima, X0 Y0 embaixo à esquerda.</div>
          <div><span className="gc-key sim-k-cut" /> corte (uma cor por bloco)</div>
          <div><span className="gc-key sim-k-entry" /> entrada: rampa descendo</div>
          <div><span className="gc-key sim-k-plunge" /> mergulho (furo)</div>
          <div><span className="gc-key sim-k-exit" /> saída: fresa sobe</div>
          <div><span className="gc-key g0" /> deslocamento no ar (G0)</div>
          <div className="sim-blocks">
            {(data.show === 'otimizada' ? b : a).blocks.map((bk, i) => (
              <div key={i}><span className="gc-key" style={{ background: BLOCK_COLORS[i % BLOCK_COLORS.length] }} /> {bk.name} · ar {m(bk.airMm)}</div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
