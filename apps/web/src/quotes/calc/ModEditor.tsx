import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CalcAmb, CalcCfg, calcular, MatPrice, Mod, opcoesFerr, uid, pecas, PRECO_LABEL, PrecoKey, Precos, R, r2, TIPOS } from './calcModel';
import { buildModule, disposeGroup, loadMats, Mats, porKey } from './build3d';
import { achaVao, Ajuste, bordasDe, conta, corteDe, Estr, estrDe, FRENTES, Frente, geoEstr, Livre, LIVRES0, novoVao, Parte, trocaVao, Vao, VaoRect } from './estr';
import { FerrSel, FundoSel, RodapeSel } from './ModOpts';
import { PuxSel } from './PuxSel';
import { fit } from './View3D';

/**
 * Editor do módulo peça por peça (por vãos): a caixa fica em volta de um vão; clica no vão (no 3D ou na lista)
 * para dividir com prateleiras, divisórias ou gavetas, pôr porta/basculante/gaveta/correr, tubo cabideiro e medida fixa.
 * Peças, ferragens e preço aparecem ao vivo. As medidas livres se ajustam quando o módulo muda de tamanho.
 */
export function ModEditor({ mod, a, cfg, precos, titulo, salvar, onSave, onClose }: {
  mod: Mod; a: CalcAmb; cfg: CalcCfg; precos: Precos; titulo: string; salvar: string; onSave: (m: Mod) => void; onClose: () => void;
}) {
  const [m, setM] = useState<Mod>(() => ({ ...mod, estr: mod.estr ?? estrDe(mod) }));
  const e = m.estr!;
  const [sel, setSel] = useState<string>(e.vao.id);
  const [aberto, setAberto] = useState(false);
  const [nDiv, setNDiv] = useState(2);
  const [modo, setModo] = useState<'vao' | 'peca'>('vao');
  const [selP, setSelP] = useState<string | null>(null);
  const mats = precos.materials;
  const mi = mats.find((x) => x.id === (a.matInt || cfg.matInt));
  const esp = mi?.thicknessMm || 15;
  const geo = useMemo(() => geoEstr(m, esp), [m, esp]);
  const set = (p: Partial<Mod>) => setM((x) => ({ ...x, ...p }));
  const setE = (p: Partial<Estr>) => setM((x) => ({ ...x, estr: { ...x.estr!, ...p } }));
  const setVao = (id: string, fn: (v: Vao) => Vao) => setM((x) => ({ ...x, estr: { ...x.estr!, vao: trocaVao(x.estr!.vao, id, fn) } }));
  const achado = achaVao(e.vao, sel) ?? { v: e.vao, pai: null };
  const v = achado.v, pai = achado.pai;
  const rect = geo.vaos.find((x) => x.id === v.id);
  const res = useMemo(() => calcular({ ...a, mods: [{ ...m, qtd: 1 }] }, cfg, precos), [a, m, cfg, precos]);
  const lista = useMemo(() => pecas(m, esp), [m, esp]);
  const parte = selP ? geo.partes.find((x) => x.k === selP) ?? null : null;
  const lvSel = selP?.startsWith('lv-') ? (e.livres ?? []).find((x) => `lv-${x.id}` === selP) ?? null : null;
  /** Ajuste de uma peça (vazio some). */
  const setAj = (k: string, p: Partial<Ajuste>) => setM((x) => {
    const aj = { ...(x.estr!.aj ?? {}) };
    const n: Ajuste = { ...(aj[k] ?? {}), ...p };
    (Object.keys(n) as (keyof Ajuste)[]).forEach((c) => { if (n[c] === undefined || (c === 'ferr' && !Object.keys(n.ferr ?? {}).length)) delete n[c]; });
    if (Object.keys(n).length) aj[k] = n; else delete aj[k];
    return { ...x, estr: { ...x.estr!, aj } };
  });

  // Esc fecha só o editor (não a calculadora de trás)
  useEffect(() => {
    const k = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);

  const dividir = (dir: 'h' | 'v', modo: 'peca' | 'gaveta') => {
    const n = Math.max(2, Math.min(12, Math.round(nDiv)));
    setVao(v.id, (x) => ({
      ...x, div: dir, sep: modo !== 'gaveta', frente: modo === 'gaveta' ? undefined : x.frente,
      filhos: Array.from({ length: n }, () => novoVao(modo === 'gaveta' ? { frente: 'gaveta' } : {})),
    }));
  };
  const juntar = () => setVao(v.id, (x) => { const { div: _d, filhos: _f, sep: _s, ...r } = x; void _d; void _f; void _s; return r; });
  const addFilho = () => setVao(v.id, (x) => ({ ...x, filhos: [...(x.filhos ?? []), novoVao(x.sep === false && x.filhos?.[0]?.frente === 'gaveta' ? { frente: 'gaveta' } : {})] }));
  const tirar = () => { if (!pai) return; setVao(pai.id, (x) => ({ ...x, filhos: (x.filhos ?? []).filter((f) => f.id !== v.id) })); setSel(pai.id); };

  return (
    <div className="mde-bg" role="dialog" aria-label={titulo}>
      <div className="mde">
        <header className="mde-h">
          <h2>{titulo}</h2>
          <input className="calc-nome" value={m.nome} onChange={(ev) => set({ nome: ev.target.value })} aria-label="Nome do módulo" />
          <span className="muted small">{TIPOS[m.tipo].nome}</span>
          <span className="mdq-sp" />
          <b className="mde-preco">{R(res.venda)}</b>
          <button onClick={onClose}>✕ Cancelar</button>
          <button className="primary" onClick={() => onSave(m)}>{salvar}</button>
        </header>
        <div className="mde-body">
          <aside className="mde-left">
            <h3 className="mdq-h">Caixa</h3>
            <div className="mde-grid">
              <Num label="Largura" v={m.l} set={(l) => set({ l })} />
              <Num label="Altura" v={m.a} set={(a2) => set({ a: a2 })} />
              <Num label="Profundidade" v={m.p} set={(p) => set({ p })} />
              <label className="calc-f">Em cima
                <select value={e.topo} onChange={(ev) => setE({ topo: ev.target.value as Estr['topo'] })}>
                  <option value="inteiro">Topo inteiro</option><option value="travessas">Duas travessas</option><option value="sem">Sem topo</option>
                </select>
              </label>
              <label className="calc-f">Embaixo
                <select value={e.base === false ? 'n' : 's'} onChange={(ev) => setE({ base: ev.target.value === 's' })}>
                  <option value="s">Base inteira</option><option value="n">Sem base</option>
                </select>
              </label>
              <FundoSel m={m} set={set} />
              <RodapeSel m={m} set={set} />
            </div>
            <div className="mde-grid"><PuxSel m={m} set={set} cls="calc-f" /></div>

            <h3 className="mdq-h">Vãos</h3>
            <p className="muted small">Clique num vão aqui ou no 3D. Depois divida ou ponha a frente.</p>
            <div className="mde-tree"><Arvore v={e.vao} sel={sel} setSel={(id) => { setSel(id); setModo('vao'); }} vaos={geo.vaos} n={0} /></div>

            <h3 className="mdq-h">Peças livres</h3>
            <p className="muted small">Peças com medida e lugar à mão (tampo, testeira, painel, reforço...). Aceitam conta com L, A, P e E.</p>
            <div className="mde-tree">
              {(e.livres ?? []).map((lv) => (
                <button key={lv.id} className={`mde-node${modo === 'peca' && selP === `lv-${lv.id}` ? ' on' : ''}`} onClick={() => { setModo('peca'); setSelP(`lv-${lv.id}`); }}>
                  <b>{lv.nome || 'Peça livre'}</b> <span className="muted small">{lv.w} × {lv.h} × {lv.d}</span>
                </button>
              ))}
            </div>
            <div className="mde-div">
              {LIVRES0.map((x) => (
                <button key={x.nome} className="mini" onClick={() => { const id = uid(); setE({ livres: [...(e.livres ?? []), { ...x.l, id }] }); setModo('peca'); setSelP(`lv-${id}`); }}>+ {x.nome}</button>
              ))}
            </div>
          </aside>

          <div className="mde-mid">
            <Cena m={m} a={a} mats={mats} esp={esp} sel={modo === 'vao' ? v.id : ''} selP={modo === 'peca' ? selP : null} modo={modo} vaos={geo.vaos} aberto={aberto}
              onPick={(id) => { setSel(id); setSelP(null); }} onPickPeca={(k) => setSelP(k)} cfg={cfg} precos={precos} />
            <div className="mde-bar">
              <span className="seg mde-modo">
                <button className={modo === 'vao' ? 'on' : ''} onClick={() => setModo('vao')}>Escolher vão</button>
                <button className={modo === 'peca' ? 'on' : ''} onClick={() => setModo('peca')}>Escolher peça</button>
              </span>
              <label className="calc-ck"><input type="checkbox" checked={aberto} onChange={(ev) => setAberto(ev.target.checked)} />Abrir portas e gavetas</label>
              <span className="muted small">Arraste para girar, roda do mouse para aproximar. Clique num vão para escolher.</span>
            </div>
          </div>

          <aside className="mde-right">
            {modo === 'peca' && lvSel && <LivreBox lv={lvSel} vv={{ L: m.l, A: m.a, P: m.p, E: esp }}
              set={(x) => setE({ livres: (e.livres ?? []).map((y) => (y.id === lvSel.id ? { ...y, ...x } : y)) })}
              del={() => { setE({ livres: (e.livres ?? []).filter((y) => y.id !== lvSel.id) }); setSelP(null); }} />}
            {modo === 'peca' && (parte
              ? <PecaBox p={parte} aj={e.aj?.[parte.k]} setAj={(x) => setAj(parte.k, x)} mats={mats} precos={precos} />
              : !lvSel && <p className="muted small mde-vao">Clique numa peça no 3D ou na lista de peças abaixo para mudar material, fita, recuo ou ferragem só dela.</p>)}
            <div className="mde-vao" hidden={modo === 'peca'}>
              <h3 className="mdq-h">Vão escolhido{rect ? ` · ${Math.round(rect.x1 - rect.x0)} × ${Math.round(rect.y1 - rect.y0)} mm` : ''}</h3>
              {pai && <button className="mini" onClick={() => setSel(pai.id)}>↑ Escolher o vão de fora</button>}
              {pai && (
                <label className="calc-f mde-w">{pai.div === 'h' ? 'Altura deste vão (mm)' : 'Largura deste vão (mm)'}
                  <input inputMode="numeric" value={v.tam ? String(v.tam) : ''} placeholder="livre (divide o que sobra)"
                    onChange={(ev) => { const t = Math.max(0, Math.round(Number(ev.target.value.replace(',', '.')) || 0)); setVao(v.id, (x) => ({ ...x, tam: t || undefined })); }} />
                </label>
              )}
              <label className="calc-f mde-w">Frente
                <select value={v.frente ?? ''} onChange={(ev) => setVao(v.id, (x) => ({ ...x, frente: (ev.target.value || undefined) as Frente | undefined }))}>
                  {FRENTES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                </select>
              </label>
              <label className="calc-ck"><input type="checkbox" checked={!!v.cab} onChange={(ev) => setVao(v.id, (x) => ({ ...x, cab: ev.target.checked || undefined }))} />Tubo cabideiro</label>
              {!v.filhos?.length ? (
                <div className="mde-div">
                  <label className="calc-f">Dividir em<input inputMode="numeric" value={nDiv} onChange={(ev) => setNDiv(Math.round(Number(ev.target.value) || 2))} /></label>
                  <button onClick={() => dividir('h', 'peca')}>☰ Prateleiras</button>
                  <button onClick={() => dividir('v', 'peca')}>▥ Divisórias</button>
                  <button onClick={() => dividir('h', 'gaveta')}>▤ Gavetas</button>
                </div>
              ) : (
                <div className="mde-div">
                  <span className="small">Dividido {v.div === 'h' ? 'na altura' : 'na largura'} em {v.filhos.length} vãos</span>
                  <label className="calc-ck"><input type="checkbox" checked={v.sep !== false} onChange={(ev) => setVao(v.id, (x) => ({ ...x, sep: ev.target.checked ? undefined : false }))} />
                    Com {v.div === 'h' ? 'prateleira' : 'divisória'} entre eles</label>
                  <button onClick={addFilho}>+ Mais um vão</button>
                  <button onClick={juntar}>Juntar (tirar divisão)</button>
                </div>
              )}
              {pai && (pai.filhos?.length ?? 0) > 2 && <button className="mini danger" onClick={tirar}>Tirar este vão</button>}
              {v.frente && v.filhos?.some((f) => f.frente) && <div className="calc-warn">Este vão tem frente e os vãos de dentro também. Confira se é isso mesmo.</div>}
            </div>
            <div className="mde-ferr"><FerrSel m={m} set={set} a={a} cfg={cfg} prods={precos.products} /></div>
            <h3 className="mdq-h">Peças ({lista.p.reduce((s, x) => s + x.q, 0)})</h3>
            <table className="calc-t mde-pecas">
              <tbody>
                {geo.partes.filter((p) => !p.tubo).map((p) => {
                  const c = corteDe(p), ajx = e.aj?.[p.k];
                  return (
                    <tr key={p.k} className={`mde-pr${modo === 'peca' && selP === p.k ? ' on' : ''}`} onClick={() => { setModo('peca'); setSelP(p.k); }}>
                      <td>{p.nome}{ajx ? ' ✎' : ''}<small>{p.matId ? mats.find((x) => x.id === p.matId)?.name ?? 'material próprio' : p.mat === 'int' ? 'caixa' : p.mat === 'ext' ? 'frente' : `fundo ${p.esp ?? 6} mm`}</small></td>
                      <td>{c.c} × {c.l}</td>
                    </tr>
                  );
                })}
                {Object.entries(e.aj ?? {}).filter(([k, x]) => x.sem && !geo.partes.some((p) => p.k === k)).map(([k, x]) => (
                  <tr key={k} className="mde-pr muted"><td>{x.nome ?? 'Peça'} (tirada)</td><td><button className="mini" onClick={() => setAj(k, { sem: undefined, nome: undefined })}>Pôr de volta</button></td></tr>
                ))}
              </tbody>
            </table>
            <div className="calc-sum">
              <div><span>Custo</span><b>{R(res.custo)}</b></div>
              <div className="big"><span>Venda</span><b>{R(res.venda)}</b></div>
              <small className="muted">Chapas: {r2(res.chapas.int).toLocaleString('pt-BR')} · ferragens: {Math.round(res.linhas.filter((x) => x.grupo === 'Ferragens').reduce((s, x) => s + x.q, 0))}</small>
            </div>
            {res.avisos.slice(0, 3).map((x) => <div key={x} className="calc-warn">{x}</div>)}
          </aside>
        </div>
      </div>
    </div>
  );
}

function Num({ label, v, set }: { label: string; v: number; set: (n: number) => void }) {
  return (
    <label className="calc-f">{label}
      <input inputMode="numeric" value={v ? String(v) : ''} onChange={(e) => set(Math.max(0, Math.round(Number(e.target.value.replace(',', '.')) || 0)))} onFocus={(e) => e.target.select()} />
    </label>
  );
}

const nomeFrente = (f?: Frente) => (f ? FRENTES.find((x) => x[0] === f)?.[1] : '');
function Arvore({ v, sel, setSel, vaos, n }: { v: Vao; sel: string; setSel: (id: string) => void; vaos: VaoRect[]; n: number }) {
  const r = vaos.find((x) => x.id === v.id);
  const med = r ? `${Math.round(r.x1 - r.x0)} × ${Math.round(r.y1 - r.y0)}` : '';
  return (
    <>
      <button className={`mde-node${sel === v.id ? ' on' : ''}`} style={{ paddingLeft: 8 + n * 14 }} onClick={() => setSel(v.id)}>
        <b>{n === 0 ? 'Vão principal' : 'Vão'}</b> <span className="muted small">{med} mm{v.tam ? ' (fixo)' : ''}</span>
        {v.frente && <span className="mde-tag">{nomeFrente(v.frente)}</span>}
        {v.div && <span className="mde-tag">{v.div === 'h' ? (v.sep === false ? 'empilhado' : 'prateleiras') : 'divisórias'}</span>}
        {v.cab && <span className="mde-tag">cabideiro</span>}
      </button>
      {(v.div === 'h' ? v.filhos?.slice().reverse() : v.filhos)?.map((f) => <Arvore key={f.id} v={f} sel={sel} setSel={setSel} vaos={vaos} n={n + 1} />)}
    </>
  );
}

/** 3D do módulo sozinho, com os vãos clicáveis (caixas invisíveis) e o escolhido em azul. */
function Cena({ m, a, mats, esp, sel, selP, modo, vaos, aberto, onPick, onPickPeca, cfg, precos }: {
  m: Mod; a: CalcAmb; mats: MatPrice[]; esp: number; sel: string; selP: string | null; modo: 'vao' | 'peca'; vaos: VaoRect[]; aberto: boolean;
  onPick: (id: string) => void; onPickPeca: (k: string) => void; cfg: CalcCfg; precos: Precos;
}) {
  const host = useRef<HTMLDivElement>(null);
  const st = useRef<{ r: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.PerspectiveCamera; ctl: OrbitControls; mod: THREE.Group | null; hits: THREE.Group | null; mt: Mats | null; mtKey: string; fitted: boolean } | null>(null);
  const down = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const el = host.current!;
    const r = new THREE.WebGLRenderer({ antialias: true });
    r.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
    r.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(r.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f4f1ec');
    scene.add(new THREE.HemisphereLight('#ffffff', '#b9b2a6', 1.5));
    const sun = new THREE.DirectionalLight('#ffffff', 1.5);
    sun.position.set(-2, 4, 5);
    scene.add(sun);
    const cam = new THREE.PerspectiveCamera(40, 1, 0.02, 50);
    const ctl = new OrbitControls(cam, r.domElement);
    ctl.enableDamping = true;
    st.current = { r, scene, cam, ctl, mod: null, hits: null, mt: null, mtKey: '', fitted: false };
    let raf = 0;
    const loop = () => { ctl.update(); r.render(scene, cam); raf = requestAnimationFrame(loop); };
    const size = () => {
      const w = el.clientWidth || 600, h = el.clientHeight || 500;
      r.setSize(w, h, false);
      r.domElement.style.width = '100%';
      r.domElement.style.height = '100%';
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(el);
    loop();
    return () => { cancelAnimationFrame(raf); ro.disconnect(); ctl.dispose(); r.dispose(); el.innerHTML = ''; st.current = null; };
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const s = st.current;
      if (!s) return;
      const a1 = { ...a, matInt: a.matInt || cfg.matInt || '', matExt: a.matExt || cfg.matExt || '', mods: [m] };
      const key = `${a.matInt}|${a.matExt}|${mats.length}|${porKey(a1)}`;
      if (!s.mt || s.mtKey !== key) {
        const { m: mt } = await loadMats(a1, mats, cfg, precos.products);
        if (!alive || !st.current) return;
        s.mt = mt; s.mtKey = key;
      }
      s.mt.aberto = () => aberto;
      if (s.mod) { s.scene.remove(s.mod); disposeGroup(s.mod); }
      const g = buildModule(m, esp, s.mt);
      s.scene.add(g);
      s.mod = g;
      // Vãos clicáveis e o escolhido
      if (s.hits) { s.scene.remove(s.hits); disposeGroup(s.hits); }
      const hits = new THREE.Group();
      const k = 1 / 1000;
      for (const v of vaos) {
        const w = (v.x1 - v.x0) * k, h = (v.y1 - v.y0) * k, d = (v.z1 - v.z0) * k;
        if (w <= 0 || h <= 0 || d <= 0) continue;
        const on = v.id === sel;
        const mat = new THREE.MeshBasicMaterial({ color: '#2563eb', transparent: true, opacity: on ? 0.18 : 0, depthWrite: false });
        mat.userData.own = true;
        const box = new THREE.Mesh(new THREE.BoxGeometry(w * 0.98, h * 0.98, d * 0.98), mat);
        box.position.set(v.x0 * k + w / 2, v.y0 * k + h / 2, v.z0 * k + d / 2);
        box.userData.vao = v.id;
        box.userData.folha = v.folha;
        hits.add(box);
        if (on) {
          const lm = new THREE.LineBasicMaterial({ color: '#2563eb' });
          lm.userData.own = true;
          const l = new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), lm);
          l.position.copy(box.position);
          hits.add(l);
        }
      }
      // Peça escolhida: contorno azul
      if (selP) {
        const bx = new THREE.Box3();
        g.traverse((o) => { if (o.userData.parte === selP && (o as THREE.Mesh).isMesh) bx.expandByObject(o); });
        if (!bx.isEmpty()) {
          const hb = new THREE.Box3Helper(bx, new THREE.Color('#2563eb'));
          (hb.material as THREE.Material).userData.own = true;
          hits.add(hb);
        }
      }
      s.scene.add(hits);
      s.hits = hits;
      if (!s.fitted) { fit(s.cam, s.ctl, g); s.fitted = true; }
    })();
    return () => { alive = false; };
  }, [m, a, mats, esp, sel, selP, vaos, aberto, cfg, precos]);

  const pick = (ev: React.PointerEvent) => {
    const s = st.current, d = down.current;
    down.current = null;
    if (!s?.hits || !d || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 5) return;
    const rc = s.r.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((ev.clientX - rc.left) / rc.width) * 2 - 1, -((ev.clientY - rc.top) / rc.height) * 2 + 1), s.cam);
    if (modo === 'peca') {
      const h = s.mod ? ray.intersectObject(s.mod, true).find((x) => (x.object as THREE.Mesh).isMesh && x.object.userData.parte) : undefined;
      if (h) onPickPeca(h.object.userData.parte as string);
      return;
    }
    const hit = ray.intersectObjects(s.hits.children.filter((o) => (o as THREE.Mesh).isMesh && o.userData.folha), false)[0];
    if (hit) onPick(hit.object.userData.vao as string);
  };
  return <div ref={host} className="mde-canvas" onPointerDown={(ev) => { down.current = { x: ev.clientX, y: ev.clientY }; }} onPointerUp={pick} />;
}

