import { useMemo, useState } from 'react';
import ProjectPicker from '../ProjectPicker';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtDate, fmtMm } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal, Pager } from '../ui';

type Issue = { field?: string; level: 'error' | 'warning'; code: string; message: string };
type Row = {
  id: string; rowNumber: number; excluded: boolean; overrides: Record<string, string>;
  values: Record<string, any>; machiningCount: number; issues: Issue[];
};
type Field = { key: string; label: string; type: string; required: boolean };

const PAGE = 100;
const DELIMS: [string, string][] = [[';', 'Ponto e vírgula (;)'], [',', 'Vírgula (,)'], ['\t', 'Tabulação'], ['|', 'Barra vertical (|)']];

export default function ImportPreview() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const { data, setData, error, loading, reload } = useLoad(() => api.get(`/imports/${id}`), [id]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) return <Loading show />;
  if (error) return <ErrorBox error={error} />;
  if (!data) return null;
  const imp = data.import;
  const s = data.summary;
  const editable = imp.status === 'PREVIEW';

  return (
    <>
      <div className="spread">
        <div>
          <h1 style={{ marginBottom: 4 }}>Conferência da importação</h1>
          <div className="muted small">
            {imp.file.fileName} · {imp.file.sizeBytes.toLocaleString('pt-BR')} bytes · enviado por {imp.createdBy.name} em {fmtDate(imp.createdAt)}
          </div>
        </div>
        {editable && (
          <button className="danger" disabled={busy} onClick={() => run(async () => { await api.post(`/imports/${id}/cancel`); nav('/importacoes'); })}>
            Cancelar importação
          </button>
        )}
      </div>

      {params.get('duplicado') && editable && (
        <div className="alert warn">Este mesmo arquivo já foi importado no lote {params.get('duplicado')}.</div>
      )}
      {imp.status === 'CONFIRMED' && (
        <div className="alert ok">Importação confirmada. {imp.lot && <Link to={`/lotes/${imp.lot.id}`}>Abrir lote {imp.lot.code}</Link>}</div>
      )}
      {imp.status === 'CANCELLED' && <div className="alert warn">Importação cancelada. Nada foi gravado como lote.</div>}
      <ErrorBox error={actionError} />

      <div className="grid" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="v">{s.activeRows}</div><div className="l">Peças a importar</div></div>
        <div className="stat"><div className="v" style={{ color: s.errorRows ? 'var(--err)' : undefined }}>{s.errorRows}</div><div className="l">Linhas com erro</div></div>
        <div className="stat"><div className="v" style={{ color: s.warningRows ? 'var(--warn)' : undefined }}>{s.warningRows}</div><div className="l">Linhas com aviso</div></div>
        <div className="stat"><div className="v">{s.excludedRows}</div><div className="l">Linhas excluídas</div></div>
        <div className="stat"><div className="v">{s.lotCodes.join(', ') || '—'}</div><div className="l">Lote no arquivo</div></div>
        <div className="stat"><div className="v small" style={{ fontSize: 14 }}>{s.clients.join(', ') || '—'}</div><div className="l">Cliente(s)</div></div>
      </div>

      {editable && <FormatPanel imp={imp} busy={busy} onApply={(delimiter, encoding) => run(async () => setData(await api.post(`/imports/${id}/reparse`, { delimiter, encoding })))} />}
      {editable && <MappingPanel imp={imp} fields={data.fields} busy={busy} run={run} onMapped={(d) => setData(d)} />}
      {editable && s.unknownMaterials.length > 0 && <UnknownMaterials names={s.unknownMaterials} onDone={reload} />}

      <RowsPanel rows={data.rows} fields={data.fields} editable={editable} importId={id!} onChanged={reload} />

      {editable && <ConfirmPanel importId={id!} summary={s} />}
    </>
  );
}

