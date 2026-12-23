import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { BigIcon } from '../easy';
import { ErrorBox, Loading } from '../ui';
import { StageBars } from './StageProgress';
import { beep } from './Scan';

type Sheet = {
  id: string; index: number; lengthMm: number; widthMm: number; cutAt: string | null; cutBy: string | null; offcut: boolean; offcutCode: string | null; offcutLocation: string | null; offcutMissing: { status: string; usedBy: string | null; usedNote: string | null } | null;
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
  const [view, setView] = useState<'faltam' | 'cortadas'>('faltam');
  // Chapa que acabou de ser marcada: sai da lista "Faltam", então o Desfazer fica na faixa verde embaixo.
  const [last, setLast] = useState<Sheet | null>(null);

  const load = () => api.get<LotSheets[]>('/scans/corte/chapas').then(setLots).catch((e) => setErr((e as Error).message));
  useEffect(() => { load(); }, []);
  const current = lots?.find((l) => l.lot.id === lotId) ?? null;
  useEffect(() => {
    if (current) api.get(`/scans/lots/${current.lot.id}`).then(setProgress).catch(() => undefined);
    else setProgress(null);
  }, [current?.lot.id, current?.cut]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (id: string | null) => { setLotId(id); setLast(null); setView('faltam'); if (id) localStorage.setItem('corte.lote', id); else localStorage.removeItem('corte.lote'); };

  const mark = async (s: Sheet, done: boolean, ask = true) => {
    if (!done && ask && !window.confirm(`Desmarcar a chapa ${s.index}? As ${s.pieces} peças dela voltam a ficar sem Corte.`)) return;
    setBusy(s.id);
    setErr(null);
    try {
      const r = await api.post<LotSheets>(`/scans/corte/chapas/${s.id}`, { done });
      setLots((ls) => (ls ?? []).map((l) => (l.planId === r.planId ? r : l)));
      setLast(done ? s : null);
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
    return <div className="ez-empty">Nenhum lote liberado com plano de corte aprovado. Quando o lote for liberado para produção, as chapas aparecem aqui para marcar.</div>;
  }

  if (!current) {
    return (
      <div className="ez-lots t-azul">
        {lots.map((l) => {
          const total = l.sheets.length;
          const left = total - l.cut;
          return (
            <button key={l.planId} className={`ez-lot${left ? '' : ' done'}`} onClick={() => pick(l.lot.id)}>
              <div className="ez-lot-n">Lote {l.lot.code}</div>
              <div className="ez-lot-c">{l.lot.project.client ?? l.lot.project.name}{l.lot.sourceLotId && <> <span className="badge info">reposição</span></>}</div>
              <div className="ez-bar"><span style={{ width: `${total ? (l.cut / total) * 100 : 0}%` }} /></div>
              <div className="ez-lot-c">{left ? <>Faltam <b>{left}</b> de {total} chapas</> : <b>Tudo cortado</b>}</div>
              <span className={`ez-btn${left ? '' : ' t-verde'}`}>{left ? <><BigIcon name="corte" />Cortar</> : <><BigIcon name="feito" />Pronto</>}</span>
            </button>
          );
        })}
      </div>
    );
  }

  const left = current.sheets.length - current.cut;
  const shown = current.sheets.filter((s) => (view === 'faltam' ? !s.cutAt : s.cutAt));
  return (
    <>
      <div className="ez-lotbar">
        <button className="ez-undo" onClick={() => pick(null)}><BigIcon name="voltar" />Lotes</button>
        <div>
          <div className="ez-lot-n">Lote {current.lot.code}</div>
          <div className="ez-lot-c">{current.lot.project.client ?? current.lot.project.name} · <Link to={`/lotes/${current.lot.id}`}>abrir o lote</Link></div>
        </div>
        <div className="ez-left">{left ? <>Faltam <b>{left}</b> de {current.sheets.length}</> : 'Tudo cortado'}</div>
        <div className="ez-bar"><span style={{ width: `${(current.cut / Math.max(1, current.sheets.length)) * 100}%` }} /></div>
      </div>
      <div className="ez-pick" style={{ marginBottom: 16 }} role="group" aria-label="Quais chapas mostrar">
        <button type="button" className={view === 'faltam' ? 'on' : ''} aria-pressed={view === 'faltam'} onClick={() => setView('faltam')}><BigIcon name="chapa" />Faltam ({left})</button>
        <button type="button" className={view === 'cortadas' ? 'on' : ''} aria-pressed={view === 'cortadas'} onClick={() => setView('cortadas')}><BigIcon name="feito" />Cortadas ({current.cut})</button>
      </div>
      <ErrorBox error={err} />
      <div className="ez-sheets">
        {shown.map((s) => (
          <div key={s.id} className={`cs-card${s.cutAt ? ' cut' : ''}`}>
            <div className="cs-head">
              <span className="cs-num">{s.index}</span>
              <div>
                <b>{s.material.name}</b>
                <div className="muted">{s.pieces} {s.pieces === 1 ? 'peça' : 'peças'}</div>
                {s.offcut && <div className="cs-offcut">♻ Pegar o retalho <b>{s.offcutCode}</b>{s.offcutLocation ? ` · 📍 ${s.offcutLocation}` : ''}</div>}
              </div>
            </div>
            {s.glossyUp !== undefined && (
              <div className={`cs-gloss${s.glossyUp == null ? ' none' : ''}`}>
                {s.glossyUp == null ? '✨ Brilhante: não escolhido' : s.glossyUp ? '⬆ BRILHANTE PARA CIMA' : '⬇ BRILHANTE PARA BAIXO'}
              </div>
            )}
            {s.offcutMissing && !s.cutAt && <div className="alert err" style={{ margin: 0 }}>⚠ {s.offcutMissing.usedBy ? `${s.offcutMissing.usedBy} usou este retalho${s.offcutMissing.usedNote ? ` (${s.offcutMissing.usedNote})` : ''}.` : 'Este retalho foi liberado do lote.'} Fale com o projetista antes de cortar.</div>}
            <SheetDrawing s={s} />
            {s.cutAt ? (
              <div className="cs-done">
                <div>✓ Cortada{s.cutBy ? ` por ${s.cutBy.split(' ')[0]}` : ''} às {new Date(s.cutAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</div>
                {can('production.scan') && <button className="ez-undo" disabled={busy === s.id} onClick={() => mark(s, false)}><BigIcon name="desfazer" />Desfazer</button>}
              </div>
            ) : can('production.scan') ? (
              <button className="ez-btn wide t-verde" disabled={busy === s.id} onClick={() => mark(s, true)}><BigIcon name="feito" />{busy === s.id ? 'Marcando…' : 'Já cortei'}</button>
            ) : <div className="muted">Falta cortar</div>}
          </div>
        ))}
      </div>
      {!shown.length && <div className="ez-empty">{view === 'faltam' ? 'Todas as chapas deste lote já foram cortadas.' : 'Nenhuma chapa cortada ainda.'}</div>}
      {last && (
        <div className="ez-toast" role="status">
          <BigIcon name="feito" />Chapa {last.index} cortada
          <button className="ez-undo" disabled={busy === last.id} onClick={() => mark(last, false, false)}><BigIcon name="desfazer" />Desfazer</button>
        </div>
      )}
      {progress && <div className="panel" style={{ marginTop: 16 }}><StageBars progress={progress} /></div>}
    </>
  );
}
