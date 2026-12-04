import { Fragment, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal, Pager, STATUS_LABEL, LotKindBadge, StatusBadge } from '../ui';
import MachiningView from '../MachiningView';
import EdgeEditor from '../EdgeEditor';
import ProductionLine, { PHASES, phaseIndex } from '../ProductionLine';

const PAGE = 100;

export default function LotDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const { data, error, loading, reload } = useLoad(() => api.get(`/lots/${id}`), [id]);
  const statuses = useLoad(() => api.get<any[]>('/lots/statuses'), []);
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [material, setMaterial] = useState('');
  const [page, setPage] = useState(0);
  const [piece, setPiece] = useState<string | null>(null);

  const lot = data as any;
  const pieces = useMemo(() => {
    if (!lot) return [];
    const term = q.trim().toLowerCase();
    return lot.pieces.filter((p: any) =>
      (!material || p.materialRaw === material) &&
      (!term || [p.externalId, p.name, p.moduleCode, p.environment, p.pieceCode].some((v) => String(v ?? '').toLowerCase().includes(term))));
  }, [lot, q, material]);

  if (loading && !lot) return <Loading show />;
  if (error) return <ErrorBox error={error} />;
  if (!lot) return null;

  const next: string[] = statuses.data?.find((s) => s.key === lot.status)?.next ?? [];
  const materials = [...new Set<string>(lot.pieces.map((p: any) => p.materialRaw))].sort();
  // Próxima fase da linha de produção, quando a transição é permitida.
  const advance = PHASES.map(([k]) => k).slice(phaseIndex(lot.status, lot.events) + 1).find((k) => next.includes(k) && lot.status !== 'COM_PENDENCIAS');
  const changeStatus = async (target: string) => {
    setActionError(null);
    try {
      await api.post(`/lots/${id}/status`, { status: target, note: note || undefined });
      setTo('');
      setNote('');
      reload();
    } catch (e) {
      setActionError((e as Error).message);
    }
  };

  return (
    <>
      <div className="spread">
        <div>
          <h1 style={{ marginBottom: 4 }}>Lote {lot.code} <LotKindBadge lot={lot} short /> <StatusBadge status={lot.status} /></h1>
          <div className="muted">
            Projeto <Link to={`/projetos/${lot.project.id}`}>{lot.project.code}</Link> · {lot.project.name}{lot.client ? ` · ${lot.client}` : ''}
          </div>
        </div>
        <div className="row">
          <Link className="button primary" to={`/lotes/${id}/plano`}>Plano de corte</Link>
          <button onClick={() => api.download(`/lots/${id}/original`, lot.import.file.fileName).catch((e) => setActionError(e.message))}>
            Baixar CSV original
          </button>
        </div>
      </div>
      <ErrorBox error={actionError} />
      {lot.sourceLot && <div className="alert avaria"><b>Lote de avaria.</b> Repõe peças avariadas do lote <Link to={`/lotes/${lot.sourceLot.id}`}>{lot.sourceLot.code}</Link>.</div>}
      {(lot.replacements?.length > 0 || lot._count?.damages > 0) && (
        <div className="alert info">
          {lot.replacements?.length > 0 && <>Lotes de reposição: {lot.replacements.map((r: any, i: number) => <span key={r.id}>{i > 0 && ', '}<Link to={`/lotes/${r.id}`}>{r.code}</Link></span>)}. </>}
          {lot._count?.damages > 0 && <><Link to="/avarias">{lot._count.damages} avaria(s)</Link> aguardando reposição.</>}
        </div>
      )}

      <div className="panel">
        <h2>Linha de produção</h2>
        <ProductionLine status={lot.status} events={lot.events} createdAt={lot.createdAt} />
        {can('lots.status') && next.length > 0 && (
          <div className="pline-actions">
            {advance && (
              <button className="primary" disabled={advance === 'LIBERADO' && !can('lots.release')} onClick={() => changeStatus(advance)}>
                Avançar para “{STATUS_LABEL[advance]}” →
              </button>
            )}
            {lot.status === 'PLANO_GERADO' && <span className="muted small">Para avançar, aprove o plano na tela do <Link to={`/lotes/${id}/plano`}>plano de corte</Link>.</span>}
            <details className="other-actions">
              <summary>Outras ações</summary>
              <div className="row" style={{ marginTop: 8 }}>
                <select value={to} onChange={(e) => setTo(e.target.value)}>
                  <option value="">Mudar para…</option>
                  {next.filter((s) => s !== advance).map((s) => <option key={s} value={s} disabled={s === 'LIBERADO' && !can('lots.release')}>{STATUS_LABEL[s]}</option>)}
                </select>
                <input placeholder="Justificativa" value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
                <button disabled={!to} onClick={() => changeStatus(to)}>Aplicar</button>
              </div>
            </details>
          </div>
        )}
        <details style={{ marginTop: 12 }}>
          <summary className="muted small">Histórico detalhado ({lot.events.length})</summary>
          <ul className="timeline">
            {[...lot.events].reverse().map((e: any) => (
              <li key={e.id}>
                <b>{e.toStatus ? STATUS_LABEL[e.toStatus] : e.type}</b> <span className="muted small">{fmtDate(e.at)} · {e.user?.name ?? 'sistema'}</span>
                {e.note && <div className="small">{e.note}</div>}
              </li>
            ))}
          </ul>
        </details>
      </div>

      <details className="panel">
        <summary><b>Origem do lote</b> <span className="muted small">· {lot.import.file.fileName} · importado por {lot.import.createdBy.name}</span></summary>
        <dl className="kv" style={{ marginTop: 10 }}>
          <dt>Arquivo</dt><dd><Link to={`/importacoes/${lot.import.id}`}>{lot.import.file.fileName}</Link></dd>
          <dt>Peças</dt><dd>{lot.pieces.length}</dd>
          <dt>Importado por</dt><dd>{lot.import.createdBy.name} em {fmtDate(lot.import.confirmedAt)}</dd>
          <dt>Formato</dt><dd>delimitador "{lot.import.delimiter === '\t' ? 'tab' : lot.import.delimiter}", {lot.import.encoding}</dd>
          <dt>SHA-256</dt><dd className="mono">{lot.import.file.sha256}</dd>
        </dl>
      </details>

      <div className="panel">
        <div className="spread">
          <h2 style={{ margin: 0 }}>Peças ({pieces.length})</h2>
          <div className="row">
            <select value={material} onChange={(e) => { setMaterial(e.target.value); setPage(0); }}>
              <option value="">Todos os materiais</option>
              {materials.map((m) => <option key={m}>{m}</option>)}
            </select>
            <input placeholder="Buscar ID, peça, módulo, ambiente" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Peça</th><th className="num">Comp.</th><th className="num">Larg.</th><th className="num">Esp.</th><th>Material</th><th className="num">Qtd</th><th>Módulo</th><th>Ambiente</th><th>Fitas</th><th className="num">Usin.</th></tr>
            </thead>
            <tbody>
              {pieces.slice(page * PAGE, (page + 1) * PAGE).map((p: any) => (
                <tr key={p.id} className="click" onClick={() => setPiece(p.id)}>
                  <td className="mono">{p.externalId}</td>
                  <td>{p.name}</td>
                  <td className="num">{fmtMm(p.lengthMm)}</td>
                  <td className="num">{fmtMm(p.widthMm)}</td>
                  <td className="num">{fmtMm(p.thicknessMm)}</td>
                  <td>{p.materialRaw}</td>
                  <td className="num">{p.quantity}</td>
                  <td>{p.moduleCode}{p.pieceCode ? ` / ${p.pieceCode}` : ''}</td>
                  <td>{p.environment}</td>
                  <td className="small">{[p.edgeTop, p.edgeLeft, p.edgeRight, p.edgeBottom].filter(Boolean).length || ''}</td>
                  <td className="num">{p.machiningCount || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={page} total={pieces.length} size={PAGE} onPage={setPage} />
      </div>
      {piece && <PieceModal lotId={id!} pieceId={piece} onClose={() => setPiece(null)} onChanged={reload} />}
    </>
  );
}

export function PieceModal({ lotId, pieceId, onClose, onChanged }: { lotId: string; pieceId: string; onClose: () => void; onChanged?: () => void }) {
  const { data, error, reload } = useLoad(() => api.get(`/lots/${lotId}/pieces/${pieceId}`), [pieceId]);
  const p = data as any;
  const { can } = useAuth();
  const ops: [string, any][] = [];
  if (p?.machining && typeof p.machining === 'object') {
    for (const [face, list] of Object.entries(p.machining)) if (Array.isArray(list)) for (const op of list) ops.push([face, op]);
  }
  const [sent, setSent] = useState<string | null>(null);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const sendOtherSide = async () => {
    const notes = window.prompt('Enviar para "Usinar do outro lado". Observação para o gestor (opcional):', '');
    if (notes === null) return;
    setSendErr(null);
    try {
      const r = await api.post('/other-side', { pieceId, notes });
      setSent(`Peça enviada para "Usinar do outro lado" (face ${r.face}). Os gestores de produção veem o aviso.`);
    } catch (e) {
      setSendErr((e as Error).message);
    }
  };
  return (
    <Modal
      title={p ? `Peça ${p.externalId} · ${p.name}` : 'Peça'}
      onClose={onClose}
      actions={
        <>
          {p && <button onClick={sendOtherSide}>↺ Enviar para usinar do outro lado</button>}
          <button onClick={onClose}>Fechar</button>
        </>
      }
    >
      <ErrorBox error={error ?? sendErr} />
      {sent && <div className="alert ok small">{sent} <Link to="/outro-lado">Ver a lista</Link></div>}
      {p && (
        <>
          <dl className="kv">
            <dt>Dimensões</dt><dd>{fmtMm(p.lengthMm)} × {fmtMm(p.widthMm)} × {fmtMm(p.thicknessMm)} mm</dd>
            <dt>Material</dt><dd>{p.materialRaw}{p.material && <span className="muted"> → {p.material.code}</span>}</dd>
            <dt>Módulo / peça</dt><dd>{p.moduleCode} {p.pieceCode}</dd>
            <dt>Móvel</dt><dd>{p.furnitureNumber} {p.furnitureName}</dd>
            <dt>Ambiente</dt><dd>{p.environment}</dd>
            <dt>Cliente</dt><dd>{p.client}</dd>
            <dt>Observação</dt><dd>{p.notes}</dd>
            <dt>Rotação</dt><dd>(0,90): {String(p.rotation90 ?? '—')} · (0,1): {String(p.rotationFlag ?? '—')}</dd>
            <dt>Fabricante / linha</dt><dd>{p.manufacturer} {p.productLine}</dd>
            {p.drillingB && <><dt>Furação B</dt><dd>{p.drillingB}</dd></>}
            {p.qrcode && <><dt>QR Code</dt><dd className="mono">{p.qrcode.startsWith('http') ? <a href={p.qrcode} target="_blank" rel="noreferrer">{p.qrcode}</a> : p.qrcode}</dd></>}
            <dt>Linha no arquivo</dt><dd>{p.importRow.rowNumber}</dd>
          </dl>
          <h3 style={{ marginTop: 16 }}>Fitas</h3>
          <EdgeEditor key={p.id} lotId={lotId} piece={p} canEdit={can('cutplans.manage')} onSaved={() => { reload(); onChanged?.(); }} />
          <h3 style={{ marginTop: 16 }}>Usinagens ({ops.length})</h3>
          {ops.length > 0 && <MachiningView piece={p} />}
          <p className="muted small">Tabela com os valores exatamente como vieram do arquivo.</p>
          {ops.length > 0 && (
            <div className="table-wrap" style={{ maxHeight: 260 }}>
              <table>
                <thead><tr><th>Face</th><th>Tipo</th><th className="num">x</th><th className="num">y</th><th className="num">z</th><th className="num">d</th><th>Outros</th></tr></thead>
                <tbody>
                  {ops.map(([face, op], i) => (
                    <tr key={i}>
                      <td>{face}</td><td>{op.t}</td>
                      <td className="num">{op.x ?? (op.x1 !== undefined ? `${op.x1}–${op.x2}` : '')}</td>
                      <td className="num">{op.y}</td><td className="num">{op.z}</td><td className="num">{op.d}</td>
                      <td className="small mono">{Object.entries(op).filter(([k]) => !['t', 'x', 'y', 'z', 'd', 'x1', 'x2'].includes(k)).map(([k, v]) => k === 'steps' ? `steps: ${(v as unknown[]).length} pontos` : `${k}: ${JSON.stringify(v)}`).join(' · ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <details style={{ marginTop: 12 }}>
            <summary>Linha original do CSV</summary>
            <dl className="kv small" style={{ marginTop: 8 }}>
              {Object.entries(p.importRow.original as Record<string, string>).map(([k, v]) => (
                <Fragment key={k}><dt>{k}</dt><dd className="mono">{k === 'Usinagem' && v.length > 200 ? `${v.slice(0, 200)}…` : v}</dd></Fragment>
              ))}
            </dl>
            {Object.keys(p.importRow.overrides ?? {}).length > 0 && (
              <p className="small">Correções feitas na importação: <span className="mono">{JSON.stringify(p.importRow.overrides)}</span></p>
            )}
          </details>
        </>
      )}
    </Modal>
  );
}