function FormatPanel({ imp, busy, onApply }: { imp: any; busy: boolean; onApply: (d: string, e: string) => void }) {
  const [delimiter, setDelimiter] = useState(imp.delimiter);
  const [encoding, setEncoding] = useState(imp.encoding);
  return (
    <details className="panel">
      <summary><b>Formato do arquivo</b> <span className="muted">· delimitador {DELIMS.find(([d]) => d === imp.delimiter)?.[1] ?? imp.delimiter} · {imp.encoding} · {imp.headers.length} colunas</span></summary>
      <div className="row" style={{ marginTop: 12 }}>
        <label className="f">Delimitador
          <select value={delimiter} onChange={(e) => setDelimiter(e.target.value)}>{DELIMS.map(([d, l]) => <option key={l} value={d}>{l}</option>)}</select>
        </label>
        <label className="f">Codificação
          <select value={encoding} onChange={(e) => setEncoding(e.target.value)}>
            <option value="utf-8">UTF-8</option><option value="windows-1252">Windows-1252 (ANSI)</option>
          </select>
        </label>
        <button disabled={busy} onClick={() => onApply(delimiter, encoding)}>Reler arquivo</button>
        <span className="muted small">Reler descarta as correções feitas nas linhas.</span>
      </div>
    </details>
  );
}

