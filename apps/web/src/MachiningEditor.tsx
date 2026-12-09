import { useEffect, useState } from 'react';
import { api } from './api';
import { ErrorBox } from './ui';
import MachiningView from './MachiningView';

/**
 * Editar as usinagens da peça. O arquivo (Speedy/Dinabox) guarda em cm; aqui tudo aparece em mm.
 * Faces A (de cima) e B (de baixo): furo e rasgo. Bordas C e D: furo de topo. Contorno: só dá para tirar.
 * Posição como no Speedy: furo x = ao longo da largura, y = ao longo do comprimento;
 * rasgo de x1 a x2 ao longo do comprimento, y = ao longo da largura.
 */
type Op = { key: number; face: string; t: string; raw?: any; tool?: string; x?: string; y?: string; x1?: string; x2?: string; z?: string; d?: string };

const TYPE: Record<string, { hole: string; groove?: string }> = { A: { hole: 'F1', groove: 'R1' }, B: { hole: 'F2', groove: 'R2' }, C: { hole: 'F3' }, D: { hole: 'F4' } };
const LABEL: Record<string, string> = { F: 'Furo', R: 'Rasgo', C: 'Contorno' };
const FACE: Record<string, string> = { A: 'A (cima)', B: 'B (baixo)', C: 'C (borda)', D: 'D (borda)', E: 'E', F: 'F' };

const mm = (cm: unknown) => (cm === undefined || cm === null || cm === '' ? '' : String(Math.round(Number(cm) * 10 * 1000) / 1000).replace('.', ','));
const cm = (v: string | undefined) => Math.round((Number(String(v ?? '').replace(',', '.')) / 10) * 100000) / 100000;

function toOps(m: any): Op[] {
  const out: Op[] = [];
  let k = 1;
  for (const face of ['A', 'B', 'C', 'D', 'E', 'F']) {
    for (const op of Array.isArray(m?.[face]) ? m[face] : []) {
      out.push({ key: k++, face, t: op.t, raw: op, tool: typeof op.tool === 'string' ? op.tool : '', x: mm(op.x), y: mm(op.y), x1: mm(op.x1), x2: mm(op.x2), z: mm(op.z), d: mm(op.d) });
    }
  }
  return out;
}

function fromOps(ops: Op[], invert: boolean) {
  const m: Record<string, any> = { A: null, B: null, C: null, D: null, E: null, F: null, invert };
  for (const o of ops) {
    let v: any;
    if (o.t.startsWith('F')) v = { ...(o.raw ?? { r1: '', r2: '' }), t: o.t, x: cm(o.x), y: cm(o.y), z: cm(o.z), d: cm(o.d) };
    else if (o.t.startsWith('R')) v = { ...(o.raw ?? { r1: '', r2: '' }), t: o.t, x1: cm(o.x1), x2: cm(o.x2), y: cm(o.y), z: cm(o.z), d: cm(o.d) };
    else v = { ...o.raw };
    delete v.tool;
    if (o.tool) v.tool = o.tool;
    m[o.face] = [...(m[o.face] ?? []), v];
  }
  return m;
}

