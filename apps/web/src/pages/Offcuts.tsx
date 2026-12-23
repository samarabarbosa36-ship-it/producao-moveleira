import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtMm } from '../api';
import { useAuth } from '../auth';
import { BigIcon, EasyHead } from '../easy';
import { useLoad, useSearchAsYouType } from '../hooks';
import OffcutDetail, { Situation, UseForm } from '../offcuts/OffcutDetail';
import { OFFCUT_STATUS, situationText } from '../offcuts/status';
import '../offcuts/offcuts.css';
import { ErrorBox, Loading, Modal } from '../ui';


function NewOffcut({ materials, onClose, onSaved }: { materials: any[]; onClose: () => void; onSaved: (created: any[]) => void }) {
  const [f, setF] = useState({ materialId: '', lengthMm: '', widthMm: '', quantity: '1', location: '', notes: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setErr(null);
    setBusy(true);
    try {
      onSaved(await api.post('/offcuts', f));
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  const inp = (k: keyof typeof f, label: string, props: Record<string, unknown> = {}) => (
    <label className="f" style={{ flex: '1 1 120px' }}>{label}<input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} /></label>
  );
  return (
    <Modal title="Cadastrar retalho" onClose={onClose}
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy} onClick={save}>✓ Cadastrar</button></>}>
      <ErrorBox error={err} />
      <label className="f">Material
        <select value={f.materialId} onChange={(e) => setF({ ...f, materialId: e.target.value })}>
          <option value="">Escolha…</option>
          {materials.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}
        </select>
      </label>
      <div className="row" style={{ marginTop: 8 }}>
        {inp('lengthMm', 'Comprimento (mm)', { inputMode: 'decimal' })}
        {inp('widthMm', 'Largura (mm)', { inputMode: 'decimal' })}
        {inp('quantity', 'Quantidade', { inputMode: 'numeric' })}
      </div>
      <div className="row" style={{ marginTop: 8 }}>{inp('location', 'Local (colmeia / prateleira)')}</div>
      <label className="f" style={{ marginTop: 8 }}>Observações<textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
      <p className="muted small">Cada retalho recebe um código próprio (R-000001...). Retalhos de planos aprovados entram sozinhos.</p>
    </Modal>
  );
}

