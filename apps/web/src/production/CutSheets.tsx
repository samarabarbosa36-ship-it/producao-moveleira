import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { ErrorBox, Loading } from '../ui';
import { StageBars } from './StageProgress';
import { beep } from './Scan';

type Sheet = {
  id: string; index: number; lengthMm: number; widthMm: number; cutAt: string | null; cutBy: string | null; offcut: boolean;
  material: { name: string; code: string }; pieces: number; glossyUp?: boolean | null;
  placements: { x: number; y: number; l: number; w: number; code: string; name: string }[];
};
type LotSheets = {
  planId: string; version: number; cut: number; sheets: Sheet[];
  lot: { id: string; code: string; status: string; sourceLotId: string | null; project: { code: string; name: string; client: string | null } };
};

/** Desenho da chapa em pé (como o plano de corte): comprimento na vertical. */
function SheetDrawing({ s }: { s: Sheet }) {
  return (
    <svg viewBox={`0 0 ${s.widthMm} ${s.lengthMm}`} className="cs-svg" role="img" aria-label={`Chapa ${s.index}`}>
      <rect x={0} y={0} width={s.widthMm} height={s.lengthMm} className="cs-sheet" />
      {s.placements.map((p, i) => (
        <rect key={i} x={p.y} y={p.x} width={p.w} height={p.l} className="cs-piece"><title>{`${p.code} · ${p.name}`}</title></rect>
      ))}
    </svg>
  );
}

/** Corte por chapa: o operador da CNC marca a chapa inteira como cortada (todas as peças dela ganham o Corte). */
export default function CutSheets() {
  const { can } = useAuth();
  const [lots, setLots] = useState<LotSheets[] | null>(null);
  const [lotId, setLotId] = useState<string | null>(() => localStorage.getItem('corte.lote'));
  const [progress, setProgress] = useState<any | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [hideDone, setHideDone] = useState(false);

  const load = () => api.get<LotSheets[]>('/scans/corte/chapas').then(setLots).catch((e) => setErr((e as Error).message));
  useEffect(() => { load(); }, []);
  const current = lots?.find((l) => l.lot.id === lotId) ?? null;
  useEffect(() => {
    if (current) api.get(`/scans/lots/${current.lot.id}`).then(setProgress).catch(() => undefined);
    else setProgress(null);
  }, [current?.lot.id, current?.cut]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (id: string | null) => { setLotId(id); if (id) localStorage.setItem('corte.lote', id); else localStorage.removeItem('corte.lote'); };

  const mark = async (s: Sheet, done: boolean) => {
    if (!done && !window.confirm(`Desmarcar a chapa ${s.index}? As ${s.pieces} peças dela voltam a ficar sem Corte.`)) return;
    setBusy(s.id);
    setErr(null);
    try {
      const r = await api.post<LotSheets>(`/scans/corte/chapas/${s.id}`, { done });
      setLots((ls) => (ls ?? []).map((l) => (l.planId === r.planId ? r : l)));
      if (done) beep('ok');
    } catch (e) {
      beep('err');
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!lots) return <><ErrorBox error={err} /><Loading show /></>;
  if (!lots.length) {
    return <div className="panel muted">Nenhum lote liberado com plano de corte aprovado. Quando o lote for liberado para produção, as chapas aparecem aqui para marcar.</div>;
  }

  if (!current) {
    return (
      <div className="cs-lots">
        {lots.map((l) => {
          const total = l.sheets.length;
          const pct = total ? Math.round((l.cut / total) * 100) : 0;
          return (
            <button key={l.planId} className={`cs-lot${l.cut === total ? ' done' : ''}`} onClick={() => pick(l.lot.id)}>
              <div className="spread"><b>Lote {l.lot.code}</b>{l.lot.sourceLotId && <span className="badge info">reposição</span>}</div>
              <div className="muted small">{l.lot.project.code} · {l.lot.project.client ?? l.lot.project.name}</div>
              <div className="cs-bar"><span style={{ width: `${pct}%` }} /></div>
              <div className="small"><b>{l.cut}</b> de {total} chapas cortadas</div>
            </button>
          );
        })}
      </div>
    );
  }

  const shown = hideDone ? current.sheets.filter((s) => !s.cutAt) : current.sheets;
  const left = current.sheets.length - current.cut;
  return (
    <>
      <div className="panel">
        <div className="spread">
          <div>
            <button className="link" onClick={() => pick(null)}>← todos os lotes</button>
            <h2 style={{ margin: '4px 0' }}>Lote {current.lot.code} · {current.lot.project.client ?? current.lot.project.name}</h2>
            <div className="muted small">Plano v{current.version} · <b>{current.cut}</b> de {current.sheets.length} chapas cortadas{left ? ` · faltam ${left}` : ' · tudo cortado ✓'}</div>
          </div>
          <div className="row">
            <label className="small row" style={{ gap: 6, alignItems: 'center' }}><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> esconder as cortadas</label>
            <Link to={`/lotes/${current.lot.id}`} className="btn">abrir o lote</Link>
          </div>
        </div>
        {progress && <StageBars progress={progress} />}
      </div>
      <ErrorBox error={err} />
      <div className="cs-grid">
        {shown.map((s) => (
          <div key={s.id} className={`cs-card${s.cutAt ? ' cut' : ''}`}>
            <div className="cs-head">
              <span className="cs-num">{s.index}</span>
              <div>
                <b>{s.material.name}</b>
                <div className="muted small">{s.pieces} peça(s){s.offcut ? ' · retalho' : ''}</div>
              </div>
            </div>
            {s.glossyUp !== undefined && (
              <div className={`cs-gloss${s.glossyUp == null ? ' none' : ''}`}>
                {s.glossyUp == null ? '✨ Brilhante: não escolhido' : s.glossyUp ? '⬆ BRILHANTE PARA CIMA' : '⬇ BRILHANTE PARA BAIXO'}
              </div>
            )}
            <SheetDrawing s={s} />
            {s.cutAt ? (
              <div className="cs-done">
                <div>✓ Cortada{s.cutBy ? ` por ${s.cutBy.split(' ')[0]}` : ''} às {new Date(s.cutAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</div>
                {can('production.scan') && <button className="link small" disabled={busy === s.id} onClick={() => mark(s, false)}>desmarcar</button>}
              </div>
            ) : can('production.scan') ? (
              <button className="cs-btn" disabled={busy === s.id} onClick={() => mark(s, true)}>{busy === s.id ? 'Marcando…' : '✓ Chapa cortada'}</button>
            ) : <div className="muted small">Falta cortar</div>}
          </div>
        ))}
        {!shown.length && <div className="panel muted">Todas as chapas deste lote já foram cortadas.</div>}
      </div>
    </>
  );
}