export default function MachiningEditor({ lotId, piece, canEdit, onSaved }: { lotId: string; piece: any; canEdit: boolean; onSaved: () => void }) {
  const [ops, setOps] = useState<Op[]>(() => toOps(piece.machining));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [tools, setTools] = useState<{ id: string; name: string; position: number; diameterMm: string; type: string }[]>([]);
  useEffect(() => {
    // Ferramentas da máquina (com posição no magazine) para escolher a de cada usinagem.
    api.get('/machines/default')
      .then((m: any) => api.get(`/machines/${m.id}`))
      .then((m: any) => setTools((m.tools ?? []).filter((t: any) => t.position && t.active !== false).sort((a: any, b: any) => a.position - b.position)))
      .catch(() => setTools([]));
  }, []);
  const invert = !!piece.machining?.invert;
  const L = Number(piece.lengthMm);
  const W = Number(piece.widthMm);
  const T = Number(piece.thicknessMm);
  const draft = fromOps(ops, invert);

  const set = (key: number, patch: Partial<Op>) => { setOps(ops.map((o) => (o.key === key ? { ...o, ...patch } : o))); setDirty(true); setOk(false); };
  const next = () => Math.max(0, ...ops.map((o) => o.key)) + 1;
  const addHole = () => { setOps([...ops, { key: next(), face: 'A', t: 'F1', x: String(W / 2).replace('.', ','), y: String(L / 2).replace('.', ','), z: String(Math.min(12, T)).replace('.', ','), d: '5' }]); setDirty(true); setOk(false); };
  const [presets, setPresets] = useState<{ id: string; name: string; missing: string[] }[]>([]);
  useEffect(() => { if (canEdit) api.get('/usinagens-padrao').then(setPresets).catch(() => setPresets([])); }, [canEdit]);
  /** Usinagem padrão (ex.: porta com 3 dobradiças): soma os furos dela aos que a peça já tem. */
  const applyPreset = async (id: string) => {
    if (!id) return;
    setErr(null);
    try {
      const r = await api.post<{ machining: any }>(`/usinagens-padrao/${id}/previa`, { length: L, width: W, thickness: T });
      let k = next();
      const added = toOps(r.machining).map((o) => ({ ...o, key: k++ }));
      setOps([...ops, ...added]);
      setDirty(true);
      setOk(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const addGroove = () => { setOps([...ops, { key: next(), face: 'A', t: 'R1', x1: '0', x2: String(L).replace('.', ','), y: '10', z: '8', d: '7' }]); setDirty(true); };
  const setFace = (o: Op, face: string) => {
    const kind = o.t[0];
    const t = kind === 'R' ? TYPE[face]?.groove : TYPE[face]?.hole;
    if (!t) return;
    set(o.key, { face, t });
  };
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/lots/${lotId}/pieces/${piece.id}/machining`, { machining: draft });
      setDirty(false);
      setOk(true);
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const num = (o: Op, k: keyof Op, w = 64) => (
    <input value={(o[k] as string) ?? ''} disabled={!canEdit} inputMode="decimal" style={{ width: w }} onChange={(e) => set(o.key, { [k]: e.target.value } as Partial<Op>)} />
  );

  return (
    <div>
      {ops.length > 0 && <MachiningView piece={{ ...piece, machining: draft }} />}
      <ErrorBox error={err} />
      {ok && <div className="alert ok small">Usinagens salvas. O G-code já sai com elas; se a peça mudou de formato, gere o plano de novo.</div>}
      <div className="table-wrap" style={{ maxHeight: 320 }}>
        <table>
          <thead>
            <tr><th>Tipo</th><th>Face</th><th>Posição (mm)</th><th className="num">Ø / largura (mm)</th><th className="num">Profundidade (mm)</th><th>Ferramenta</th><th></th></tr>
          </thead>
          <tbody>
            {ops.map((o) => (
              <tr key={o.key}>
                <td>{LABEL[o.t[0]] ?? o.t} <span className="muted small">{o.t}</span></td>
                <td>
                  {o.t[0] === 'C' ? FACE[o.face] : (
                    <select value={o.face} disabled={!canEdit} onChange={(e) => setFace(o, e.target.value)}>
                      {Object.keys(TYPE).filter((f) => (o.t[0] === 'R' ? TYPE[f].groove : true)).map((f) => <option key={f} value={f}>{FACE[f]}</option>)}
                    </select>
                  )}
                </td>
                <td className="small" style={{ whiteSpace: 'nowrap' }}>
                  {o.t[0] === 'F' && (o.face === 'A' || o.face === 'B'
                    ? <>larg. {num(o, 'x')} comp. {num(o, 'y')}</>
                    : <>na borda {num(o, 'x')} altura {num(o, 'y')}</>)}
                  {o.t[0] === 'R' && <>comp. de {num(o, 'x1', 70)} a {num(o, 'x2', 70)} · larg. {num(o, 'y', 70)}</>}
                  {o.t[0] === 'C' && <span className="muted">{(o.raw?.steps ?? []).length} pontos (vem do projeto)</span>}
                </td>
                <td className="num">{o.t[0] !== 'C' && num(o, 'd', 70)}</td>
                <td className="num">{o.t[0] !== 'C' ? num(o, 'z', 70) : mm(o.raw?.z)}</td>
                <td>
                  {(o.face === 'C' || o.face === 'D') ? <span className="muted small">não vai na CNC</span> : (
                    <select value={o.tool ?? ''} disabled={!canEdit} style={{ width: 150 }} onChange={(e) => set(o.key, { tool: e.target.value })}>
                      <option value="">Automática</option>
                      {o.tool && !tools.some((t) => t.id === o.tool) && <option value={o.tool}>(ferramenta não encontrada)</option>}
                      {tools.map((t) => <option key={t.id} value={t.id}>T{t.position} · {t.name} (Ø {String(Number(t.diameterMm)).replace('.', ',')})</option>)}
                    </select>
                  )}
                </td>
                <td>{canEdit && <button className="link" onClick={() => { setOps(ops.filter((x) => x.key !== o.key)); setDirty(true); setOk(false); }}>tirar</button>}</td>
              </tr>
            ))}
            {ops.length === 0 && <tr><td colSpan={7} className="muted">Sem usinagens.</td></tr>}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={addHole}>+ Furo</button>
          <button onClick={addGroove}>+ Rasgo</button>
          {presets.length > 0 && (
            <select value="" onChange={(e) => applyPreset(e.target.value)} style={{ width: 'auto' }} title="Soma os furos da usinagem padrão (Lotes › Usinagens padrão)">
              <option value="">+ Usinagem padrão…</option>
              {presets.map((p) => <option key={p.id} value={p.id} disabled={p.missing.length > 0}>{p.name}{p.missing.length ? ' (falta preencher)' : ''}</option>)}
            </select>
          )}
          <span style={{ flex: 1 }} />
          {dirty && <button onClick={() => { setOps(toOps(piece.machining)); setDirty(false); }}>Desfazer</button>}
          <button className="primary" disabled={!dirty || busy} onClick={save}>{busy ? 'Salvando…' : 'Salvar usinagens'}</button>
        </div>
      )}
      <p className="muted small">
        Furo: posição ao longo da largura e do comprimento, a partir do canto. Rasgo: de onde a onde no comprimento e a que distância na largura.
        Medidas em mm (o arquivo guarda em cm, como o Speedy). Ferramenta "Automática" = a que o G-code já usa (broca do diâmetro do furo, fresa de corte nos rasgos,
        fresa de contorno nos contornos). Escolhendo outra, ela sai num bloco próprio do G-code; furo só com ferramenta do mesmo diâmetro e rasgo só se for pelo menos da largura dela. Peça {String(L).replace('.', ',')} × {String(W).replace('.', ',')} × {String(T).replace('.', ',')} mm.
        A usinagem original continua no CSV importado e a anterior fica na auditoria.
      </p>
    </div>
  );
}