export default function Offcuts() {
  const { can } = useAuth();
  const [filters, setFilters] = useState({ materialId: '', status: 'DISPONIVEL,RESERVADO', minLength: '', minWidth: '', search: '' });
  const [applied, setApplied] = useState(filters);
  // Filtra sozinho ao escolher o material ou digitar medidas/código (o botão Filtrar continua valendo).
  useSearchAsYouType(filters, (f) => { setApplied(f); setSel(new Set()); });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [using, setUsing] = useState<any | null>(null);
  const materials = useLoad(() => api.get<any[]>('/materials'), []);
  const qs = new URLSearchParams(Object.entries(applied).filter(([, v]) => v) as [string, string][]).toString();
  const list = useLoad(() => api.get<any[]>(`/offcuts?${qs}`), [qs]);
  const rows = list.data ?? [];
  const sum = useLoad(() => api.get<Record<string, number>>('/offcuts/resumo'), []);
  const refresh = () => { list.reload(); sum.reload(); };
  // Reservas e baixas feitas pelo plano e pelo corte em outros computadores aparecem sozinhas.
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') { list.reload(); sum.reload(); } }, 60_000);
    return () => window.clearInterval(t);
  }, [list.reload, sum.reload]);
  /** Leitor de código de barras na busca: o código do retalho abre a ficha dele direto. */
  const openByCode = async () => {
    const code = filters.search.trim().toUpperCase();
    if (!/^R-\d+$/.test(code)) return;
    const hit = (await api.get<any[]>(`/offcuts?search=${encodeURIComponent(code)}`).catch(() => [])).find((o) => o.code === code);
    if (hit) setOpen(hit.id);
  };
  const manage = can('offcuts.manage');

  const toggle = (id: string) => {
    const s = new Set(sel);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setSel(s);
  };
  // Lista para a produção conferir (Michael 15/12): planilha para o Excel e lista impressa com coluna "Conferido".
  const origin = (o: any) => (o.sourcePlan ? `Lote ${o.sourceLotCode} chapa ${o.sourceSheet}` : 'manual');
  const exportCsv = () => {
    const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const n = (v: unknown) => String(Number(v)).replace('.', ',');
    const head = ['Código', 'Material', 'Código do material', 'Comprimento (mm)', 'Largura (mm)', 'Área (m²)', 'Situação', 'Local', 'Origem', 'Entrada', 'Conferido'];
    const body = rows.map((o) => [q(o.code), q(o.material.name), q(o.material.code), n(o.lengthMm), n(o.widthMm), n(Math.round((Number(o.lengthMm) * Number(o.widthMm)) / 1e4) / 100),
      q(situationText(o)), q(o.location), q(origin(o)), q(new Date(o.createdAt).toLocaleDateString('pt-BR')), ''].join(';'));
    const blob = new Blob(['\ufeff' + [head.map(q).join(';'), ...body].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Retalhos ${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const printSel = () => window.open(`/etiquetas/imprimir?tipo=RETALHO&ids=${[...sel].join(',')}`, '_blank');
  const totalArea = rows.reduce((s, o) => s + (Number(o.lengthMm) * Number(o.widthMm)) / 1e6, 0);
  const noLoc = rows.filter((o) => !o.location && (o.status === 'DISPONIVEL' || o.status === 'RESERVADO')).length;
  const mats = new Set(rows.map((o) => o.material.id ?? o.material.code)).size;
  const setStatus = (v: string) => { const f = { ...filters, status: v }; setFilters(f); setApplied(f); setSel(new Set()); };
  const STATUS_TABS: [string, string][] = [['DISPONIVEL,RESERVADO', 'Em estoque'], ['DISPONIVEL', 'Livres'], ['RESERVADO', 'Reservados'], ['USADO', 'Usados'], ['DESCARTADO', 'Descartados'], ['', 'Todos']];

  return (
    <>
      <div className="print-only off-print">
        <h2>Retalhos · {STATUS_TABS.find(([k]) => k === applied.status)?.[1] ?? ''}</h2>
        <p className="small">{rows.length} retalho(s) · {totalArea.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m² · impresso em {new Date().toLocaleString('pt-BR')}</p>
        <table>
          <thead><tr><th>Código</th><th>Material</th><th className="num">Compr.</th><th className="num">Larg.</th><th>Situação</th><th>Local</th><th>Origem</th><th>Conferido</th></tr></thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id}><td><b>{o.code}</b></td><td>{o.material.name}</td><td className="num">{fmtMm(o.lengthMm)}</td><td className="num">{fmtMm(o.widthMm)}</td>
                <td>{situationText(o)}</td><td>{o.location}</td><td>{origin(o)}</td><td className="off-check">☐</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="no-print">
      <EasyHead icon="retalho" tone="oliva" title="Retalhos">
        {manage && <button className="ez-btn t-oliva" onClick={() => setCreating(true)}><BigIcon name="retalho" />Cadastrar retalho</button>}
      </EasyHead>
      <div className="ez-pick" style={{ marginBottom: 16 }}>
        <button disabled={!sel.size} title="Marque os retalhos na lista" onClick={printSel}>🏷️ Etiquetas ({sel.size})</button>
        <button disabled={!rows.length} onClick={() => window.print()}>🖨️ Imprimir lista</button>
        <button disabled={!rows.length} onClick={exportCsv}>📊 Planilha</button>
      </div>
      {sum.data && (
        <div className="ov-kpis stock-kpi-row">
          {([['DISPONIVEL', 'Livres', 'ok', 'pode usar'], ['RESERVADO', 'Reservados', 'warn', 'guardados, não usar'], ['USADO', 'Usados', '', 'veja quem usou'], ['DESCARTADO', 'Descartados', '', '']] as const).map(([k, l, cls, h]) => (
            <button key={k} type="button" className={`ov-kpi ${sum.data![k] ? cls : ''}${applied.status === k ? ' on' : ''}`} aria-pressed={applied.status === k} onClick={() => setStatus(k)}>
              <span className="ov-kpi-v">{sum.data![k]}</span><span className="ov-kpi-l">{l}</span><span className="ov-kpi-h">{h}</span>
            </button>
          ))}
        </div>
      )}
      <div className="panel stock-panel">
      <nav className="cm-tabs stock-tabs" aria-label="Situação">
        {STATUS_TABS.map(([k, l]) => <button key={k || 'todos'} type="button" className={applied.status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>)}
      </nav>
      <form className="row" style={{ marginBottom: 12, alignItems: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); setApplied(filters); setSel(new Set()); openByCode(); }}>
        <label className="f">Material
          <select value={filters.materialId} onChange={(e) => setFilters({ ...filters, materialId: e.target.value })}>
            <option value="">Todos</option>
            {(materials.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}
          </select>
        </label>
        <label className="f">Cabe uma peça de (mm)
          <span className="row" style={{ gap: 4, alignItems: 'center' }}>
            <input value={filters.minLength} onChange={(e) => setFilters({ ...filters, minLength: e.target.value })} placeholder="compr." inputMode="decimal" style={{ width: 80 }} />
            ×
            <input value={filters.minWidth} onChange={(e) => setFilters({ ...filters, minWidth: e.target.value })} placeholder="larg." inputMode="decimal" style={{ width: 80 }} />
          </span>
        </label>
        <label className="f">Código, local, lote ou pessoa<input placeholder="ou bipe a etiqueta" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} /></label>
        <button className="primary" type="submit">Filtrar</button>
      </form>
      <ErrorBox error={list.error || materials.error} />
      <Loading show={list.loading && !list.data} />
      {list.data && <p className="muted small" style={{ margin: '0 0 8px' }}>{rows.length} retalho(s) · {totalArea.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m² · {mats} material(is){noLoc > 0 && <> · <b>{noLoc} sem local anotado</b></>}</p>}
      {list.data && (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th><input type="checkbox" aria-label="Selecionar todos" checked={rows.length > 0 && sel.size === rows.length} onChange={(e) => setSel(e.target.checked ? new Set(rows.map((o) => o.id)) : new Set())} /></th>
                  <th>Código</th><th>Material</th><th>Medida (mm)</th><th>Situação</th><th>Local</th><th>Entrada</th><th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.id}>
                    <td><input type="checkbox" checked={sel.has(o.id)} onChange={() => toggle(o.id)} aria-label={`Selecionar ${o.code}`} /></td>
                    <td><button type="button" className="link off-code" onClick={() => setOpen(o.id)}>{o.code}</button></td>
                    <td>{o.material.name}<div className="muted small">{o.material.code}</div></td>
                    <td className="off-size">{fmtMm(o.lengthMm)} × {fmtMm(o.widthMm)}</td>
                    <td><Situation o={o} /></td>
                    <td>{o.location}</td>
                    <td className="small">
                      {o.sourcePlan ? <Link to={`/lotes/${o.sourcePlan.lotId}/plano`}>Lote {o.sourceLotCode} · chapa {o.sourceSheet}</Link> : <span className="muted">cadastrado à mão</span>}
                      <div className="muted">{new Date(o.createdAt).toLocaleDateString('pt-BR')} · {o.createdBy.name}</div>
                      {o.origin === 'NAO_CORTADO' && <div className="off-wait">✂ chapa ainda não cortada</div>}
                      {o.origin === 'NAO_EXISTE' && <div className="off-wait err">o plano foi refeito: confira se existe</div>}
                    </td>
                    <td><div className="off-acts">
                      {manage && o.status !== 'USADO' && o.status !== 'DESCARTADO' && !o.reservedLot && <button className="primary" onClick={() => setUsing(o)}>✋ Usar</button>}
                      <button onClick={() => setOpen(o.id)}>Ver</button>
                    </div></td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={8} className="muted">Nenhum retalho. As sobras acima do mínimo entram aqui quando um plano de corte é aprovado.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      </div>
      {creating && <NewOffcut materials={materials.data ?? []} onClose={() => setCreating(false)} onSaved={(c) => { setCreating(false); refresh(); setSel(new Set(c.map((o: any) => o.id))); }} />}
      {open && <OffcutDetail id={open} manage={manage} canRelease={can('offcuts.release')} onClose={() => setOpen(null)} onChanged={refresh} />}
      {using && <UseForm offcut={using} onClose={() => setUsing(null)} onDone={() => { setUsing(null); refresh(); }} />}
      </div>
    </>
  );
}
