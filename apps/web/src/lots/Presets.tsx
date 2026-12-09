import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { PieceDrawing } from './ManualLot';

type Params = {
  hinges: number; face: 'A' | 'B' | null; edge: 'x0' | 'xW' | 'y0' | 'yL' | null;
  cupDiameter: number | null; cupDepth: number | null; edgeDistance: number | null;
  positionMode: 'distribuir' | 'medidas'; endDistance: number | null; positions: number[];
  screwHoles: boolean; screwDiameter: number | null; screwDepth: number | null; screwSpacing: number | null; screwOffset: number | null;
  tool: string | null; screwTool: string | null;
};
type Preset = { id: string; name: string; kind: string; params: Params; notes: string | null; active: boolean; missing: string[]; updatedAt: string };
type Tool = { id: string; name: string; position: number; diameterMm: string };

const EDGES: [string, string][] = [
  ['x0', 'Lado do comprimento (x = 0)'], ['xW', 'Lado do comprimento (x = largura)'],
  ['y0', 'Lado da largura (y = 0)'], ['yL', 'Lado da largura (y = comprimento)'],
];
const txt = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v).replace('.', ','));
const val = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));

/** Biblioteca de usinagens padrão (portas com 2, 3 e 4 dobradiças): medidas reais da empresa, editáveis. */
export default function Presets() {
  const { can } = useAuth();
  const list = useLoad<Preset[]>(() => api.get('/usinagens-padrao'), []);
  const [sel, setSel] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const cur = list.data?.find((p) => p.id === sel) ?? null;
  useEffect(() => { if (!sel && list.data?.length) setSel(list.data[0].id); }, [list.data, sel]);
  return (
    <div>
      <div className="page-head">
        <div>
          <div className="crumb"><Link to="/lotes">Lotes</Link> › Usinagens padrão</div>
          <h1>Usinagens padrão</h1>
          <p className="muted">Furações que se repetem (portas com dobradiças). Ao escolher uma no lote manual ou no editor de usinagens da peça, os furos são calculados sozinhos para o tamanho da peça.</p>
        </div>
        {can('machines.manage') && <button className="primary" onClick={() => { setCreating(true); setSel(null); }}>+ Nova usinagem padrão</button>}
      </div>
      <ErrorBox error={list.error} />
      <Loading show={list.loading && !list.data} />
      <div className="pr-layout">
        <div className="panel pr-list">
          {(list.data ?? []).map((p) => (
            <button key={p.id} className={`pr-item${p.id === sel ? ' on' : ''}`} onClick={() => { setSel(p.id); setCreating(false); }}>
              <b>{p.name}</b>
              {p.missing.length ? <span className="badge warn">Falta preencher</span> : <span className="badge ok">Pronta para usar</span>}
              {!p.active && <span className="badge">Desativada</span>}
            </button>
          ))}
        </div>
        <div className="panel">
          {creating ? (
            <Editor key="new" canEdit={can('machines.manage')} onSaved={(p) => { setCreating(false); list.reload(); setSel(p.id); }} />
          ) : cur ? (
            <Editor key={cur.id + cur.updatedAt} preset={cur} canEdit={can('machines.manage')} onSaved={() => list.reload()} />
          ) : <p className="muted">Escolha uma usinagem padrão.</p>}
        </div>
      </div>
    </div>
  );
}

