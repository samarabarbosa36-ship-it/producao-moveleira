import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad, useSearchAsYouType } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';

export const OFFCUT_STATUS: Record<string, [string, string]> = {
  DISPONIVEL: ['Disponível', 'ok'],
  RESERVADO: ['Reservado', 'warn'],
  USADO: ['Usado', ''],
  DESCARTADO: ['Descartado', 'err'],
};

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
      actions={<><button onClick={onClose}>Cancelar</button><button className="primary" disabled={busy} onClick={save}>Cadastrar</button></>}>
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

function EditOffcut({ offcut, onClose, onSaved }: { offcut: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    status: offcut.status, location: offcut.location ?? '', notes: offcut.notes ?? '', usedNote: offcut.usedNote ?? '',
    lengthMm: String(Number(offcut.lengthMm)), widthMm: String(Number(offcut.widthMm)),
  });
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setErr(null);
    try {
      await api.patch(`/offcuts/${offcut.id}`, f);
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <Modal title={`Retalho ${offcut.code}`} onClose={onClose}
      actions={<><button onClick={onClose}>Cancelar</button><button className="primary" onClick={save}>Salvar</button></>}>
      <ErrorBox error={err} />
      <p className="small">{offcut.material.code} · {offcut.material.name}{offcut.sourceLotCode && <> · veio do lote {offcut.sourceLotCode}, chapa {offcut.sourceSheet}</>}</p>
      <div className="row">
        <label className="f" style={{ flex: 1 }}>Situação
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            {Object.entries(OFFCUT_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="f" style={{ flex: 1 }}>Local<input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></label>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <label className="f" style={{ flex: 1 }}>Comprimento (mm)<input value={f.lengthMm} inputMode="decimal" onChange={(e) => setF({ ...f, lengthMm: e.target.value })} /></label>
        <label className="f" style={{ flex: 1 }}>Largura (mm)<input value={f.widthMm} inputMode="decimal" onChange={(e) => setF({ ...f, widthMm: e.target.value })} /></label>
      </div>
      {(f.status === 'USADO' || f.status === 'RESERVADO') && (
        <label className="f" style={{ marginTop: 8 }}>Usado / reservado para<input value={f.usedNote} placeholder="ex.: lote 80, peça 223010" onChange={(e) => setF({ ...f, usedNote: e.target.value })} /></label>
      )}
      <label className="f" style={{ marginTop: 8 }}>Observações<textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
      <p className="muted small">Toda alteração fica registrada na auditoria.</p>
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
  const [editing, setEditing] = useState<any | null>(null);
  const materials = useLoad(() => api.get<any[]>('/materials'), []);
  const qs = new URLSearchParams(Object.entries(applied).filter(([, v]) => v) as [string, string][]).toString();
  const list = useLoad(() => api.get<any[]>(`/offcuts?${qs}`), [qs]);
  const rows = list.data ?? [];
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
      q(OFFCUT_STATUS[o.status][0]), q(o.location), q(origin(o)), q(new Date(o.createdAt).toLocaleDateString('pt-BR')), ''].join(';'));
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
  const STATUS_TABS: [string, string][] = [['DISPONIVEL,RESERVADO', 'Em estoque'], ['DISPONIVEL', 'Disponíveis'], ['RESERVADO', 'Reservados'], ['USADO', 'Usados'], ['DESCARTADO', 'Descartados'], ['', 'Todos']];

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
                <td>{OFFCUT_STATUS[o.status][0]}</td><td>{o.location}</td><td>{origin(o)}</td><td className="off-check">☐</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="no-print">
      <div className="page-head">
        <div>
          <h1>Retalhos</h1>
          <p className="muted">Sobras de chapa guardadas. Entram sozinhas quando um plano de corte é aprovado; o plano usa os disponíveis quando você marca "Usar retalhos do estoque".</p>
        </div>
        <div className="row">
          <button disabled={!rows.length} onClick={exportCsv}>Exportar planilha</button>
          <button disabled={!rows.length} onClick={() => window.print()}>Imprimir lista</button>
          <button disabled={!sel.size} onClick={printSel}>🏷 Etiquetas ({sel.size})</button>
          {manage && <button className="primary" onClick={() => setCreating(true)}>Cadastrar retalho</button>}
        </div>
      </div>
      {list.data && (
        <div className="ov-kpis stock-kpi-row">
          <div className="ov-kpi"><span className="ov-kpi-v">{rows.length}</span><span className="ov-kpi-l">Retalhos na lista</span><span className="ov-kpi-h">{STATUS_TABS.find(([k]) => k === applied.status)?.[1] ?? ''}</span></div>
          <div className="ov-kpi"><span className="ov-kpi-v">{totalArea.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m²</span><span className="ov-kpi-l">Área somada</span><span className="ov-kpi-h">{mats} material(is)</span></div>
          <div className={`ov-kpi ${noLoc ? 'warn' : 'ok'}`}><span className="ov-kpi-v">{noLoc}</span><span className="ov-kpi-l">Sem local</span><span className="ov-kpi-h">falta dizer onde está guardado</span></div>
        </div>
      )}
      <div className="panel stock-panel">
      <nav className="cm-tabs stock-tabs" aria-label="Situação">
        {STATUS_TABS.map(([k, l]) => <button key={k || 'todos'} type="button" className={applied.status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>)}
      </nav>
      <form className="row" style={{ marginBottom: 12, alignItems: 'flex-end' }} onSubmit={(e) => { e.preventDefault(); setApplied(filters); setSel(new Set()); }}>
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
        <label className="f">Código, local ou lote<input value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} /></label>
        <button className="primary" type="submit">Filtrar</button>
      </form>
      <ErrorBox error={list.error || materials.error} />
      <Loading show={list.loading} />
      {list.data && (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th><input type="checkbox" aria-label="Selecionar todos" checked={rows.length > 0 && sel.size === rows.length} onChange={(e) => setSel(e.target.checked ? new Set(rows.map((o) => o.id)) : new Set())} /></th>
                  <th>Código</th><th>Material</th><th className="num">Comprimento</th><th className="num">Largura</th><th>Situação</th><th>Local</th><th>Origem</th><th>Entrada</th><th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.id}>
                    <td><input type="checkbox" checked={sel.has(o.id)} onChange={() => toggle(o.id)} aria-label={`Selecionar ${o.code}`} /></td>
                    <td><b>{o.code}</b></td>
                    <td>{o.material.name}<div className="muted small">{o.material.code}</div></td>
                    <td className="num">{fmtMm(o.lengthMm)}</td>
                    <td className="num">{fmtMm(o.widthMm)}</td>
                    <td><span className={`badge ${OFFCUT_STATUS[o.status][1]}`}>{OFFCUT_STATUS[o.status][0]}</span>{o.usedNote && <div className="muted small">{o.usedNote}</div>}</td>
                    <td>{o.location}</td>
                    <td className="small">
                      {o.sourcePlan ? <Link to={`/lotes/${o.sourcePlan.lotId}/plano`}>Lote {o.sourceLotCode} · chapa {o.sourceSheet}</Link> : <span className="muted">manual</span>}
                    </td>
                    <td className="small">{new Date(o.createdAt).toLocaleDateString('pt-BR')}<div className="muted">{o.createdBy.name}</div></td>
                    <td>{manage && <button className="link" onClick={() => setEditing(o)}>Editar</button>}</td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={10} className="muted">Nenhum retalho. As sobras acima do mínimo entram aqui quando um plano de corte é aprovado.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      </div>
      {creating && <NewOffcut materials={materials.data ?? []} onClose={() => setCreating(false)} onSaved={(c) => { setCreating(false); list.reload(); setSel(new Set(c.map((o: any) => o.id))); }} />}
      {editing && <EditOffcut offcut={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload(); }} />}
      </div>
    </>
  );
}
