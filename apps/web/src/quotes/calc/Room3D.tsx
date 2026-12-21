import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CAIXA, CalcAmb, MatPrice, Mod, originOf, paraSala, PortaTipo, Pos, R, rect, SALA0, snap, lugarLivre, foot, uid, calcular, Tamp, TAMP_ESP, tampBaixoOk, CalcCfg, ProdPrice } from './calcModel';
import { PuxSel } from './PuxSel';
import { biblioteca, grupos, Preset } from './library';
import { FerrSel, FundoSel, RodapeSel } from './ModOpts';
import { buildModule, buildRoom, disposeGroup, loadMats, lookPux, Mats, photo, place, porKey } from './build3d';

/**
 * "Montar em 3D": a sala em 3D com a biblioteca de módulos ao lado. Arrasta o módulo para a sala, arrasta para mudar
 * de lugar (encosta sozinho na parede e no vizinho), gira, muda as medidas e a cor das frentes; o orçamento muda junto.
 */

/** Desenho da frente do módulo (miniatura da biblioteca). */
function MiniFront({ m }: { m: Mod }) {
  const S = 64 / Math.max(m.l, m.tipo === 'tampo' || m.tipo === 'prateleira' ? m.p : m.a, 1);
  const w = m.l * S, h = (m.tipo === 'tampo' || m.tipo === 'prateleira' ? 8 / S : m.a) * S;
  const x0 = (70 - w) / 2, y0 = (70 - h) / 2;
  const lines: React.ReactElement[] = [];
  if (CAIXA.includes(m.tipo)) {
    const g = m.gavetas, temP = m.porta !== 'nenhuma' && m.portas > 0;
    const hg = g ? (temP ? Math.min(h / 4, 180 * S) : h / g) : 0;
    for (let i = 1; i <= g; i++) lines.push(<line key={`g${i}`} x1={x0} x2={x0 + w} y1={y0 + h - hg * i} y2={y0 + h - hg * i} />);
    for (let i = 0; i < g; i++) lines.push(<line key={`gp${i}`} x1={x0 + w * 0.4} x2={x0 + w * 0.6} y1={y0 + h - hg * i - hg / 2} y2={y0 + h - hg * i - hg / 2} strokeWidth={2} />);
    if (temP) {
      const top = h - g * hg;
      if (m.porta === 'basculante') lines.push(<line key="pb" x1={x0 + w * 0.4} x2={x0 + w * 0.6} y1={y0 + top - 4} y2={y0 + top - 4} strokeWidth={2} />);
      else for (let i = 1; i < m.portas; i++) lines.push(<line key={`p${i}`} x1={x0 + (w / m.portas) * i} x2={x0 + (w / m.portas) * i} y1={y0} y2={y0 + top} />);
      if (m.porta === 'giro') for (let i = 0; i < m.portas; i++) {
        const right = m.portas === 1 || i % 2 === 0;
        const px = x0 + (w / m.portas) * i + (right ? w / m.portas - 4 : 4);
        lines.push(<line key={`pu${i}`} x1={px} x2={px} y1={y0 + top * 0.35} y2={y0 + top * 0.55} strokeWidth={2} />);
      }
    }
  }
  return (
    <svg viewBox="0 0 70 70" className="r3-mini" aria-hidden>
      <rect x={x0} y={y0} width={w} height={h} rx={1} />
      <g>{lines}</g>
    </svg>
  );
}

/** Bolinha com a foto da chapa (cor das frentes). */
function Swatch({ m, on, onClick }: { m: MatPrice; on: boolean; onClick: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { let ok = true; photo(m.id).then((u) => ok && setUrl(u)); return () => { ok = false; }; }, [m.id]);
  return (
    <button type="button" className={`r3-sw${on ? ' on' : ''}`} title={m.name} onClick={onClick} style={url ? { backgroundImage: `url(${url})` } : undefined}>
      {!url && m.name.slice(0, 2)}
    </button>
  );
}

