import { useState } from 'react';
import { api, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';

const GRAIN: Record<string, string> = { NONE: 'Sem veio (gira livre)', LENGTH: 'No comprimento da chapa', WIDTH: 'Na largura da chapa' };

function MaterialForm({ material, machine, onClose, onSaved }: { material?: any; machine?: any; onClose: () => void; onSaved: () => void }) {
  // Material novo já vem com a chapa, o refilo e a fresa da máquina; o veio fica em branco até escolher.
  const m = material ?? (machine ? { marginMm: Number(machine.marginMm), kerfMm: Number(machine.kerfMm), sheetFormats: [{ lengthMm: machine.sheetLengthMm, widthMm: machine.sheetWidthMm }] } : {});
  const [f, setF] = useState<Record<string, any>>({
    code: m.code ?? '', name: m.name ?? '', manufacturer: m.manufacturer ?? '', supplier: m.supplier ?? '',
    color: m.color ?? '', pattern: m.pattern ?? '', thicknessMm: m.thicknessMm ?? '', unit: m.unit ?? 'chapa',
    costPerSheet: m.costPerSheet ?? '', grain: m.grain ?? '', marginMm: m.marginMm ?? '0', kerfMm: m.kerfMm ?? '0',
    stockSheets: m.stockSheets ?? 0, minStockSheets: m.minStockSheets ?? 0, notes: m.notes ?? '',
  });
  const [formats, setFormats] = useState<{ lengthMm: string; widthMm: string }[]>(
    (m.sheetFormats ?? []).map((s: any) => ({ lengthMm: String(Number(s.lengthMm)), widthMm: String(Number(s.widthMm)) })),
  );
  const [aliases, setAliases] = useState<string>((m.aliases ?? []).map((a: any) => a.alias).join('\n'));
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setError(null);
    if (!f.grain) { setError('Escolha o sentido do veio antes de salvar.'); return; }
    const body = {
      ...f,
      costPerSheet: f.costPerSheet === '' ? null : f.costPerSheet,
      sheetFormats: formats.filter((x) => x.lengthMm && x.widthMm),
      aliases: aliases.split('\n').map((a) => a.trim()).filter(Boolean),
    };
    try {
      if (material) await api.patch(`/materials/${material.id}`, body);
      else await api.post('/materials', body);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const inp = (k: string, label: string, props: Record<string, unknown> = {}) => (
    <label className="f" style={{ flex: '1 1 140px' }}>{label}<input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} /></label>
  );

  return (
    <Modal title={material ? `Editar ${material.code}` : 'Novo material'} onClose={onClose}
      actions={<><button onClick={onClose}>Cancelar</button><button className="primary" onClick={save}>Salvar</button></>}>
      <ErrorBox error={error} />
      <div className="row">{inp('code', 'Código')}{inp('name', 'Nome')}{inp('thicknessMm', 'Espessura (mm)', { inputMode: 'decimal' })}</div>
      <div className="row" style={{ marginTop: 8 }}>{inp('manufacturer', 'Fabricante')}{inp('supplier', 'Fornecedor')}{inp('color', 'Cor')}{inp('pattern', 'Padrão')}</div>
      <div className="row" style={{ marginTop: 8 }}>
        {inp('costPerSheet', 'Custo por chapa (R$)', { inputMode: 'decimal' })}
        {inp('marginMm', 'Margem de segurança (mm)', { inputMode: 'decimal' })}
        {inp('kerfMm', 'Kerf / espessura de corte (mm)', { inputMode: 'decimal' })}
        <label className="f" style={{ flex: '1 1 180px' }}>Sentido do veio
          <select value={f.grain} onChange={(e) => setF({ ...f, grain: e.target.value })} className={f.grain ? '' : 'need-select'}>
            {!f.grain && <option value="">Escolha o veio…</option>}
            {Object.entries(GRAIN).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        {inp('unit', 'Unidade')}{inp('stockSheets', 'Estoque (chapas)', { inputMode: 'numeric' })}{inp('minStockSheets', 'Estoque mínimo', { inputMode: 'numeric' })}
      </div>
      <h3 style={{ marginTop: 16 }}>Dimensões de chapa</h3>
      {formats.map((x, i) => (
        <div className="row" key={i} style={{ marginBottom: 6 }}>
          <input placeholder="Comprimento (mm)" value={x.lengthMm} onChange={(e) => setFormats(formats.map((y, j) => j === i ? { ...y, lengthMm: e.target.value } : y))} />
          <span>×</span>
          <input placeholder="Largura (mm)" value={x.widthMm} onChange={(e) => setFormats(formats.map((y, j) => j === i ? { ...y, widthMm: e.target.value } : y))} />
          <button className="link" onClick={() => setFormats(formats.filter((_, j) => j !== i))}>remover</button>
        </div>
      ))}
      <button onClick={() => setFormats([...formats, { lengthMm: '', widthMm: '' }])}>Adicionar dimensão</button>
      <h3 style={{ marginTop: 16 }}>Nomes no CSV / Speedy</h3>
      <p className="muted small">Um por linha, exatamente como aparece na coluna Material do CSV (ex.: Poente 15mm).</p>
      <textarea rows={3} style={{ width: '100%' }} value={aliases} onChange={(e) => setAliases(e.target.value)} />
      <label className="f" style={{ marginTop: 8 }}>Observações<textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
    </Modal>
  );
}

export default function Materials() {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [inactive, setInactive] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const machine = useLoad(() => api.get<any>('/machines/default'), []);
  const list = useLoad(() => api.get<any[]>(`/materials?q=${encodeURIComponent(search)}&includeInactive=${inactive}`), [search, inactive]);

  const deactivate = async (m: any) => {
    const reason = window.prompt(`Motivo para desativar ${m.code}:`);
    if (!reason) return;
    try {
      await api.del(`/materials/${m.id}`, { reason });
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const [done, setDone] = useState<string | null>(null);
  const useMachineKerf = async () => {
    if (!window.confirm(`Colocar ${fmtMm(machine.data.kerfMm)} mm de espaço entre peças em todos os materiais? Planos já feitos não mudam: refaça o plano depois.`)) return;
    try {
      const r = await api.post<any>('/materials/use-machine-kerf', {});
      setDone(`${r.updated} material(is) com ${fmtMm(r.kerfMm)} mm de espaço entre peças. Refaça o plano de corte para usar.`);
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <div className="spread">
        <h1>Materiais</h1>
        <div className="row">
          <form onSubmit={(e) => { e.preventDefault(); setSearch(q); }}><input placeholder="Código, nome ou nome no CSV" value={q} onChange={(e) => setQ(e.target.value)} /></form>
          <label className="small"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> mostrar inativos</label>
          {can('materials.manage') && machine.data && list.data?.some((m) => m.active && Number(m.kerfMm) !== Number(machine.data.kerfMm)) && (
            <button onClick={useMachineKerf} title="Muda o Kerf (espaço entre peças) de todos os materiais para o da máquina. Planos já feitos não mudam: refaça o plano.">
              Usar espaço da máquina ({fmtMm(machine.data.kerfMm)} mm) em todos
            </button>
          )}
          {can('materials.manage') && <button className="primary" onClick={() => setEditing({})}>Novo material</button>}
        </div>
      </div>
      <ErrorBox error={error ?? list.error} />
      {done && <div className="alert ok small">{done}</div>}
      <Loading show={list.loading} />
      {list.data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Código</th><th>Nome</th><th className="num">Esp. (mm)</th><th>Chapas</th><th>Veio</th><th className="num">Kerf</th><th className="num">Custo</th><th className="num">Estoque</th><th>Nomes no CSV</th><th className="num">Peças</th><th></th></tr></thead>
            <tbody>
              {list.data.map((m) => {
                const low = m.minStockSheets > 0 && m.stockSheets < m.minStockSheets;
                return (
                  <tr key={m.id} style={{ opacity: m.active ? 1 : 0.5 }}>
                    <td><b>{m.code}</b></td>
                    <td>{m.name}<div className="muted small">{[m.manufacturer, m.color, m.pattern].filter(Boolean).join(' · ')}</div></td>
                    <td className="num">{fmtMm(m.thicknessMm)}</td>
                    <td className="small">{m.sheetFormats.map((s: any) => `${fmtMm(s.lengthMm)}×${fmtMm(s.widthMm)}`).join(', ') || <span className="badge warn">sem dimensão</span>}</td>
                    <td className="small">{GRAIN[m.grain]}</td>
                    <td className="num">{fmtMm(m.kerfMm)}</td>
                    <td className="num">{m.costPerSheet ? Number(m.costPerSheet).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : ''}</td>
                    <td className="num">{m.stockSheets}{low && <span className="badge err" style={{ marginLeft: 4 }}>abaixo do mínimo</span>}</td>
                    <td className="small">{m.aliases.map((a: any) => a.alias).join(', ')}</td>
                    <td className="num">{m._count.pieces}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {can('materials.manage') && <><button className="link" onClick={() => setEditing(m)}>Editar</button>{m.active && <> · <button className="link" onClick={() => deactivate(m)}>Desativar</button></>}</>}
                    </td>
                  </tr>
                );
              })}
              {list.data.length === 0 && <tr><td colSpan={11} className="muted">Nenhum material. Cadastre aqui ou direto na conferência de uma importação.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {editing && <MaterialForm material={editing.id ? editing : undefined} machine={machine.data} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload(); }} />}
    </>
  );
}
