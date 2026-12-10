import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { parse, saveText } from '../GcodeModal';

const STATUS: Record<string, string> = { PENDENTE: 'Pendente', FEITO: 'Feito', CANCELADO: 'Cancelado' };
const STATUS_CLS: Record<string, string> = { PENDENTE: 'warn', FEITO: 'ok', CANCELADO: '' };

/**
 * Peças que precisam usinar do outro lado: o plano corta a peça e faz a face de cima; a outra face é feita
 * depois, com a peça virada no zero da máquina e presa pelos batentes. Os gestores de produção são avisados.
 */
export default function OtherSide() {
  const { can } = useAuth();
  const handle = can('otherside.handle');
  const [status, setStatus] = useState('PENDENTE');
  const { data, error, loading, reload } = useLoad(() => api.get(`/other-side?status=${status}`), [status]);
  const [open, setOpen] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const items: any[] = (data as any)?.items ?? [];
  const responsibles: any[] = (data as any)?.responsibles ?? [];

  const setRow = async (id: string, s: string) => {
    setErr(null);
    try {
      await api.post(`/other-side/${id}/status`, { status: s });
      reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Usinar do outro lado</h1>
          <p className="muted">Peças que já saem cortadas no plano com a face de cima pronta, mas ainda têm usinagem na outra face.</p>
        </div>
      </div>
      <div className="alert warn small">
        <b>Responsáveis:</b>{' '}
        {responsibles.length ? responsibles.map((u) => u.name).join(', ') : 'nenhum usuário com perfil Gestor de produção cadastrado'}.
        {' '}Entram aqui sozinhas, quando o plano é aprovado, as peças com usinagem nas faces A e B. Para mandar outra peça
        (ex.: prateleira com rasgo de LED embaixo e suporte invisível), abra a peça no lote e use <b>Enviar para usinar do outro lado</b>.
      </div>
      <div className="panel stock-panel">
      <nav className="cm-tabs stock-tabs" aria-label="Situação">
        {[['PENDENTE', 'Pendentes'], ['FEITO', 'Feitas'], ['CANCELADO', 'Canceladas'], ['TODOS', 'Todas']].map(([k, l]) => (
          <button key={k} type="button" className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}{k === status && !loading ? <span className="cm-tab-n">{items.length}</span> : null}</button>
        ))}
      </nav>
      <ErrorBox error={error ?? err} />
      <Loading show={loading} />
      {!loading && items.length === 0 && <p className="muted">Nenhuma peça {status === 'PENDENTE' ? 'pendente' : 'nesta lista'}.</p>}
      {items.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Lote</th><th>Peça</th><th className="num">Comp. × Larg. × Esp.</th><th>Material</th><th>Face</th><th>O que falta</th><th>Status</th><th>Entrou</th><th></th></tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id}>
                  <td><Link to={`/lotes/${r.lot.id}`}>{r.lot.code}</Link><div className="small muted">{r.lot.client}</div></td>
                  <td><span className="mono">{r.piece.externalId}</span> {r.piece.name}<div className="small muted">{r.piece.furnitureName}</div>{r.notes && <div className="small">📝 {r.notes}</div>}</td>
                  <td className="num">{fmtMm(r.piece.lengthMm)} × {fmtMm(r.piece.widthMm)} × {fmtMm(r.piece.thicknessMm)}</td>
                  <td>{r.piece.materialRaw}</td>
                  <td>{r.face}</td>
                  <td className="small">{[r.faceOps.holes && `${r.faceOps.holes} furo(s)`, r.faceOps.grooves && `${r.faceOps.grooves} rasgo(s)`, r.faceOps.contours && `${r.faceOps.contours} contorno(s)`].filter(Boolean).join(', ') || '—'}</td>
                  <td>
                    <span className={`badge ${STATUS_CLS[r.status]}`}>{STATUS[r.status]}</span>
                    {r.doneBy && <div className="small muted">{r.doneBy.name}, {fmtDate(r.doneAt)}</div>}
                  </td>
                  <td className="small">{r.origin === 'manual' ? `Enviada por ${r.createdBy?.name ?? '—'}` : 'Aprovação do plano'}<div className="muted">{fmtDate(r.createdAt)}</div></td>
                  <td>
                    <div className="row" style={{ flexWrap: 'nowrap', whiteSpace: 'nowrap' }}>
                      <button onClick={() => setOpen(r)}>G-code</button>
                      {handle && r.status === 'PENDENTE' && <button className="primary" onClick={() => setRow(r.id, 'FEITO')}>✓ Feito</button>}
                      {handle && r.status === 'PENDENTE' && <button onClick={() => window.confirm('Cancelar? A peça sai da lista sem usinar o outro lado.') && setRow(r.id, 'CANCELADO')}>Cancelar</button>}
                      {handle && r.status !== 'PENDENTE' && <button onClick={() => setRow(r.id, 'PENDENTE')}>Voltar para pendente</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </div>
      {open && <OtherSideGcode row={open} onClose={() => setOpen(null)} />}
    </>
  );
}

const SIDE_LABEL: Record<string, string> = { esquerda: 'esquerda', baixo: 'de baixo', direita: 'direita', cima: 'de cima' };

const STOP_KEY = 'outroLado.batente';
const readStop = () => {
  try {
    return localStorage.getItem(STOP_KEY) === '50' ? '50' : '70';
  } catch {
    return '70';
  }
};

function OtherSideGcode({ row, onClose }: { row: any; onClose: () => void }) {
  // Tamanho do batente que o pessoal do corte tem à mão; fica lembrado neste computador.
  const [stop, setStop] = useState(readStop);
  const pickStop = (v: string) => {
    setStop(v);
    try {
      localStorage.setItem(STOP_KEY, v);
    } catch {
      /* sem armazenamento: vale só agora */
    }
  };
  const { data, error } = useLoad(() => api.get(`/other-side/${row.id}/gcode?stop=${stop}`), [row.id, stop]);
  const g = data as any;
  const [showText, setShowText] = useState(false);
  const T = Number(row.piece.thicknessMm);
  const drawn = useMemo(() => (g?.content ? parse(g.content, T) : null), [g, T]);
  const box = g?.piece;
  const pad = 60;
  const view = box && {
    x0: Math.min(0, box.x0, ...g.stops.map((s: any) => s.x0)) - pad,
    y0: Math.min(0, box.y0, ...g.stops.map((s: any) => s.y0)) - pad,
    x1: Math.max(box.x1, ...g.stops.map((s: any) => s.x1)) + pad,
    y1: Math.max(box.y1, ...g.stops.map((s: any) => s.y1)) + pad,
  };
  const bySide = (side: string) => (g?.stops ?? []).filter((s: any) => s.side === side);
  return (
    <Modal
      title={`Outro lado · peça ${row.piece.externalId} (face ${row.face})`}
      onClose={onClose}
      actions={
        <>
          <button className="primary" disabled={!g?.content} onClick={() => saveText(g.fileName, g.content)}>⬇ Baixar {g?.fileName ?? '.nc'}</button>
          <button onClick={onClose}>Fechar</button>
        </>
      }
    >
      <ErrorBox error={error} />
      <Loading show={!g && !error} />
      <label className="row small" style={{ gap: 8, alignItems: 'center', marginBottom: 8 }}>
        <b>Batentes disponíveis:</b>
        <select value={stop} onChange={(e) => pickStop(e.target.value)}>
          <option value="50">50 mm</option>
          <option value="70">70 mm</option>
        </select>
      </label>
      {g && (
        <>
          {g.errors.length > 0 && (
            <div className="alert err small"><b>Arquivo não gerado:</b><ul>{g.errors.map((e: string, i: number) => <li key={i}>{e}</li>)}</ul></div>
          )}
          <div className="alert small">
            <b>Como colocar a peça na máquina</b>
            <ol style={{ margin: '6px 0 0 18px', padding: 0 }}>
              <li>Peça já cortada. Vire pelo comprimento: a face {row.face} fica para cima (a {row.face === 'B' ? 'A' : 'B'} encosta na mesa).</li>
              <li>Comprimento ({fmtMm(row.piece.lengthMm)} mm) no sentido do Y; largura ({fmtMm(row.piece.widthMm)} mm) no X.</li>
              <li>Canto de baixo à esquerda da peça em <b>X{fmtMm(box.x0)} Y{fmtMm(box.y0)}</b> (ponto azul = zero da máquina).</li>
              <li>
                Batentes de {g.stopLenMm} mm (em preto no desenho, 20 mm de espessura):{' '}
                {['esquerda', 'baixo', 'direita', 'cima'].map((s) => bySide(s).length > 0 && (
                  <span key={s}>{bySide(s).length} do lado {SIDE_LABEL[s]} ({bySide(s).map((b: any) => s === 'esquerda' || s === 'direita' ? `Y ${fmtMm(Math.round(b.y0))}–${fmtMm(Math.round(b.y1))}` : `X ${fmtMm(Math.round(b.x0))}–${fmtMm(Math.round(b.x1))}`).join('; ')}); </span>
                ))}
                encoste a peça nos da esquerda e de baixo; os outros travam.
              </li>
              <li>Abra o arquivo no NcStudio e confira no <b>Simulate</b> antes de usinar.</li>
            </ol>
          </div>
          {g.warnings.length > 0 && (
            <div className="alert warn small"><b>Avisos:</b><ul>{g.warnings.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul></div>
          )}
          <p className="small">{g.stats.holes} furo(s) · {g.stats.grooves} rasgo(s) · {g.stats.contours} contorno(s)</p>
          {drawn && view && (
            <div className="gc-wrap">
              <svg viewBox={`${view.x0} ${-view.y1} ${view.x1 - view.x0} ${view.y1 - view.y0}`} className="gc-svg" role="img" aria-label="Peça virada no zero da máquina, com os batentes e o caminho da ferramenta">
                <g transform="scale(1 -1)">
                  <rect x={view.x0} y={view.y0} width={view.x1 - view.x0} height={view.y1 - view.y0} className="gc-table" />
                  <rect x={box.x0} y={box.y0} width={box.x1 - box.x0} height={box.y1 - box.y0} className="gc-sheet" />
                  {g.stops.map((s: any, i: number) => <rect key={i} x={s.x0} y={s.y0} width={s.x1 - s.x0} height={s.y1 - s.y0} className="gc-stop" />)}
                  {drawn.segs.map((s, i) => <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} className={`gc-${s.kind}`} />)}
                  {drawn.holes.map((h, i) => <circle key={i} cx={h.x} cy={h.y} r={6} className="gc-hole" />)}
                  <circle cx={0} cy={0} r={14} className="gc-origin" />
                </g>
              </svg>
              <div className="small gc-legend">
                <div><b>Visto de cima, como na máquina</b>: X para a direita, Y para cima.</div>
                <div><span className="gc-key stop" /> batente</div>
                <div><span className="gc-key line" /> contorno / rasgo de linha</div>
                <div><span className="gc-key groove" /> rasgo</div>
                <div><span className="gc-key hole" /> furo</div>
                <div><span className="gc-key g0" /> deslocamento no alto</div>
                <button className="link" onClick={() => setShowText(!showText)}>{showText ? 'Esconder' : 'Ver'} o texto do arquivo</button>
              </div>
            </div>
          )}
          {showText && g.content && <pre className="gc-text">{g.content}</pre>}
        </>
      )}
    </Modal>
  );
}
