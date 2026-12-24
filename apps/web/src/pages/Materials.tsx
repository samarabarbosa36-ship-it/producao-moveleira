import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { api, fmtMm } from '../api';
import { useAuth } from '../auth';
import { useLoad, useSearchAsYouType, useUrlQuery } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { Combo } from '../quotes/md/Combo';
import { useBlobUrl } from '../tickets/attachments';

const GRAIN: Record<string, string> = { NONE: 'Sem veio (gira livre)', LENGTH: 'No comprimento da chapa', WIDTH: 'Na largura da chapa' };
const NO_MAKER = 'Sem fabricante';
const makerOf = (m: any) => (m.manufacturer ?? '').trim() || NO_MAKER;
const initials = (name: string) => name.replace(/\d+([.,]\d+)?\s*mm/i, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** Abre o Google Imagens com fabricante, linha e nome do material (sem a espessura), para copiar a foto certa e colar com Ctrl+V. */
export function searchPhoto(m: { name?: string; manufacturer?: string; line?: string }) {
  const name = (m.name ?? '').replace(/\d+([.,]\d+)?\s*mm/gi, '').trim();
  const q = [m.manufacturer, m.line, name, 'MDF'].map((x) => (x ?? '').trim()).filter(Boolean).join(' ');
  window.open(`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`, '_blank', 'noopener');
}

/** Foto da chapa (baixada com o login). Sem foto: quadro com as iniciais do material. */
function MaterialPhoto({ m, src: local, className }: { m: any; src?: string | null; className?: string }) {
  const remote = useBlobUrl(!local && m?.id && m.imageAt ? `/materials/${m.id}/image?v=${encodeURIComponent(m.imageAt)}` : null);
  const src = local ?? remote;
  return (
    <div className={`mt-photo ${className ?? ''}`}>
      {src ? <img src={src} alt={m?.name ?? ''} loading="lazy" /> : <span>{initials(m?.name || '?') || '?'}</span>}
    </div>
  );
}

/** Foto no cadastro: escolher arquivo, colar (Ctrl+V) ou tirar. A foto enviada aqui o Dinabox não troca. */
function PhotoField({ material, query, file, setFile, removed, setRemoved }: { material?: any; query: { name?: string; manufacturer?: string; line?: string }; file: File | null; setFile: (f: File | null) => void; removed: boolean; setRemoved: (b: boolean) => void }) {
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
      if (f) { e.preventDefault(); setFile(f); setRemoved(false); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [setFile, setRemoved]);
  const shown = removed ? { name: material?.name } : material;
  const has = !!file || (!removed && !!material?.imageAt);
  return (
    <div className="mt-photo-field">
      <MaterialPhoto m={shown} src={preview} className="big" />
      <div>
        <b>Foto da chapa</b>
        <p className="muted small" style={{ margin: '4px 0 8px' }}>
          Clique em <b>Procurar foto na internet</b>, clique com o botão direito na foto certa, escolha <b>Copiar imagem</b> e aperte <b>Ctrl+V</b> aqui.
          Os materiais usados em projetos do Dinabox recebem a foto de lá sozinhos.
        </p>
        <div className="row">
          <button type="button" className="primary" onClick={() => searchPhoto(query)} disabled={!query.name?.trim()} title={query.name?.trim() ? '' : 'Preencha o nome do material primeiro'}>Procurar foto na internet</button>
          <label className="btn">Escolher foto<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) { setFile(f); setRemoved(false); } e.target.value = ''; }} /></label>
          {has && <button type="button" className="link" onClick={() => { setFile(null); setRemoved(true); }}>remover foto</button>}
        </div>
      </div>
    </div>
  );
}

