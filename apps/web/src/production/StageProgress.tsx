import { useState } from 'react';
import { api, fmtDate, fmtMm } from '../api';
import { useLoad } from '../hooks';
import { Modal } from '../ui';

/** Barras de andamento por etapa (esperadas x bipadas). */
export function StageBars({ progress, onOpen }: { progress: any; onOpen?: (stage: string) => void }) {
  return (
    <div className="stage-bars">
      {progress.stages.map((s: any) => {
        const pct = s.optional ? null : s.expected ? Math.round((s.doneExpected / s.expected) * 100) : 100;
        return (
          <div key={s.stage} className="stage-bar">
            <div className="spread small">
              <b>{s.stage}</b>
              <span>{s.optional ? `${s.scanned} bipada(s)` : `${s.doneExpected} de ${s.expected}`}{onOpen && <> · <button className="link" onClick={() => onOpen(s.stage)}>ver peças</button></>}</span>
            </div>
            <div className="bar"><div style={{ width: `${pct ?? (s.scanned ? 100 : 0)}%` }} className={pct === 100 ? 'done' : s.optional ? 'opt' : ''} /></div>
          </div>
        );
      })}
    </div>
  );
}

/** Painel do lote: andamento das etapas e lista de peças por etapa (o que falta bipar). */
export function LotStages({ lotId }: { lotId: string }) {
  const p = useLoad(() => api.get<any>(`/scans/lots/${lotId}`), [lotId]);
  const [open, setOpen] = useState<string | null>(null);
  if (!p.data) return null;
  return (
    <div className="panel">
      <h2>Etapas (bipagem)</h2>
      <StageBars progress={p.data} onOpen={setOpen} />
      <p className="muted small">Corte: todas as peças. Fitagem: peças com fita em algum lado. Duplagem: conta o que foi bipado (o arquivo não diz quais peças são duplas).</p>
      {open && <StagePieces lotId={lotId} stage={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function StagePieces({ lotId, stage, onClose }: { lotId: string; stage: string; onClose: () => void }) {
  const [only, setOnly] = useState(true);
  const r = useLoad(() => api.get<any[]>(`/scans/lots/${lotId}/pieces?stage=${encodeURIComponent(stage)}`), [lotId, stage]);
  const rows = (r.data ?? []).filter((x) => !only || (x.expected && !x.scan));
  return (
    <Modal title={`${stage}: peças`} onClose={onClose} wide actions={<button onClick={onClose}>✕ Fechar</button>}>
      <label className="small"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> só as que faltam bipar</label>
      <div className="table-wrap" style={{ maxHeight: 420, marginTop: 8 }}>
        <table>
          <thead><tr><th>Peça</th><th>Nome</th><th>Medidas</th><th>Módulo</th><th>Material</th><th>Bipada</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.id} style={!x.expected && !x.scan ? { opacity: 0.5 } : undefined}>
                <td><b>{x.externalId}</b></td><td>{x.name}</td><td>{fmtMm(x.lengthMm)} × {fmtMm(x.widthMm)}</td><td>{x.moduleCode}</td><td className="small">{x.materialRaw}</td>
                <td className="small">{x.scan ? `${fmtDate(x.scan.createdAt)} · ${x.scan.user.name}` : x.expected ? <span className="badge warn">falta</span> : <span className="muted">não passa</span>}</td>
              </tr>
            ))}
            {r.data && rows.length === 0 && <tr><td colSpan={6} className="muted">{only ? 'Nada faltando nesta etapa.' : 'Sem peças.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
