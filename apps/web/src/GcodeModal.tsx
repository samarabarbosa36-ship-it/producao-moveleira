import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { ErrorBox, Loading, Modal } from './ui';
import GcodeSim from './GcodeSim';

/**
 * G-code de uma chapa no padrão do Lacut, com desenho do caminho da ferramenta no sistema da máquina
 * (X = largura da chapa para a direita, Y = comprimento para cima, origem embaixo à esquerda),
 * para conferir com o Simulate do NcStudio antes de cortar.
 */
interface Seg { x1: number; y1: number; x2: number; y2: number; kind: 'g0' | 'cut' | 'skin' | 'groove' | 'line' }
interface Hole { x: number; y: number; z: number }

export function parse(gcode: string, thickness: number) {
  const segs: Seg[] = [];
  const holes: Hole[] = [];
  let x = 0, y = 0, z = 50, section = '';
  for (const raw of gcode.split(/\r?\n/)) {
    const line = raw.trim();
    const c = /^\(#### (.*) ####\)$/.exec(line);
    if (c) {
      if (!/TROCA|FERRAMENTA/.test(c[1])) section = c[1];
      continue;
    }
    const g = /^G([01])\b/.exec(line);
    if (!g) continue;
    const v = (a: string) => {
      const m = new RegExp(`${a}(-?[0-9.]+)`).exec(line);
      return m ? Number(m[1]) : undefined;
    };
    const nx = v('X') ?? x, ny = v('Y') ?? y, nz = v('Z') ?? z;
    if (g[1] === '1' && nx === x && ny === y && nz < z && (section.startsWith('Furação') || section === 'Desbaste')) holes.push({ x, y, z: nz });
    else if (nx !== x || ny !== y) {
      const down = g[1] === '1' && Math.min(z, nz) < thickness;
      const kind: Seg['kind'] = !down ? 'g0' : section === 'Desbaste' ? 'groove' : section === 'Usinagem linha' ? 'line' : section === 'Corte Small P1' ? 'skin' : 'cut';
      segs.push({ x1: x, y1: y, x2: nx, y2: ny, kind });
    }
    x = nx; y = ny; z = nz;
  }
  return { segs, holes };
}

export function saveText(name: string, content: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export default function GcodeModal({ plan, sheetIndex, onClose }: { plan: any; sheetIndex: number; onClose: () => void }) {
  const [idx, setIdx] = useState(sheetIndex);
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showText, setShowText] = useState(false);
  const [tab, setTab] = useState<'caminho' | 'simulacao'>('caminho');
  const [busyAll, setBusyAll] = useState<string | null>(null);
  const indexes: number[] = plan.sheets.map((s: any) => s.index);

  useEffect(() => {
    setData(null);
    setErr(null);
    api.get(`/cut-plans/${plan.id}/sheets/${idx}/gcode`).then(setData, (e) => setErr((e as Error).message));
  }, [plan.id, idx]);

  const thickness = Number(plan.sheets.find((s: any) => s.index === idx)?.material?.thicknessMm ?? 15);
  const drawn = useMemo(() => (data?.content ? parse(data.content, thickness) : null), [data, thickness]);

  const downloadAll = async () => {
    setBusyAll('Gerando ZIP…');
    try {
      await api.download(`/cut-plans/${plan.id}/gcode.zip`, 'G-code.zip');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusyAll(null);
    }
  };

  const W = data?.sheet?.widthMm ?? 1840;
  const L = data?.sheet?.lengthMm ?? 2750;
  const pad = 40;
  const pos = indexes.indexOf(idx);

  return (
    <Modal
      title={`G-code · Chapa ${idx} de ${indexes.length}`}
      onClose={onClose}
      wide
      actions={
        <>
          <button disabled={!!busyAll} onClick={downloadAll}>{busyAll ?? '🗜 Baixar todas (ZIP)'}</button>
          <button className="primary" disabled={!data?.content} onClick={() => saveText(data.fileName, data.content)}>⬇ Baixar {data?.fileName ?? '.nc'}</button>
          <button onClick={onClose}>✕ Fechar</button>
        </>
      }
    >
      <div className="row" style={{ marginBottom: 8 }}>
        <button disabled={pos <= 0} onClick={() => setIdx(indexes[pos - 1])} aria-label="Chapa anterior">‹</button>
        <span className="small">Chapa <b>{idx}</b> · {data?.sheet?.material ?? ''}{data?.sheet?.offcut ? ` · retalho ${data.sheet.offcut}` : ''}</span>
        <button disabled={pos >= indexes.length - 1} onClick={() => setIdx(indexes[pos + 1])} aria-label="Próxima chapa">›</button>
        {plan.status !== 'APROVADO' && <span className="badge warn">plano ainda não aprovado</span>}
      </div>
      <div className="alert warn small">
        <b>Antes de cortar:</b> abra o arquivo no NcStudio e confira no <b>Simulate</b>. Na primeira vez, compare com o arquivo do Lacut da mesma chapa.
        O sistema copia o padrão do Lacut: peças grandes vizinhas têm a linha entre elas cortada uma vez só (corte único); peças pequenas saem cada uma no seu contorno, em 2 passadas, para não se moverem.
      </div>
      <div className="seg" style={{ marginBottom: 10 }}>
        <button className={tab === 'caminho' ? 'on' : ''} onClick={() => setTab('caminho')}>Arquivo e caminho</button>
        <button className={tab === 'simulacao' ? 'on' : ''} onClick={() => setTab('simulacao')}>Simulação e ordem de corte</button>
      </div>
      {tab === 'simulacao' && <GcodeSim planId={plan.id} sheetIndex={idx} />}
      <ErrorBox error={err} />
      <Loading show={tab === 'caminho' && !data && !err} />
      {tab === 'caminho' && data && (
        <>
          {data.errors.length > 0 && (
            <div className="alert err small">
              <b>Arquivo não gerado:</b>
              <ul>{data.errors.map((e: string, i: number) => <li key={i}>{e}</li>)}</ul>
            </div>
          )}
          <p className="small">
            {data.stats.pieces} peças ({data.stats.smallPieces} pequenas, cortadas em 2 passadas) · {data.stats.holes} furos · {data.stats.grooves} rasgos · {data.stats.contours ?? 0} contornos{data.stats.commonPieces ? ` · corte único em ${data.stats.commonPieces} peças grandes` : " · sem corte único"}{data.stats.offcuts ? ` · ${data.stats.offcuts} retalho(s) cortado(s) no tamanho` : ""}{data.stats.leftovers ? ` · ${data.stats.leftovers} sobra(s) cortada(s) em retângulo` : ""}
          </p>
          {data.warnings.length > 0 && (
            <details className="alert warn small" open={data.warnings.length <= 6}>
              <summary><b>{data.warnings.length} aviso(s)</b></summary>
              <ul>{data.warnings.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul>
            </details>
          )}
          {drawn && (
            <div className="gc-wrap">
              <svg viewBox={`${-pad} ${-pad} ${W + 2 * pad} ${L + 2 * pad}`} className="gc-svg" role="img" aria-label="Caminho da ferramenta">
                <g transform={`translate(0 ${L}) scale(1 -1)`}>
                  <rect x={0} y={0} width={W} height={L} className="gc-sheet" />
                  {drawn.segs.map((s, i) => <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} className={`gc-${s.kind}`} />)}
                  {drawn.holes.map((h, i) => <circle key={i} cx={h.x} cy={h.y} r={9} className="gc-hole" />)}
                  <circle cx={0} cy={0} r={18} className="gc-origin" />
                </g>
              </svg>
              <div className="small gc-legend">
                <div><b>Como na máquina</b>: X para a direita ({W} mm), Y para cima ({L} mm). Ponto azul = X0 Y0.</div>
                <div><span className="gc-key cut" /> corte</div>
                <div><span className="gc-key skin" /> 1ª passada das peças pequenas</div>
                <div><span className="gc-key groove" /> rasgo</div>
                <div><span className="gc-key line" /> contorno (usinagem linha)</div>
                <div><span className="gc-key hole" /> furo</div>
                <div><span className="gc-key g0" /> deslocamento no alto</div>
                <button className="link" onClick={() => setShowText(!showText)}>{showText ? 'Esconder' : 'Ver'} o texto do arquivo</button>
              </div>
            </div>
          )}
          {showText && data.content && <pre className="gc-text">{data.content}</pre>}
        </>
      )}
    </Modal>
  );
}