/** Preço do material para o orçamento (como a tela de precificação do Dinabox, mas de cada material). Campos em texto até salvar. */
const FITAS = ['19', '22', '29', '35', '45', '64'] as const;
type FitaK = `f${(typeof FITAS)[number]}`;
type PriceForm = { modo: 'm2' | 'chapa'; valor: string; margem: string; perda: string; fitaUn: 'm' | 'rolo'; rolo: string; margemFita: string; acr045: string; acr10: string } & Record<FitaK, string>;
const nstr = (v: any) => (v == null || v === '' ? '' : String(v).replace('.', ','));
const priceForm = (p: any): PriceForm => ({
  modo: p?.modo === 'chapa' ? 'chapa' : 'm2', valor: nstr(p?.valor), margem: nstr(p?.margem), perda: nstr(p?.perda),
  fitaUn: p?.fitaUn === 'rolo' ? 'rolo' : 'm', rolo: nstr(p?.rolo ?? 50), margemFita: nstr(p?.margemFita),
  acr045: nstr(p?.acr045), acr10: nstr(p?.acr10),
  ...(Object.fromEntries(FITAS.map((w) => [`f${w}`, nstr(p?.fitas?.[w])])) as Record<FitaK, string>),
});
const pnum = (v: string) => (v.trim() === '' ? null : Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v));
/** Para a API: null quando nada foi preenchido. */
export const priceBody = (p: PriceForm) => {
  const fitas = Object.fromEntries(FITAS.map((w) => [w, pnum(p[`f${w}`])]).filter(([, v]) => v != null));
  const o = {
    modo: p.modo, valor: pnum(p.valor), margem: pnum(p.margem), perda: pnum(p.perda), fitas, fitaUn: p.fitaUn, rolo: pnum(p.rolo),
    margemFita: pnum(p.margemFita), acr045: pnum(p.acr045), acr10: pnum(p.acr10),
  };
  return [o.valor, o.margem, o.perda, o.margemFita, o.acr045, o.acr10].every((x) => x == null) && !Object.keys(fitas).length ? null : o;
};
const sheetArea = (m: any) => {
  const s = m?.sheetFormats?.[0];
  return s ? (Number(s.lengthMm) * Number(s.widthMm)) / 1e6 : 2.75 * 1.84;
};
/** Resumo do preço: custo da chapa e quanto sai na venda. */
function priceSummary(p: PriceForm, area: number) {
  const b = priceBody(p);
  if (!b?.valor) return null;
  const chapa = b.modo === 'm2' ? b.valor * area : b.valor;
  const venda = chapa * (1 + (b.margem ?? 0) / 100);
  return `Chapa: ${money(chapa)}${b.margem != null ? ` · na venda ${money(venda)}` : ''}${b.modo === 'chapa' ? ` (${money(chapa / area)}/m²)` : ''}`;
}

function PriceFields({ p, set, area }: { p: PriceForm; set: (p: PriceForm) => void; area: number }) {
  const i = (k: keyof PriceForm, label: string, ph = '', w = 120) => (
    <label className="f" style={{ flex: `1 1 ${w}px` }}>{label}<input inputMode="decimal" value={p[k] as string} placeholder={ph} onChange={(e) => set({ ...p, [k]: e.target.value })} /></label>
  );
  const sum = priceSummary(p, area);
  return (
    <div className="mt-price">
      <div className="row">
        <label className="f" style={{ flex: '1 1 150px' }}>Preço da chapa
          <select value={p.modo} onChange={(e) => set({ ...p, modo: e.target.value as PriceForm['modo'] })}>
            <option value="m2">por metro quadrado (m²)</option>
            <option value="chapa">por chapa inteira</option>
          </select>
        </label>
        {i('valor', p.modo === 'm2' ? 'Valor do m² (R$)' : 'Valor da chapa (R$)', 'ex.: 300')}
        {i('margem', 'Margem de lucro (%)', 'ex.: 200')}
        {i('perda', 'Desperdício (%) · normal 10 a 20', 'o da calculadora')}
      </div>
      <div className="mt-fitas-h">Fita de borda deste material: valor {p.fitaUn === 'rolo' ? 'do rolo' : 'do metro'} por largura (R$)</div>
      <div className="row">
        {FITAS.map((w) => <Fragment key={w}>{i(`f${w}`, `Fita ${w} mm`, '', 90)}</Fragment>)}
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <label className="f" style={{ flex: '1 1 120px' }}>Fita por
          <select value={p.fitaUn} onChange={(e) => set({ ...p, fitaUn: e.target.value as PriceForm['fitaUn'] })}>
            <option value="m">metro</option>
            <option value="rolo">rolo</option>
          </select>
        </label>
        {p.fitaUn === 'rolo' && i('rolo', 'Metros no rolo', '50', 100)}
        {i('margemFita', 'Margem da fita (%)', 'ex.: 200')}
        {i('acr045', 'Acréscimo fita 0,45 mm (%)', '', 110)}
        {i('acr10', 'Acréscimo fita 1,0 mm (%)', '', 110)}
      </div>
      <p className="muted small" style={{ margin: '6px 0 0' }}>
        {sum ? <b>{sum}. </b> : null}
        Usado no orçamento "Calcular por módulos": ao escolher este material, a chapa e a fita já vêm com estes valores. A largura da fita sai da espessura da chapa (15 mm usa 19, 18 mm usa 22) ou da escolhida no orçamento. Margem 200% = vende por 3 vezes o valor. Margem vazia = vende pelo valor cadastrado.
      </p>
    </div>
  );
}