function MappingPanel({ imp, fields, busy, run, onMapped }: { imp: any; fields: Field[]; busy: boolean; run: (f: () => Promise<unknown>) => void; onMapped: (d: any) => void }) {
  const [mapping, setMapping] = useState<Record<string, string | null>>(imp.mapping);
  const [templateName, setTemplateName] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const mappedCols = new Set(Object.values(mapping).filter(Boolean));
  const unmapped = imp.headers.filter((h: string) => !mappedCols.has(h));
  const missingRequired = fields.filter((f) => f.required && !mapping[f.key]);

  return (
    <details className="panel" open={missingRequired.length > 0}>
      <summary>
        <b>Mapeamento de colunas</b>{' '}
        {missingRequired.length > 0
          ? <span className="badge err">{missingRequired.length} campo(s) obrigatório(s) sem coluna</span>
          : <span className="muted">· todos os campos obrigatórios mapeados</span>}
        {unmapped.length > 0 && <span className="muted"> · {unmapped.length} coluna(s) não usada(s), mas guardada(s) no original</span>}
      </summary>
      <div className="table-wrap" style={{ marginTop: 12, maxHeight: 400 }}>
        <table>
          <thead><tr><th>Campo do sistema</th><th>Coluna do arquivo</th></tr></thead>
          <tbody>
            {fields.map((f) => (
              <tr key={f.key}>
                <td>{f.label}{f.required && <span style={{ color: 'var(--err)' }}> *</span>}</td>
                <td>
                  <select value={mapping[f.key] ?? ''} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || null })}>
                    <option value="">— não importar —</option>
                    {imp.headers.map((h: string) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {unmapped.length > 0 && <p className="small muted">Colunas não usadas: {unmapped.join(', ')}</p>}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="primary" disabled={busy} onClick={() => run(async () => onMapped(await api.patch(`/imports/${imp.id}/mapping`, { mapping })))}>
          Aplicar mapeamento
        </button>
        <label className="f">Salvar como modelo<input value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder="Nome do modelo" /></label>
        <button disabled={busy || !templateName.trim()} onClick={() => run(async () => {
          const m: Record<string, string[]> = {};
          for (const [k, v] of Object.entries(mapping)) m[k] = v ? [v] : [];
          await api.post('/import-templates', { name: templateName.trim(), delimiter: imp.delimiter, mapping: m });
          setSaved(`Modelo "${templateName.trim()}" salvo.`);
          setTemplateName('');
        })}>Salvar modelo</button>
        {saved && <span className="badge ok">{saved}</span>}
      </div>
    </details>
  );
}

export const GRAIN_OPTIONS: [string, string][] = [
  ['NONE', 'Sem veio (pode girar)'],
  ['LENGTH', 'Veio no comprimento'],
  ['WIDTH', 'Veio na largura'],
];

const codeOf = (n: string) => n.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
const thicknessOf = (n: string) => /(\d+(?:[.,]\d+)?)\s*mm/i.exec(n)?.[1]?.replace(',', '.') ?? '';

/**
 * Materiais do CSV que ainda não existem: cadastra todos de uma vez. Chapa, refilo e fresa vêm da máquina;
 * só o veio precisa ser escolhido (não vem marcado, para não salvar sem querer errado).
 */
function UnknownMaterials({ names, onDone }: { names: string[]; onDone: () => void }) {
  const materials = useLoad(() => api.get<any[]>('/materials'), []);
  const machine = useLoad(() => api.get<any>('/machines/default'), []);
  const [rows, setRows] = useState(() => names.map((n) => ({ alias: n, name: n, code: codeOf(n), thicknessMm: thicknessOf(n), grain: '', link: '' })));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const toCreate = rows.filter((r) => !r.link);
  const missingGrain = toCreate.filter((r) => !r.grain).length;
  const allGrain = (g: string) => setRows(rows.map((r) => (r.link ? r : { ...r, grain: g })));

  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      for (const r of rows.filter((x) => x.link)) await api.post(`/materials/${r.link}/aliases`, { alias: r.alias });
      if (toCreate.length) await api.post('/materials/bulk', { materials: toCreate.map(({ link, ...r }) => r) });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const m = machine.data;
  return (
    <div className="panel">
      <div className="spread" style={{ marginBottom: 8 }}>
        <div>
          <h2 style={{ margin: 0 }}>Materiais novos neste arquivo ({names.length})</h2>
          <p className="muted small" style={{ margin: '4px 0 0' }}>
            Confira e escolha o <b>veio</b> de cada um. {m && <>Chapa {fmtMm(m.sheetLengthMm)} × {fmtMm(m.sheetWidthMm)} mm, refilo {fmtMm(m.marginMm)} mm e fresa {fmtMm(m.kerfMm)} mm vêm da máquina {m.name} (<Link to="/configuracoes">mudar</Link>).</>}
          </p>
        </div>
        <div className="row" style={{ alignItems: 'center' }}>
          <span className="muted small">Marcar todos:</span>
          {GRAIN_OPTIONS.map(([k, l]) => <button key={k} className="chip" onClick={() => allGrain(k)}>{l}</button>)}
        </div>
      </div>
      <ErrorBox error={error} />
      <div className="table-wrap" style={{ maxHeight: 'none' }}>
        <table>
          <thead><tr><th>Nome no CSV</th><th>Código</th><th>Nome</th><th>Espessura (mm)</th><th>Veio</th><th>Ou usar material já cadastrado</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.alias} className={!r.link && !r.grain ? 'need' : ''}>
                <td><b>{r.alias}</b></td>
                <td><input value={r.code} disabled={!!r.link} onChange={(e) => set(i, { code: e.target.value })} style={{ width: 150 }} /></td>
                <td><input value={r.name} disabled={!!r.link} onChange={(e) => set(i, { name: e.target.value })} style={{ width: 190 }} /></td>
                <td><input value={r.thicknessMm} disabled={!!r.link} inputMode="decimal" onChange={(e) => set(i, { thicknessMm: e.target.value })} style={{ width: 70 }} /></td>
                <td>
                  <select value={r.grain} disabled={!!r.link} onChange={(e) => set(i, { grain: e.target.value })} aria-label={`Veio de ${r.alias}`} className={!r.link && !r.grain ? 'need-select' : ''}>
                    <option value="">Escolha o veio…</option>
                    {GRAIN_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </td>
                <td>
                  <select value={r.link} onChange={(e) => set(i, { link: e.target.value })} aria-label={`Vincular ${r.alias}`}>
                    <option value="">— cadastrar como novo —</option>
                    {materials.data?.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 12, alignItems: 'center' }}>
        <button className="primary" disabled={busy || missingGrain > 0} onClick={save}>
          {busy ? 'Salvando…' : `Salvar ${rows.length} material(is)`}
        </button>
        {missingGrain > 0 && <span className="warn-text small">Falta escolher o veio de {missingGrain} material(is).</span>}
      </div>
    </div>
  );
}

const COLS: [string, string, boolean?][] = [
  ['externalId', 'ID'], ['name', 'Peça'], ['lengthMm', 'Comp.', true], ['widthMm', 'Larg.', true], ['thicknessMm', 'Esp.', true],
  ['material', 'Material'], ['quantity', 'Qtd', true], ['moduleCode', 'Módulo'], ['environment', 'Ambiente'],
];

function RowsPanel({ rows, fields, editable, importId, onChanged }: { rows: Row[]; fields: Field[]; editable: boolean; importId: string; onChanged: () => void }) {
  const [filter, setFilter] = useState<'all' | 'error' | 'warning' | 'excluded'>('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<Row | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === 'error' && (r.excluded || !r.issues.some((i) => i.level === 'error'))) return false;
      if (filter === 'warning' && (r.excluded || !r.issues.some((i) => i.level === 'warning'))) return false;
      if (filter === 'excluded' && !r.excluded) return false;
      if (!term) return true;
      return COLS.some(([k]) => String(r.values[k] ?? '').toLowerCase().includes(term));
    });
  }, [rows, filter, q]);
  const counts = {
    all: rows.length,
    error: rows.filter((r) => !r.excluded && r.issues.some((i) => i.level === 'error')).length,
    warning: rows.filter((r) => !r.excluded && r.issues.some((i) => i.level === 'warning')).length,
    excluded: rows.filter((r) => r.excluded).length,
  };
  const pageRows = filtered.slice(page * PAGE, (page + 1) * PAGE);

  const toggleExclude = async (r: Row) => {
    setError(null);
    try {
      await api.patch(`/imports/${importId}/rows/${r.id}`, { excluded: !r.excluded });
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="panel">
      <h2>Linhas do arquivo</h2>
      <ErrorBox error={error} />
      <div className="spread">
        <div className="tabs">
          {([['all', 'Todas'], ['error', 'Com erro'], ['warning', 'Com aviso'], ['excluded', 'Excluídas']] as const).map(([k, l]) => (
            <button key={k} className={filter === k ? 'on' : ''} onClick={() => { setFilter(k); setPage(0); }}>{l} ({counts[k]})</button>
          ))}
        </div>
        <input placeholder="Buscar ID, peça, material, módulo…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} style={{ width: 280 }} />
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="num">Linha</th>
              {COLS.map(([k, l, n]) => <th key={k} className={n ? 'num' : ''}>{l}</th>)}
              <th className="num">Usin.</th><th>Problemas</th>{editable && <th></th>}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((r) => {
              const err = r.issues.some((i) => i.level === 'error');
              const warn = r.issues.some((i) => i.level === 'warning');
              return (
                <tr key={r.id} className={r.excluded ? 'excl' : err ? 'err' : warn ? 'warn' : ''}>
                  <td className="num">{r.rowNumber}</td>
                  {COLS.map(([k, , n]) => (
                    <td key={k} className={n ? 'num' : ''} title={r.overrides[k] !== undefined ? 'Valor corrigido' : undefined}>
                      {n && k !== 'quantity' ? fmtMm(r.values[k]) : r.values[k] ?? ''}
                      {r.overrides[k] !== undefined && <span className="badge info" style={{ marginLeft: 4 }}>corrigido</span>}
                    </td>
                  ))}
                  <td className="num">{r.machiningCount || ''}</td>
                  <td className="small">{r.issues.map((i, k) => <div key={k} style={{ color: i.level === 'error' ? 'var(--err)' : 'var(--warn)' }}>{i.message}</div>)}</td>
                  {editable && (
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="link" onClick={() => setEditing(r)}>Corrigir</button>{' · '}
                      <button className="link" onClick={() => toggleExclude(r)}>{r.excluded ? 'Restaurar' : 'Excluir'}</button>
                    </td>
                  )}
                </tr>
              );
            })}
            {pageRows.length === 0 && <tr><td colSpan={COLS.length + 4} className="muted">Nenhuma linha.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager page={page} total={filtered.length} size={PAGE} onPage={setPage} />
      {editing && <EditRow row={editing} fields={fields} importId={importId} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />}
    </div>
  );
}

