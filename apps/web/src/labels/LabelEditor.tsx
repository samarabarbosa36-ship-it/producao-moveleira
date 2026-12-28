import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { ELEMENT_LABELS, ElementView, LabelElement, LabelTemplate } from './LabelRender';

type Vars = Record<'PECA' | 'RETALHO' | 'VOLUME' | 'MODULO' | 'FERRAMENTA', { key: string; label: string }[]>;

const ADDABLE: { type: LabelElement['type']; icon: string; hint: string }[] = [
  { type: 'rect', icon: '▢', hint: 'Moldura / borda' },
  { type: 'rectFill', icon: '■', hint: 'Faixa preta' },
  { type: 'edges', icon: '⊏⊐', hint: 'Lados com fita em traço grosso' },
  { type: 'barcode', icon: '|||', hint: 'Code 128' },
  { type: 'qrcode', icon: '▦', hint: '' },
  { type: 'sheetThumb', icon: '▤', hint: 'Chapa com a peça em destaque' },
  { type: 'pieceThumb', icon: '▭', hint: 'Peça com as fitas' },
  { type: 'image', icon: '🖼', hint: 'Logo (PNG/JPG)' },
  { type: 'text', icon: 'A', hint: 'Aceita variáveis' },
];

const r1 = (n: number) => Math.round(n * 2) / 2; // grade de 0,5 mm
let seq = 0;
const newId = () => `e${Date.now().toString(36)}${(seq++).toString(36)}`;

function defaults(type: LabelElement['type'], kind: 'PECA' | 'RETALHO' | 'VOLUME' | 'MODULO' | 'FERRAMENTA'): Omit<LabelElement, 'id' | 'x' | 'y'> {
  const main = kind === 'PECA' ? '{{PECA_ID}}' : kind === 'VOLUME' ? '{{VOLUME_CODIGO}}' : kind === 'MODULO' ? '{{MODULO_CODIGO}}' : '{{CODIGO}}';
  switch (type) {
    case 'text': return { type, w: 40, h: 4, text: 'Texto', fontSize: 8 };
    case 'rect': return { type, w: 30, h: 15, strokeMm: 0.3 };
    case 'rectFill': return { type, w: 30, h: 5 };
    case 'edges': return { type, w: 30, h: 15, strokeMm: 0.8 };
    case 'barcode': return { type, w: 35, h: 9, value: main, showValue: true };
    case 'qrcode': return { type, w: 14, h: 14, value: main };
    case 'sheetThumb': return { type, w: 30, h: 20 };
    case 'pieceThumb': return { type, w: 25, h: 20 };
    case 'image': return { type, w: 20, h: 10 };
  }
}

