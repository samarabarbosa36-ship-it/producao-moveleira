import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { useAuth } from '../auth';
import { BigFeedback, BigIcon } from '../easy';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { beep } from '../production/Scan';

export type PackItem = {
  id: string; kind: 'PECA' | 'MODULO' | 'ITEM' | 'AVULSO'; reference: string | null; description: string; quantity: string; unit: string; createdAt: string;
  user: { name: string };
  piece: { externalId: string; name: string; lengthMm: string; widthMm: string; thicknessMm: string; moduleCode: string | null } | null;
};
export type Volume = {
  id: string; number: number; code: string; status: 'ABERTO' | 'FECHADO' | 'EXPEDIDO'; description: string | null;
  createdAt: string; closedAt: string | null; shippedAt: string | null;
  createdBy: { name: string }; closedBy: { name: string } | null; shippedBy: { name: string } | null;
  items: PackItem[];
  weightKg: number;
};
type Expected = {
  key: string; kind: 'MODULO' | 'PECA' | 'ITEM'; reference: string; description: string; unit: string; quantity: number; packed: number;
  operation: string; pieceIds?: string[]; size?: string | null;
};
export type View = { project: { id: string; code: string; name: string; client: string | null }; volumes: Volume[]; weightKg: number; expected: Expected[]; fromDinabox: boolean };
type Fb = { kind: 'ok' | 'warn' | 'err'; title: string; detail?: string };

export const VOL_STATUS: Record<Volume['status'], [string, string]> = {
  ABERTO: ['embalando', 'warn'], FECHADO: ['fechado, p/ carregar', 'info'], EXPEDIDO: ['carregado', 'ok'],
};
export const fmtKg = (n: number) => `${(Math.round(n * 10) / 10).toLocaleString('pt-BR')} kg`;
const qty = (n: number | string) => String(Math.round(Number(n) * 1000) / 1000).replace('.', ',');
export const itemText = (i: PackItem) =>
  i.kind === 'PECA' && i.piece ? `${i.piece.externalId} · ${i.piece.name} ${fmtMm(i.piece.lengthMm)}×${fmtMm(i.piece.widthMm)}${i.piece.moduleCode ? ` · ${i.piece.moduleCode}` : ''}`
    : `${i.reference && i.kind === 'MODULO' ? `${i.reference} ` : ''}${i.description}`;
export const KIND_LABEL = { PECA: 'Peça', MODULO: 'Módulo', ITEM: 'Ferragem/comprado', AVULSO: 'Outro' } as const;
const printLabels = (q: string) => window.open(`/etiquetas/imprimir?tipo=VOLUME&${q}`, '_blank');

