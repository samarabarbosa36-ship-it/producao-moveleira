import { useEffect, useState } from 'react';
import { bluetoothProblem, connectLaser, disconnectLaser, emitReading, LaserState, laserState, onLaserState, parseMeasure } from './laser';
import { fmtMm } from './sheet';

/** Barra da trena: conectar pelo Bluetooth ou digitar/usar no modo teclado. */
export default function LaserBar({ last, compact }: { last: number | null; compact?: boolean }) {
  const [st, setSt] = useState<LaserState>(laserState());
  const [typed, setTyped] = useState('');
  useEffect(() => onLaserState(setSt), []);
  const problem = bluetoothProblem();
  const send = () => {
    const mm = parseMeasure(typed);
    if (mm) emitReading(mm);
    setTyped('');
  };
  return (
    <div className={`ms-laser ${st.status}${compact ? ' compact' : ''}`}>
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <b>📡 Trena</b>
        {st.status === 'on' ? (
          <>
            <span className="badge ok">Conectada{st.name ? `: ${st.name}` : ''}</span>
            <button className="link small" onClick={disconnectLaser}>desconectar</button>
          </>
        ) : (
          <button onClick={() => connectLaser()} disabled={st.status === 'connecting' || !!problem}>{st.status === 'connecting' ? 'Conectando…' : 'Conectar trena Bluetooth'}</button>
        )}
        {last != null && <span>Última: <b>{fmtMm(last)} mm</b></span>}
        <form className="ms-typed" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} inputMode="decimal" placeholder="medida (modo teclado ou digite)" aria-label="Medida" />
          <button type="submit" disabled={!parseMeasure(typed)}>Usar</button>
        </form>
      </div>
      {!compact && (st.message || problem) && <p className="muted small" style={{ margin: '4px 0 0' }}>{st.message ?? problem}</p>}
    </div>
  );
}

