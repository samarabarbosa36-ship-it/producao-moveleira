import { useEffect, useState } from 'react';
import { api, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';

const TOOL_TYPES: [string, string, string][] = [
  ['BROCA', 'Broca', 'red'],
  ['FURO', 'Furo', 'red'],
  ['RASGO', 'Rasgo', 'blue'],
  ['CORTE', 'Corte', 'green'],
  ['CONTORNO', 'Contorno', 'purple'],
];
const TYPE = Object.fromEntries(TOOL_TYPES.map(([k, l, c]) => [k, { l, c }]));
const DEFAULT_KINDS: [string, string][] = [['FURO', 'Fresa de furo'], ['RASGO', 'Fresa de rasgo'], ['CORTE', 'Fresa de corte'], ['CONTORNO', 'Fresa de contorno']];
const ALIGN: [string, string][] = [['INTERNO', 'Interno'], ['CENTRO', 'Centro'], ['EXTERNO', 'Externo']];
const CORNERS: [string, string][] = [
  ['INFERIOR_ESQUERDO', 'Inferior esquerdo'], ['INFERIOR_DIREITO', 'Inferior direito'],
  ['SUPERIOR_ESQUERDO', 'Superior esquerdo'], ['SUPERIOR_DIREITO', 'Superior direito'],
];
// Campos de usinagem guardados como estão no Dinabox, para a futura exportação para a CNC.
const MACHINING: [string, string, 'text' | 'bool' | string[]][] = [
  ['usinagemDoisLados', 'Usinagem nos dois lados da peça', 'bool'],
  ['ladoPadrao', 'Lado padrão para usinagens', ['Automático', 'A', 'B']],
  ['ordemUsinagens', 'Ordem das usinagens', ['Altura', 'Largura']],
  ['nomeArquivo', 'Nome do arquivo', 'text'],
  ['origemX', 'Origem do eixo X', 'text'],
  ['origemY', 'Origem do eixo Y', 'text'],
  ['origemZ', 'Origem do eixo Z', 'text'],
  ['sentidoZ', 'Sentido do eixo Z', ['Positivo', 'Negativo']],
  ['sequencia', 'Sequência de operações', 'text'],
  ['sentidoChapa', 'Sentido da chapa', ['Vertical', 'Horizontal']],
  ['deslocamentoX', 'Deslocamento X (mm)', 'text'],
  ['deslocamentoY', 'Deslocamento Y (mm)', 'text'],
  ['espelharHorizontal', 'Espelhar horizontalmente', 'bool'],
  ['espelharVertical', 'Espelhar verticalmente', 'bool'],
  ['prioridadeRetalhos', 'Prioridade de corte dos retalhos', ['Menor para o maior', 'Maior para o menor']],
];

type Tab = 'info' | 'otimizacao' | 'usinagem' | 'ferramentas';

export const MACHINE_KINDS: [string, string][] = [
  ['NESTING_CNC', 'Nesting CNC'], ['SECCIONADORA', 'Seccionadora'], ['GUILHOTINA', 'Guilhotina'],
  ['COLADEIRA', 'Coladeira de borda'], ['FURADEIRA', 'Furadeira'], ['OUTRA', 'Outra'],
];
const KIND = Object.fromEntries(MACHINE_KINDS);

/** Desenho simples de cada tipo de máquina (sem imagem de fabricante). */
function MachinePic({ kind }: { kind: string }) {
  const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg viewBox="0 0 160 100" className="mc-pic" aria-hidden>
      {kind === 'NESTING_CNC' && <><rect x="20" y="52" width="120" height="30" rx="3" {...S} /><path d="M28 82v12M132 82v12M20 52l10-12h100l10 12" {...S} /><rect x="70" y="14" width="22" height="26" rx="2" {...S} /><path d="M81 40v10M40 34h80" {...S} /><rect x="4" y="40" width="12" height="34" rx="2" {...S} /></>}
      {kind === 'SECCIONADORA' && <><rect x="10" y="50" width="140" height="16" rx="2" {...S} /><path d="M20 66v26M140 66v26M10 40h140M78 20v30M70 20h16" {...S} /><circle cx="78" cy="58" r="6" {...S} /></>}
      {kind === 'GUILHOTINA' && <><path d="M15 55h130l-10 12H25zM25 67v26M135 67v26M30 55l-8-18h40l-6 18M100 55l6-18h34l-8 18" {...S} /><rect x="64" y="22" width="34" height="14" rx="2" {...S} /></>}
      {kind === 'COLADEIRA' && <><rect x="10" y="44" width="140" height="28" rx="3" {...S} /><path d="M20 72v20M140 72v20M10 56h140" {...S} /><circle cx="40" cy="36" r="8" {...S} /><circle cx="80" cy="36" r="8" {...S} /><circle cx="120" cy="36" r="8" {...S} /></>}
      {kind === 'FURADEIRA' && <><rect x="20" y="58" width="120" height="14" rx="2" {...S} /><path d="M30 72v20M130 72v20M40 20h80M50 20v24M80 20v24M110 20v24M46 44h8M76 44h8M106 44h8" {...S} /></>}
      {kind === 'OUTRA' && <><rect x="30" y="30" width="100" height="50" rx="6" {...S} /><circle cx="80" cy="55" r="12" {...S} /><path d="M40 80v12M120 80v12" {...S} /></>}
    </svg>
  );
}

