import { useEffect, useState } from 'react';
import { api } from './api';
import { ErrorBox } from './ui';
import MachiningView from './MachiningView';
import { Cava, CAVA_SIDE_LABEL, CavaSide, cavaBox, cavasOf } from './cava';
import CamEditor, { CamDesign, CAM_TYPE_LABEL } from './cam/CamEditor';
import AspireNcBox from './cam/AspireNcBox';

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

function fromOps(ops: Op[], invert: boolean, cavas: Cava[] = [], cam: CamDesign | null = null) {
  const m: Record<string, any> = { A: null, B: null, C: null, D: null, E: null, F: null, invert, ...(cavas.length ? { cavas } : {}), ...(cam && (cam.vectors.length || cam.toolpaths.length) ? { cam } : {}) };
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
  type CavaDraft = { side: CavaSide; start: string; end: string; length: string };
  const toDraft = (m: any): CavaDraft[] => cavasOf(m).map((c) => ({ side: c.side, start: String(c.start), end: String(c.end ?? 0), length: c.length ? String(c.length) : '' }));
  const [cavas, setCavas] = useState<CavaDraft[]>(() => toDraft(piece.machining));
  const numOf = (v: string) => Number(v.replace(',', '.')) || 0;
  const cavaNums: Cava[] = cavas.map((c) => ({ side: c.side, start: numOf(c.start), end: c.length.trim() ? 0 : numOf(c.end), ...(c.length.trim() && numOf(c.length) > 0 ? { length: numOf(c.length) } : {}) }));
  const camOf = (m: any): CamDesign | null => (m?.cam && Array.isArray(m.cam.vectors) ? m.cam : null);
  const [cam, setCam] = useState<CamDesign | null>(() => camOf(piece.machining));
  const [camOpen, setCamOpen] = useState(false);
  const draft = fromOps(ops, invert, cavaNums, cam);
  const setCava = (i: number, patch: Partial<CavaDraft>) => { setCavas(cavas.map((c, k) => (k === i ? { ...c, ...patch } : c))); setDirty(true); setOk(false); };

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
  /** Salva o desenho (estilo Aspire) junto com o resto das usinagens como estão na tela. */
  const saveCam = async (d: CamDesign) => {
    await api.post(`/lots/${lotId}/pieces/${piece.id}/machining`, { machining: fromOps(ops, invert, cavaNums, d) });
    setCam(d);
    setDirty(false);
    setOk(true);
    onSaved();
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
      {(ops.length > 0 || cavas.length > 0 || !!cam) && <MachiningView piece={{ ...piece, machining: draft }} />}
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
          {dirty && <button onClick={() => { setOps(toOps(piece.machining)); setCavas(toDraft(piece.machining)); setCam(camOf(piece.machining)); setDirty(false); }}>Desfazer</button>}
          <button className="primary" disabled={!dirty || busy} onClick={save}>{busy ? 'Salvando…' : 'Salvar usinagens'}</button>
        </div>
      )}
      <AspireNcBox lotId={lotId} piece={piece} canEdit={canEdit} />
      <div className="cava-box cam-box">
        <div className="row" style={{ gap: 12, alignItems: 'center' }}>
          <div style={{ flex: 1 }}>
            <b>Desenho de usinagem</b>
            <p className="muted small" style={{ margin: '2px 0 0' }}>
              Como no Aspire: desenhe na peça (retângulo, círculo, linha) e escolha os percursos e as ferramentas: perfil, bolso, furação e chanfro V. Dá para salvar como modelo (cava, puxador) e usar em outras peças.
              {cam && cam.toolpaths.length > 0 && <> Nesta peça: {cam.toolpaths.map((t) => `${CAM_TYPE_LABEL[t.type]} "${t.name}"`).join(', ')}.</>}
            </p>
          </div>
          <button className={cam ? '' : 'primary'} onClick={() => setCamOpen(true)}>{cam ? '✏ Abrir desenho' : '✏ Desenhar'}</button>
        </div>
      </div>
      {camOpen && (
        <CamEditor W={W} L={L} T={T} initial={cam} canEdit={canEdit} title={`Desenho de usinagem · ${piece.name ?? ''} ${piece.externalId ?? ''}`}
          onClose={() => setCamOpen(false)} onSave={saveCam} />
      )}
      <div className="cava-box">
        <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
          <div style={{ flex: 1, minWidth: 260 }}>
            <b>Puxador cava</b>
            <p className="muted small" style={{ margin: '2px 0 8px' }}>
              Mesmo caminho do Aspire: desbaste com a T16 (fresa 8 mm) e acabamento com a T5 (cava), fundo de 9,8 mm, centro a 45 mm da borda.
              Porta vista em pé, face de cima, como no Aspire. Medidas do vetor da cava, como no Aspire (mm). 0 = rente: o caminho
              começa 50 mm fora da peça para a fresa não estragar a peça (precisa de espaço livre do lado). Comprimento: quanto da
              cava fica na peça; em branco = vai até a distância da outra ponta.
            </p>
            {cavaNums.map((c, i) => (
              <div key={i} className="cava-row">
                <select value={c.side} disabled={!canEdit} onChange={(e) => setCava(i, { side: e.target.value as CavaSide })}>
                  {(Object.keys(CAVA_SIDE_LABEL) as CavaSide[]).map((k) => <option key={k} value={k}>{CAVA_SIDE_LABEL[k]}</option>)}
                </select>
                <span className="small">{c.side === 'esquerda' || c.side === 'direita' ? 'da ponta de baixo' : 'do lado esquerdo'}</span>
                <input value={cavas[i].start} disabled={!canEdit} inputMode="decimal" style={{ width: 70 }} onChange={(e) => setCava(i, { start: e.target.value })} />
                <span className="small">comprimento</span>
                <input value={cavas[i].length} disabled={!canEdit} inputMode="decimal" placeholder="até a ponta" style={{ width: 90 }} onChange={(e) => setCava(i, { length: e.target.value })} />
                {!cavas[i].length.trim() && <>
                  <span className="small">{c.side === 'esquerda' || c.side === 'direita' ? 'da ponta de cima' : 'do lado direito'}</span>
                  <input value={cavas[i].end} disabled={!canEdit} inputMode="decimal" style={{ width: 70 }} onChange={(e) => setCava(i, { end: e.target.value })} />
                </>}
                <span className="small muted">mm</span>
                {canEdit && <button className="link" onClick={() => { setCavas(cavas.filter((_, k) => k !== i)); setDirty(true); setOk(false); }}>tirar</button>}
              </div>
            ))}
            {canEdit && cavas.length < 4 && <button onClick={() => { setCavas([...cavas, { side: 'direita', start: '50', end: '50', length: '' }]); setDirty(true); setOk(false); }}>+ Puxador cava</button>}
          </div>
          {cavaNums.length > 0 && W > 0 && L > 0 && (
            <svg className="cava-door" viewBox={`-10 -10 ${W + 20} ${L + 20}`} preserveAspectRatio="xMidYMid meet" aria-label="Porta em pé com a cava">
              <rect className="door" x={0} y={0} width={W} height={L} />
              {cavaNums.map((c, i) => {
                const b = cavaBox(c, L, W);
                // Porta em pé: Y do Aspire para cima (no SVG, para baixo).
                return <rect key={i} className="mop cava" x={b.x0} y={L - b.y1} width={b.x1 - b.x0} height={b.y1 - b.y0} />;
              })}
            </svg>
          )}
        </div>
      </div>
      <p className="muted small">
        Furo: posição ao longo da largura e do comprimento, a partir do canto. Rasgo: de onde a onde no comprimento e a que distância na largura.
        Medidas em mm (o arquivo guarda em cm, como o Speedy). Ferramenta "Automática" = a que o G-code já usa (broca do diâmetro do furo, fresa de corte nos rasgos,
        fresa de contorno nos contornos). Escolhendo outra, ela sai num bloco próprio do G-code; furo só com ferramenta do mesmo diâmetro e rasgo só se for pelo menos da largura dela. Peça {String(L).replace('.', ',')} × {String(W).replace('.', ',')} × {String(T).replace('.', ',')} mm.
        A usinagem original continua no CSV importado e a anterior fica na auditoria.
      </p>
    </div>
  );
}
