import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox } from '../ui';

type Summary = {
  fileName: string; createdAt?: string; errors: string[]; warnings: string[];
  tools: { number: number; name: string | null; diameterMm: number | null; rpm: number | null }[];
  minZ: number; cutBox: { x0: number; y0: number; x1: number; y1: number } | null;
  preview: { tool: number; paths: [number, number][][] }[];
};
const COLORS = ['#d9480f', '#1c7ed6', '#2b8a3e', '#ae3ec9', '#e67700'];

/**
 * Programa do Aspire (.nc) da peça. No Aspire: peça com o canto de baixo à esquerda em X0 Y0, X = largura,
 * Y = comprimento (porta em pé, face de cima), Z0 = mesa, em mm. O G-code da chapa leva o programa para onde a
 * peça está no plano.
 */
export default function AspireNcBox({ lotId, piece, canEdit, onChanged }: { lotId: string; piece: any; canEdit: boolean; onChanged?: () => void }) {
  const [nc, setNc] = useState<Summary | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [same, setSame] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const W = Number(piece.widthMm), L = Number(piece.lengthMm);
  const url = `/lots/${lotId}/pieces/${piece.id}/nc`;
  useEffect(() => {
    api.get<Summary | null>(url).then((r) => { setNc(r); setLoaded(true); }).catch((e) => { setErr((e as Error).message); setLoaded(true); });
  }, [url]);
  const upload = async (f: File) => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const content = await f.text();
      const r = await api.post<Summary & { pieces: number }>(url, { fileName: f.name, content, same });
      setNc(r);
      setMsg(r.pieces > 1 ? `Programa colocado em ${r.pieces} peças iguais deste lote.` : 'Programa colocado nesta peça.');
      onChanged?.();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm('Tirar o programa do Aspire desta peça?')) return;
    setBusy(true);
    try {
      await api.del(url);
      setNc(null);
      setMsg(null);
      onChanged?.();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const pad = Math.max(W, L) * 0.05;
  return (
    <div className="cava-box">
      <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <b>Programa do Aspire (.nc)</b>
          <p className="muted small" style={{ margin: '2px 0 8px' }}>
            Para puxador, cava, chanfro e o que mais for desenhado no Aspire. No Aspire, desenhe a peça com o <b>canto de baixo à esquerda em X0 Y0</b>,
            X = largura ({W} mm), Y = comprimento ({L} mm), porta em pé vista de cima, Z0 = mesa, em mm, e salve o .nc com o pós-processador de sempre.
            No G-code da chapa o programa vai para onde a peça está no plano, antes do corte, com a mesma ferramenta e rotação do Aspire.
          </p>
          <ErrorBox error={err} />
          {msg && <div className="alert ok small">{msg}</div>}
          {!loaded && <span className="muted small">Carregando…</span>}
          {nc && (
            <div className="small">
              <div><b>{nc.fileName}</b>{nc.createdAt && <span className="muted"> · {new Date(nc.createdAt).toLocaleString('pt-BR')}</span>}</div>
              <div>
                Ferramentas: {nc.tools.map((t, i) => (
                  <span key={t.number} style={{ color: COLORS[i % COLORS.length], marginRight: 8 }}>T{t.number}{t.name ? ` ${t.name}` : ' (não cadastrada)'}{t.rpm ? ` · S${t.rpm}` : ''}</span>
                ))}
              </div>
              <div className="muted">Fundo mais baixo: Z {String(nc.minZ).replace('.', ',')} (topo da peça = {String(Number(piece.thicknessMm)).replace('.', ',')})</div>
              {nc.warnings.map((w, k) => <div key={k} style={{ color: '#b45309' }}>⚠ {w}</div>)}
            </div>
          )}
          {canEdit && (
            <div className="row" style={{ gap: 10, marginTop: 8, flexWrap: 'wrap' }}>
              <label className="btn">
                {busy ? 'Enviando…' : nc ? 'Trocar o .nc' : 'Escolher o .nc do Aspire'}
                <input type="file" accept=".nc,.tap,.txt,.cnc,.ngc" style={{ display: 'none' }} disabled={busy}
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }} />
              </label>
              <label className="small"><input type="checkbox" checked={same} onChange={(e) => setSame(e.target.checked)} /> também nas peças iguais deste lote (mesmo nome e medidas)</label>
              {nc && <button className="link" disabled={busy} onClick={remove}>tirar</button>}
            </div>
          )}
        </div>
        {nc && W > 0 && L > 0 && (
          <svg className="cava-door" viewBox={`${-pad} ${-pad} ${W + 2 * pad} ${L + 2 * pad}`} preserveAspectRatio="xMidYMid meet" aria-label="Programa do Aspire na peça">
            <rect x={0} y={0} width={W} height={L} className="cam-piece" strokeWidth={Math.max(W, L) / 200} />
            {nc.preview.map((p, i) => p.paths.map((path, k) => (
              <polyline key={`${i}-${k}`} points={path.map(([x, y]) => `${x},${L - y}`).join(' ')} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth={Math.max(W, L) / 250} />
            )))}
          </svg>
        )}
      </div>
    </div>
  );
}