function Editor({ preset, canEdit, onSaved }: { preset?: Preset; canEdit: boolean; onSaved: (p: Preset) => void }) {
  const p0 = preset?.params ?? { hinges: 2, face: null, edge: null, cupDiameter: null, cupDepth: null, edgeDistance: null, positionMode: 'distribuir', endDistance: null, positions: [], screwHoles: false, screwDiameter: null, screwDepth: null, screwSpacing: null, screwOffset: null, tool: null, screwTool: null } as Params;
  const [name, setName] = useState(preset?.name ?? '');
  const [notes, setNotes] = useState(preset?.notes ?? '');
  const [active, setActive] = useState(preset?.active ?? true);
  const [f, setF] = useState<Record<string, any>>({
    ...p0,
    cupDiameter: txt(p0.cupDiameter), cupDepth: txt(p0.cupDepth), edgeDistance: txt(p0.edgeDistance), endDistance: txt(p0.endDistance),
    screwDiameter: txt(p0.screwDiameter), screwDepth: txt(p0.screwDepth), screwSpacing: txt(p0.screwSpacing), screwOffset: txt(p0.screwOffset),
    positions: p0.positions.map(txt).join('; '), face: p0.face ?? '', edge: p0.edge ?? '', tool: p0.tool ?? '', screwTool: p0.screwTool ?? '',
  });
  const [sample, setSample] = useState({ length: '700', width: '400', thickness: '15' });
  const [tools, setTools] = useState<Tool[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pv, setPv] = useState<{ face: 'A' | 'B'; machining: any } | null>(null);
  const [pvErr, setPvErr] = useState<string | null>(null);
  useEffect(() => {
    api.get('/machines/default').then((m: any) => api.get(`/machines/${m.id}`))
      .then((m: any) => setTools((m.tools ?? []).filter((t: any) => t.position && t.active !== false).sort((a: any, b: any) => a.position - b.position)))
      .catch(() => setTools([]));
  }, []);
  const params = () => ({
    hinges: Number(f.hinges), face: f.face || null, edge: f.edge || null, positionMode: f.positionMode,
    cupDiameter: val(f.cupDiameter), cupDepth: val(f.cupDepth), edgeDistance: val(f.edgeDistance), endDistance: val(f.endDistance),
    positions: String(f.positions).split(/[;\s]+/).map((s) => s.trim()).filter(Boolean).map((s) => Number(s.replace(',', '.'))),
    screwHoles: !!f.screwHoles, screwDiameter: val(f.screwDiameter), screwDepth: val(f.screwDepth), screwSpacing: val(f.screwSpacing), screwOffset: val(f.screwOffset),
    tool: f.tool || null, screwTool: f.screwTool || null,
  });
  const set = (k: string, v: any) => { setF({ ...f, [k]: v }); setOk(false); };
  // Desenho atualizado conforme preenche (a mesma conta do servidor).
  useEffect(() => {
    const t = window.setTimeout(() => {
      api.post<{ face: 'A' | 'B'; machining: any }>('/usinagens-padrao/previa', { params: params(), ...sample })
        .then((r) => { setPv(r); setPvErr(null); })
        .catch((e) => { setPv(null); setPvErr((e as Error).message); });
    }, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f, sample]);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const body = { name, notes, active, params: params() };
      const r = preset ? await api.put<Preset>(`/usinagens-padrao/${preset.id}`, body) : await api.post<Preset>('/usinagens-padrao', body);
      setOk(true);
      onSaved(r);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const num = (k: string, label: string, hint?: string) => (
    <label className="f">{label}<input value={f[k]} disabled={!canEdit} inputMode="decimal" onChange={(e) => set(k, e.target.value)} placeholder="mm" />{hint && <span className="muted small">{hint}</span>}</label>
  );
  const toolSel = (k: string) => (
    <select value={f[k]} disabled={!canEdit} onChange={(e) => set(k, e.target.value)}>
      <option value="">Automática (broca do diâmetro)</option>
      {tools.map((t) => <option key={t.id} value={t.id}>T{t.position} · {t.name} (Ø {String(Number(t.diameterMm)).replace('.', ',')})</option>)}
    </select>
  );
  return (
    <div>
      <fieldset disabled={!canEdit} className="pr-form">
        <div className="form-grid">
          <label className="f span2">Nome *<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Porta com 3 dobradiças" /></label>
          <label className="f">Quantidade de dobradiças<select value={f.hinges} onChange={(e) => set('hinges', Number(e.target.value))}>{[1, 2, 3, 4, 5, 6].map((x) => <option key={x}>{x}</option>)}</select></label>
        </div>
        <h3>Caneca da dobradiça</h3>
        <div className="form-grid">
          {num('cupDiameter', 'Diâmetro da furação (mm) *')}
          {num('cupDepth', 'Profundidade (mm) *')}
          {num('edgeDistance', 'Distância da borda até o centro (mm) *')}
          <label className="f">Tipo de usinagem (face) *
            <select value={f.face} onChange={(e) => set('face', e.target.value)}>
              <option value="">— escolher —</option><option value="A">Furo na face A (de cima na CNC)</option><option value="B">Furo na face B (de baixo; vai para "Usinar do outro lado")</option>
            </select>
          </label>
          <label className="f">Borda das dobradiças *
            <select value={f.edge} onChange={(e) => set('edge', e.target.value)}><option value="">— escolher —</option>{EDGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
          <label className="f">Ferramenta da CNC{toolSel('tool')}</label>
        </div>
        <h3>Posição das dobradiças</h3>
        <div className="form-grid">
          <label className="f">Como posicionar
            <select value={f.positionMode} onChange={(e) => set('positionMode', e.target.value)}>
              <option value="distribuir">Distância das pontas e o resto dividido por igual</option>
              <option value="medidas">Digitar a posição de cada uma</option>
            </select>
          </label>
          {f.positionMode === 'distribuir'
            ? num('endDistance', 'Distância das pontas até a 1ª e a última (mm) *')
            : <label className="f">Posições (mm a partir da ponta 0) *<input value={f.positions} onChange={(e) => set('positions', e.target.value)} placeholder="Ex.: 100; 350; 600" /><span className="muted small">{f.hinges} valor(es), separados por ;</span></label>}
        </div>
        <label className="row" style={{ gap: 8, margin: '12px 0 6px' }}><input type="checkbox" checked={!!f.screwHoles} onChange={(e) => set('screwHoles', e.target.checked)} style={{ width: 'auto' }} /> Furos de fixação ao lado da caneca</label>
        {f.screwHoles && (
          <div className="form-grid">
            {num('screwDiameter', 'Diâmetro (mm) *')}
            {num('screwDepth', 'Profundidade (mm) *')}
            {num('screwSpacing', 'Distância entre as furações (mm) *', 'Os 2 furos ficam centrados na caneca, ao longo da borda')}
            {num('screwOffset', 'Recuo a partir do centro da caneca (mm) *', 'Para dentro da porta (negativo = para a borda)')}
            <label className="f">Ferramenta da CNC{toolSel('screwTool')}</label>
          </div>
        )}
        <label className="f" style={{ marginTop: 10 }}>Observação<input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: dobradiça com amortecedor da marca X" /></label>
        {preset && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} style={{ width: 'auto' }} /> Ativa (aparece para escolher)</label>}
      </fieldset>
      <ErrorBox error={err} />
      {ok && <div className="alert ok">Salvo. As próximas peças que usarem esta usinagem já saem com as medidas novas (lotes já criados não mudam).</div>}
      {canEdit && <div className="row" style={{ marginTop: 10 }}><button className="primary" disabled={busy || !name.trim()} onClick={save}>{busy ? 'Salvando…' : 'Salvar usinagem padrão'}</button></div>}

      <h3 style={{ marginTop: 20 }}>Conferir numa peça de exemplo</h3>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <label className="f">Comprimento<input value={sample.length} onChange={(e) => setSample({ ...sample, length: e.target.value })} style={{ width: 90 }} /></label>
        <label className="f">Largura<input value={sample.width} onChange={(e) => setSample({ ...sample, width: e.target.value })} style={{ width: 90 }} /></label>
        <label className="f">Espessura<input value={sample.thickness} onChange={(e) => setSample({ ...sample, thickness: e.target.value })} style={{ width: 70 }} /></label>
      </div>
      {pvErr && <div className="alert warn">{pvErr}</div>}
      {pv && <PieceDrawing L={Number(sample.length)} W={Number(sample.width)} machining={pv.machining} face={pv.face} />}
      <p className="muted small">Nenhuma medida vem preenchida: use as medidas reais da dobradiça e do gabarito da empresa. Para referência, num lote do Speedy (lote 76) as canecas vieram com Ø 35 mm, 13,5 mm de fundo, centro a 22,5 mm da borda, na face B.</p>
    </div>
  );
}
