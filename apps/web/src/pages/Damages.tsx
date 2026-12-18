import { FormEvent, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad, useSearchAsYouType } from '../hooks';
import { ErrorBox, Loading } from '../ui';

/**
 * Tela de avarias para quem está cortando: bipa ou digita o código da peça, escolhe o motivo e registra.
 * As avarias abertas de um lote viram um lote de reposição com um clique.
 */
export default function Damages() {
  const { can } = useAuth();
  const nav = useNavigate();
  const manage = can('damages.manage');
  const reasons = useLoad(() => api.get<string[]>('/damages/reasons'), []);
  const open = useLoad(() => api.get<any[]>('/damages?status=ABERTA'), []);
  const [tab, setTab] = useState<'abertas' | 'historico'>('abertas');
  const history = useLoad(() => (tab === 'historico' ? api.get<any[]>('/damages?status=EM_REPOSICAO') : Promise.resolve([])), [tab]);
  const [code, setCode] = useState('');
  const [found, setFound] = useState<any[] | null>(null);
  const [piece, setPiece] = useState<any | null>(null);
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [qty, setQty] = useState('1');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  const lastCode = useRef('');
  const search = async (e?: FormEvent) => {
    e?.preventDefault();
    lastCode.current = code.trim();
    setErr(null);
    setOk(null);
    setPiece(null);
    const list = await api.get<any[]>(`/damages/find-piece?code=${encodeURIComponent(code.trim())}`).catch((x) => { setErr(x.message); return []; });
    setFound(list);
    if (list.length === 1) setPiece(list[0]);
  };
  // Procura sozinho quando a pessoa para de digitar (3 caracteres ou mais); o leitor de código continua com o Enter.
  useSearchAsYouType(code, (v) => { if (v.trim().length >= 3 && v.trim() !== lastCode.current) void search(); }, 600);
  const register = async () => {
    if (!piece) return;
    setErr(null);
    setBusy(true);
    try {
      await api.post('/damages', { pieceId: piece.id, reason: reason === 'Outro' ? other || 'Outro' : reason, quantity: qty, notes });
      setOk(`Avaria da peça ${piece.externalId} registrada.`);
      setPiece(null); setFound(null); setCode(''); setReason(''); setOther(''); setQty('1'); setNotes('');
      open.reload();
      codeRef.current?.focus();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: string) => {
    if (!window.confirm('Excluir esta avaria?')) return;
    try {
      await api.del(`/damages/${id}`);
      open.reload();
    } catch (x) {
      setErr((x as Error).message);
    }
  };
  const createLot = async (ids: string[], lotCode: string) => {
    if (!window.confirm(`Criar o lote de reposição do lote ${lotCode} com ${ids.length} peça(s)?`)) return;
    setErr(null);
    try {
      const r = await api.post<{ id: string; code: string }>('/damages/replacement-lot', { damageIds: ids });
      nav(`/lotes/${r.id}`);
    } catch (x) {
      setErr((x as Error).message);
    }
  };

  // Avarias abertas agrupadas por lote de origem.
  const groups = useMemo(() => {
    const m = new Map<string, { lot: any; items: any[] }>();
    for (const d of open.data ?? []) {
      const g = m.get(d.lot.id) ?? { lot: d.lot, items: [] };
      g.items.push(d);
      m.set(d.lot.id, g);
    }
    return [...m.values()];
  }, [open.data]);
  const openQty = (open.data ?? []).reduce((a, d) => a + (Number(d.quantity) || 0), 0);
  const topReason = useMemo(() => {
    const c = new Map<string, number>();
    for (const d of open.data ?? []) c.set(d.reason, (c.get(d.reason) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1])[0];
  }, [open.data]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Avarias</h1>
          <p className="muted">Peça avariada no corte? Registre aqui e depois crie o lote de reposição.</p>
        </div>
      </div>
      <ErrorBox error={err || open.error || reasons.error} />
      {ok && <div className="alert ok">{ok}</div>}
      {open.data && (
        <div className="ov-kpis stock-kpi-row">
          <div className={`ov-kpi ${open.data.length ? 'err' : 'ok'}`}><span className="ov-kpi-v">{open.data.length}</span><span className="ov-kpi-l">Avarias aguardando reposição</span><span className="ov-kpi-h">{openQty} peça(s) para cortar de novo</span></div>
          <div className={`ov-kpi ${groups.length ? 'warn' : 'ok'}`}><span className="ov-kpi-v">{groups.length}</span><span className="ov-kpi-l">Lotes com avaria</span><span className="ov-kpi-h">cada um vira um lote de reposição</span></div>
          <div className="ov-kpi"><span className="ov-kpi-v ov-kpi-txt">{topReason ? topReason[0] : '—'}</span><span className="ov-kpi-l">Motivo mais comum</span><span className="ov-kpi-h">{topReason ? `${topReason[1]} das abertas` : 'nenhuma aberta'}</span></div>
        </div>
      )}

      {manage && (
        <div className="card dmg-new">
          <h2>Registrar avaria</h2>
          <form onSubmit={search} className="row">
            <label className="f" style={{ flex: '1 1 260px' }}>Código da peça (bipe a etiqueta ou digite)
              <input ref={codeRef} autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="ex.: 222651" className="big-input" />
            </label>
            <button className="primary big" type="submit" disabled={!code.trim()}>Buscar</button>
          </form>
          {found && found.length === 0 && <p className="warn-text">Nenhuma peça com o código "{code}" nos lotes ativos.</p>}
          {found && found.length > 1 && !piece && (
            <div className="dmg-pick">
              <p className="small">Esse código aparece em mais de um lote. Escolha:</p>
              {found.map((p) => (
                <button key={p.id} onClick={() => setPiece(p)}>Lote <b>{p.lot.code}</b> · {p.name} · {fmtMm(p.lengthMm)} × {fmtMm(p.widthMm)}</button>
              ))}
            </div>
          )}
          {piece && (
            <div className="dmg-piece">
              <div className="dmg-info">
                <div className="big-code">{piece.externalId}</div>
                <div><b>{piece.pieceCode ? `${piece.pieceCode} - ` : ''}{piece.name}</b></div>
                <div className="muted">{fmtMm(piece.lengthMm)} × {fmtMm(piece.widthMm)} × {fmtMm(piece.thicknessMm)} mm · {piece.materialRaw}</div>
                <div className="muted">Lote {piece.lot.code}{piece.lot.client ? ` · ${piece.lot.client}` : ''}{piece.moduleCode ? ` · módulo ${piece.moduleCode}` : ''}</div>
              </div>
              <div>
                <div className="f" style={{ marginBottom: 6 }}>Motivo</div>
                <div className="reason-grid">
                  {(reasons.data ?? []).map((r) => (
                    <button key={r} type="button" className={reason === r ? 'on' : ''} onClick={() => setReason(r)}>{r}</button>
                  ))}
                </div>
                {reason === 'Outro' && <input placeholder="Qual o motivo?" value={other} onChange={(e) => setOther(e.target.value)} style={{ width: '100%', marginTop: 8 }} />}
                <div className="row" style={{ marginTop: 10 }}>
                  {piece.quantity > 1 && <label className="f">Quantidade<input value={qty} inputMode="numeric" onChange={(e) => setQty(e.target.value)} style={{ width: 80 }} /></label>}
                  <label className="f" style={{ flex: 1 }}>Observação (opcional)<input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
                </div>
                <div className="row" style={{ marginTop: 12 }}>
                  <button className="primary big" disabled={!reason || busy} onClick={register}>Registrar avaria</button>
                  <button onClick={() => { setPiece(null); setFound(null); }}>Cancelar</button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="panel stock-panel">
      <nav className="cm-tabs stock-tabs" aria-label="Avarias">
        <button type="button" className={tab === 'abertas' ? 'on' : ''} onClick={() => setTab('abertas')}>Aguardando reposição <span className="cm-tab-n">{open.data?.length ?? 0}</span></button>
        <button type="button" className={tab === 'historico' ? 'on' : ''} onClick={() => setTab('historico')}>Já repostas</button>
      </nav>
      {tab === 'abertas' && (
        <>
          <Loading show={open.loading} />
          {!open.loading && groups.length === 0 && <p className="muted">Nenhuma avaria aguardando reposição.</p>}
          {groups.map(({ lot, items }) => (
            <div key={lot.id} className="dmg-group">
              <div className="spread" style={{ marginBottom: 8 }}>
                <div>
                  <h2 style={{ margin: 0 }}>Lote <Link to={`/lotes/${lot.id}`}>{lot.code}</Link> <span className="muted small">{lot.project.name}{lot.client ? ` · ${lot.client}` : ''}</span></h2>
                </div>
                {manage && <button className="primary" onClick={() => createLot(items.map((d) => d.id), lot.code)}>Criar lote de reposição ({items.length} peça{items.length > 1 ? 's' : ''})</button>}
              </div>
              <DamageTable items={items} onRemove={manage ? remove : undefined} />
            </div>
          ))}
        </>
      )}
      {tab === 'historico' && (
        <>
          <Loading show={history.loading} />
          {history.data && <DamageTable items={history.data} showReplacement />}
        </>
      )}
      </div>
    </>
  );
}

function DamageTable({ items, onRemove, showReplacement }: { items: any[]; onRemove?: (id: string) => void; showReplacement?: boolean }) {
  return (
    <div className="table-wrap" style={{ maxHeight: 'none' }}>
      <table>
        <thead><tr><th>Código</th><th>Peça</th><th className="num">C × L</th><th>Material</th><th>Motivo</th><th className="num">Qtd</th><th>Registrada</th>{showReplacement && <th>Lote de reposição</th>}<th></th></tr></thead>
        <tbody>
          {items.map((d) => (
            <tr key={d.id}>
              <td className="mono"><b>{d.piece.externalId}</b></td>
              <td>{d.piece.pieceCode ? `${d.piece.pieceCode} - ` : ''}{d.piece.name}{showReplacement && <div className="muted small">lote {d.lot.code}</div>}</td>
              <td className="num">{fmtMm(d.piece.lengthMm)} × {fmtMm(d.piece.widthMm)}</td>
              <td className="small">{d.piece.materialRaw}</td>
              <td>{d.reason}{d.notes && <div className="muted small">{d.notes}</div>}</td>
              <td className="num">{d.quantity}</td>
              <td className="small">{fmtDate(d.createdAt)}<div className="muted">{d.reportedBy.name}</div></td>
              {showReplacement && <td>{d.replacementLot && <Link to={`/lotes/${d.replacementLot.id}`}>{d.replacementLot.code}</Link>}</td>}
              <td>{onRemove && <button className="link err-text" onClick={() => onRemove(d.id)}>Excluir</button>}</td>
            </tr>
          ))}
          {items.length === 0 && <tr><td colSpan={9} className="muted">Nenhuma avaria.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