/** Ferragens que a peça leva (para escolher o modelo só dela). */
const ferrDaPeca = (p: Parte): PrecoKey[] => {
  if (p.abre === 'e' || p.abre === 'd') return ['dobradica', 'puxador'];
  if (p.abre === 'b') return ['dobradica', 'pistao', 'puxador'];
  if (p.abre === 'g') return ['corredica', 'puxador'];
  if (p.abre === 'c') return ['kitCorrer', 'puxador'];
  if (p.nome === 'Porta de correr') return ['puxador'];
  if (p.nome === 'Prateleira') return ['suporte'];
  return [];
};

/** Ajustes de uma peça: material, fita em cada borda, recuo, tirar a peça e ferragem só dela. */
function PecaBox({ p, aj, setAj, mats, precos }: { p: Parte; aj?: Ajuste; setAj: (x: Partial<Ajuste>) => void; mats: MatPrice[]; precos: Precos }) {
  const c = corteDe(p);
  const b = bordasDe(p);
  const frente = !!p.abre || p.nome === 'Porta de correr';
  const recuo = p.nome === 'Prateleira' || p.nome === 'Divisão';
  const proprios = mats.filter((x) => !x.source);
  const setF = (i: number, on: boolean) => { const n = [...b] as Ajuste['fita'] & boolean[]; n[i] = on; setAj({ fita: n as Ajuste['fita'] }); };
  const fk = ferrDaPeca(p);
  return (
    <div className="mde-vao">
      <h3 className="mdq-h">{p.nome} · {c.c} × {c.l} mm</h3>
      <label className="calc-f mde-w">Material desta peça
        <select value={aj?.mat ?? ''} onChange={(e) => setAj({ mat: e.target.value || undefined })}>
          <option value="">Padrão ({p.mat === 'int' ? 'material da caixa' : p.mat === 'ext' ? 'material das frentes' : `fundo ${p.esp ?? 6} mm`})</option>
          {proprios.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.thicknessMm} mm</option>)}
        </select>
      </label>
      <div className="mde-fita">
        <span className="small">Fita de borda</span>
        <label className="calc-ck"><input type="checkbox" checked={b[0]} onChange={(e) => setF(0, e.target.checked)} />{c.c} mm (1)</label>
        <label className="calc-ck"><input type="checkbox" checked={b[1]} onChange={(e) => setF(1, e.target.checked)} />{c.c} mm (2)</label>
        <label className="calc-ck"><input type="checkbox" checked={b[2]} onChange={(e) => setF(2, e.target.checked)} />{c.l} mm (1)</label>
        <label className="calc-ck"><input type="checkbox" checked={b[3]} onChange={(e) => setF(3, e.target.checked)} />{c.l} mm (2)</label>
      </div>
      {recuo && (
        <label className="calc-f mde-w">Recuo da frente (mm)
          <input inputMode="numeric" value={aj?.recuo ?? ''} placeholder="20 (padrão)" onChange={(e) => { const t = e.target.value.trim(); setAj({ recuo: t === '' ? undefined : Math.max(0, Math.round(Number(t) || 0)) }); }} />
        </label>
      )}
      {fk.map((k) => (
        <label key={k} className="calc-f mde-w">{k === 'puxador' ? 'Puxador desta peça' : `${PRECO_LABEL[k][0]} desta peça`}
          <select value={aj?.ferr?.[k] ?? ''} onChange={(e) => { const f = { ...(aj?.ferr ?? {}) }; if (e.target.value) f[k] = e.target.value; else delete f[k]; setAj({ ferr: f }); }}>
            <option value="">Igual ao módulo</option>
            {opcoesFerr(k, precos.products).map((x) => <option key={x.id} value={x.id}>{x.name} · {R(x.cost)}/{x.unit}</option>)}
          </select>
        </label>
      ))}
      {!frente && !p.k.startsWith('lv-') && <label className="calc-ck"><input type="checkbox" checked={!!aj?.sem} onChange={(e) => setAj(e.target.checked ? { sem: true, nome: p.nome } : { sem: undefined, nome: undefined })} />Tirar esta peça do módulo</label>}
      {aj && <button className="mini" onClick={() => setAj({ nome: undefined, mat: undefined, fita: undefined, recuo: undefined, sem: undefined, ferr: undefined })}>Desfazer ajustes desta peça</button>}
    </div>
  );
}