export function Room3D({ a, setA, mats, res, cfg, prods, onSaveModelo, onEdit }: { a: CalcAmb; setA: (a: CalcAmb) => void; mats: MatPrice[]; res: ReturnType<typeof calcular>; cfg: CalcCfg; prods: ProdPrice[]; onSaveModelo?: (m: Mod) => void; onEdit?: (m: Mod) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const st = useRef<Stage | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  // Portas e gavetas abertas: todos os módulos ou só alguns (para ver por dentro)
  const [abrir, setAbrir] = useState<{ todos: boolean; ids: string[] }>({ todos: false, ids: [] });
  const aberto = (id: string) => abrir.todos || abrir.ids.includes(id);
  const selRef = useRef<string | null>(null);
  selRef.current = sel;
  const lib = useMemo(() => biblioteca(cfg), [cfg]);
  const gs = grupos(lib);
  const [grupo0, setGrupo] = useState<string>('');
  const grupo = gs.includes(grupo0) ? grupo0 : gs[0] ?? '';
  const [hint, setHint] = useState('Arraste um módulo da biblioteca para a sala (ou clique nele).');
  const aRef = useRef(a);
  aRef.current = a;
  const sala = a.sala ?? SALA0;

  // Tudo com lugar na sala (quantidade 2 vira 2 módulos)
  useEffect(() => {
    if (a.mods.some((m) => !m.pos || m.qtd > 1) || !a.sala) setA(paraSala(a));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Cena (uma vez)
  useEffect(() => {
    const el = host.current!;
    // Leve para computador sem placa de vídeo: sombra simples e só desenha quando algo muda.
    const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(r.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#eef0f7');
    scene.add(new THREE.HemisphereLight('#ffffff', '#b9b2a6', 1.35));
    const sun = new THREE.DirectionalLight('#ffffff', 1.7);
    sun.position.set(3, 6, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
    scene.add(sun);
    const cam = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
    const ctl = new OrbitControls(cam, r.domElement);
    ctl.enableDamping = true;
    ctl.maxPolarAngle = Math.PI / 2 - 0.05;
    const s: Stage = { r, scene, cam, ctl, room: null, roomKey: '', subs: new Map(), keys: new Map(), mt: null, mtKey: '', esp: 15, sel: null, dirty: true };
    st.current = s;
    vistaSala(cam, ctl, aRef.current.sala ?? SALA0);
    const mark = () => { s.dirty = true; };
    ctl.addEventListener('change', mark);
    window.addEventListener('pm3d-tex', mark);
    let raf = 0;
    const loop = () => {
      ctl.update();
      if (s.dirty) { s.dirty = false; s.sel?.update(); r.render(scene, cam); }
      raf = requestAnimationFrame(loop);
    };
    const size = () => {
      const w = el.clientWidth || 800, h = el.clientHeight || 560;
      r.setSize(w, h, false);
      r.domElement.style.width = '100%';
      r.domElement.style.height = '100%';
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
      s.dirty = true;
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(el);
    loop();
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('pm3d-tex', mark); ctl.dispose();
      s.subs.forEach((g) => disposeGroup(g));
      if (s.room) disposeGroup(s.room);
      r.dispose(); el.innerHTML = ''; st.current = null;
    };
  }, []);

  // Sala e módulos: só refaz o que mudou (módulo com outra medida, outra cor, sala de outro tamanho)
  useEffect(() => {
    let alive = true;
    (async () => {
      const s0 = st.current;
      if (!s0) return;
      const mtKey = `${a.matInt}|${a.matExt}|${mats.length}|${porKey(a)}`;
      if (mtKey !== s0.mtKey || !s0.mt) {
        const { m, esp } = await loadMats(a, mats);
        if (!alive || !st.current) return;
        const s1 = st.current;
        s1.subs.forEach((g) => { s1.scene.remove(g); disposeGroup(g); });
        s1.subs.clear(); s1.keys.clear();
        s1.mt = m; s1.esp = esp; s1.mtKey = mtKey;
      }
      const s = st.current;
      if (!alive || !s || !s.mt) return;
      const look = lookPux(a, cfg, prods);
      s.mt.pux = look;
      s.mt.aberto = (m) => aberto(m.id);
      const rk = `${sala.l}x${sala.p}x${sala.a}`;
      if (rk !== s.roomKey) {
        if (s.room) { s.scene.remove(s.room); disposeGroup(s.room); }
        s.room = buildRoom(sala);
        s.scene.add(s.room);
        s.roomKey = rk;
      }
      const ids = new Set<string>();
      for (const mod of a.mods) {
        if (!mod.pos) continue;
        ids.add(mod.id);
        const key = modKey(mod) + JSON.stringify(look(mod) ?? null) + (aberto(mod.id) ? '|aberto' : '');
        let sub = s.subs.get(mod.id);
        if (!sub || s.keys.get(mod.id) !== key) {
          if (sub) { s.scene.remove(sub); disposeGroup(sub); }
          sub = buildModule(mod, s.esp, s.mt);
          sub.userData.modId = mod.id;
          s.scene.add(sub);
          s.subs.set(mod.id, sub);
          s.keys.set(mod.id, key);
        }
        place(sub, mod, a.mods);
      }
      for (const [id, g] of [...s.subs]) if (!ids.has(id)) { s.scene.remove(g); disposeGroup(g); s.subs.delete(id); s.keys.delete(id); }
      showSel(selRef.current);
    })();
    return () => { alive = false; };
  }, [a, mats, cfg, prods, abrir]); // eslint-disable-line react-hooks/exhaustive-deps

  const showSel = (id: string | null) => {
    const s = st.current;
    if (!s) return;
    if (s.sel) { s.scene.remove(s.sel); s.sel.geometry.dispose(); s.sel = null; }
    const sub = id ? s.subs.get(id) : null;
    if (sub) { s.sel = new THREE.BoxHelper(sub, 0x2563eb); s.scene.add(s.sel); }
    s.dirty = true;
  };
  useEffect(() => { showSel(sel); }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ponto do chão embaixo do mouse (mm)
  const floorAt = (clientX: number, clientY: number) => {
    const s = st.current!;
    const rc = s.r.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - rc.left) / rc.width) * 2 - 1, -((clientY - rc.top) / rc.height) * 2 + 1), s.cam);
    const p = new THREE.Vector3();
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p) ? { x: p.x * 1000, z: p.z * 1000 } : null;
  };
  const pick = (clientX: number, clientY: number): string | null => {
    const s = st.current!;
    const rc = s.r.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - rc.left) / rc.width) * 2 - 1, -((clientY - rc.top) / rc.height) * 2 + 1), s.cam);
    // Só as peças (as linhas de contorno pegavam o clique do módulo vizinho)
    const hit = ray.intersectObjects([...s.subs.values()], true).find((h) => (h.object as THREE.Mesh).isMesh);
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o && !o.userData.modId) o = o.parent;
    return (o?.userData.modId as string) ?? null;
  };

  // Arrastar módulo dentro da sala
  const drag = useRef<{ id: string; dx: number; dz: number; pos: Pos | null; moved: boolean; sx: number; sy: number } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const id = pick(e.clientX, e.clientY);
    if (!id) { drag.current = { id: '', dx: 0, dz: 0, pos: null, moved: false, sx: e.clientX, sy: e.clientY }; return; }
    const m = aRef.current.mods.find((x) => x.id === id)!;
    const f = floorAt(e.clientX, e.clientY);
    const r = rect(m);
    drag.current = { id, dx: f ? (r.x0 + r.x1) / 2 - f.x : 0, dz: f ? (r.z0 + r.z1) / 2 - f.z : 0, pos: null, moved: false, sx: e.clientX, sy: e.clientY };
    st.current!.ctl.enabled = false;
    setSel(id);
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d?.id) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 6) return;
    d.moved = true;
    const f = floorAt(e.clientX, e.clientY);
    if (!f) return;
    const A = aRef.current;
    const m = A.mods.find((x) => x.id === d.id)!;
    const pos = snap(m, f.x + d.dx, f.z + d.dz, A.mods, A.sala ?? SALA0);
    d.pos = pos;
    const sub = st.current?.subs.get(d.id);
    if (sub) { place(sub, { ...m, pos }, A.mods); st.current!.dirty = true; }
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (st.current) st.current.ctl.enabled = true;
    if (!d) return;
    if (!d.id && !d.moved) { setSel(null); return; }
    if (d.id && d.pos) {
      const A = aRef.current;
      setA({ ...A, mods: A.mods.map((x) => (x.id === d.id ? { ...x, pos: d.pos! } : x)) });
      setHint('Dica: perto da parede o módulo encosta e vira de frente para a sala.');
    }
  };

  const add = (p: Preset, at?: { x: number; z: number }) => {
    const A = aRef.current;
    const m = p.make();
    m.pos = at ? snap(m, at.x, at.z, A.mods, A.sala ?? SALA0) : lugarLivre(m, A.mods, A.sala ?? SALA0);
    setA({ ...A, mods: [...A.mods, m] });
    setSel(m.id);
    setHint(`${p.nome} colocado. Arraste para mudar de lugar.`);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const p = lib.find((x) => x.key === e.dataTransfer.getData('text/x-preset'));
    if (!p) return;
    add(p, floorAt(e.clientX, e.clientY) ?? undefined);
  };

  const cur = a.mods.find((m) => m.id === sel) ?? null;
  const setCur = (p: Partial<Mod>) => cur && setA({ ...a, mods: a.mods.map((m) => (m.id === cur.id ? { ...m, ...p } : m)) });
  /** Liga/desliga um lado do tamponamento; se a largura aumenta, o módulo continua encostado onde estava. */
  const setTamp = (p: Partial<Tamp>) => {
    if (!cur) return;
    const t = { ...(cur.tamp ?? {}), ...p };
    const tamp = t.e || t.d || t.c || t.b ? t : undefined;
    const nm = { ...cur, tamp };
    let pos = cur.pos;
    if (pos) {
      const r = rect(cur);
      const { wx, wz } = foot(nm, pos.rot);
      const x0 = Math.max(0, Math.min(sala.l - wx, r.x0)), z0 = Math.max(0, Math.min(sala.p - wz, r.z0));
      pos = originOf({ x0, z0 }, nm, pos.rot);
    }
    setCur({ tamp, pos });
  };
  const girar = () => {
    if (!cur?.pos) return;
    const r = rect(cur);
    const rot = (((cur.pos.rot + 90) % 360) as Pos['rot']);
    const { wx, wz } = foot(cur, rot);
    const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
    const x0 = Math.max(0, Math.min(sala.l - wx, cx - wx / 2)), z0 = Math.max(0, Math.min(sala.p - wz, cz - wz / 2));
    setCur({ pos: originOf({ x0, z0 }, cur, rot) });
  };
  const duplicar = () => {
    if (!cur) return;
    const m = { ...cur, id: uid(), pos: undefined as Pos | undefined };
    m.pos = lugarLivre(m, a.mods, sala);
    setA({ ...a, mods: [...a.mods, m] });
    setSel(m.id);
  };
  const apagar = () => { if (!cur) return; setA({ ...a, mods: a.mods.filter((m) => m.id !== cur.id) }); setSel(null); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,select,textarea')) return;
      if (e.key === 'Delete' && sel) apagar();
      if ((e.key === 'r' || e.key === 'R') && sel) girar();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const fronts = useMemo(() => mats.filter((m) => !m.source), [mats]);
  const extId = a.matExt || a.matInt;
  const pecas = res.pecas.reduce((s, x) => s + x.q, 0);
  const ferr = Math.round(res.linhas.filter((x) => x.grupo === 'Ferragens').reduce((s, x) => s + x.q, 0));
  const num = (v: string) => Math.max(0, Math.round(Number(v.replace(',', '.')) || 0));
  const setSala = (k: 'l' | 'p' | 'a', v: string) => setA({ ...a, sala: { ...sala, [k]: Math.max(1000, Math.min(20000, num(v))) } });

  return (
    <div className="r3">
      <aside className="r3-lib">
        <div className="r3-lib-h"><b>Biblioteca</b><span className="muted small">{lib.length} módulos</span></div>
        <div className="r3-chips">
          {gs.map((g) => <button key={g} className={grupo === g ? 'on' : ''} onClick={() => setGrupo(g)}>{g}</button>)}
        </div>
        <div className="r3-grid">
          {lib.map((p) => p.grupo === grupo && (
            <button key={p.key} className="r3-item" draggable onDragStart={(e) => { e.dataTransfer.setData('text/x-preset', p.key); e.dataTransfer.effectAllowed = 'copy'; }}
              onClick={() => add(p)} title="Arraste para a sala ou clique para colocar no primeiro lugar livre">
              <MiniFront m={p.make()} />
              <b>{p.nome}</b>
              <small>{p.make().l} mm{p.meu ? ' · meu' : ''}</small>
            </button>
          ))}
        </div>
        <div className="r3-sala">
          <b className="small">Sala (mm)</b>
          <label>Largura<input inputMode="numeric" value={sala.l} onChange={(e) => setSala('l', e.target.value)} /></label>
          <label>Fundo<input inputMode="numeric" value={sala.p} onChange={(e) => setSala('p', e.target.value)} /></label>
          <label>Altura<input inputMode="numeric" value={sala.a} onChange={(e) => setSala('a', e.target.value)} /></label>
        </div>
      </aside>

      <div className="r3-stage" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }} onDrop={onDrop}>
        <div ref={host} className="r3-canvas" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
        <div className="r3-hint">{hint}</div>
        <button className="mini r3-center" onClick={() => { const s = st.current; if (s) vistaSala(s.cam, s.ctl, sala); }}>Ver a sala toda</button>
        <button className={`mini r3-open${abrir.todos ? ' on' : ''}`} onClick={() => setAbrir({ todos: !abrir.todos, ids: [] })} title="Mostra os módulos por dentro">
          {abrir.todos ? '🚪 Fechar portas e gavetas' : '🚪 Abrir portas e gavetas'}
        </button>
        <div className="r3-fronts">
          <span>Frentes</span>
          {fronts.slice(0, 8).map((m) => <Swatch key={m.id} m={m} on={m.id === extId} onClick={() => setA({ ...a, matExt: m.id })} />)}
          <select value={a.matExt || ''} onChange={(e) => setA({ ...a, matExt: e.target.value })} title="Material das frentes">
            <option value="">Igual à caixa</option>
            {mats.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </div>
        {cur && (
          <div className="r3-sel">
            <div className="r3-sel-h">
              <input value={cur.nome} onChange={(e) => setCur({ nome: e.target.value })} aria-label="Nome do módulo" />
              <button className="mini" onClick={() => setSel(null)} aria-label="Fechar">✕</button>
            </div>
            <div className="r3-dims">
              <label>Largura<input inputMode="numeric" value={cur.l} onChange={(e) => setCur({ l: num(e.target.value) })} /></label>
              <label>Altura<input inputMode="numeric" value={cur.a} onChange={(e) => setCur({ a: num(e.target.value) })} /></label>
              <label>Fundo<input inputMode="numeric" value={cur.p} onChange={(e) => setCur({ p: num(e.target.value) })} /></label>
            </div>
            {CAIXA.includes(cur.tipo) && cur.estr && <div className="muted small">Montado peça por peça: portas, gavetas e prateleiras ficam no editor (✏️ Peça por peça).</div>}
            {CAIXA.includes(cur.tipo) && !cur.estr && (
              <div className="r3-dims">
                <label>Portas
                  <select value={cur.porta} onChange={(e) => setCur({ porta: e.target.value as PortaTipo, portas: e.target.value === 'nenhuma' ? 0 : Math.max(1, cur.portas) })}>
                    <option value="nenhuma">Sem portas</option><option value="giro">Giro</option><option value="correr">Correr</option><option value="basculante">Basculante</option>
                  </select>
                </label>
                {cur.porta !== 'nenhuma' && <label>Qtd.<input inputMode="numeric" value={cur.portas} onChange={(e) => setCur({ portas: Math.min(6, num(e.target.value)) })} /></label>}
                <label>Gavetas<input inputMode="numeric" value={cur.gavetas} onChange={(e) => setCur({ gavetas: Math.min(10, num(e.target.value)) })} /></label>
                <label>Prat.<input inputMode="numeric" value={cur.prateleiras} onChange={(e) => setCur({ prateleiras: Math.min(10, num(e.target.value)) })} /></label>
              </div>
            )}
            {CAIXA.includes(cur.tipo) && (cur.estr || cur.portas > 0 && cur.porta !== 'nenhuma' || cur.gavetas > 0) && (
              <div className="r3-dims"><PuxSel m={cur} set={setCur} cls="" /></div>
            )}
            {CAIXA.includes(cur.tipo) && (
              <div className="r3-dims r3-ferr"><FundoSel m={cur} set={setCur} cls="" /><RodapeSel m={cur} set={setCur} cls="" /><FerrSel m={cur} set={setCur} a={a} cfg={cfg} prods={prods} cls="" /></div>
            )}
            {CAIXA.includes(cur.tipo) && (
              <div className="r3-tamp">
                <span>Tamponamento</span>
                {([['e', 'Esquerda'], ['d', 'Direita'], ['c', 'Em cima'], ['b', 'Embaixo']] as [keyof Tamp, string][]).map(([k, n]) => (k !== 'b' || tampBaixoOk(cur)) && (
                  <label key={k} className={cur.tamp?.[k] ? 'on' : ''}>
                    <input type="checkbox" checked={!!cur.tamp?.[k]} onChange={(e) => setTamp({ [k]: e.target.checked })} />{n}
                  </label>
                ))}
                <select value={cur.tamp?.esp || 18} onChange={(e) => setTamp({ esp: Number(e.target.value) })} title="Espessura do tamponamento">
                  {TAMP_ESP.map((v) => <option key={v} value={v}>{v} mm</option>)}
                </select>
              </div>
            )}
            <div className="r3-acts">
              <button className="mini" onClick={girar} title="Tecla R">↻ Girar</button>
              <button className="mini" onClick={() => setAbrir(aberto(cur.id) ? { todos: false, ids: abrir.ids.filter((x) => x !== cur.id) } : { ...abrir, ids: [...abrir.ids, cur.id] })}>
                {aberto(cur.id) ? '🚪 Fechar' : '🚪 Abrir'}
              </button>
              <button className="mini" onClick={duplicar}>⧉ Duplicar</button>
              {onEdit && CAIXA.includes(cur.tipo) && <button className="mini" onClick={() => onEdit(cur)}>✏️ Peça por peça</button>}
              {onSaveModelo && <button className="mini" onClick={() => onSaveModelo(cur)} title="Guarda este módulo, com as medidas e escolhas, na biblioteca">★ Salvar na biblioteca</button>}
              <button className="mini danger" onClick={apagar} title="Tecla Delete">🗑 Tirar</button>
            </div>
          </div>
        )}
        <div className="r3-live">
          <div className="r3-live-h"><i />ORÇAMENTO AO VIVO</div>
          <div className="r3-nums">
            <div><small>MÓDULOS</small><b>{a.mods.filter((m) => m.qtd > 0).length}</b></div>
            <div><small>PEÇAS</small><b>{pecas}</b></div>
            <div><small>FERRAG.</small><b>{ferr}</b></div>
          </div>
          <div className="r3-total"><span>Valor de venda</span><b>{R(res.venda)}</b></div>
          {res.avisos.length > 0 && <small className="r3-warn" title={res.avisos.join('\n')}>⚠ {res.avisos[0]}</small>}
        </div>
      </div>
    </div>
  );
}