function EditRow({ row, fields, importId, onClose, onSaved }: { row: Row; fields: Field[]; importId: string; onClose: () => void; onSaved: () => void }) {
  const [ov, setOv] = useState<Record<string, string>>({ ...row.overrides });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    const overrides: Record<string, string | null> = {};
    for (const f of fields) if (f.key !== 'machining') overrides[f.key] = ov[f.key] ?? null;
    try {
      await api.patch(`/imports/${importId}/rows/${row.id}`, { overrides });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal title={`Corrigir linha ${row.rowNumber}`} onClose={onClose} actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" onClick={save}>Salvar correções</button></>}>
      <ErrorBox error={error} />
      <p className="muted small">A correção vale só para esta importação. O valor original do arquivo continua guardado. Deixe em branco para usar o original.</p>
      {row.issues.length > 0 && <div className="alert warn small">{row.issues.map((i, k) => <div key={k}>{i.message}</div>)}</div>}
      <table>
        <thead><tr><th>Campo</th><th>Valor lido</th><th>Correção</th></tr></thead>
        <tbody>
          {fields.filter((f) => f.key !== 'machining').map((f) => (
            <tr key={f.key}>
              <td>{f.label}</td>
              <td className="mono">{row.overrides[f.key] !== undefined ? <i className="muted">(corrigido)</i> : String(row.values[f.key] ?? '')}</td>
              <td><input value={ov[f.key] ?? ''} onChange={(e) => setOv({ ...ov, [f.key]: e.target.value })} style={{ width: '100%' }} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

function ConfirmPanel({ importId, summary }: { importId: string; summary: any }) {
  const nav = useNavigate();
  const projects = useLoad(() => api.get<any[]>('/projects'), []);
  // Lote criado do Dinabox: os projetos já existem e vêm escolhidos (um ou vários).
  const [params] = useSearchParams();
  const pre = (params.get('projeto') ?? '').split(',').filter(Boolean);
  // Michael 15/12: lote com vários projetos, ou sem nenhum.
  const [mode, setMode] = useState<'new' | 'existing' | 'none'>(pre.length ? 'existing' : 'new');
  const [ids, setIds] = useState<string[]>(pre);
  const [np, setNp] = useState({ code: '', name: '', client: summary.clients.join(', ') });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = mode === 'existing' ? { projectIds: ids } : mode === 'new' ? { newProject: np } : { noProject: true };
      const r = await api.post<{ lotId: string }>(`/imports/${importId}/confirm`, body);
      nav(`/lotes/${r.lotId}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const ready = summary.canConfirm && (mode === 'existing' ? ids.length > 0 : mode === 'new' ? !!np.code.trim() && !!np.name.trim() : true);

  return (
    <div className="panel">
      <h2>Confirmar e criar o lote {summary.lotCodes.join(', ')}</h2>
      <ErrorBox error={error} />
      {!summary.canConfirm && <div className="alert err">Corrija ou exclua as {summary.errorRows} linha(s) com erro para confirmar.</div>}
      <div className="tabs">
        <button className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>Novo projeto</button>
        <button className={mode === 'existing' ? 'on' : ''} onClick={() => setMode('existing')}>Projetos existentes{ids.length ? ` (${ids.length})` : ''}</button>
        <button className={mode === 'none' ? 'on' : ''} onClick={() => setMode('none')}>Sem projeto</button>
      </div>
      {mode === 'new' && (
        <div className="row">
          <label className="f">Código do projeto (Dinabox)<input value={np.code} onChange={(e) => setNp({ ...np, code: e.target.value })} /></label>
          <label className="f" style={{ flex: 1 }}>Nome do projeto<input value={np.name} onChange={(e) => setNp({ ...np, name: e.target.value })} /></label>
          <label className="f" style={{ flex: 1 }}>Cliente<input value={np.client} onChange={(e) => setNp({ ...np, client: e.target.value })} /></label>
        </div>
      )}
      {mode === 'existing' && <ProjectPicker all={projects.data ?? []} ids={ids} setIds={setIds} />}
      {mode === 'none' && (
        <p className="muted">O lote fica no projeto "Sem projeto" do sistema (ex.: peças avulsas ou de estoque). Dá para ligar a um projeto depois, na tela do lote.</p>
      )}
      <div style={{ marginTop: 12 }}>
        <button className="primary" disabled={!ready || busy} onClick={confirm}>{busy ? 'Gravando…' : `Confirmar importação de ${summary.activeRows} peças`}</button>
      </div>
    </div>
  );
}
