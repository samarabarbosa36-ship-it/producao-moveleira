import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { MachiningShapes } from '../MachiningView';

type Material = { id: string; name: string; thicknessMm: number; manufacturer: string | null };
type Preset = { id: string; name: string; missing: string[] };
type Options = { materials: Material[]; presets: Preset[]; edges: string[] };
type Row = {
  key: number; name: string; materialId: string; length: string; width: string; quantity: string; note: string; presetId: string;
  tape: string; sides: { left: boolean; right: boolean; top: boolean; bottom: boolean };
};

const n = (v: string) => Number(String(v).replace(',', '.'));
const emptyRow = (key: number, materialId = ''): Row => ({
  key, name: '', materialId, length: '', width: '', quantity: '1', note: '', presetId: '', tape: '', sides: { left: false, right: false, top: false, bottom: false },
});

/**
 * Criar lote manual: o gestor da CNC digita as peças (sem projeto do Dinabox). O sistema monta a lista de corte
 * e abre a mesma conferência de qualquer lote; dali em diante plano de corte, etiquetas e G-code são os mesmos.
 */
export default function ManualLot() {
  const nav = useNavigate();
  const opts = useLoad<Options>(() => api.get('/lotes-manuais/opcoes'), []);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [client, setClient] = useState('');
  const [rows, setRows] = useState<Row[]>([emptyRow(1)]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null);
  const mats = useMemo(() => new Map((opts.data?.materials ?? []).map((m) => [m.id, m])), [opts.data]);

  const set = (key: number, patch: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const nextKey = () => Math.max(0, ...rows.map((r) => r.key)) + 1;
  const add = () => setRows([...rows, emptyRow(nextKey(), rows[rows.length - 1]?.materialId ?? '')]);
  const dup = (r: Row) => { const i = rows.indexOf(r); const c = { ...r, key: nextKey(), sides: { ...r.sides } }; setRows([...rows.slice(0, i + 1), c, ...rows.slice(i + 1)]); };

  const problems = (r: Row) => {
    const p: string[] = [];
    if (!r.name.trim()) p.push('identificação');
    if (!r.materialId) p.push('material');
    if (!(n(r.length) > 0)) p.push('comprimento');
    if (!(n(r.width) > 0)) p.push('largura');
    if (!(Number.isInteger(n(r.quantity)) && n(r.quantity) > 0)) p.push('quantidade');
    if (Object.values(r.sides).some(Boolean) && !r.tape.trim()) p.push('qual fita');
    return p;
  };
  const filled = rows.filter((r) => r.name || r.length || r.width);
  const total = filled.reduce((a, r) => a + (n(r.quantity) || 0), 0);
  const byMaterial = new Map<string, { pieces: number; area: number }>();
  for (const r of filled) {
    if (!r.materialId) continue;
    const e = byMaterial.get(r.materialId) ?? { pieces: 0, area: 0 };
    e.pieces += n(r.quantity) || 0;
    e.area += ((n(r.length) || 0) * (n(r.width) || 0) * (n(r.quantity) || 0)) / 1e6;
    byMaterial.set(r.materialId, e);
  }
  const headOk = /^[\w-]{1,30}$/.test(code.trim()) && !!name.trim();
  const rowsOk = filled.length > 0 && filled.every((r) => problems(r).length === 0);

  async function submit() {
    setErr(null);
    setBusy(true);
    try {
      const r = await api.post<{ importId: string }>('/lotes-manuais', {
        code: code.trim(), name, description, client,
        pieces: filled.map((r) => ({
          name: r.name, materialId: r.materialId, length: n(r.length), width: n(r.width), quantity: n(r.quantity), note: r.note,
          presetId: r.presetId || null,
          edges: Object.fromEntries((['top', 'left', 'right', 'bottom'] as const).map((s) => [s, r.sides[s] ? r.tape : ''])),
        })),
      });
      nav(`/importacoes/${r.importId}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="crumb"><Link to="/lotes">Lotes</Link> › Criar lote manual</div>
          <h1>Criar lote manual</h1>
          <p className="muted">Digite as peças que a CNC precisa cortar, sem projeto no Dinabox. Depois de gerar, o lote passa pela mesma conferência e segue para plano de corte, etiquetas e G-code como qualquer outro.</p>
        </div>
      </div>
      <ErrorBox error={opts.error} />
      <Loading show={opts.loading} />
      {opts.data && (
        <>
          <section className="panel">
            <h2><span className="sec-n">1</span> Dados do lote</h2>
            <div className="form-grid">
              <label className="f">Número do lote *<input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Ex.: M120" /></label>
              <label className="f">Nome do lote *<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Portas da cozinha da loja" /></label>
              <label className="f">Cliente / obra<input value={client} onChange={(e) => setClient(e.target.value)} placeholder="Opcional" /></label>
              <label className="f span2">Descrição<input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Opcional: para que é o lote" /></label>
            </div>
            {code && !/^[\w-]{1,30}$/.test(code.trim()) && <p className="small danger-text">Número do lote: só letras, números, - ou _.</p>}
          </section>

          <section className="panel">
            <div className="spread">
              <h2><span className="sec-n">2</span> Peças</h2>
              <span className="muted small">Medidas em mm. Espessura vem do material. Uma linha por peça diferente; a quantidade gera uma etiqueta para cada peça.</span>
            </div>
            {!opts.data.materials.length && <div className="alert warn">Nenhum material cadastrado. Cadastre em <Link to="/materiais">Materiais</Link> antes.</div>}
            <div className="table-wrap">
              <table className="ml-table">
                <thead>
                  <tr>
                    <th>Identificação da peça *</th><th>Material *</th><th className="num">Esp.</th><th className="num">Comprimento *</th><th className="num">Largura *</th>
                    <th className="num">Qtd *</th><th>Fita de borda</th><th>Usinagem padrão</th><th>Observação</th><th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const m = mats.get(r.materialId);
                    const bad = (r.name || r.length || r.width) ? problems(r) : [];
                    return (
                      <tr key={r.key} className={bad.length ? 'ml-bad' : ''} title={bad.length ? `Falta: ${bad.join(', ')}` : ''}>
                        <td><input value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} placeholder={['Lateral', 'Prateleira', 'Porta'][i % 3]} /></td>
                        <td>
                          <select value={r.materialId} onChange={(e) => set(r.key, { materialId: e.target.value })}>
                            <option value="">— escolher —</option>
                            {opts.data!.materials.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                          </select>
                        </td>
                        <td className="num muted">{m ? `${String(m.thicknessMm).replace('.', ',')} mm` : '—'}</td>
                        <td><input className="num" inputMode="decimal" value={r.length} onChange={(e) => set(r.key, { length: e.target.value })} placeholder="700" /></td>
                        <td><input className="num" inputMode="decimal" value={r.width} onChange={(e) => set(r.key, { width: e.target.value })} placeholder="550" /></td>
                        <td><input className="num" inputMode="numeric" value={r.quantity} onChange={(e) => set(r.key, { quantity: e.target.value })} style={{ width: 60 }} /></td>
                        <td className="ml-tape">
                          <input list="ml-edges" value={r.tape} onChange={(e) => set(r.key, { tape: e.target.value })} placeholder="Ex.: 0.45 Branco TX" />
                          <div className="ml-sides" title="C = lados do comprimento, L = lados da largura">
                            {(['left', 'right', 'top', 'bottom'] as const).map((s, k) => (
                              <label key={s}><input type="checkbox" checked={r.sides[s]} onChange={(e) => set(r.key, { sides: { ...r.sides, [s]: e.target.checked } })} />{['C1', 'C2', 'L1', 'L2'][k]}</label>
                            ))}
                          </div>
                        </td>
                        <td>
                          <select value={r.presetId} onChange={(e) => set(r.key, { presetId: e.target.value })}>
                            <option value="">Nenhuma</option>
                            {opts.data!.presets.map((p) => <option key={p.id} value={p.id} disabled={p.missing.length > 0}>{p.name}{p.missing.length ? ' (falta preencher)' : ''}</option>)}
                          </select>
                          {r.presetId && <button type="button" className="link small" disabled={!m || !(n(r.length) > 0) || !(n(r.width) > 0)} onClick={() => setPreview(r)}>ver furos</button>}
                        </td>
                        <td><input value={r.note} onChange={(e) => set(r.key, { note: e.target.value })} placeholder="Opcional" /></td>
                        <td className="ml-actions">
                          <button type="button" className="link small" onClick={() => dup(r)}>Duplicar</button>
                          {rows.length > 1 && <button type="button" className="link small danger-text" onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>Excluir</button>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <datalist id="ml-edges">{opts.data.edges.map((e) => <option key={e} value={e} />)}</datalist>
            </div>
            <button type="button" className="ml-add" onClick={add}>+ Adicionar peça</button>
            {opts.data.presets.some((p) => p.missing.length) && (
              <p className="muted small">Usinagem padrão com "falta preencher": complete as medidas da empresa em <Link to="/usinagens-padrao">Usinagens padrão</Link>.</p>
            )}
          </section>

          <section className="panel ml-summary">
            <h2><span className="sec-n">3</span> Conferir e gerar</h2>
            <div className="ml-sum-grid">
              <div><span>Peças</span><b>{total}</b></div>
              <div><span>Linhas</span><b>{filled.length}</b></div>
              {[...byMaterial].map(([id, e]) => (
                <div key={id}><span>{mats.get(id)?.name}</span><b>{e.pieces} pç · {e.area.toFixed(2).replace('.', ',')} m²</b></div>
              ))}
            </div>
            <ErrorBox error={err} />
            {!headOk && <p className="small warn-text">Preencha o número e o nome do lote.</p>}
            {headOk && !rowsOk && <p className="small warn-text">Há linhas incompletas (em vermelho). Passe o mouse para ver o que falta.</p>}
            <div className="row">
              <button className="primary big" disabled={busy || !headOk || !rowsOk} onClick={submit}>{busy ? 'Gerando…' : 'Gerar lote'}</button>
              <span className="muted small">Abre a conferência: lá dá para corrigir medidas, escolher o projeto e confirmar o lote.</span>
            </div>
          </section>
        </>
      )}
      {preview && <PresetPreview row={preview} material={mats.get(preview.materialId)!} preset={opts.data?.presets.find((p) => p.id === preview.presetId)} onClose={() => setPreview(null)} />}
    </div>
  );
}

/** Desenho da peça com os furos da usinagem padrão (o mesmo cálculo que vai para o lote). */
export function PresetPreview({ row, material, preset, onClose }: { row: { length: string; width: string; presetId: string }; material: Material; preset?: Preset; onClose: () => void }) {
  const L = n(row.length);
  const W = n(row.width);
  const pv = useLoad<{ face: 'A' | 'B'; machining: any }>(() => api.post(`/usinagens-padrao/${row.presetId}/previa`, { length: L, width: W, thickness: material.thicknessMm }), [row.presetId, L, W]);
  return (
    <Modal title={`${preset?.name ?? 'Usinagem padrão'} · ${L} × ${W} mm`} onClose={onClose} actions={<button onClick={onClose}>Fechar</button>}>
      <ErrorBox error={pv.error} />
      {pv.data && <PieceDrawing L={L} W={W} machining={pv.data.machining} face={pv.data.face} />}
    </Modal>
  );
}

export function PieceDrawing({ L, W, machining, face }: { L: number; W: number; machining: any; face: 'A' | 'B' }) {
  const pad = Math.max(L, W) * 0.06;
  const holes = (machining?.[face] ?? []).length;
  return (
    <div className="ml-drawing">
      <svg viewBox={`${-pad} ${-pad} ${L + 2 * pad} ${W + 2 * pad}`} style={{ width: '100%', maxHeight: 360 }}>
        <rect x={0} y={0} width={L} height={W} className="ml-piece" />
        <MachiningShapes machining={machining} face={face} L={L} W={W} strokeMm={Math.max(L, W) / 300} minR={Math.max(L, W) / 200} />
        <text x={L / 2} y={-pad / 3} textAnchor="middle" className="ml-dim" style={{ fontSize: pad * 0.55 }}>comprimento {L} mm</text>
        <text x={-pad / 3} y={W / 2} textAnchor="middle" transform={`rotate(-90 ${-pad / 3} ${W / 2})`} className="ml-dim" style={{ fontSize: pad * 0.55 }}>largura {W} mm</text>
      </svg>
      <p className="muted small">{holes} furo(s) na face {face} ({face === 'A' ? 'de cima' : 'de baixo'}). Desenho com o comprimento na horizontal, como no plano de corte.</p>
    </div>
  );
}
