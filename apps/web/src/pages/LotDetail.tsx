import { Fragment, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal, Pager, STATUS_LABEL, LotKindBadge, StatusBadge } from '../ui';
import MachiningView from '../MachiningView';
import EdgeEditor from '../EdgeEditor';
import MachiningEditor from '../MachiningEditor';
import ProductionLine, { PHASES, phaseIndex } from '../ProductionLine';
import { LotStages } from '../production/StageProgress';
import ProjectPicker from '../ProjectPicker';
import OffcutPicker from '../lots/OffcutPicker';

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
  const [tab, setTab] = useState<'producao' | 'pecas' | 'origem'>('producao');
  const [showDelete, setShowDelete] = useState(false);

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
  const totalQty = lot.pieces.reduce((n: number, p: any) => n + (Number(p.quantity) || 1), 0);
  const areaM2 = lot.pieces.reduce((n: number, p: any) => n + (Number(p.lengthMm) * Number(p.widthMm) * (Number(p.quantity) || 1)) / 1e6, 0);
  const withMachining = lot.pieces.filter((p: any) => p.machiningCount > 0).length;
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
      <div className="lot-head">
        <div className="page-head" style={{ marginBottom: 10 }}>
          <div>
            <h1>Lote {lot.code}{lot.name ? ` · ${lot.name}` : ''} <LotKindBadge lot={lot} short /> <StatusBadge status={lot.status} /></h1>
            <div className="muted">
              <LotProjects lot={lot} canEdit={can('lots.status')} onSaved={reload} />{lot.client ? ` · ${lot.client}` : ''}
            </div>
          </div>
          <div className="row">
            <Link className="button primary" to={`/lotes/${id}/plano`}>✂ Plano de corte</Link>
            <button onClick={() => api.download(`/lots/${id}/original`, lot.import.file.fileName).catch((e) => setActionError(e.message))}>⬇ CSV original</button>
            {can('lots.delete') && <button className="danger" onClick={() => setShowDelete(true)}>🗑 Excluir lote</button>}
          </div>
        </div>
        <dl className="cm-facts lot-facts">
          <div><dt>Peças</dt><dd>{totalQty}</dd></div>
          <div><dt>Linhas</dt><dd>{lot.pieces.length}</dd></div>
          <div><dt>Materiais</dt><dd>{materials.length}</dd></div>
          <div><dt>Área</dt><dd>{areaM2.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m²</dd></div>
          <div><dt>Com usinagem</dt><dd>{withMachining}</dd></div>
          <div><dt>Criado</dt><dd>{fmtDate(lot.createdAt)}</dd></div>
          <div><dt>Importado por</dt><dd>{lot.import.createdBy.name}</dd></div>
        </dl>
        <nav className="cm-tabs lot-tabs" aria-label="Partes do lote">
          <button type="button" className={tab === 'producao' ? 'on' : ''} onClick={() => setTab('producao')}>Produção</button>
          <button type="button" className={tab === 'pecas' ? 'on' : ''} onClick={() => setTab('pecas')}>Peças <span className="cm-tab-n">{lot.pieces.length}</span></button>
          <button type="button" className={tab === 'origem' ? 'on' : ''} onClick={() => setTab('origem')}>Origem e histórico <span className="cm-tab-n">{lot.events.length}</span></button>
        </nav>
      </div>
      <ErrorBox error={actionError} />
      {lot.sourceLot && <div className="alert avaria"><b>Lote de avaria.</b> Repõe peças avariadas do lote <Link to={`/lotes/${lot.sourceLot.id}`}>{lot.sourceLot.code}</Link>.</div>}
      {(lot.replacements?.length > 0 || lot._count?.damages > 0) && (
        <div className="alert info">
          {lot.replacements?.length > 0 && <>Lotes de reposição: {lot.replacements.map((r: any, i: number) => <span key={r.id}>{i > 0 && ', '}<Link to={`/lotes/${r.id}`}>{r.code}</Link></span>)}. </>}
          {lot._count?.damages > 0 && <><Link to="/avarias">{lot._count.damages} avaria(s)</Link> aguardando reposição.</>}
        </div>
      )}

      {tab === 'producao' && (<>
      <LotInfo lot={lot} canEdit={can('cutplans.manage')} materials={materials} onSaved={reload} />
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
      </div>

      {['LIBERADO', 'EM_PRODUCAO', 'COM_PENDENCIAS', 'FINALIZADO'].includes(lot.status) && <LotStages lotId={lot.id} />}
      </>)}

      {tab === 'origem' && (
        <div className="lot-two">
          <div className="panel">
            <h2>Origem do lote</h2>
            <dl className="kv">
              <dt>Arquivo</dt><dd><Link to={`/importacoes/${lot.import.id}`}>{lot.import.file.fileName}</Link></dd>
              <dt>Peças</dt><dd>{lot.pieces.length}</dd>
              <dt>Importado por</dt><dd>{lot.import.createdBy.name} em {fmtDate(lot.import.confirmedAt)}</dd>
              <dt>Formato</dt><dd>delimitador "{lot.import.delimiter === '\t' ? 'tab' : lot.import.delimiter}", {lot.import.encoding}</dd>
              <dt>SHA-256</dt><dd className="mono">{lot.import.file.sha256}</dd>
            </dl>
          </div>
          <div className="panel">
            <h2>Histórico ({lot.events.length})</h2>
            <ul className="timeline">
              {[...lot.events].reverse().map((e: any) => (
                <li key={e.id}>
                  <b>{e.toStatus ? STATUS_LABEL[e.toStatus] : e.type}</b> <span className="muted small">{fmtDate(e.at)} · {e.user?.name ?? 'sistema'}</span>
                  {e.note && <div className="small">{e.note}</div>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {tab === 'pecas' && <div className="panel">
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
      </div>}
      {piece && <PieceModal lotId={id!} pieceId={piece} onClose={() => setPiece(null)} onChanged={reload} />}
      {showDelete && <DeleteLotModal lot={lot} onClose={() => setShowDelete(false)} />}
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
          <button onClick={onClose}>✕ Fechar</button>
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
          <MachiningEditor key={`${p.id}-${JSON.stringify(p.machining).length}`} lotId={lotId} piece={p} canEdit={can('cutplans.manage')} onSaved={() => { reload(); onChanged?.(); }} />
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

/** Projetos do lote (Michael 15/12: um lote pode ter vários projetos ou nenhum). */
function LotProjects({ lot, canEdit, onSaved }: { lot: any; canEdit: boolean; onSaved: () => void }) {
  const linked: any[] = (lot.projects ?? []).map((l: any) => l.project).filter((p: any) => p.code !== 'SEM-PROJETO');
  // O principal primeiro.
  linked.sort((a, b) => (a.id === lot.projectId ? -1 : b.id === lot.projectId ? 1 : 0));
  const none = lot.project.code === 'SEM-PROJETO';
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [all, setAll] = useState<any[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setErr(null);
    setIds(none ? [] : linked.length ? linked.map((p) => p.id) : [lot.project.id]);
    setOpen(true);
    try { setAll(await api.get<any[]>('/projects')); } catch (e) { setErr((e as Error).message); }
  };
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/lots/${lot.id}/projects`, { projectIds: ids });
      setOpen(false);
      onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const shown = linked.length ? linked : none ? [] : [lot.project];
  return (
    <>
      {shown.length === 0 ? <>Sem projeto</> : (
        <>{shown.length > 1 ? 'Projetos ' : 'Projeto '}
          {shown.map((p: any, i: number) => (
            <span key={p.id}>{i > 0 && ', '}<Link to={`/projetos/${p.id}`}>{p.code}</Link> · {p.name}</span>
          ))}
        </>
      )}
      {canEdit && <> <button type="button" className="link small" onClick={start}>✎ projetos</button></>}
      {open && (
        <Modal title={`Projetos do lote ${lot.code}`} onClose={() => setOpen(false)}
          actions={<>
            <button onClick={() => setOpen(false)}>✕ Cancelar</button>
            <button className="primary" disabled={busy} onClick={save}>{ids.length ? 'Salvar' : 'Salvar sem projeto'}</button>
          </>}>
          <ErrorBox error={err} />
          <ProjectPicker all={all} ids={ids} setIds={setIds} />
          {!ids.length && <p className="muted small">Sem nenhum projeto, o lote fica em "Sem projeto".</p>}
        </Modal>
      )}
    </>
  );
}

/** Nome, previsão de entrega, observações e retalhos escolhidos para o lote. */
function LotInfo({ lot, canEdit, materials, onSaved }: { lot: any; canEdit: boolean; materials: string[]; onSaved: () => void }) {
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ name: '', dueDate: '', notes: '' });
  const [pick, setPick] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const open = () => { setF({ name: lot.name ?? '', dueDate: lot.dueDate ? lot.dueDate.slice(0, 10) : '', notes: lot.notes ?? '' }); setEdit(true); };
  const save = async () => {
    setErr(null);
    try { await api.patch(`/lots/${lot.id}/dados`, { ...f, dueDate: f.dueDate || null }); setEdit(false); onSaved(); } catch (e) { setErr((e as Error).message); }
  };
  const saveOffcuts = async () => {
    setErr(null);
    try { await api.put(`/lots/${lot.id}/retalhos`, { offcutIds: pick }); setPick(null); onSaved(); } catch (e) { setErr((e as Error).message); }
  };
  const res: any[] = lot.reservedOffcuts ?? [];
  const days = lot.dueDate ? Math.round((new Date(lot.dueDate).getTime() - Date.now()) / 86400000) : null;
  return (
    <div className="panel lot-info">
      <ErrorBox error={err} />
      {lot.missingOffcuts?.length > 0 && (
        <div className="alert err">
          <b>⚠ Este lote ficou sem retalho que o plano ia usar.</b> Gere o plano de corte de novo.
          {lot.missingOffcuts.map((o: any) => <div key={o.id}>{o.code}: {o.usedBy ? `${o.status === 'DESCARTADO' ? 'descartado' : 'usado'} por ${o.usedBy} em ${fmtDate(o.usedAt)}${o.usedNote ? ` (${o.usedNote})` : ''}` : 'liberado do lote'}</div>)}
        </div>
      )}
      <div className="lot-info-grid">
        <div><span className="muted small">Previsão de entrega</span><b>{lot.dueDate ? new Date(lot.dueDate).toLocaleDateString('pt-BR') : '—'}</b>{days != null && <span className={days < 0 ? 'err-text small' : 'muted small'}>{days < 0 ? `${-days} dia(s) atrasado` : `em ${days} dia(s)`}</span>}</div>
        <div><span className="muted small">Observações</span><span>{lot.notes || '—'}</span></div>
        <div>
          <span className="muted small">Retalhos reservados para este lote</span>
          <span>{res.length ? res.map((o) => `${o.code} (${fmtMm(o.lengthMm)}×${fmtMm(o.widthMm)}${o.location ? `, ${o.location}` : ''})`).join(', ') : 'nenhum'}</span>
        </div>
      </div>
      {canEdit && (
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          <button onClick={open}>✎ Nome, entrega e observações</button>
          <button onClick={() => setPick(res.filter((o) => !o.reservedAuto).map((o) => o.id))}>♻ Escolher retalhos</button>
        </div>
      )}
      {edit && (
        <Modal title="Dados do lote" onClose={() => setEdit(false)} actions={<><button onClick={() => setEdit(false)}>✕ Cancelar</button><button className="primary" onClick={save}>💾 Salvar</button></>}>
          <label className="f">Nome do lote<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="f">Previsão de entrega<input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></label>
          <label className="f">Observações<textarea rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        </Modal>
      )}
      {pick && (
        <Modal title={`Retalhos para o lote ${lot.code}`} onClose={() => setPick(null)} wide actions={<><button onClick={() => setPick(null)}>✕ Cancelar</button><button className="primary" onClick={saveOffcuts}>Salvar ({pick.length})</button></>}>
          <p className="small">O plano de corte põe peças nos retalhos marcados primeiro. O que não couber vai para chapa inteira (ou outros retalhos, se marcar essa opção ao gerar o plano). Gere o plano de novo depois de trocar.</p>
          <OffcutPicker lotId={lot.id} selected={pick} onChange={setPick} materials={materials} />
        </Modal>
      )}
    </div>
  );
}

/** Excluir o lote de vez (permissão "Excluir lote"): digitar o número do lote e o motivo. */
function DeleteLotModal({ lot, onClose }: { lot: any; onClose: () => void }) {
  const nav = useNavigate();
  const [confirm, setConfirm] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const approved = ['AGUARDANDO_LIBERACAO', 'LIBERADO', 'EM_PRODUCAO', 'COM_PENDENCIAS', 'FINALIZADO'].includes(lot.status);
  const ok = confirm.trim() === String(lot.code) && reason.trim().length >= 3;
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.del(`/lots/${lot.id}`, { confirm: confirm.trim(), reason: reason.trim() });
      nav('/lotes', { replace: true });
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title={`Excluir o lote ${lot.code}?`} onClose={onClose}
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="danger-solid" disabled={!ok || busy} onClick={run}>{busy ? 'Excluindo…' : '🗑 Excluir de vez'}</button></>}>
      <ErrorBox error={err} />
      <div className="alert err">
        <b>Não tem como desfazer.</b> Some o lote, as {lot.pieces.length} peça(s), os planos de corte, as bipagens, as avarias e as peças embaladas dele.
        {approved && <> O plano de corte deste lote <b>já foi aprovado</b>.</>}
      </div>
      <p className="small">
        Retalhos: o retalho do estoque que ia ser usado numa chapa ainda não cortada volta para o estoque, e as sobras que este plano criou em chapas
        não cortadas são apagadas. O que já foi cortado continua no estoque. Depois dá para importar o mesmo arquivo de novo.
      </p>
      <label className="f" style={{ marginTop: 10 }}>Motivo
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: importado errado, projeto refeito" autoFocus />
      </label>
      <label className="f" style={{ marginTop: 10 }}>Para confirmar, digite o número do lote: <b>{lot.code}</b>
        <input value={confirm} onChange={(e) => setConfirm(e.target.value)} inputMode="numeric" />
      </label>
    </Modal>
  );
}