/** Medidas e lugar de uma peça livre (mm ou conta com L, A, P, E). */
function LivreBox({ lv, vv, set, del }: { lv: Livre; vv: { L: number; A: number; P: number; E: number }; set: (x: Partial<Livre>) => void; del: () => void }) {
  const campo = (k: 'w' | 'h' | 'd' | 'x' | 'y' | 'z', label: string) => {
    const v = conta(lv[k], vv);
    return (
      <label className={`calc-f${v == null ? ' mde-err' : ''}`}>{label}
        <input value={lv[k]} onChange={(e) => set({ [k]: e.target.value } as Partial<Livre>)} />
        <small>{v == null ? 'conta inválida' : `= ${Math.round(v)} mm`}</small>
      </label>
    );
  };
  return (
    <div className="mde-vao">
      <h3 className="mdq-h">Peça livre</h3>
      <label className="calc-f mde-w">Nome<input value={lv.nome} onChange={(e) => set({ nome: e.target.value })} /></label>
      <label className="calc-f mde-w">Tipo de chapa
        <select value={lv.mat} onChange={(e) => set({ mat: e.target.value as Livre['mat'] })}>
          <option value="int">Material da caixa</option><option value="ext">Material das frentes</option><option value="fundo">Chapa fina (fundo)</option>
        </select>
      </label>
      <div className="mde-grid3">
        {campo('w', 'Largura')}{campo('h', 'Altura')}{campo('d', 'Profund.')}
        {campo('x', 'Da esquerda')}{campo('y', 'Do chão')}{campo('z', 'Do fundo')}
      </div>
      <p className="muted small">L = largura do módulo ({vv.L}), A = altura ({vv.A}), P = profundidade ({vv.P}), E = espessura da chapa ({vv.E}). Ex.: L-2*E.</p>
      <button className="mini danger" onClick={del}>Apagar esta peça</button>
    </div>
  );
}