/**
 * Aba "Preços": preço de todos os materiais numa tabela, para preencher rápido.
 * A linha "Aplicar em todos" copia só os campos preenchidos nela para os materiais mostrados.
 */
const NUMS = ['valor', 'margem', 'perda', ...FITAS.map((w) => `f${w}` as FitaK), 'rolo', 'margemFita', 'acr045', 'acr10'] as const;
function PriceTable({ items, onSaved }: { items: any[]; onSaved: () => void }) {
  const [rows, setRows] = useState<Record<string, PriceForm>>({});
  const [all, setAll] = useState<PriceForm>(priceForm({ rolo: '' }));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const savedRef = useRef(false);
  const orig = useMemo(() => Object.fromEntries(items.map((m) => [m.id, JSON.stringify(priceBody(priceForm(m.pricing)))])), [items]);
  // Lista nova (filtro ou depois de salvar): começa do que está salvo, mas mantém o que foi digitado e ainda não salvo.
  useEffect(() => {
    setRows((cur) => Object.fromEntries(items.map((m) => {
      const c = cur[m.id];
      return [m.id, c && JSON.stringify(priceBody(c)) !== JSON.stringify(priceBody(priceForm(m.pricing))) && !savedRef.current ? c : priceForm(m.pricing)];
    })));
    savedRef.current = false;
  }, [items]);
  const changed = items.filter((m) => rows[m.id] && JSON.stringify(priceBody(rows[m.id])) !== orig[m.id]);
  const setRow = (id: string, p: PriceForm) => setRows({ ...rows, [id]: p });
  const bad = (v: string) => v.trim() !== '' && !Number.isFinite(pnum(v) as number);
  const apply = () => {
    const next = { ...rows };
    for (const m of items) {
      const r = { ...next[m.id] };
      NUMS.forEach((k) => { if (all[k].trim()) r[k] = all[k]; });
      if (all.valor.trim()) r.modo = all.modo;
      if (FITAS.some((w) => all[`f${w}`].trim())) r.fitaUn = all.fitaUn;
      next[m.id] = r;
    }
    setRows(next);
  };
  const save = async () => {
    setMsg({});
    if (changed.some((m) => NUMS.some((k) => bad(rows[m.id][k])))) { setMsg({ err: 'Há valores inválidos (em vermelho).' }); return; }
    setBusy(true);
    try {
      const r = await api.patch<any>('/materials/pricing', { items: changed.map((m) => ({ id: m.id, pricing: priceBody(rows[m.id]) })) });
      setMsg({ ok: `${r.updated} material(is) com preço salvo.` });
      savedRef.current = true;
      onSaved();
    } catch (e) {
      setMsg({ err: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const cell = (p: PriceForm, set: (p: PriceForm) => void, k: keyof PriceForm, ph = '') => (
    <input className={`mt-pin${bad(p[k] as string) ? ' bad' : ''}`} inputMode="decimal" value={p[k] as string} placeholder={ph} onChange={(e) => set({ ...p, [k]: e.target.value })} />
  );
  const fields = (p: PriceForm, set: (p: PriceForm) => void, isAll = false) => (
    <>
      <td>
        <select value={p.modo} onChange={(e) => set({ ...p, modo: e.target.value as PriceForm['modo'] })}><option value="m2">por m²</option><option value="chapa">por chapa</option></select>
      </td>
      <td className="num">{cell(p, set, 'valor', isAll ? '' : '0,00')}</td>
      <td className="num">{cell(p, set, 'margem', isAll ? '' : '0')}</td>
      <td className="num">{cell(p, set, 'perda', isAll ? '' : 'padrão')}</td>
      {FITAS.map((w) => <td key={w} className="num">{cell(p, set, `f${w}`)}</td>)}
      <td>
        <select value={p.fitaUn} onChange={(e) => set({ ...p, fitaUn: e.target.value as PriceForm['fitaUn'] })}><option value="m">metro</option><option value="rolo">rolo</option></select>
        {p.fitaUn === 'rolo' && <> {cell(p, set, 'rolo', 'm no rolo')}</>}
      </td>
      <td className="num">{cell(p, set, 'margemFita', isAll ? '' : '0')}</td>
      <td className="num">{cell(p, set, 'acr045')}</td>
      <td className="num">{cell(p, set, 'acr10')}</td>
    </>
  );
  return (
    <div className="panel">
      <p className="muted small" style={{ marginTop: 0 }}>
        Preço de cada material para o orçamento "Calcular por módulos". Margem 200% = vende por 3 vezes o valor; margem vazia = vende pelo valor cadastrado; desperdício vazio = o da calculadora.
      </p>
      <div className="table-wrap" style={{ maxHeight: 'none' }}>
        <table className="mt-ptable">
          <thead><tr><th></th><th>Material</th><th>Chapa</th><th className="num">Valor (R$)</th><th className="num">Margem %</th><th className="num">Desperdício %</th>{FITAS.map((w) => <th key={w} className="num">Fita {w}</th>)}<th>Fita por</th><th className="num">Margem fita %</th><th className="num">+ fita 0,45 %</th><th className="num">+ fita 1,0 %</th><th className="num">Chapa sai</th></tr></thead>
          <tbody>
            <tr className="mt-pall">
              <td></td>
              <td><b>Aplicar em todos</b><div className="muted small">só os campos preenchidos aqui</div><button className="small" onClick={apply} disabled={!items.length}>Aplicar nos {items.length} abaixo</button></td>
              {fields(all, setAll, true)}
              <td></td>
            </tr>
            {items.map((m) => {
              const p = rows[m.id];
              if (!p) return null;
              const sum = priceBody(p);
              const area = sheetArea(m);
              const chapa = sum?.valor ? (sum.modo === 'm2' ? sum.valor * area : sum.valor) : null;
              const dirty = JSON.stringify(sum) !== orig[m.id];
              return (
                <tr key={m.id} className={dirty ? 'mt-dirty' : ''}>
                  <td style={{ width: 40 }}><MaterialPhoto m={m} className="tiny" /></td>
                  <td>{m.name}<div className="muted small">{fmtMm(m.thicknessMm)} mm{m.manufacturer ? ` · ${m.manufacturer}` : ''}</div></td>
                  {fields(p, (x) => setRow(m.id, x))}
                  <td className="num small">{chapa ? money(chapa) : <span className="muted">—</span>}{chapa && sum?.margem != null ? <div className="muted">venda {money(chapa * (1 + sum.margem / 100))}</div> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {msg.err && <ErrorBox error={msg.err} />}
      {msg.ok && <div className="alert ok small">{msg.ok}</div>}
      <div className="row" style={{ marginTop: 10, justifyContent: 'flex-end' }}>
        <span className="muted small">{changed.length ? `${changed.length} alterado(s)` : 'Nada alterado'}</span>
        <button className="primary" onClick={save} disabled={busy || !changed.length}>{busy ? 'Salvando…' : 'Salvar preços'}</button>
      </div>
    </div>
  );
}

function MaterialForm({ material, machine, onClose, onSaved }: { material?: any; machine?: any; onClose: () => void; onSaved: () => void }) {
  // Material novo já vem com a chapa, o refilo e a fresa da máquina; o veio fica em branco até escolher.
  const m = material ?? (machine ? { marginMm: Number(machine.marginMm), kerfMm: Number(machine.kerfMm), sheetFormats: [{ lengthMm: machine.sheetLengthMm, widthMm: machine.sheetWidthMm }] } : {});
  const [f, setF] = useState<Record<string, any>>({
    code: m.code ?? '', name: m.name ?? '', manufacturer: m.manufacturer ?? '', line: m.line ?? '', supplier: m.supplier ?? '',
    color: m.color ?? '', pattern: m.pattern ?? '', thicknessMm: m.thicknessMm != null ? String(Number(m.thicknessMm)) : '', unit: m.unit ?? 'chapa',
    costPerSheet: m.costPerSheet ?? '', grain: m.grain ?? '', glossySide: !!m.glossySide, marginMm: m.marginMm ?? '0', kerfMm: m.kerfMm ?? '0',
    stockSheets: m.stockSheets ?? 0, minStockSheets: m.minStockSheets ?? 0, notes: m.notes ?? '',
  });
  const [formats, setFormats] = useState<{ lengthMm: string; widthMm: string }[]>(
    (m.sheetFormats ?? []).map((s: any) => ({ lengthMm: String(Number(s.lengthMm)), widthMm: String(Number(s.widthMm)) })),
  );
  const [aliases, setAliases] = useState<string>((m.aliases ?? []).map((a: any) => a.alias).join('\n'));
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [price, setPrice] = useState<PriceForm>(() => priceForm(m.pricing));

  const save = async () => {
    setError(null);
    if (!f.grain) { setError('Escolha o sentido do veio antes de salvar.'); return; }
    const body = {
      ...f,
      costPerSheet: f.costPerSheet === '' ? null : f.costPerSheet,
      sheetFormats: formats.filter((x) => x.lengthMm && x.widthMm),
      aliases: aliases.split('\n').map((a) => a.trim()).filter(Boolean),
      pricing: priceBody(price),
    };
    try {
      const id = material ? material.id : (await api.post<any>('/materials', body)).id;
      if (material) await api.patch(`/materials/${material.id}`, body);
      if (photo) {
        const fd = new FormData();
        fd.append('file', photo);
        await api.upload(`/materials/${id}/image`, fd);
      } else if (photoRemoved && material?.imageAt) {
        await api.del(`/materials/${id}/image`);
      }
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const inp = (k: string, label: string, props: Record<string, unknown> = {}) => (
    <label className="f" style={{ flex: '1 1 140px' }}>{label}<input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} /></label>
  );
  // Listas para escolher (o que já existe nos outros materiais) + "Cadastrar" quando não tem.
  const opts = useLoad(() => api.get<any>('/materials/options'), []);
  const lineOpts: string[] = (f.manufacturer.trim() && opts.data?.lineByManufacturer?.[f.manufacturer.trim()]) || opts.data?.line || [];
  const pick = (k: string, label: string, list: string[], fix?: (v: string) => string) => {
    const cur = String(f[k] ?? '');
    const all = cur && !list.includes(cur) ? [cur, ...list] : list;
    return (
      <div className="f" style={{ flex: '1 1 140px' }}>
        <span>{label}</span>
        <Combo label={label} value={cur} options={all} create clear onChange={(v) => setF({ ...f, [k]: fix ? fix(v) : v })} />
      </div>
    );
  };
  const espList: string[] = (opts.data?.thicknessMm ?? []).map((x: number) => String(x));

  return (
    <Modal title={material ? `Editar ${material.code}` : 'Novo material'} onClose={onClose}
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" onClick={save}>💾 Salvar</button></>}>
      <ErrorBox error={error} />
      <PhotoField material={material} query={f} file={photo} setFile={setPhoto} removed={photoRemoved} setRemoved={setPhotoRemoved} />
      <div className="row">{inp('code', 'Código')}{inp('name', 'Nome')}{pick('thicknessMm', 'Espessura (mm)', espList, (v) => v.replace(',', '.').replace(/[^0-9.]/g, ''))}</div>
      <div className="row" style={{ marginTop: 8 }}>
        {pick('manufacturer', 'Fabricante', opts.data?.manufacturer ?? [])}{pick('line', 'Linha / coleção', lineOpts)}{pick('supplier', 'Fornecedor', opts.data?.supplier ?? [])}
      </div>
      <div className="row" style={{ marginTop: 8 }}>{pick('color', 'Cor', opts.data?.color ?? [])}{pick('pattern', 'Padrão', opts.data?.pattern ?? [])}</div>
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
        <label className="f" style={{ flex: '1 1 180px' }} title="Chapa com um lado brilhante e o outro fosco: no plano de corte cada chapa diz se o brilhante vai para cima ou para baixo na CNC">Lado brilhante
          <select value={f.glossySide ? 'sim' : 'nao'} onChange={(e) => setF({ ...f, glossySide: e.target.value === 'sim' })}>
            <option value="nao">Não tem (os dois lados iguais)</option>
            <option value="sim">Tem: um lado brilhante, outro fosco</option>
          </select>
        </label>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        {pick('unit', 'Unidade', opts.data?.unit ?? ['chapa'])}{inp('stockSheets', 'Estoque (chapas)', { inputMode: 'numeric' })}{inp('minStockSheets', 'Estoque mínimo', { inputMode: 'numeric' })}
      </div>
      <h3 style={{ marginTop: 16 }}>Preço para orçamento</h3>
      <PriceFields p={price} set={setPrice} area={sheetArea({ sheetFormats: formats.filter((x) => Number(x.lengthMm) && Number(x.widthMm)) })} />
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

const money = (v: any) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Cartão do material: foto grande, nome, espessura, estoque e linha. */
function MaterialCard({ m, onEdit, onDeactivate, canManage }: { m: any; onEdit: () => void; onDeactivate: () => void; canManage: boolean }) {
  const low = m.minStockSheets > 0 && m.stockSheets < m.minStockSheets;
  return (
    <div className={`mt-card${m.active ? '' : ' off'}`}>
      <button type="button" className="mt-card-img" onClick={canManage ? onEdit : undefined} title={canManage ? 'Editar material' : m.name}>
        <MaterialPhoto m={m} />
        <span className="mt-thick">{fmtMm(m.thicknessMm)} mm</span>
      </button>
      <div className="mt-card-body">
        <div className="mt-name" title={m.name}>{m.name}</div>
        <div className="muted small">{m.code}{m.line ? ` · ${m.line}` : ''}</div>
        <div className="mt-stock">
          <span><b>{m.stockSheets}</b> <span className="muted">chapa(s)</span></span>
          {low ? <span className="badge err">abaixo do mínimo ({m.minStockSheets})</span> : m.minStockSheets > 0 ? <span className="muted small">mín. {m.minStockSheets}</span> : null}
        </div>
        {!m.active && <span className="badge">inativo</span>}
        {canManage && !m.imageAt && (
          <button className="mt-find small" onClick={() => { searchPhoto(m); onEdit(); }} title="Abre o Google Imagens e o cadastro: copie a foto certa e cole com Ctrl+V">
            Procurar foto na internet
          </button>
        )}
        {canManage && (
          <div className="mt-actions small">
            <button className="link" onClick={onEdit}>✏️ Editar</button>
            {m.active && <> · <button className="link" onClick={onDeactivate}>Desativar</button></>}
          </div>
        )}
      </div>
    </div>
  );
}

export default function Materials() {
  const { can } = useAuth();
  const [q, setQ] = useUrlQuery();
  const [search, setSearch] = useState(q);
  useSearchAsYouType(q, (v) => setSearch(v.trim()));
  const [inactive, setInactive] = useState(false);
  const [view, setView] = useState<'cards' | 'table' | 'precos'>(() => {
    const v = localStorage.getItem('pm_materials_view');
    return v === 'table' || v === 'precos' ? v : 'cards';
  });
  const [maker, setMaker] = useState<string>('');
  const [editing, setEditing] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const machine = useLoad(() => api.get<any>('/machines/default'), []);
  const list = useLoad(() => api.get<any[]>(`/materials?q=${encodeURIComponent(search)}&includeInactive=${inactive}`), [search, inactive]);
  const manage = can('materials.manage');

  useEffect(() => { localStorage.setItem('pm_materials_view', view); }, [view]);

  // Separados por fabricante (A-Z, "Sem fabricante" por último); dentro, por linha e nome.
  const groups = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const m of list.data ?? []) {
      const k = makerOf(m);
      map.set(k, [...(map.get(k) ?? []), m]);
    }
    return [...map.entries()]
      .sort(([a], [b]) => (a === NO_MAKER ? 1 : b === NO_MAKER ? -1 : a.localeCompare(b, 'pt-BR')))
      .map(([name, items]) => ({
        name,
        items: items.sort((x, y) => (x.line ?? '').localeCompare(y.line ?? '', 'pt-BR') || x.name.localeCompare(y.name, 'pt-BR') || Number(x.thicknessMm) - Number(y.thicknessMm)),
        sheets: items.reduce((s, m) => s + (m.stockSheets ?? 0), 0),
        low: items.filter((m) => m.minStockSheets > 0 && m.stockSheets < m.minStockSheets).length,
      }));
  }, [list.data]);
  const shown = maker ? groups.filter((g) => g.name === maker) : groups;
  const shownItems = useMemo(() => (maker ? groups.filter((g) => g.name === maker) : groups).flatMap((g) => g.items), [groups, maker]);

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

  const [filling, setFilling] = useState(false);
  const fromDinabox = async () => {
    setError(null); setDone(null); setFilling(true);
    try {
      const r = await api.post<any>('/materials/from-dinabox', {});
      if (!r.found) setDone('Nenhum projeto do Dinabox importado ainda. Importe um projeto em Projetos Dinabox e tente de novo.');
      else {
        const miss = r.notFound.length ? ` ${r.notFound.length} material(is) do Dinabox não estão cadastrados aqui: ${r.notFound.slice(0, 8).join(', ')}${r.notFound.length > 8 ? '…' : ''}.` : '';
        setDone(`${r.matched} material(is) encontrados nos projetos do Dinabox: ${r.updated} com fabricante/linha completados e ${r.images} foto(s) baixada(s).${miss}`);
      }
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setFilling(false);
    }
  };

  return (
    <>
      <div className="spread">
        <h1>Materiais</h1>
        <div className="row">
          <form onSubmit={(e) => { e.preventDefault(); setSearch(q); }}><input placeholder="Nome, código, fabricante ou nome no CSV" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 260 }} /></form>
          <label className="small"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> mostrar inativos</label>
          <div className="seg mini">
            <button className={view === 'cards' ? 'on' : ''} onClick={() => setView('cards')}>Cartões</button>
            <button className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}>Tabela</button>
            {manage && <button className={view === 'precos' ? 'on' : ''} onClick={() => setView('precos')}>Preços</button>}
          </div>
          {manage && <button className="primary" onClick={() => setEditing({})}>Novo material</button>}
        </div>
      </div>
      {manage && (
        <div className="row" style={{ marginBottom: 12 }}>
          <button onClick={fromDinabox} disabled={filling} title="Usa os projetos do Dinabox já importados. Só completa o que está em branco: o que foi digitado aqui e as fotos enviadas à mão não mudam.">
            {filling ? 'Buscando no Dinabox…' : 'Buscar fotos e fabricantes no Dinabox'}
          </button>
          {machine.data && list.data?.some((m) => m.active && Number(m.kerfMm) !== Number(machine.data.kerfMm)) && (
            <button onClick={useMachineKerf} title="Muda o Kerf (espaço entre peças) de todos os materiais para o da máquina. Planos já feitos não mudam: refaça o plano.">
              Usar espaço da máquina ({fmtMm(machine.data.kerfMm)} mm) em todos
            </button>
          )}
        </div>
      )}
      <ErrorBox error={error ?? list.error} />
      {done && <div className="alert ok small">{done}</div>}
      <Loading show={list.loading} />
      {groups.length > 1 && (
        <div className="mt-makers">
          <button className={maker === '' ? 'on' : ''} onClick={() => setMaker('')}>Todos <span>{list.data?.length}</span></button>
          {groups.map((g) => (
            <button key={g.name} className={maker === g.name ? 'on' : ''} onClick={() => setMaker(maker === g.name ? '' : g.name)}>{g.name} <span>{g.items.length}</span></button>
          ))}
        </div>
      )}
      {list.data && list.data.length === 0 && <div className="panel muted">Nenhum material{search ? ` com "${search}"` : ''}. Cadastre aqui ou direto na conferência de uma importação.</div>}
      {view === 'precos' && manage ? (
        <PriceTable items={shownItems} onSaved={list.reload} />
      ) : shown.map((g) => (
        <section key={g.name} className="mt-group">
          <div className="mt-group-head">
            <h2>{g.name}</h2>
            <span className="muted small">{g.items.length} material(is) · {g.sheets} chapa(s) em estoque</span>
            {g.low > 0 && <span className="badge err">{g.low} abaixo do mínimo</span>}
          </div>
          {view === 'cards' ? (
            <div className="mt-grid">
              {g.items.map((m) => <MaterialCard key={m.id} m={m} canManage={manage} onEdit={() => setEditing(m)} onDeactivate={() => deactivate(m)} />)}
            </div>
          ) : (
            <div className="table-wrap" style={{ maxHeight: 'none' }}>
              <table>
                <thead><tr><th></th><th>Código</th><th>Nome</th><th className="num">Esp. (mm)</th><th>Chapas</th><th>Veio</th><th className="num">Kerf</th><th className="num">Custo</th><th className="num">Estoque</th><th>Nomes no CSV</th><th className="num">Peças</th><th></th></tr></thead>
                <tbody>
                  {g.items.map((m) => {
                    const low = m.minStockSheets > 0 && m.stockSheets < m.minStockSheets;
                    return (
                      <tr key={m.id} style={{ opacity: m.active ? 1 : 0.5 }}>
                        <td style={{ width: 44 }}><MaterialPhoto m={m} className="tiny" /></td>
                        <td><b>{m.code}</b></td>
                        <td>{m.name}<div className="muted small">{[m.line, m.color, m.pattern].filter(Boolean).join(' · ')}</div></td>
                        <td className="num">{fmtMm(m.thicknessMm)}</td>
                        <td className="small">{m.sheetFormats.map((s: any) => `${fmtMm(s.lengthMm)}×${fmtMm(s.widthMm)}`).join(', ') || <span className="badge warn">sem dimensão</span>}</td>
                        <td className="small">{GRAIN[m.grain]}{m.glossySide && <div><span className="badge info">✨ lado brilhante</span></div>}</td>
                        <td className="num">{fmtMm(m.kerfMm)}</td>
                        <td className="num">{m.costPerSheet ? money(m.costPerSheet) : ''}</td>
                        <td className="num">{m.stockSheets}{low && <span className="badge err" style={{ marginLeft: 4 }}>abaixo do mínimo</span>}</td>
                        <td className="small">{m.aliases.map((a: any) => a.alias).join(', ')}</td>
                        <td className="num">{m._count.pieces}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {manage && <><button className="link" onClick={() => setEditing(m)}>✏️ Editar</button>{m.active && <> · <button className="link" onClick={() => deactivate(m)}>Desativar</button></>}</>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
      {editing && <MaterialForm material={editing.id ? editing : undefined} machine={machine.data} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload(); }} />}
    </>
  );
}
