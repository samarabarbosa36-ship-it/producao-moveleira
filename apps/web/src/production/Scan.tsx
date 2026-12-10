import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtMm } from '../api';
import { useAuth } from '../auth';
import { ErrorBox } from '../ui';
import { StageBars } from './StageProgress';
import CutSheets from './CutSheets';

const STAGES = ['Corte', 'Duplagem', 'Fitagem'];
const KEY = 'scan.stage';

/** Bip curto: agudo = ok, duplo grave = erro/repetida. */
export function beep(kind: 'ok' | 'warn' | 'err') {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const tones = kind === 'ok' ? [[1200, 0.12]] : kind === 'warn' ? [[600, 0.12], [600, 0.12]] : [[250, 0.2], [250, 0.2]];
    let t = ctx.currentTime;
    for (const [f, d] of tones) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      o.connect(g).connect(ctx.destination);
      g.gain.value = 0.15;
      o.start(t);
      o.stop(t + d);
      t += d + 0.06;
    }
    setTimeout(() => ctx.close(), 1000);
  } catch { /* sem som */ }
}

type Feedback = { kind: 'ok' | 'warn' | 'err' | 'choose'; title: string; detail?: string; data?: any; code?: string };

export default function Scan() {
  const { me } = useAuth();
  const [stage, setStage] = useState(() => localStorage.getItem(KEY) ?? 'Corte');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [fb, setFb] = useState<Feedback | null>(null);
  const [recent, setRecent] = useState<any[]>([]);
  const [lotId, setLotId] = useState<string | null>(null);
  const [progress, setProgress] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // Corte: marcar a chapa cortada (padrão, pedido do Michael 09/12) ou bipar peça por peça.
  const [cutMode, setCutMode] = useState<'chapas' | 'bipar'>(() => (localStorage.getItem('scan.corte') === 'bipar' ? 'bipar' : 'chapas'));
  const setCutModeSaved = (m: 'chapas' | 'bipar') => { setCutMode(m); localStorage.setItem('scan.corte', m); };

  const loadRecent = () => api.get<any[]>(`/scans/recent?stage=${encodeURIComponent(stage)}`).then(setRecent).catch(() => undefined);
  useEffect(() => { loadRecent(); localStorage.setItem(KEY, stage); input.current?.focus(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [stage]);
  useEffect(() => { if (lotId) api.get(`/scans/lots/${lotId}`).then(setProgress).catch(() => undefined); }, [lotId, recent]);
  // O leitor "digita" o código e aperta Enter: o campo precisa estar sempre com o foco.
  useEffect(() => {
    const t = window.setInterval(() => { if (input.current && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'BUTTON') input.current?.focus(); }, 1500);
    return () => window.clearInterval(t);
  }, []);

  const send = async (c: string, chosenLot?: string) => {
    if (!c.trim() || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<any>('/scans', { code: c.trim(), stage, lotId: chosenLot ?? null });
      if (r.result === 'choose') {
        beep('warn');
        setFb({ kind: 'choose', title: `Peça ${c.trim()} está em mais de um lote`, detail: 'Escolha o lote:', data: r.options, code: c.trim() });
      } else {
        const p = r.piece;
        const dims = `${fmtMm(p.lengthMm)} × ${fmtMm(p.widthMm)} × ${fmtMm(p.thicknessMm)} mm`;
        const where = `Lote ${p.lot.code} · ${p.lot.project.code} ${p.lot.project.name}${p.moduleCode ? ` · módulo ${p.moduleCode}` : ''}`;
        if (r.result === 'repeated') {
          beep('warn');
          setFb({ kind: 'warn', title: `Já bipada no ${stage}: ${p.externalId} · ${p.name}`, detail: `por ${r.scan.user.name} às ${new Date(r.scan.createdAt).toLocaleTimeString('pt-BR')} · ${where}` });
        } else {
          // Peça fora da regra da etapa: grava a bipagem, mas avisa (pode ser erro de leitura ou de arquivo).
          const note = p.expected ? '' : stage === 'Fitagem' ? ' · atenção: esta peça não tem fita no arquivo'
            : stage === 'Duplagem' ? ' · atenção: esta peça não está marcada para duplagem/engrossamento' : '';
          beep(p.expected ? 'ok' : 'warn');
          setFb({
            kind: p.expected ? 'ok' : 'warn',
            title: `${p.externalId} · ${p.name}`,
            detail: `${dims} · ${where}${note}`,
          });
        }
        setLotId(p.lot.id);
        loadRecent();
      }
    } catch (x) {
      beep('err');
      setFb({ kind: 'err', title: (x as Error).message });
    } finally {
      setBusy(false);
      setCode('');
      input.current?.focus();
    }
  };

  const undo = async (id: string) => {
    setErr(null);
    try {
      await api.del(`/scans/${id}`);
      loadRecent();
    } catch (x) {
      setErr((x as Error).message);
    }
    input.current?.focus();
  };

  const HELP: Record<string, string> = {
    Corte: cutMode === 'chapas' ? 'A CNC marca a chapa inteira como cortada: todas as peças dela ganham o Corte.' : 'Bipe cada peça que saiu da CNC.',
    Duplagem: 'Bipe as peças que passaram pela duplagem/engrossamento.',
    Fitagem: 'Bipe as peças que saíram da coladeira de fita.',
  };
  const header = (
    <div className="lot-head">
      <div className="page-head" style={{ marginBottom: 10 }}>
        <div>
          <h1>Apontamento</h1>
          <p className="muted">{HELP[stage] ?? 'Escolha a etapa e bipe a etiqueta da peça.'}</p>
        </div>
        {stage === 'Corte' && (
          <div className="seg mini" title="No Corte, a CNC marca a chapa inteira; bipar peça por peça continua possível">
            <button type="button" className={cutMode === 'chapas' ? 'on' : ''} onClick={() => setCutModeSaved('chapas')}>Por chapa</button>
            <button type="button" className={cutMode === 'bipar' ? 'on' : ''} onClick={() => setCutModeSaved('bipar')}>Bipar peças</button>
          </div>
        )}
      </div>
      <nav className="cm-tabs lot-tabs scan-tabs" aria-label="Etapa">
        {STAGES.map((s) => <button key={s} type="button" className={stage === s ? 'on' : ''} onClick={() => setStage(s)}>{s}</button>)}
      </nav>
    </div>
  );
  const todayKey = new Date().toDateString();
  const mineToday = recent.filter((s) => s.user.name === me?.name && new Date(s.createdAt).toDateString() === todayKey).length;
  if (stage === 'Corte' && cutMode === 'chapas') return <>{header}<CutSheets /></>;

  return (
    <>
      {header}
      <div className="lot-two scan-two">
      <div>
      <div className="panel scan-panel">
        <form onSubmit={(e) => { e.preventDefault(); send(code); }}>
          <label className="f">Bipe a etiqueta da peça ({stage})
            <input ref={input} className="scan-input" value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete="off" inputMode="numeric" placeholder="código de barras da etiqueta" />
          </label>
        </form>
        {fb && (
          <div className={`scan-fb ${fb.kind}`}>
            <div className="scan-fb-title">{fb.kind === 'ok' ? '✓ ' : fb.kind === 'err' ? '✕ ' : '! '}{fb.title}</div>
            {fb.detail && <div>{fb.detail}</div>}
            {fb.kind === 'choose' && (
              <div className="row" style={{ marginTop: 8 }}>
                {fb.data.map((o: any) => <button key={o.lotId} onClick={() => send(fb.code!, o.lotId)}>Lote {o.lotCode}{o.replacement ? ' (reposição)' : ''}</button>)}
              </div>
            )}
          </div>
        )}
        <p className="muted small">Leitor de código de barras: o código entra no campo e o Enter bipa sozinho. Verde = ok; amarelo = já bipada ou fora do esperado; vermelho = não bipou.</p>
      </div>
      {progress && (
        <div className="panel" style={{ marginTop: 16 }}>
          <div className="spread"><h2 style={{ margin: 0 }}>Lote {progress.lot.code}</h2><Link to={`/lotes/${progress.lot.id}`}>abrir o lote</Link></div>
          <StageBars progress={progress} />
        </div>
      )}
      </div>
      <div className="panel">
        <ErrorBox error={err} />
        <div className="spread" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Últimas bipagens · {stage}</h2>
          {recent.length > 0 && <span className="small muted">{mineToday} suas hoje, das últimas {recent.length}</span>}
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Hora</th><th>Peça</th><th>Medidas</th><th>Lote</th><th>Quem</th><th></th></tr></thead>
            <tbody>
              {recent.map((s) => (
                <tr key={s.id}>
                  <td>{new Date(s.createdAt).toLocaleTimeString('pt-BR')}</td>
                  <td><b>{s.piece.externalId}</b> {s.piece.name}</td>
                  <td>{fmtMm(s.piece.lengthMm)} × {fmtMm(s.piece.widthMm)}</td>
                  <td><Link to={`/lotes/${s.lot.id}`}>{s.lot.code}</Link></td>
                  <td>{s.user.name}</td>
                  <td>{(s.user.name === me?.name) && <button className="link" onClick={() => undo(s.id)}>desfazer</button>}</td>
                </tr>
              ))}
              {recent.length === 0 && <tr><td colSpan={6} className="muted">Nada bipado nesta etapa ainda.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      </div>
    </>
  );
}
