import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, StatusBadge } from '../ui';
import { PieceModal } from './LotDetail';

const CAN_GENERATE = ['IMPORTADO', 'EM_CONFERENCIA', 'AGUARDANDO_PLANO', 'PLANO_GERADO', 'COM_PENDENCIAS'];
const PLAN_STATUS: Record<string, [string, string]> = {
  RASCUNHO: ['Aguardando aprovação', 'warn'],
  APROVADO: ['Aprovado', 'ok'],
  SUBSTITUIDO: ['Substituído', ''],
};
const pct = (n: number) => `${(n * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

export default function CutPlan() {
  const { id } = useParams();
  const { can } = useAuth();
  const lot = useLoad(() => api.get(`/lots/${id}`), [id]);
  const versions = useLoad(() => api.get<any[]>(`/lots/${id}/cut-plans`), [id]);
  const [selected, setSelected] = useState<string | null>(null);
  const planId = selected ?? versions.data?.[0]?.id ?? null;
  const plan = useLoad(() => (planId ? api.get(`/cut-plans/${planId}`) : Promise.resolve(null)), [planId]);
  const [minL, setMinL] = useState('500');
  const [minW, setMinW] = useState('500');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [piece, setPiece] = useState<string | null>(null);
  const [acceptUnplaced, setAcceptUnplaced] = useState(false);

  if ((lot.loading && !lot.data) || (versions.loading && !versions.data)) return <Loading show />;
  if (lot.error || versions.error) return <ErrorBox error={lot.error ?? versions.error} />;
  const l = lot.data as any;
  const p = plan.data as any;

  const generate = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post(`/lots/${id}/cut-plans`, { minOffcutLengthMm: minL, minOffcutWidthMm: minW });
      setSelected(r.id);
      await Promise.all([versions.reload(), lot.reload()]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const approve = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/cut-plans/${planId}/approve`, { acceptUnplaced });
      await Promise.all([versions.reload(), lot.reload(), plan.reload()]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const canGenerate = can('cutplans.manage') && CAN_GENERATE.includes(l.status);
  const materials = p ? summarize(p.sheets) : [];

  return (
    <>
      <div className="spread">
        <div>
          <h1 style={{ marginBottom: 4 }}>Plano de corte · Lote {l.code} <StatusBadge status={l.status} /></h1>
          <div className="muted">
            <Link to={`/lotes/${id}`}>Voltar ao lote</Link> · {l.project.code} · {l.project.name}{l.client ? ` · ${l.client}` : ''}
          </div>
        </div>
        {p && <button className="no-print" onClick={() => window.print()}>Imprimir</button>}
      </div>
      <ErrorBox error={err} />

      <div className="row no-print" style={{ alignItems: 'stretch', marginBottom: 16 }}>
        {canGenerate && (
          <div className="panel" style={{ flex: '1 1 300px', marginBottom: 0 }}>
            <h2>Gerar nova versão</h2>
            <p className="muted small">
              Usa o tamanho de chapa, o refilo (margem), a fresa (kerf) e o veio cadastrados em cada material.
              Cada geração cria uma versão nova; as anteriores ficam no histórico.
            </p>
            <div className="row">
              <label className="f">Retalho mínimo: comprimento (mm)<input value={minL} onChange={(e) => setMinL(e.target.value)} inputMode="decimal" style={{ width: 120 }} /></label>
              <label className="f">largura (mm)<input value={minW} onChange={(e) => setMinW(e.target.value)} inputMode="decimal" style={{ width: 120 }} /></label>
              <button className="primary" disabled={busy} onClick={generate} style={{ alignSelf: 'flex-end' }}>
                {busy ? 'Calculando…' : 'Gerar plano'}
              </button>
            </div>
          </div>
        )}
        <div className="panel" style={{ flex: '1 1 380px', marginBottom: 0 }}>
          <h2>Versões</h2>
          {!versions.data?.length ? (
            <p className="muted">Nenhum plano gerado ainda.</p>
          ) : (
            <div className="table-wrap" style={{ maxHeight: 200 }}>
              <table>
                <thead><tr><th>Versão</th><th>Situação</th><th className="num">Chapas</th><th className="num">Aproveit.</th><th>Gerado</th><th /></tr></thead>
                <tbody>
                  {versions.data.map((v) => (
                    <tr key={v.id} className={v.id === planId ? 'sel' : ''}>
                      <td>v{v.version}</td>
                      <td><span className={`badge ${PLAN_STATUS[v.status][1]}`}>{PLAN_STATUS[v.status][0]}</span></td>
                      <td className="num">{v.sheetCount}</td>
                      <td className="num">{pct(v.utilization)}</td>
                      <td className="small">{v.createdBy.name}, {fmtDate(v.createdAt)}</td>
                      <td>{v.id !== planId && <button className="link" onClick={() => setSelected(v.id)}>ver</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <ErrorBox error={plan.error} />
      {p && (
        <>
          <div className="panel">
            <div className="spread">
              <h2 style={{ margin: 0 }}>
                Versão {p.version} <span className={`badge ${PLAN_STATUS[p.status][1]}`}>{PLAN_STATUS[p.status][0]}</span>
              </h2>
              {p.status === 'RASCUNHO' && can('cutplans.approve') && l.status === 'PLANO_GERADO' && (
                <div className="row no-print">
                  {p.unplaced.length > 0 && (
                    <label className="small"><input type="checkbox" checked={acceptUnplaced} onChange={(e) => setAcceptUnplaced(e.target.checked)} /> As {p.unplaced.length} peças fora do plano serão cortadas por fora (ex.: retalho)</label>
                  )}
                  <button className="primary" disabled={busy || (p.unplaced.length > 0 && !acceptUnplaced)} onClick={approve}>Aprovar plano</button>
                </div>
              )}
            </div>
            <p className="muted small">
              Gerado por {p.createdBy.name} em {fmtDate(p.createdAt)}
              {p.approvedBy && ` · aprovado por ${p.approvedBy.name} em ${fmtDate(p.approvedAt)}`}
            </p>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Material</th><th className="num">Chapas</th><th className="num">Peças</th><th>Chapa</th><th className="num">Refilo</th><th className="num">Fresa</th><th className="num">Aproveitamento</th><th className="num">Retalhos</th></tr></thead>
                <tbody>
                  {materials.map((m) => (
                    <tr key={m.id}>
                      <td>{m.code} · {m.name}</td>
                      <td className="num">{m.sheets}</td>
                      <td className="num">{m.pieces}</td>
                      <td>{fmtMm(m.length)} × {fmtMm(m.width)}</td>
                      <td className="num">{fmtMm(m.margin)}</td>
                      <td className="num">{fmtMm(m.kerf)}</td>
                      <td className="num">{pct(m.used / m.area)}</td>
                      <td className="num">{m.offcuts}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small" style={{ marginBottom: 0 }}>
              Total: <b>{p.sheets.length}</b> chapa(s), aproveitamento <b>{pct(p.utilization)}</b>. O aproveitamento conta a chapa inteira, incluindo refilo e fresa.
            </p>
          </div>

          {p.unplaced.length > 0 && (
            <div className="panel">
              <h2>Fora do plano ({p.unplaced.length})</h2>
              <p className="muted small">Peças de retalho ficam aqui de propósito (o material de retalho não tem tamanho de chapa). Se for outro motivo, corrija o cadastro e gere uma nova versão. Para aprovar com peças aqui, é preciso confirmar.</p>
              <div className="table-wrap" style={{ maxHeight: 240 }}>
                <table>
                  <thead><tr><th>Peça</th><th>Nome</th><th>Material</th><th className="num">C × L</th><th>Motivo</th></tr></thead>
                  <tbody>
                    {p.unplaced.map((u: any, i: number) => (
                      <tr key={i}>
                        <td><button className="link" onClick={() => setPiece(u.pieceId)}>{u.piece?.externalId}</button></td>
                        <td>{u.piece?.name}</td>
                        <td>{u.piece?.materialRaw}</td>
                        <td className="num">{fmtMm(u.piece?.lengthMm)} × {fmtMm(u.piece?.widthMm)}</td>
                        <td>{u.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="legend no-print" style={{ marginBottom: 8 }}>
            <span><i style={{ background: '#dbeafe', borderColor: '#1d4ed8' }} />Peça (clique para ver detalhes e usinagens)</span>
            <span><i style={{ background: '#dcfce7', borderColor: '#15803d' }} />Retalho aproveitável</span>
            <span><i style={{ background: '#efe6d2', borderColor: '#57534e' }} />Sobra / refilo</span>
            <span>↻ = peça girada 90°</span>
          </div>
          {p.sheets.map((s: any) => <Sheet key={s.id} sheet={s} lot={l} total={p.sheets.length} onPiece={setPiece} />)}
        </>
      )}
      {piece && <PieceModal lotId={id!} pieceId={piece} onClose={() => setPiece(null)} />}
    </>
  );
}

function summarize(sheets: any[]) {
  const map = new Map<string, any>();
  for (const s of sheets) {
    const m = map.get(s.material.id) ?? {
      id: s.material.id, code: s.material.code, name: s.material.name, sheets: 0, pieces: 0, used: 0, area: 0, offcuts: 0,
      length: s.lengthMm, width: s.widthMm, margin: s.marginMm, kerf: s.kerfMm,
    };
    m.sheets++;
    m.pieces += s.placements.length;
    m.used += Number(s.usedAreaMm2);
    m.area += Number(s.lengthMm) * Number(s.widthMm);
    m.offcuts += (s.offcuts ?? []).length;
    map.set(s.material.id, m);
  }
  return [...map.values()];
}

function Sheet({ sheet, lot, total, onPiece }: { sheet: any; lot: any; total: number; onPiece: (id: string) => void }) {
  const L = Number(sheet.lengthMm);
  const W = Number(sheet.widthMm);
  const m = Number(sheet.marginMm);
  const used = Number(sheet.usedAreaMm2) / (L * W);
  const font = Math.max(L, W) / 70;
  return (
    <div className="panel sheet-card">
      <div className="spread" style={{ marginBottom: 6 }}>
        <b>Chapa {sheet.index} de {total} · {sheet.material.code} · {sheet.material.name}</b>
        <span className="muted small">
          Lote {lot.code} · {fmtMm(L)} × {fmtMm(W)} mm · {sheet.placements.length} peças · aproveitamento {pct(used)}
        </span>
      </div>
      <svg viewBox={`0 0 ${L} ${W}`} className="sheet-svg" role="img" aria-label={`Chapa ${sheet.index}`}>
        <rect x={0} y={0} width={L} height={W} className="sheet" />
        {m > 0 && <rect x={m} y={m} width={L - 2 * m} height={W - 2 * m} className="trim" />}
        {(sheet.offcuts ?? []).map((o: any, i: number) => (
          <g key={`o${i}`}>
            <rect x={o.x} y={o.y} width={o.length} height={o.width} className="off" />
            <text x={o.x + o.length / 2} y={o.y + o.width / 2} fontSize={font} textAnchor="middle" dominantBaseline="middle" className="off-t">
              Retalho {fmtMm(o.length)} × {fmtMm(o.width)}
            </text>
          </g>
        ))}
        {sheet.placements.map((pl: any) => {
          const x = Number(pl.xMm), y = Number(pl.yMm), w = Number(pl.lengthMm), h = Number(pl.widthMm);
          const label = pl.piece.pieceCode ? `${pl.piece.externalId} · ${pl.piece.pieceCode}` : pl.piece.externalId;
          const fs = Math.min(font, h / 3, w / Math.max(label.length * 0.62, 1));
          return (
            <g key={pl.id} onClick={() => onPiece(pl.piece.id)}>
              <rect x={x} y={y} width={w} height={h} className="pc">
                <title>{`${pl.piece.externalId} · ${pl.piece.name}\n${fmtMm(pl.piece.lengthMm)} × ${fmtMm(pl.piece.widthMm)} mm${pl.rotated ? ' (girada 90°)' : ''}\n${pl.piece.furnitureName ?? ''} ${pl.piece.moduleCode ?? ''}`}</title>
              </rect>
              {fs >= font * 0.35 && (
                <>
                  <text x={x + w / 2} y={y + h / 2 - fs * 0.6} fontSize={fs} textAnchor="middle" dominantBaseline="middle">{label}</text>
                  <text x={x + w / 2} y={y + h / 2 + fs * 0.6} fontSize={fs * 0.85} textAnchor="middle" dominantBaseline="middle">
                    {fmtMm(pl.piece.lengthMm)} × {fmtMm(pl.piece.widthMm)}{pl.rotated ? ' ↻' : ''}
                  </text>
                </>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