export default function PackingProject() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { can } = useAuth();
  const edit = can('production.pack');
  const { data, error, loading, reload } = useLoad<View>(() => api.get(`/packing/projects/${id}`), [id]);
  const [tab, setTab] = useState<'embalar' | 'carregar'>(params.get('fazer') === 'carregar' ? 'carregar' : 'embalar');
  const [sel, setSel] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fb, setFb] = useState<Fb | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [newDesc, setNewDesc] = useState('');
  const [free, setFree] = useState({ description: '', quantity: '1', unit: 'un' });
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [showPacked, setShowPacked] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const volumes = data?.volumes ?? [];
  // Volume escolhido; se nenhum, o último aberto.
  const vol = volumes.find((v) => v.id === sel) ?? [...volumes].reverse().find((v) => v.status === 'ABERTO') ?? null;
  useEffect(() => { input.current?.focus(); }, [vol?.id, tab]);

  const run = async (fn: () => Promise<unknown>) => {
    setErr(null);
    setBusy(true);
    try { await fn(); reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const scan = async () => {
    const c = code.trim();
    if (!c || busy) return;
    setCode('');
    setBusy(true);
    setErr(null);
    try {
      if (tab === 'carregar') {
        const r = await api.post<any>('/packing/ship', { code: c, projectId: id });
        beep(r.result === 'ok' ? 'ok' : 'warn');
        setFb(r.result === 'ok'
          ? { kind: 'ok', title: `Volume ${r.volume.number} carregado`, detail: r.volume.code }
          : { kind: 'warn', title: `Volume ${r.volume.number} já estava carregado`, detail: `${r.volume.code}${r.volume.shippedBy ? ` · por ${r.volume.shippedBy.name}` : ''}` });
      } else {
        if (!vol || vol.status !== 'ABERTO') throw new Error('Abra um volume antes de bipar.');
        const r = await api.post<any>(`/packing/volumes/${vol.id}/scan`, { code: c });
        if (r.module) {
          const m = r.module;
          beep(r.result === 'ok' ? 'ok' : 'warn');
          setFb(r.result === 'ok'
            ? { kind: 'ok', title: `Módulo ${m.reference} ${m.description} → volume ${vol.number}`, detail: m.size ? `${m.size} mm` : undefined }
            : { kind: 'warn', title: `Módulo ${m.reference} já está no volume ${r.volume?.number ?? '?'}` });
          reload();
          return;
        }
        const p = r.piece;
        const dims = `${fmtMm(p.lengthMm)} × ${fmtMm(p.widthMm)} × ${fmtMm(p.thicknessMm)} mm${p.moduleCode ? ` · ${p.moduleCode}` : ''}`;
        beep(r.result === 'ok' ? 'ok' : 'warn');
        setFb(r.result === 'ok'
          ? { kind: 'ok', title: `${p.externalId} · ${p.name} → volume ${vol.number}`, detail: dims }
          : { kind: 'warn', title: `${p.externalId} · ${p.name} já está no volume ${r.volume?.number ?? '?'}`, detail: dims });
      }
      reload();
    } catch (e) {
      beep('err');
      setFb({ kind: 'err', title: (e as Error).message });
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };

  if (!data) return <div><ErrorBox error={error} /><Loading show={loading} /></div>;
  const left = data.expected.filter((e) => e.packed < e.quantity - 1e-9);
  const shown = showPacked ? data.expected : left;
  const groups: [string, Expected['kind']][] = [['Módulos (Pré Montagem): bipe a etiqueta do módulo', 'MODULO'], ['Peças soltas (bipar a etiqueta)', 'PECA'], ['Ferragens e comprados', 'ITEM']];
  const shipped = volumes.filter((v) => v.status === 'EXPEDIDO').length;
  const closed = volumes.filter((v) => v.status !== 'ABERTO').length;

  return (
    <div>
      <div className="spread">
        <div>
          <Link className="ez-back" to={tab === 'carregar' ? '/embalagem?fazer=carregar' : '/embalagem'}><BigIcon name="voltar" />← Voltar</Link>
          <h1 style={{ margin: '2px 0' }}>{data.project.code} {data.project.name}</h1>
          <div className="muted">{data.project.client}</div>
        </div>
        <div className="row">
          <Link className="btn" to={`/embalagem/${id}/romaneio`}>Romaneio</Link>
          {data.expected.some((e) => e.kind === 'MODULO') && <button onClick={() => window.open(`/etiquetas/imprimir?tipo=MODULO&projeto=${id}`, '_blank')}>Etiquetas dos módulos</button>}
          <button disabled={!closed} onClick={() => printLabels(`projeto=${id}`)}>Etiquetas dos volumes fechados</button>
        </div>
      </div>
      <div className="kpis">
        <div className="kpi"><div className="muted small">Volumes</div><b>{volumes.length}</b></div>
        <div className="kpi"><div className="muted small">Embalando</div><b>{volumes.length - closed}</b></div>
        <div className="kpi"><div className="muted small">Fechados</div><b>{closed}</b></div>
        <div className="kpi"><div className="muted small">Carregados</div><b>{shipped} de {volumes.length}</b></div>
        <div className="kpi"><div className="muted small">Peso total</div><b>{fmtKg(data.weightKg)}</b></div>
        <div className="kpi"><div className="muted small">Falta embalar</div><b>{data.fromDinabox ? `${left.length} item(ns)` : '—'}</b></div>
      </div>
      <nav className="ez-stages two" aria-label="O que fazer">
        <button type="button" className={`ez-stage t-marrom${tab === 'embalar' ? ' on' : ''}`} aria-pressed={tab === 'embalar'} onClick={() => { setTab('embalar'); setFb(null); }}><BigIcon name="embalar" />Embalar</button>
        <button type="button" className={`ez-stage t-chumbo${tab === 'carregar' ? ' on' : ''}`} aria-pressed={tab === 'carregar'} onClick={() => { setTab('carregar'); setFb(null); }}><BigIcon name="carregar" />Carregar</button>
      </nav>
      <ErrorBox error={err} />

      {tab === 'carregar' ? (
        <div className="pack-grid">
          <div className="panel">
            <label className="f">Bipe a etiqueta do volume
              <input ref={input} className="scan-input" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && scan()} disabled={!edit} autoComplete="off" placeholder="V000123" />
            </label>
            {fb && <BigFeedback fb={fb} />}
            <div className="stage-bar" style={{ marginTop: 14 }}>
              <div className="spread"><b>Carregados</b><span>{shipped} de {volumes.length}</span></div>
              <div className="bar"><div style={{ width: `${volumes.length ? (shipped / volumes.length) * 100 : 0}%` }} className={shipped === volumes.length && shipped ? 'done' : ''} /></div>
            </div>
            <p className="muted small">Volume de outro projeto é recusado (bip grave), para não ir no caminhão errado. Volume ainda aberto também.</p>
          </div>
          <div className="panel">
            <h3 style={{ marginTop: 0 }}>Volumes</h3>
            <table>
              <thead><tr><th>Vol.</th><th>Conteúdo</th><th>Situação</th></tr></thead>
              <tbody>
                {volumes.map((v) => (
                  <tr key={v.id} className={v.status === 'EXPEDIDO' ? '' : 'row-missing'}>
                    <td><b>{v.number}</b><div className="muted small">{v.code}</div></td>
                    <td className="small">{v.description && <b>{v.description} · </b>}{v.items.length} item(ns) · {fmtKg(v.weightKg)}</td>
                    <td><span className={`badge ${VOL_STATUS[v.status][1]}`}>{VOL_STATUS[v.status][0]}</span>{v.shippedAt && <div className="muted small">{fmtDate(v.shippedAt)} · {v.shippedBy?.name}</div>}</td>
                  </tr>
                ))}
                {!volumes.length && <tr><td colSpan={3} className="muted">Nenhum volume ainda.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="pack-grid">
          <div className="panel">
            <div className="vol-chips">
              {volumes.map((v) => (
                <button key={v.id} className={`vol-chip ${v.status.toLowerCase()}${vol?.id === v.id ? ' on' : ''}`} onClick={() => { setSel(v.id); setFb(null); }} title={VOL_STATUS[v.status][0]}>
                  <b>{v.number}</b><span>{v.items.length}</span>
                </button>
              ))}
              {edit && (
                <span className="row" style={{ gap: 4 }}>
                  <input value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="descrição (opcional)" style={{ width: 170 }} />
                  <button className="ez-btn t-marrom" disabled={busy} onClick={() => run(async () => { const v = await api.post<Volume>(`/packing/projects/${id}/volumes`, { description: newDesc || null }); setSel(v.id); setNewDesc(''); setFb(null); })}>+ Novo volume</button>
                </span>
              )}
            </div>
            {!vol ? (
              <p className="muted" style={{ marginTop: 16 }}>{volumes.length ? 'Escolha um volume acima ou abra um novo.' : 'Abra o primeiro volume para começar a embalar.'}</p>
            ) : (
              <>
                <div className="spread" style={{ marginTop: 12 }}>
                  <h2 style={{ margin: 0 }}>Volume {vol.number} <span className={`badge ${VOL_STATUS[vol.status][1]}`}>{VOL_STATUS[vol.status][0]}</span></h2>
                  <span className="muted small">{fmtKg(vol.weightKg)} · {vol.code}</span>
                </div>
                {vol.description && <div><b>{vol.description}</b></div>}
                {vol.status === 'ABERTO' && edit && (
                  <>
                    <label className="f" style={{ marginTop: 10 }}>Bipe a etiqueta da peça ou do módulo
                      <input ref={input} className="scan-input" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && scan()} autoComplete="off" placeholder="peça ou módulo" />
                    </label>
                    {fb && <BigFeedback fb={fb} />}
                  </>
                )}
                <table style={{ marginTop: 10 }}>
                  <thead><tr><th>No volume</th><th>Qtd.</th><th /></tr></thead>
                  <tbody>
                    {vol.items.map((i) => (
                      <tr key={i.id}>
                        <td><span className="muted small">{KIND_LABEL[i.kind]} · </span>{itemText(i)}</td>
                        <td>{qty(i.quantity)} {i.unit}</td>
                        <td>{vol.status === 'ABERTO' && edit && <button className="link" onClick={() => run(() => api.del(`/packing/items/${i.id}`))}>tirar</button>}</td>
                      </tr>
                    ))}
                    {!vol.items.length && <tr><td colSpan={3} className="muted">Vazio.</td></tr>}
                  </tbody>
                </table>
                {vol.status === 'ABERTO' && edit && (
                  <div className="row" style={{ marginTop: 8 }}>
                    <input value={free.description} onChange={(e) => setFree({ ...free, description: e.target.value })} placeholder="Outro item (ex.: 18 puxadores, gaveteiro M8)" style={{ flex: 1, minWidth: 180 }} />
                    <input value={free.quantity} onChange={(e) => setFree({ ...free, quantity: e.target.value })} style={{ width: 60 }} inputMode="decimal" />
                    <input value={free.unit} onChange={(e) => setFree({ ...free, unit: e.target.value })} style={{ width: 50 }} />
                    <button disabled={!free.description.trim() || busy} onClick={() => run(async () => { await api.post(`/packing/volumes/${vol.id}/items`, { description: free.description, quantity: free.quantity, unit: free.unit }); setFree({ description: '', quantity: '1', unit: 'un' }); })}>Pôr no volume</button>
                  </div>
                )}
                <div className="row" style={{ marginTop: 14 }}>
                  {vol.status === 'ABERTO' && edit && (
                    <>
                      <button className="ez-btn t-verde" disabled={!vol.items.length || busy} onClick={() => run(async () => { await api.post(`/packing/volumes/${vol.id}/close`); printLabels(`ids=${vol.id}`); })}><BigIcon name="feito" />Fechar volume e imprimir etiqueta</button>
                      {!vol.items.length && <button className="link" onClick={() => run(async () => { await api.del(`/packing/volumes/${vol.id}`); setSel(null); })}>excluir volume vazio</button>}
                    </>
                  )}
                  {vol.status !== 'ABERTO' && (
                    <>
                      <button onClick={() => printLabels(`ids=${vol.id}`)}>Imprimir etiqueta</button>
                      {edit && <button disabled={busy} onClick={() => run(() => api.post(`/packing/volumes/${vol.id}/reopen`))}>Reabrir</button>}
                      <span className="muted small">Fechado {fmtDate(vol.closedAt)} por {vol.closedBy?.name}</span>
                    </>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="panel">
            <div className="spread">
              <h3 style={{ margin: 0 }}>Falta embalar</h3>
              {data.fromDinabox && <label className="row small"><input type="checkbox" checked={showPacked} onChange={(e) => setShowPacked(e.target.checked)} /> mostrar já embalados</label>}
            </div>
            {!data.fromDinabox && <p className="muted">Projeto sem lista do Dinabox (lote do CSV do Speedy): bipe as peças e ponha os outros itens à mão.</p>}
            {data.fromDinabox && !left.length && <p className="badge ok" style={{ marginTop: 10 }}>Tudo embalado.</p>}
            {data.fromDinabox && groups.map(([title, kind]) => {
              const rows = shown.filter((e) => e.kind === kind);
              if (!rows.length) return null;
              return (
                <div key={kind} style={{ marginTop: 12 }}>
                  <h4 style={{ margin: '0 0 4px' }}>{title}</h4>
                  <table>
                    <tbody>
                      {rows.map((e) => {
                        const rest = Math.round((e.quantity - e.packed) * 1000) / 1000;
                        const done = rest <= 0;
                        const canAdd = edit && !done && kind !== 'PECA' && vol?.status === 'ABERTO';
                        return (
                          <tr key={e.key} style={done ? { opacity: 0.55 } : undefined}>
                            <td><b>{e.reference}</b> {e.description}{e.size && <div className="muted small">{e.size} mm</div>}{kind === 'PECA' && !e.pieceIds?.length && <div className="muted small">ainda sem lote</div>}</td>
                            <td className="small" style={{ whiteSpace: 'nowrap' }}>{qty(e.packed)} de {qty(e.quantity)} {e.unit}</td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {canAdd && kind === 'ITEM' && <input value={qtys[e.key] ?? qty(rest)} onChange={(ev) => setQtys({ ...qtys, [e.key]: ev.target.value })} style={{ width: 64 }} inputMode="decimal" />}
                              {canAdd && <button disabled={busy} onClick={() => run(() => api.post(`/packing/volumes/${vol!.id}/items`, { key: e.key, quantity: kind === 'ITEM' ? (qtys[e.key] ?? String(rest)) : undefined }))}>+ vol. {vol!.number}</button>}
                              {done && <span className="badge ok">ok</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