type Stage = {
  r: THREE.WebGLRenderer; scene: THREE.Scene; cam: THREE.PerspectiveCamera; ctl: OrbitControls;
  room: THREE.Group | null; roomKey: string; subs: Map<string, THREE.Group>; keys: Map<string, string>;
  mt: Mats | null; mtKey: string; esp: number; sel: THREE.BoxHelper | null; dirty: boolean;
};
/** O que muda o desenho do módulo (lugar e nome não: só move). */
const modKey = (m: Mod) => JSON.stringify([m.tipo, m.l, m.a, m.p, m.portas, m.porta, m.gavetas, m.prateleiras, m.divisoes, m.fundo, m.fundoEsp ?? 6, m.tamp ?? null, m.pux ?? null, m.rodape ?? null, m.estr ?? null]);

/** Câmera de frente, à direita e de cima, mostrando a sala inteira. */
function vistaSala(cam: THREE.PerspectiveCamera, ctl: OrbitControls, S: { l: number; p: number; a: number }) {
  const L = S.l / 1000, P = S.p / 1000;
  const r = Math.max(L, P, 2.5);
  cam.position.set(L * 0.8, Math.max(3, r * 0.95), P + r * 1.05);
  ctl.target.set(L / 2, 0.8, P / 2);
  ctl.update();
}