/** Máquinas da fábrica em cartões (como no Dinabox). A padrão é a usada no plano de corte e no G-code. */
function MachineGallery({ list, current, edit, onPick, onChanged }: { list: any[]; current: string; edit: boolean; onPick: (id: string) => void; onChanged: (id?: string) => void }) {
  const [add, setAdd] = useState<{ name: string; kind: string; copy: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const create = async () => {
    setErr(null);
    try {
      const r = await api.post<any>('/machines', { name: add!.name, kind: add!.kind, copyToolsFrom: add!.copy || undefined });
      setAdd(null);
      onChanged(r.id);
    } catch (e) { setErr((e as Error).message); }
  };
  const makeDefault = async (id: string) => {
    setErr(null);
    try { await api.patch(`/machines/${id}`, { isDefault: true }); onChanged(id); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="mc-gallery">
      <ErrorBox error={err} />
      <div className="mc-cards">
        {list.map((x) => (
          <div key={x.id} className={`mc-card${x.id === current ? ' on' : ''}${x.isDefault ? ' def' : ''}`} onClick={() => onPick(x.id)} role="button" tabIndex={0}>
            <div className="mc-name">{x.name}</div>
            <MachinePic kind={x.kind ?? 'NESTING_CNC'} />
            <div className="mc-kind">{KIND[x.kind] ?? x.kind}</div>
            <div className="muted small">{x._count?.tools ?? 0} ferramenta(s)</div>
            {x.isDefault ? <span className="mc-default">★ Padrão</span> : edit && <button className="small" onClick={(e) => { e.stopPropagation(); makeDefault(x.id); }}>Definir como padrão</button>}
          </div>
        ))}
        {edit && (
          <button className="mc-card mc-add" onClick={() => setAdd({ name: '', kind: 'NESTING_CNC', copy: '' })}>
            <span className="mc-plus">＋</span>Adicionar máquina
          </button>
        )}
      </div>
      <p className="muted small">A máquina <b>padrão</b> (★) é a usada no plano de corte e no G-code. Clique numa máquina para ver e mudar as configurações dela.</p>
      {add && (
        <Modal title="Adicionar máquina" onClose={() => setAdd(null)} actions={<><button onClick={() => setAdd(null)}>✕ Cancelar</button><button className="primary" disabled={!add.name.trim()} onClick={create}>Adicionar</button></>}>
          <ErrorBox error={err} />
          <label className="f">Nome da máquina<input value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} placeholder="Ex.: Guilhotina Usikraft" autoFocus /></label>
          <label className="f">Tipo
            <select value={add.kind} onChange={(e) => setAdd({ ...add, kind: e.target.value })}>{MACHINE_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
          <label className="f">Ferramentas
            <select value={add.copy} onChange={(e) => setAdd({ ...add, copy: e.target.value })}>
              <option value="">Começar sem ferramentas</option>
              {list.map((x) => <option key={x.id} value={x.id}>Copiar as ferramentas da {x.name}</option>)}
            </select>
          </label>
          <p className="muted small">Chapa, refilo, fresa e retalho mínimo começam iguais aos da máquina padrão. Dá para mudar depois.</p>
        </Modal>
      )}
    </div>
  );
}

// Mesmos padrões de apps/api/src/cutting/gcode.ts (LACUT_DEFAULTS), conferidos na configuração da CNC no Lacut.
const GCODE: [string, string, number][] = [
  ['smallMaxSideMm', 'Peça pequena: largura menor que (mm, 0 = não usar)', 150],
  ['smallMaxAreaM2', 'Peça pequena: área menor que (m², 0 = não usar)', 0.09],
  ['safeZ', 'Z seguro', 50],
  ['approachAboveMm', 'Z rápido (acima da chapa)', 1],
  ['minZ', 'Max Z menos (furo passante)', -1],
  ['cutZ', 'Z do corte passante', -0.2],
  ['skinZ', 'Pele da peça pequena na 1ª passada (Z)', 1],
  ['drillFeed', 'Avanço da furação', 3000],
  ['rampFeed', 'Avanço da rampa', 4000],
  ['cutFeed', 'Avanço do corte', 10000],
  ['smallSkinFeed', 'Avanço da 1ª passada (peça pequena)', 12000],
  ['smallCutFeed', 'Avanço do acabamento (peça pequena)', 8000],
  ['grooveFeed', 'Avanço do rasgo', 12000],
  ['rampLengthMm', 'Comprimento da rampa (mm)', 50],
  ['toolCutLengthMm', 'Comprimento de corte da fresa fina, até 7 mm (mm). Material mais grosso não gera G-code. Se o nome da ferramenta tiver a medida (ex.: 6x20), vale a do nome', 20],
  ['skinAll', 'Chapa toda em duas passadas, para nenhum pedaço se soltar com a fresa cortando fundo (1 = sim, 0 = só as peças pequenas, como o Lacut)', 1],
  ['commonCut', 'Corte único na linha entre peças vizinhas (1 = sim, 0 = não)', 1],
  ['leftoverCut', 'Cortar toda a sobra em retângulos, sem L (1 = sim, 0 = só os retalhos do plano)', 1],
  ['optimizeOrder', 'Ordem de corte otimizada, menos deslocamento no ar (1 = sim, 0 = não). Ligue só depois de conferir a simulação e o Simulate', 0],
  ['secondSideX0', 'Usinar do outro lado: canto da peça em X (mm a partir do zero)', 20],
  ['secondSideY0', 'Usinar do outro lado: canto da peça em Y (mm a partir do zero)', 20],
  ['cavaEdgeMm', 'Puxador cava: centro da cava até a borda (mm, Aspire: 45)', 45],
  ['cavaEndOffsetMm', 'Puxador cava: ajuste extra nas pontas (mm; 0 = medidas iguais ao vetor do Aspire)', 0],
  ['cavaRenteOutMm', 'Puxador cava rente: o caminho começa este tanto fora da peça (mm)', 50],
  ['cavaDepthMm', 'Puxador cava: fundo abaixo do topo (mm, Aspire: 9,8)', 9.8],
  ['cavaRoughTool', 'Puxador cava: posição (T) da fresa de desbaste 8 mm', 16],
  ['cavaFinishTool', 'Puxador cava: posição (T) da ferramenta de cava', 5],
  ['cavaFinishOffsetMm', 'Puxador cava: acabamento a ± mm da linha de centro (Aspire: 20,1)', 20.1],
  ['cavaPlungeFeed', 'Puxador cava: avanço do mergulho e da rampa', 2500],
  ['cavaRoughFeed', 'Puxador cava: avanço do desbaste', 8500],
  ['cavaFinishFeed', 'Puxador cava: avanço do acabamento', 5000],
];

export default function MachineSettings() {
  const { can } = useAuth();
  const edit = can('machines.manage');
  const machines = useLoad(() => api.get<any[]>('/machines'), []);
  const [m, setM] = useState<any | null>(null);
  const [tab, setTab] = useState<Tab>('info');
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [toolEdit, setToolEdit] = useState<any | null>(null);
  const [applyMats, setApplyMats] = useState(false);

  const load = async (id: string) => setM(await api.get(`/machines/${id}`));
  useEffect(() => {
    if (machines.data && !m) load((machines.data.find((x) => x.isDefault) ?? machines.data[0]).id).catch((e) => setErr((e as Error).message));
  }, [machines.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (id: string) => {
    if (dirty && !window.confirm('Há mudanças não salvas nesta máquina. Trocar mesmo assim?')) return;
    setDirty(false); setOk(null); setTab('info'); setToolEdit(null);
    load(id).catch((e) => setErr((e as Error).message));
  };
  const changed = async (id?: string) => { machines.reload(); if (id) pick(id); };
  const remove = async () => {
    if (!window.confirm(`Excluir a máquina ${m.name} e as ferramentas dela?`)) return;
    setErr(null);
    try {
      await api.del(`/machines/${m.id}`);
      setM(null);
      setDirty(false);
      machines.reload();
    } catch (e) { setErr((e as Error).message); }
  };

  if (machines.error) return <ErrorBox error={machines.error} />;
  if (!m || !machines.data) return <Loading show />;

  const set = (k: string, v: unknown) => { setM({ ...m, [k]: v }); setDirty(true); setOk(null); };
  const setMach = (k: string, v: unknown) => set('machining', { ...m.machining, [k]: v });
  const save = async () => {
    setErr(null);
    try {
      const { tools, id, createdAt, updatedAt, ...body } = m;
      const r = await api.patch<any>(`/machines/${id}`, { ...body, applyToMaterials: applyMats });
      setDirty(false);
      setApplyMats(false);
      setOk(r.materialsUpdated !== undefined ? `Salvo e aplicado a ${r.materialsUpdated} material(is).` : 'Configurações salvas.');
      await load(id);
      machines.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const inp = (k: string, label: string, props: Record<string, unknown> = {}) => (
    <label className="f">{label}<input value={m[k] ?? ''} disabled={!edit} onChange={(e) => set(k, e.target.value)} {...props} /></label>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Máquinas e ferramentas</h1>
          <p className="muted">Todas as máquinas da fábrica. A padrão (★) define o plano de corte, o G-code e os materiais novos.</p>
        </div>
      </div>
      <MachineGallery list={machines.data} current={m.id} edit={edit} onPick={pick} onChanged={changed} />
      <div className="page-head" style={{ marginTop: 18 }}>
        <div>
          <h2 style={{ margin: 0 }}>{m.name} <span className="muted small">· {KIND[m.kind] ?? m.kind}{m.isDefault ? ' · ★ padrão' : ''}</span></h2>
        </div>
        <div className="row" style={{ alignItems: 'center' }}>
          {dirty && <span className="badge warn">não salvo</span>}
          {ok && <span className="badge ok">{ok}</span>}
          {edit && tab !== 'ferramentas' && <button className="primary" onClick={save} disabled={!dirty}>💾 Salvar</button>}
        </div>
      </div>
      <div className="seg">
        {([['info', 'Informações'], ['otimizacao', 'Otimização'], ['usinagem', 'Usinagem'], ['ferramentas', `Ferramentas (${m.tools.length})`]] as [Tab, string][]).map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); setToolEdit(null); }}>{l}</button>
        ))}
      </div>
      <ErrorBox error={err} />

      {tab === 'info' && (
        <div className="card">
          <h2>Detalhes</h2>
          <div className="form-grid">
            {inp('name', 'Nome da máquina')}
            <label className="f">Tipo
              <select value={m.kind ?? 'NESTING_CNC'} disabled={!edit} onChange={(e) => set('kind', e.target.value)}>{MACHINE_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </label>
            {inp('manufacturer', 'Fabricante')}
            {inp('model', 'Modelo')}
          </div>
          <div className="form-grid" style={{ marginTop: 12 }}>
            {inp('axisXMm', 'Eixo X (mm)', { inputMode: 'decimal' })}
            {inp('axisYMm', 'Eixo Y (mm)', { inputMode: 'decimal' })}
            {inp('axisZMm', 'Eixo Z (mm)', { inputMode: 'decimal' })}
          </div>
          <label className="f" style={{ marginTop: 12 }}>Observações<textarea rows={3} value={m.notes ?? ''} disabled={!edit} onChange={(e) => set('notes', e.target.value)} /></label>
          {edit && !m.isDefault && <button className="danger" style={{ marginTop: 12 }} onClick={remove}>Excluir esta máquina</button>}
        </div>
      )}

      {tab === 'otimizacao' && (
        <div className="card">
          <h2>Padrões de corte</h2>
          <p className="muted small">Todo material novo já nasce com esta chapa, refilo e fresa. Materiais já cadastrados não mudam; para mudar um deles, edite em Materiais.</p>
          <div className="form-grid">
            {inp('sheetLengthMm', 'Chapa: comprimento (mm)', { inputMode: 'decimal' })}
            {inp('sheetWidthMm', 'Chapa: largura (mm)', { inputMode: 'decimal' })}
            {inp('marginMm', 'Margem do refilo (mm)', { inputMode: 'decimal' })}
            {inp('kerfMm', 'Fresa de corte / espaço entre peças (mm)', { inputMode: 'decimal' })}
          </div>
          {edit && (
            <label className="switch" style={{ marginTop: 12 }}>
              <input type="checkbox" checked={applyMats} onChange={(e) => { setApplyMats(e.target.checked); setDirty(true); setOk(null); }} />
              Ao salvar, aplicar refilo e fresa também a todos os materiais já cadastrados (e a chapa aos que já têm chapa)
            </label>
          )}
          <h3 style={{ marginTop: 18 }}>Retalhos</h3>
          <label className="switch"><input type="checkbox" checked={m.useOffcuts} disabled={!edit} onChange={(e) => set('useOffcuts', e.target.checked)} /> Trabalhar com retalhos</label>
          <div className="form-grid" style={{ marginTop: 8 }}>
            {inp('minOffcutLengthMm', 'Comprimento mínimo do retalho (mm)', { inputMode: 'decimal' })}
            {inp('minOffcutWidthMm', 'Largura mínima do retalho (mm)', { inputMode: 'decimal' })}
            <label className="f">Ponto de origem (X,Y)
              <select value={m.originCorner} disabled={!edit} onChange={(e) => set('originCorner', e.target.value)}>
                {CORNERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
          </div>
        </div>
      )}

      {tab === 'usinagem' && (
        <div className="card">
          <h2>Configurações de usinagem</h2>
          <h3>G-code (botão ⚙ G-code no plano de corte)</h3>
          <p className="muted small">Valores iguais aos da configuração da CNC no Lacut. Mude só se mudar lá também.</p>
          <div className="form-grid">
            {GCODE.map(([k, label, def]) => {
              const g = m.machining?.gcode ?? {};
              return (
                <label key={k} className="f">{label}
                  <input type="number" step="any" value={g[k] ?? def} disabled={!edit}
                    onChange={(e) => setMach('gcode', { ...g, [k]: e.target.value === '' ? def : Number(e.target.value) })} />
                </label>
              );
            })}
          </div>
          <h3>Outros campos (copiados do Dinabox, ainda não usados)</h3>
          <div className="form-grid">
            {MACHINING.map(([k, label, kind]) => {
              const v = m.machining?.[k];
              if (kind === 'bool') return <label key={k} className="switch"><input type="checkbox" checked={!!v} disabled={!edit} onChange={(e) => setMach(k, e.target.checked)} /> {label}</label>;
              if (Array.isArray(kind)) {
                return (
                  <label key={k} className="f">{label}
                    <select value={v ?? ''} disabled={!edit} onChange={(e) => setMach(k, e.target.value)}>
                      {!kind.includes(v) && <option value={v ?? ''}>{v ?? '—'}</option>}
                      {kind.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  </label>
                );
              }
              return <label key={k} className={`f ${k === 'nomeArquivo' || k === 'sequencia' ? 'span2' : ''}`}>{label}<input value={v ?? ''} disabled={!edit} onChange={(e) => setMach(k, e.target.value)} /></label>;
            })}
          </div>
        </div>
      )}

      {tab === 'ferramentas' && !toolEdit && <Tools machine={m} edit={edit} onEdit={setToolEdit} />}
      {tab === 'ferramentas' && toolEdit && (
        <ToolForm machineId={m.id} tool={toolEdit} edit={edit} onClose={() => setToolEdit(null)} onSaved={async () => { setToolEdit(null); await load(m.id); }} />
      )}
    </>
  );
}

const SHAPES: [string, string][] = [
  ['RETA', 'Fresa Reta'], ['ESFERICA', 'Fresa Esférica'], ['V_BIT', 'Fresa V-Bit'], ['CHANFRO', 'Fresa Chanfro'], ['PERFIL', 'Fresa de Perfil'],
  ['BROCA', 'Broca'], ['RASGO', 'Fresa de Rasgo'], ['INVERTIDA', 'Fresa Invertida'], ['T_SLOT', 'Fresa T-Slot'], ['ARREDONDAMENTO', 'Fresa de Arredondamento'],
];

function ToolCard({ t, label, onClick }: { t: any; label?: string; onClick: () => void }) {
  const ty = TYPE[t.type];
  return (
    <button className="tool-card" onClick={onClick}>
      <div className="tool-name">{label ?? t.name}</div>
      <div className="tool-mid">
        <span className="tool-ico">{t.type === 'CORTE' || t.type === 'CONTORNO' ? '▮' : '▼'}</span>
        <div>
          <div className="tool-d">Ø {fmtMm(t.diameterMm)} mm</div>
          <span className={`tag ${ty.c}`}>{ty.l}</span>{t.shape && <span className="small muted"> {SHAPES.find(([k]) => k === t.shape)?.[1]}</span>}
        </div>
        {t.position !== null && <span className="tool-pos">#{t.position}</span>}
      </div>
      <dl>
        <dt>RPM</dt><dd>{t.rpm ?? '—'}</dd>
        <dt>Avanço</dt><dd>{t.feed ?? '—'}</dd>
        <dt>Mergulho</dt><dd>{t.plunge ?? '—'}</dd>
      </dl>
      {label && label.toLowerCase() !== t.name.toLowerCase() && <div className="muted small">{t.name}</div>}
    </button>
  );
}

function Tools({ machine, edit, onEdit }: { machine: any; edit: boolean; onEdit: (t: any) => void }) {
  const [view, setView] = useState<'cards' | 'list'>('cards');
  const defaults = DEFAULT_KINDS.map(([k, l]) => [l, machine.tools.find((t: any) => t.defaultFor === k)] as const);
  const custom = machine.tools.filter((t: any) => !t.defaultFor);
  return (
    <>
      <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 12 }}>
        <button onClick={() => setView(view === 'cards' ? 'list' : 'cards')}>{view === 'cards' ? '☰ Ver em lista' : '▦ Ver em cartões'}</button>
        {edit && <button className="primary" onClick={() => onEdit({})}>+ Adicionar ferramenta</button>}
      </div>
      {view === 'cards' ? (
        <>
          <div className="card">
            <h2><span className="bar orange" />Ferramentas padrão</h2>
            <p className="muted small">Usadas por padrão em cada tipo de operação. Para trocar, abra outra ferramenta e marque "padrão para".</p>
            <div className="tool-grid">
              {defaults.map(([l, t]) => (t ? <ToolCard key={l} t={t} label={l} onClick={() => onEdit(t)} /> : <div key={l} className="tool-card empty">{l}: nenhuma</div>))}
            </div>
          </div>
          <div className="card">
            <h2><span className="bar green" />Ferramentas personalizadas ({custom.length})</h2>
            <div className="tool-grid">
              {custom.map((t: any) => <ToolCard key={t.id} t={t} onClick={() => onEdit(t)} />)}
              {edit && <button className="tool-card add" onClick={() => onEdit({})}>＋<span>Nova ferramenta</span></button>}
            </div>
          </div>
        </>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>#</th><th>Nome</th><th>Tipo</th><th className="num">Ø (mm)</th><th>Alinhamento</th><th className="num">RPM</th><th className="num">Desloc.</th><th className="num">Mergulho</th><th className="num">Ataque</th><th>Padrão para</th></tr></thead>
            <tbody>
              {machine.tools.map((t: any) => (
                <tr key={t.id} className="click" onClick={() => onEdit(t)}>
                  <td>{t.position ?? ''}</td><td><b>{t.name}</b></td><td><span className={`tag ${TYPE[t.type].c}`}>{TYPE[t.type].l}</span></td>
                  <td className="num">{fmtMm(t.diameterMm)}</td><td>{ALIGN.find(([k]) => k === t.alignment)?.[1]}</td>
                  <td className="num">{t.rpm ?? ''}</td><td className="num">{t.rapid ?? ''}</td><td className="num">{t.plunge ?? ''}</td><td className="num">{t.feed ?? ''}</td>
                  <td>{DEFAULT_KINDS.find(([k]) => k === t.defaultFor)?.[1] ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function ToolForm({ machineId, tool, edit, onClose, onSaved }: { machineId: string; tool: any; edit: boolean; onClose: () => void; onSaved: () => void }) {
  const isNew = !tool.id;
  const [f, setF] = useState<Record<string, any>>({
    name: tool.name ?? 'Nova ferramenta', type: tool.type ?? 'BROCA', code: tool.code ?? '', position: tool.position ?? '',
    diameterMm: tool.diameterMm !== undefined ? String(Number(tool.diameterMm)) : '6', condition: tool.condition ?? '',
    // Ferramenta nova começa com os valores do Dinabox; uma existente mostra só o que está gravado.
    rpm: isNew ? 10000 : tool.rpm ?? '', rapid: isNew ? 1000 : tool.rapid ?? '', plunge: isNew ? 500 : tool.plunge ?? '', feed: isNew ? 2000 : tool.feed ?? '',
    alignment: tool.alignment ?? 'CENTRO', alignmentOffsetMm: tool.alignmentOffsetMm !== undefined ? String(Number(tool.alignmentOffsetMm)) : '0',
    passes: tool.passes ?? 1, zEndMm: tool.zEndMm !== undefined ? String(Number(tool.zEndMm)) : '0', defaultFor: tool.defaultFor ?? '', shape: tool.shape ?? '', notes: tool.notes ?? '',
  });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setErr(null);
    const body = { ...f, defaultFor: f.defaultFor || null, position: f.position === '' ? null : f.position };
    try {
      if (isNew) await api.post(`/machines/${machineId}/tools`, body);
      else await api.patch(`/machines/${machineId}/tools/${tool.id}`, body);
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const remove = async () => {
    if (!window.confirm(`Excluir a ferramenta "${tool.name}"?`)) return;
    try {
      await api.del(`/machines/${machineId}/tools/${tool.id}`);
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const speed = (k: string, label: string, hint: string, unit: string) => (
    <label className="f speed">{label}
      <span className="with-unit"><input value={f[k]} disabled={!edit} inputMode="numeric" onChange={set(k)} /><em>{unit}</em></span>
      <span className="muted small">{hint}</span>
    </label>
  );
  return (
    <>
      <div className="page-head" style={{ marginTop: 4 }}>
        <h2 style={{ margin: 0 }}>{isNew ? 'Nova ferramenta' : `Editando: ${tool.name}`}</h2>
        <div className="row">
          <button onClick={onClose}>↩ Voltar para ferramentas</button>
          {edit && !isNew && <button className="danger" onClick={remove}>🗑️ Excluir</button>}
          {edit && <button className="primary" onClick={save}>✓ Aplicar alterações</button>}
        </div>
      </div>
      <ErrorBox error={err} />
      <div className="tool-form">
        <div className="card">
          <h3>ⓘ Ferramenta</h3>
          <label className="f">Tipo de ferramenta<select value={f.type} disabled={!edit} onChange={set('type')}>{TOOL_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="f">Nome da ferramenta<input value={f.name} disabled={!edit} onChange={set('name')} /></label>
          <div className="form-grid two">
            <label className="f">Código<input value={f.code} disabled={!edit} onChange={set('code')} /></label>
            <label className="f">Posição no magazine (#)<input value={f.position} disabled={!edit} inputMode="numeric" onChange={set('position')} /></label>
          </div>
          <label className="f">Diâmetro<span className="with-unit"><input value={f.diameterMm} disabled={!edit} inputMode="decimal" onChange={set('diameterMm')} /><em>mm</em></span></label>
          <label className="f">Formato da ponta (como no Dinabox)
            <select value={f.shape} disabled={!edit} onChange={set('shape')}>
              <option value="">— não informado —</option>
              {SHAPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          {(f.shape === 'V_BIT' || f.shape === 'CHANFRO') && <p className="small muted" style={{ margin: 0 }}>V-Bit e Chanfro não podem ser padrão de Corte, Contorno ou Rasgo: só entram quando a usinagem escolher esta ferramenta.</p>}
          <label className="f">Condição de ativação<input value={f.condition} disabled={!edit} placeholder="ex.: di == 10" onChange={set('condition')} /></label>
          <label className="f">Padrão para
            <select value={f.defaultFor} disabled={!edit} onChange={set('defaultFor')}>
              <option value="">— não é padrão —</option>
              {DEFAULT_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
        </div>
        <div className="card">
          <h3>◔ Velocidades</h3>
          {speed('rpm', 'Velocidade de rotação', 'Velocidade de giro da ferramenta', 'RPM')}
          {speed('rapid', 'Velocidade de deslocamento', 'Movimento rápido sem corte', 'mm/min')}
          {speed('plunge', 'Velocidade de mergulho', 'Penetração vertical na peça', 'mm/min')}
          {speed('feed', 'Velocidade de ataque (avanço)', 'Corte durante a usinagem', 'mm/min')}
        </div>
        <div className="card">
          <h3>⚙ Parâmetros</h3>
          <div className="f">Alinhamento</div>
          <div className="align-pick">
            {ALIGN.map(([k, l]) => (
              <button key={k} type="button" disabled={!edit} className={f.alignment === k ? 'on' : ''} onClick={() => setF({ ...f, alignment: k })}>
                <span className={`align-ico ${k.toLowerCase()}`} />{l}
              </button>
            ))}
          </div>
          <label className="f">Acréscimo ao alinhamento<span className="with-unit"><input value={f.alignmentOffsetMm} disabled={!edit} inputMode="decimal" onChange={set('alignmentOffsetMm')} /><em>mm</em></span>
            <span className="muted small">Negativo move para dentro, positivo para fora.</span>
          </label>
          <label className="f">Etapas<input value={f.passes} disabled={!edit} inputMode="numeric" onChange={set('passes')} />
            <span className="muted small">Número de passadas até a profundidade total.</span>
          </label>
          <label className="f">Término do eixo Z<span className="with-unit"><input value={f.zEndMm} disabled={!edit} inputMode="decimal" onChange={set('zEndMm')} /><em>mm</em></span></label>
          <label className="f">Observações<textarea rows={2} value={f.notes} disabled={!edit} onChange={set('notes')} /></label>
        </div>
      </div>
    </>
  );
}
