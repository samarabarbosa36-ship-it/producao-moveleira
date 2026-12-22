import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, fmtMm } from '../api';
import { useAuth } from '../auth';
import { BigFeedback, BigIcon, EasyHead, type EasyFeedback, type Tone } from '../easy';
import { ErrorBox } from '../ui';
import { StageBars } from './StageProgress';
import CutSheets from './CutSheets';

/** Etapa, desenho e cor (os mesmos do Início da fábrica). */
const STAGES: [string, string, Tone][] = [['Corte', 'corte', 'azul'], ['Duplagem', 'duplagem', 'roxo'], ['Fitagem', 'fitagem', 'laranja']];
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

type Feedback = EasyFeedback & { data?: any; code?: string };

export default function Scan() {
  const { me } = useAuth();
  // Os botões do Início da fábrica já abrem na etapa certa (?etapa=Fitagem); sem isso vale a última usada neste computador.
  const [params, setParams] = useSearchParams();
  const asked = params.get('etapa') ?? localStorage.getItem(KEY);
  const [stage, icon, tone] = STAGES.find(([s]) => s === asked) ?? STAGES[0];
  const setStage = (s: string) => { setFb(null); setParams({ etapa: s }, { replace: true }); };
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

  const header = (
    <>
      <EasyHead icon="leitor" tone={tone} title="Apontamento">
        {stage === 'Corte' && (
          <div className="ez-pick" role="group" aria-label="Como marcar o corte" title="No Corte, a CNC marca a chapa inteira; bipar peça por peça continua possível">
            <button type="button" className={cutMode === 'chapas' ? 'on' : ''} aria-pressed={cutMode === 'chapas'} onClick={() => setCutModeSaved('chapas')}><BigIcon name="chapa" />Por chapa</button>
            <button type="button" className={cutMode === 'bipar' ? 'on' : ''} aria-pressed={cutMode === 'bipar'} onClick={() => setCutModeSaved('bipar')}><BigIcon name="leitor" />Bipar peças</button>
          </div>
        )}
      </EasyHead>
      <nav className="ez-stages" aria-label="Etapa">
        {STAGES.map(([s, i, t]) => <button key={s} type="button" className={`ez-stage t-${t}${stage === s ? ' on' : ''}`} aria-pressed={stage === s} onClick={() => setStage(s)}><BigIcon name={i} />{s}</button>)}
      </nav>
    </>
  );
  const todayKey = new Date().toDateString();
  const mineToday = recent.filter((s) => s.user.name === me?.name && new Date(s.createdAt).toDateString() === todayKey).length;
  if (stage === 'Corte' && cutMode === 'chapas') return <>{header}<CutSheets /></>;

  return (
    <div className={`t-${tone}`}>
      {header}
      <div className="ez-scan">
        <div>
          <form className="ez-scanbox" onSubmit={(e) => { e.preventDefault(); send(code); }}>
            <BigIcon name="leitor" />
            <label>Bipe a etiqueta da peça
              <input ref={input} value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete="off" inputMode="numeric" />
            </label>
          </form>
          {fb && (
            <BigFeedback fb={fb}>
              {fb.kind === 'choose' && (
                <div className="ez-pick">
                  {fb.data.map((o: any) => <button key={o.lotId} onClick={() => send(fb.code!, o.lotId)}>Lote {o.lotCode}{o.replacement ? ' (reposição)' : ''}</button>)}
                </div>
              )}
            </BigFeedback>
          )}
          {progress && (
            <div className="panel" style={{ marginTop: 16 }}>
              <div className="spread"><h2 style={{ margin: 0 }}>Lote {progress.lot.code}</h2><Link className="btn" to={`/lotes/${progress.lot.id}`}>Abrir o lote</Link></div>
              <StageBars progress={progress} />
            </div>
          )}
        </div>
        <div>
          <ErrorBox error={err} />
          <div className="spread" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Últimas peças</h2>
            {recent.length > 0 && <span className="muted">{mineToday} suas hoje, das últimas {recent.length}</span>}
          </div>
          <div className="ez-list">
            {recent.map((s) => (
              <div key={s.id} className="ez-item">
                <span className="ez-check"><BigIcon name="feito" /></span>
                <div>
                  <b>{s.piece.externalId} · {s.piece.name}</b>
                  <div className="muted">{fmtMm(s.piece.lengthMm)} × {fmtMm(s.piece.widthMm)} · <Link to={`/lotes/${s.lot.id}`}>lote {s.lot.code}</Link> · {new Date(s.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · {s.user.name}</div>
                </div>
                {s.user.name === me?.name && <button className="ez-undo" onClick={() => undo(s.id)}><BigIcon name="desfazer" />Desfazer</button>}
              </div>
            ))}
            {recent.length === 0 && <div className="ez-empty">Nenhuma peça bipada nesta etapa ainda.</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