export default function LabelEditor() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const isNew = id === 'novo';
  const vars = useLoad<Vars>(() => api.get('/label-templates/variables'), []);
  const [tpl, setTpl] = useState<LabelTemplate | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [zoom, setZoom] = useState(6); // px por mm
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState('');
  const hist = useRef<{ past: LabelTemplate[]; future: LabelTemplate[] }>({ past: [], future: [] });

  useEffect(() => {
    if (isNew) {
      setTpl({ name: '', type: sp.get('tipo') === 'RETALHO' ? 'RETALHO' : sp.get('tipo') === 'VOLUME' ? 'VOLUME' : sp.get('tipo') === 'MODULO' ? 'MODULO' : sp.get('tipo') === 'FERRAMENTA' ? 'FERRAMENTA' : 'PECA', widthMm: 100, heightMm: 50, elements: [], isDefault: false });
      return;
    }
    api.get<LabelTemplate>(`/label-templates/${id}`)
      .then((t) => setTpl({ ...t, widthMm: Number(t.widthMm), heightMm: Number(t.heightMm) }))
      .catch((e) => setLoadErr((e as Error).message));
  }, [id, isNew, sp]);

  // Alterações passam por aqui para poder desfazer.
  const change = useCallback((fn: (t: LabelTemplate) => LabelTemplate, record = true) => {
    setTpl((cur) => {
      if (!cur) return cur;
      if (record) {
        hist.current.past.push(cur);
        if (hist.current.past.length > 100) hist.current.past.shift();
        hist.current.future = [];
      }
      return fn(cur);
    });
    setDirty(true);
    setOk(null);
  }, []);
  const undo = () => {
    const p = hist.current.past.pop();
    if (p && tpl) { hist.current.future.push(tpl); setTpl(p); setDirty(true); }
  };
  const redo = () => {
    const f = hist.current.future.pop();
    if (f && tpl) { hist.current.past.push(tpl); setTpl(f); setDirty(true); }
  };

  const el = tpl?.elements.find((e) => e.id === sel) ?? null;
  const setEl = (patch: Partial<LabelElement>, record = true) =>
    change((t) => ({ ...t, elements: t.elements.map((e) => (e.id === sel ? { ...e, ...patch } : e)) }), record);

  const add = (type: LabelElement['type'], extra: Partial<LabelElement> = {}) => {
    if (!tpl) return;
    const d = defaults(type, tpl.type);
    const W = Number(tpl.widthMm);
    const H = Number(tpl.heightMm);
    const e: LabelElement = { ...d, ...extra, id: newId(), x: r1(Math.max(0, (W - d.w) / 2)), y: r1(Math.max(0, (H - d.h) / 2)) } as LabelElement;
    change((t) => ({ ...t, elements: [...t.elements, e] }));
    setSel(e.id);
  };
  const addVar = (key: string) => {
    if (el && el.type === 'text') setEl({ text: `${el.text ?? ''}{{${key}}}` });
    else if (el && (el.type === 'barcode' || el.type === 'qrcode')) setEl({ value: `{{${key}}}` });
    else add('text', { text: `{{${key}}}` });
  };
  const remove = () => {
    if (!sel) return;
    change((t) => ({ ...t, elements: t.elements.filter((e) => e.id !== sel) }));
    setSel(null);
  };
  const duplicate = () => {
    if (!el) return;
    const c = { ...el, id: newId(), x: el.x + 2, y: el.y + 2 };
    change((t) => ({ ...t, elements: [...t.elements, c] }));
    setSel(c.id);
  };
  const order = (dir: 1 | -1) => {
    if (!sel) return;
    change((t) => {
      const list = [...t.elements];
      const i = list.findIndex((e) => e.id === sel);
      const j = dir > 0 ? list.length - 1 : 0;
      const [x] = list.splice(i, 1);
      list.splice(j, 0, x);
      return { ...t, elements: list };
    });
  };

  // Teclado: setas movem 0,5 mm (Shift: 5 mm), Delete exclui, Ctrl+Z / Ctrl+Y.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (!el) return;
      const step = e.shiftKey ? 5 : 0.5;
      const mv: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (mv[e.key]) { e.preventDefault(); setEl({ x: r1(el.x + mv[e.key][0]), y: r1(el.y + mv[e.key][1]) }); }
      if (e.key === 'Delete') { e.preventDefault(); remove(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  // Arrastar e redimensionar.
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ mode: 'move' | 'resize'; id: string; sx: number; sy: number; orig: LabelElement; started: boolean } | null>(null);
  const toMm = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * Number(tpl!.widthMm), ((e.clientY - r.top) / r.height) * Number(tpl!.heightMm)];
  };
  const down = (e: React.PointerEvent, target: LabelElement, mode: 'move' | 'resize') => {
    e.stopPropagation();
    e.preventDefault();
    setSel(target.id);
    const [x, y] = toMm(e);
    drag.current = { mode, id: target.id, sx: x, sy: y, orig: target, started: false };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = toMm(e);
    const dx = x - d.sx;
    const dy = y - d.sy;
    if (!d.started) {
      if (Math.abs(dx) < 0.3 && Math.abs(dy) < 0.3) return;
      d.started = true;
      hist.current.past.push(tpl!);
      hist.current.future = [];
    }
    const patch = d.mode === 'move'
      ? { x: r1(d.orig.x + dx), y: r1(d.orig.y + dy) }
      : { w: Math.max(1, r1(d.orig.w + dx)), h: Math.max(1, r1(d.orig.h + dy)) };
    change((t) => ({ ...t, elements: t.elements.map((q) => (q.id === d.id ? { ...q, ...patch } : q)) }), false);
  };
  const up = () => { drag.current = null; };

  const save = async () => {
    if (!tpl) return;
    setErr(null);
    setSaving(true);
    try {
      const body = { name: tpl.name, type: tpl.type, widthMm: Number(tpl.widthMm), heightMm: Number(tpl.heightMm), elements: tpl.elements, isDefault: !!tpl.isDefault };
      if (isNew) {
        const c = await api.post<LabelTemplate>('/label-templates', body);
        setDirty(false);
        nav(`/etiquetas/${c.id}`, { replace: true });
      } else {
        await api.patch(`/label-templates/${id}`, body);
        setDirty(false);
      }
      setOk('Modelo salvo.');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const varList = useMemo(() => {
    const list = tpl && vars.data ? vars.data[tpl.type] : [];
    const f = filter.trim().toLowerCase();
    return f ? list.filter((v) => v.key.toLowerCase().includes(f) || v.label.toLowerCase().includes(f)) : list;
  }, [tpl, vars.data, filter]);

  if (loadErr) return <ErrorBox error={loadErr} />;
  if (!tpl) return <Loading show />;
  const W = Number(tpl.widthMm) || 1;
  const H = Number(tpl.heightMm) || 1;
  const readOnly = !can('labels.manage');
  const num = (v: string) => (v === '' ? 0 : Number(v.replace(',', '.')));

  return (
    <div className="le">
      <div className="le-head">
        <button onClick={() => { if (!dirty || window.confirm('Sair sem salvar as alterações?')) nav('/etiquetas'); }}>← Voltar</button>
        <h1>{tpl.name || 'Novo modelo'} <span className="muted small">{tpl.type === 'PECA' ? 'peças' : 'retalhos'} · {W} × {H} mm</span></h1>
        {dirty && <span className="badge warn">não salvo</span>}
        {ok && <span className="badge ok">{ok}</span>}
        {!readOnly && <button className="primary" disabled={saving} onClick={save}>{saving ? 'Salvando…' : 'Salvar'}</button>}
      </div>
      <ErrorBox error={err || vars.error} />
      <div className="le-body">
        <aside className="le-left">
          <h3>Adicionar na etiqueta</h3>
          <div className="le-add">
            {ADDABLE.map((a) => (
              <button key={a.type} disabled={readOnly} onClick={() => add(a.type)} title={a.hint}>
                <span className="le-ico">{a.icon}</span>{ELEMENT_LABELS[a.type]}<span className="le-plus">+</span>
              </button>
            ))}
          </div>
          <h3 style={{ marginTop: 14 }}>Variáveis</h3>
          <p className="muted small">Clique para inserir no texto selecionado (ou criar um texto novo).</p>
          <input placeholder="Pesquisar" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ width: '100%', marginBottom: 6 }} />
          <div className="le-vars">
            {varList.map((v) => (
              <button key={v.key} disabled={readOnly} onClick={() => addVar(v.key)} title={`{{${v.key}}}`}>
                <span>{v.label}</span><code>{`{{${v.key}}}`}</code>
              </button>
            ))}
          </div>
        </aside>

        <section className="le-center">
          <div className="le-canvas" onPointerDown={() => setSel(null)}>
            <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} style={{ width: W * zoom, height: H * zoom }} onPointerMove={move} onPointerUp={up} className="le-svg">
              <rect width={W} height={H} fill="#fff" />
              {tpl.elements.map((e) => (
                <g key={e.id} onPointerDown={(ev) => !readOnly && down(ev, e, 'move')} style={{ cursor: readOnly ? 'default' : 'move' }}>
                  <ElementView el={e} />
                  <rect x={e.x} y={e.y} width={e.w} height={e.h} fill="transparent" className={e.id === sel ? 'le-sel' : 'le-hit'} />
                </g>
              ))}
              {el && !readOnly && (
                <rect x={el.x + el.w - 1.2} y={el.y + el.h - 1.2} width={2.4} height={2.4} className="le-handle" onPointerDown={(ev) => down(ev, el, 'resize')} />
              )}
            </svg>
          </div>
          <div className="le-zoom">
            <button onClick={undo} title="Desfazer (Ctrl+Z)">↶</button>
            <button onClick={redo} title="Refazer (Ctrl+Y)">↷</button>
            <button onClick={() => setZoom(Math.max(2, zoom - 1))} aria-label="Diminuir zoom">−</button>
            <span>{Math.round((zoom / 6) * 100)}%</span>
            <button onClick={() => setZoom(Math.min(16, zoom + 1))} aria-label="Aumentar zoom">+</button>
            {el && !readOnly && <><button onClick={duplicate} title="Duplicar">⧉</button><button onClick={remove} title="Excluir (Delete)">🗑</button></>}
          </div>
          <p className="muted small" style={{ textAlign: 'center' }}>
            Arraste para mover, puxe o quadradinho azul para redimensionar. Setas movem 0,5 mm (Shift: 5 mm). Medidas em mm.
          </p>
        </section>

        <aside className="le-right">
          {!el && (
            <>
              <h3>Etiqueta</h3>
              <label className="f">Nome<input value={tpl.name} disabled={readOnly} onChange={(e) => change((t) => ({ ...t, name: e.target.value }))} /></label>
              <label className="f">Tipo
                <select value={tpl.type} disabled={readOnly || !isNew} onChange={(e) => change((t) => ({ ...t, type: e.target.value as 'PECA' | 'RETALHO' | 'VOLUME' | 'MODULO' | 'FERRAMENTA' }))}>
                  <option value="PECA">Peças</option>
                  <option value="RETALHO">Retalhos</option>
                  <option value="FERRAMENTA">Ferramentas</option>
                  <option value="VOLUME">Volumes (embalagem)</option>
                  <option value="MODULO">Módulos (Pré Montagem)</option>
                </select>
              </label>
              <div className="row">
                <label className="f" style={{ flex: 1 }}>Largura (mm)<input value={tpl.widthMm} disabled={readOnly} inputMode="decimal" onChange={(e) => change((t) => ({ ...t, widthMm: e.target.value }))} /></label>
                <label className="f" style={{ flex: 1 }}>Altura (mm)<input value={tpl.heightMm} disabled={readOnly} inputMode="decimal" onChange={(e) => change((t) => ({ ...t, heightMm: e.target.value }))} /></label>
              </div>
              <label className="small"><input type="checkbox" checked={!!tpl.isDefault} disabled={readOnly} onChange={(e) => change((t) => ({ ...t, isDefault: e.target.checked }))} /> Modelo padrão deste tipo</label>
              <p className="muted small">Clique num elemento da etiqueta para editar as propriedades dele.</p>
            </>
          )}
          {el && (
            <>
              <h3>{ELEMENT_LABELS[el.type]}</h3>
              <div className="row">
                {(['x', 'y', 'w', 'h'] as const).map((k) => (
                  <label key={k} className="f" style={{ flex: '1 1 60px' }}>{{ x: 'X', y: 'Y', w: 'Largura', h: 'Altura' }[k]}
                    <input type="number" step={0.5} value={el[k]} disabled={readOnly} onChange={(e) => setEl({ [k]: num(e.target.value) })} />
                  </label>
                ))}
              </div>
              <label className="f">Rotação
                <select value={el.rotation ?? 0} disabled={readOnly} onChange={(e) => setEl({ rotation: Number(e.target.value) as LabelElement['rotation'] })}>
                  {[0, 90, 180, 270].map((r) => <option key={r} value={r}>{r}°</option>)}
                </select>
              </label>
              {el.type === 'text' && (
                <>
                  <label className="f">Texto (Enter = nova linha)<textarea rows={3} value={el.text ?? ''} disabled={readOnly} onChange={(e) => setEl({ text: e.target.value })} /></label>
                  <div className="row">
                    <label className="f" style={{ flex: 1 }}>Fonte (pt)<input type="number" step={0.5} value={el.fontSize ?? 7} disabled={readOnly} onChange={(e) => setEl({ fontSize: num(e.target.value) })} /></label>
                    <label className="f" style={{ flex: 1 }}>Alinhamento
                      <select value={el.align ?? 'left'} disabled={readOnly} onChange={(e) => setEl({ align: e.target.value as LabelElement['align'] })}>
                        <option value="left">Esquerda</option><option value="center">Centro</option><option value="right">Direita</option>
                      </select>
                    </label>
                  </div>
                  <label className="small"><input type="checkbox" checked={!!el.bold} disabled={readOnly} onChange={(e) => setEl({ bold: e.target.checked })} /> Negrito</label>
                  <label className="small"><input type="checkbox" checked={!!el.underline} disabled={readOnly} onChange={(e) => setEl({ underline: e.target.checked })} /> Sublinhado</label>
                  <label className="small"><input type="checkbox" checked={!!el.invert} disabled={readOnly} onChange={(e) => setEl({ invert: e.target.checked })} /> Branco no fundo preto</label>
                  <p className="muted small">Texto que não cabe na largura é comprimido para caber.</p>
                </>
              )}
              {(el.type === 'barcode' || el.type === 'qrcode') && (
                <>
                  <label className="f">Conteúdo<input value={el.value ?? ''} disabled={readOnly} onChange={(e) => setEl({ value: e.target.value })} /></label>
                  {el.type === 'barcode' && <label className="small"><input type="checkbox" checked={!!el.showValue} disabled={readOnly} onChange={(e) => setEl({ showValue: e.target.checked })} /> Mostrar o número embaixo</label>}
                  <p className="muted small">Use uma variável, ex.: {tpl.type === 'PECA' ? '{{PECA_ID}}' : '{{CODIGO}}'}. Código de barras no padrão Code 128.</p>
                </>
              )}
              {(el.type === 'rect' || el.type === 'edges') && (
                <label className="f">Espessura da linha (mm)<input type="number" step={0.1} value={el.strokeMm ?? (el.type === 'rect' ? 0.3 : 0.8)} disabled={readOnly} onChange={(e) => setEl({ strokeMm: num(e.target.value) })} /></label>
              )}
              {el.type === 'edges' && <p className="muted small">Lados com fita saem em traço grosso; sem fita, tracejado fino. Cima/baixo = fita superior/inferior.</p>}
              {el.type === 'pieceThumb' && <p className="muted small">Desenho da peça na proporção real, com as fitas em preto.</p>}
              {el.type === 'sheetThumb' && <p className="muted small">Chapa do plano com a peça da etiqueta em preto.</p>}
              {el.type === 'image' && (
                <label className="f">Arquivo (até 300 KB)
                  <input type="file" accept="image/png,image/jpeg,image/gif,image/svg+xml,image/webp" disabled={readOnly} onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    if (f.size > 300_000) { setErr('Imagem maior que 300 KB. Use uma imagem menor.'); return; }
                    const rd = new FileReader();
                    rd.onload = () => setEl({ src: String(rd.result) });
                    rd.readAsDataURL(f);
                  }} />
                </label>
              )}
              {!readOnly && (
                <div className="row" style={{ marginTop: 10 }}>
                  <button onClick={() => order(1)}>Trazer para frente</button>
                  <button onClick={() => order(-1)}>Enviar para trás</button>
                  <button className="danger" onClick={remove}>🗑️ Excluir</button>
                </div>
              )}
              <button className="link" style={{ marginTop: 10 }} onClick={() => setSel(null)}>← Propriedades da etiqueta</button>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
