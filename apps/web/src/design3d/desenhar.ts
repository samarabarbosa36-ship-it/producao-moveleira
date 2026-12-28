import * as THREE from 'three';
import { antesDoCanto, ehBalcao, ladoL, type Modulo3D, paredes, type Ponto, type Projeto3D, quadroDe, sobras, SOLTO } from '../../../api/src/design3d/engine';
import { andar, area, arruma, type Bloco3D, dentro, embaixoDe, empurrar, type Face, FINO, furar, grossura, ladoDe } from '../../../api/src/design3d/formas';
import { acab } from './texturas';
import type { Ferramenta } from './Barra';
import { lerDigitado } from './mover';
import { lerMm } from './Num';
import type { Grude, Ima } from './cantos';
import type { Palco } from './scene';

/** Ferramentas de forma do SketchUp: Retângulo (R), Linha (L), Empurrar (P), Pintar (B) e o Mover das pedras. */
type V3 = THREE.Vector3;
type Plano = { t: 'h'; y: number } | { t: 'v'; p: V3; n: Ponto };
type Ret = { t: 'ret'; a: V3; pl: Plano; dir: Ponto; trava: boolean; /** Direção do que está em volta. */ eixo: Ponto; /** Começou num canto ou numa beira: deitado ou em pé, conforme para onde o mouse vai. */ solto: boolean; c: V3 | null; /** Como está aparecendo (o plano pode ter virado sozinho). */ vis?: Ret; x: number; y: number };
type Lin = { t: 'lin'; pts: V3[]; y: number; dir: Ponto; c: V3 | null; fecha: boolean };
type Emp = { t: 'emp'; b: Bloco3D; f: Face; p: V3; n: V3; d: number; x: number; y: number };
type Mov = { t: 'mov'; b: Bloco3D; p: V3; v: V3; copia: boolean; eixo: V3 | null; dir: Ponto; x: number; y: number };
export type Ctx = {
  palco: () => Palco | null; d: () => Projeto3D;
  /** Grava no projeto; com "antes", troca a última mudança em vez de somar outra no Desfazer. */
  grava: (d: Projeto3D, antes?: Projeto3D) => void;
  escolhe: (bloco: string | null) => void; mostra: (t: string) => void; dica: (t: string) => void;
  /** Acabamento escolhido na biblioteca. */
  cor: () => string | undefined; conta: (acab: string) => void;
};
const VERM = 0xdc2626, VERDE = 0x16a34a, AZUL = 0x2563eb, PRETO = 0x111827, ROXO = 0x7c3aed;
const r1 = (v: number) => Math.round(v * 10) / 10;
const mm = (v: number) => r1(v * 1000);
const texto = (v: number) => `${r1(v).toLocaleString('pt-BR')} mm`;
const novoId = () => Math.random().toString(36).slice(2, 10);
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const plano = (p: V3): Ponto => ({ x: mm(p.x), y: mm(p.z) });
/** "800;600", "800x600" ou "800 600". */
export function lerPar(t: string): [number, number] | null { const p = t.trim().split(/\s*[;x*]\s*|\s+/).map(lerMm); return p.length === 2 && p[0] && p[1] ? [p[0], p[1]] : null; }
export const nomeNovo = (d: Projeto3D, nome = 'Pedra') => { const n = new Set((d.blocos ?? []).map((b) => b.nome)); let i = 1; while (n.has(`${nome} ${i}`)) i++; return `${nome} ${i}`; };
/** Lado que cruza com outro lado: contorno em oito, não fecha uma face. */
const torto = (p: Ponto[]) => {
  const s = (a: Ponto, b: Ponto, c: Ponto) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)), n = p.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { if (i === 0 && j === n - 1) continue; const a = p[i], b = p[i + 1], c = p[j], e = p[(j + 1) % n]; if (s(a, b, c) * s(a, b, e) < 0 && s(c, e, a) * s(c, e, b) < 0) return true; }
  // Vai e volta em cima da mesma linha, ou passa duas vezes no mesmo ponto.
  return p.some((a, i) => { const b = p[(i + 1) % n], c = p[(i + 2) % n]; return p.some((q, j) => j > i && Math.hypot(q.x - a.x, q.y - a.y) < 1) || (Math.abs(s(a, b, c)) === 0 && (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0); });
};

export function criarDesenho(x: Ctx) {
  let g: Ret | Lin | Emp | Mov | null = null, dig = '';
  /** Onde o clique vai cair agora. */
  let onde: Grude | null = null;
  /** Último feito: ainda aceita outra medida digitada. */
  let feito: { g: Ret | Emp | Mov; D0: Projeto3D; depois: Projeto3D; id: string } | null = null;
  const pal = () => x.palco()!, blocos = (d = x.d()) => d.blocos ?? [];
  const limpa = () => { g = null; onde = null; dig = ''; pal()?.traco([]); pal()?.ensaiar(null); };

  /** Direção das coisas neste lugar: do módulo, da pedra ou da parede mais perto. */
  const direcao = (m: ReturnType<Palco['mira']>, p: V3): Ponto => {
    if (m?.dir) return { x: m.dir.x, y: m.dir.z };
    const b = m?.bloco && blocos().find((q) => q.id === m.bloco);
    if (b) { const [a, c] = b.pts, l = Math.hypot(c.x - a.x, c.y - a.y) || 1; return { x: (c.x - a.x) / l, y: (c.y - a.y) / l }; }
    const ws = paredes(x.d().sala), w = ws.find((q) => q.i === m?.parede) ?? ws.map((q) => ({ q, l: Math.abs((p.x * 1000 - q.a.x) * q.dentro.x + (p.z * 1000 - q.a.y) * q.dentro.y) })).sort((a, c) => a.l - c.l)[0]?.q;
    return w?.dir ?? { x: 1, y: 0 };
  };
  const noPlano = (cx: number, cy: number, pl: Plano): V3 | null => {
    const r = pal().raio(cx, cy), n = pl.t === 'h' ? V(0, 1, 0) : V(pl.n.x, 0, pl.n.y), o = pl.t === 'h' ? V(0, pl.y, 0) : pl.p, k = r.direction.dot(n);
    if (Math.abs(k) < 1e-4) return null;
    const t = o.clone().sub(r.origin).dot(n) / k;
    return t > 0 && t < 80 ? r.at(t, V(0, 0, 0)) : null;
  };
  /** O ponto do mouse no plano, grudado em canto ou beira que esteja perto. */
  const mirar = (cx: number, cy: number, pl: Plano): { p: V3; gruda: boolean; ima: Ima } | null => {
    const s = pal(), m = s.mira(cx, cy), livre = noPlano(cx, cy, pl);
    if (m && m.ima !== 'face') { const f = pl.t === 'h' ? m.p.y - pl.y : (m.p.x - pl.p.x) * pl.n.x + (m.p.z - pl.p.z) * pl.n.y; if (Math.abs(f) < 0.003) return { p: m.p, gruda: true, ima: m.ima }; }
    if (!livre || pl.t === 'v') return livre && { p: livre, gruda: false, ima: 'face' };
    const longe = (q: V3) => { const t = s.naTela(q); return t.atras ? 1e9 : Math.hypot(t.x - cx, t.y - cy); };
    const D = x.d(), beiras = [D.sala.fechado ? D.sala.pts : [...D.sala.pts, null], ...blocos().filter((b) => Math.min(Math.abs(b.y / 1000 - pl.y), Math.abs((b.y + b.alt) / 1000 - pl.y)) < 0.003).map((b) => b.pts)];
    const em = (q: Ponto) => V(q.x / 1000, pl.y, q.y / 1000);
    const cantos = beiras.flat().filter((q): q is Ponto => !!q).map(em).map((p) => ({ p, l: longe(p) })).sort((a, b) => a.l - b.l)[0];
    if (cantos && cantos.l < 11) return { p: cantos.p, gruda: true, ima: 'canto' };
    let melhor: { p: V3; l: number } | null = null;
    for (const l of beiras) l.forEach((a, i) => {
      const b = l[(i + 1) % l.length];
      if (!a || !b) return;
      const A = em(a), e = em(b).sub(A), t = Math.max(0, Math.min(1, livre.clone().sub(A).dot(e) / (e.lengthSq() || 1))), p = A.addScaledVector(e, t), q = longe(p);
      if (q < 9 && (!melhor || q < melhor.l)) melhor = { p, l: q };
    });
    return melhor ? { p: (melhor as { p: V3 }).p, gruda: true, ima: 'beira' } : { p: livre, gruda: false, ima: 'face' };
  };

  /** Primeiro ponto do desenho: o canto, a beira ou o ponto livre em milímetro inteiro. */
  const comeco = (cx: number, cy: number) => {
    const m = pal().mira(cx, cy), livre = m?.p ?? noPlano(cx, cy, { t: 'h', y: 0 }), emPe = !!m?.n && Math.abs(m.n.y) < 0.5;
    if (!livre) return null;
    const preso = !!m && m.ima !== 'face', g1 = preso || emPe ? null : mirar(cx, cy, { t: 'h', y: livre.y }), mil = (v: number) => Math.round(v * 1000) / 1000;
    const p = preso ? m!.p : g1?.gruda ? g1.p : emPe ? V(livre.x, mil(livre.y), livre.z) : V(mil(livre.x), livre.y, mil(livre.z));
    return { m, p, emPe, solto: preso || !!g1?.gruda };
  };

  // ---------- Formas novas ----------
  /** A pedra escolhida na biblioteca; sem escolha, a da última pedra do projeto. */
  const corNova = () => { const c = acab(x.cor()); return c && c.tipo !== 'tinta' ? c.id : blocos().at(-1)?.cor ?? 'sis-preto'; };
  const nova = (q: Pick<Bloco3D, 'pts' | 'y' | 'alt'>): Bloco3D => ({ id: novoId(), nome: nomeNovo(x.d()), cor: corNova(), ...q, pts: arruma(q.pts), y: r1(q.y) });
  const medidas = (r: Ret, c: V3) => { const dx = c.x - r.a.x, dz = c.z - r.a.z; return { u: mm(dx * r.dir.x + dz * r.dir.y), v: r.pl.t === 'h' ? mm(-dx * r.dir.y + dz * r.dir.x) : mm(c.y - r.a.y) }; };
  const cantosRet = (r: Ret, u: number, v: number): V3[] => {
    const e = V(r.dir.x, 0, r.dir.y).multiplyScalar(u / 1000), f = (r.pl.t === 'h' ? V(-r.dir.y, 0, r.dir.x) : V(0, 1, 0)).multiplyScalar(v / 1000);
    return [r.a.clone(), r.a.clone().add(e), r.a.clone().add(e).add(f), r.a.clone().add(f)];
  };
  const blocoRet = (r: Ret, u: number, v: number): Bloco3D => {
    const c = cantosRet(r, u, v);
    if (r.pl.t === 'h') return nova({ pts: c.map(plano), y: r.pl.y * 1000, alt: FINO });
    // Em pé: uma lâmina encostada na face onde foi desenhada.
    const a = plano(c[0]), b = plano(c[1]), n = r.pl.n;
    return nova({ pts: [a, b, { x: b.x + n.x * FINO, y: b.y + n.y * FINO }, { x: a.x + n.x * FINO, y: a.y + n.y * FINO }], y: mm(Math.min(c[0].y, c[2].y)), alt: Math.abs(v) });
  };
  const poeRet = (r: Ret, u: number, v: number, antes?: Projeto3D) => {
    if (Math.abs(u) < 2 || Math.abs(v) < 2) { x.dica('Muito pequeno. Leve o mouse mais longe ou digite 800;600 e Enter.'); return; }
    if (blocos().length >= 400) { x.dica('O projeto chegou no limite de 400 formas.'); return; }
    const D0 = antes ?? x.d(), b = blocoRet(r, u, v);
    limpa();
    if (antes) { b.nome = nomeNovo(D0); }
    const D = { ...D0, blocos: [...blocos(D0), b] };
    x.grava(D, antes);
    x.escolhe(b.id);
    feito = { g: { ...r, c: cantosRet(r, u, v)[2] }, D0, depois: x.d(), id: b.id };
    x.mostra(`${r1(Math.abs(u)).toLocaleString('pt-BR')} ; ${r1(Math.abs(v)).toLocaleString('pt-BR')} mm`);
    x.dica(embaixoDe(b, blocos()) ? 'Para abrir o recorte da cuba, aperte P e empurre esta face para baixo.' : 'Agora aperte P e puxe a face para dar a espessura.');
  };
  const levaRet = (r: Ret, cx: number, cy: number) => {
    const m = pal().mira(cx, cy), a = r.a;
    // Começou num canto: o outro ponto diz se é deitado ou em pé, como no SketchUp (as setas mandam).
    if (!r.trava && r.solto) {
      const eixo = (n: Ponto) => { const e = { x: -n.y, y: n.x }; return { dir: e, n }; };
      const e = m && m.ima !== 'face' ? { x: m.p.x - a.x, y: m.p.z - a.z } : null, l = e ? Math.hypot(e.x, e.y) : 0;
      let pe: { dir: Ponto; n: Ponto } | null = null;
      if (e && m && Math.abs(m.p.y - a.y) > 0.004) {
        const q = [r.eixo, { x: -r.eixo.y, y: r.eixo.x }].find((d) => l > 0.004 && Math.abs(e.x * d.x + e.y * d.y) / l > 0.999);
        if (q) pe = eixo({ x: -q.y, y: q.x });
      } else if (!e && m?.n && m.bate && Math.abs(m.n.y) < 0.5 && Math.abs((m.bate.x - a.x) * m.n.x + (m.bate.z - a.z) * m.n.z) < 0.004) pe = eixo({ x: m.n.x, y: m.n.z });
      if (pe) { const olha = pal().cam.position.clone().sub(a), sg = olha.x * pe.n.x + olha.z * pe.n.y < 0 ? -1 : 1; r = { ...r, dir: pe.dir, pl: { t: 'v', p: a, n: { x: pe.n.x * sg, y: pe.n.y * sg } } }; }
      else r = { ...r, dir: r.eixo, pl: { t: 'h', y: a.y } };
    }
    const alvo = mirar(cx, cy, r.pl), c = alvo?.p;
    if (!c) return null;
    onde = { p: c, ima: alvo!.ima };
    const { u, v } = medidas(r, c), q = { u: Math.round(u * 2) / 2, v: Math.round(v * 2) / 2 }, k = cantosRet(r, q.u, q.v);
    pal().traco([...k, k[0]], r.pl.t === 'h' ? AZUL : ROXO);
    if (!dig) x.mostra(`${Math.abs(q.u).toLocaleString('pt-BR')} ; ${Math.abs(q.v).toLocaleString('pt-BR')} mm`);
    return { r, ...q };
  };
  const levaLin = (l: Lin, cx: number, cy: number, reto: boolean) => {
    const m = mirar(cx, cy, { t: 'h', y: l.y }), a = l.pts.at(-1)!, p0 = l.pts[0], s = pal();
    if (!m) return;
    const t0 = s.naTela(p0);
    l.fecha = l.pts.length > 2 && Math.hypot(t0.x - cx, t0.y - cy) < 13;
    let c = l.fecha ? p0.clone() : m.p.clone(), cor = PRETO;
    const e = c.clone().sub(a);
    for (const [q, k] of [[l.dir, VERM], [{ x: -l.dir.y, y: l.dir.x }, VERDE]] as const) {
      const u = e.x * q.x + e.z * q.y, fora = Math.abs(-e.x * q.y + e.z * q.x);
      if (l.fecha || (m.gruda && m.ima !== 'beira' && !reto)) { if (fora < 0.001) cor = k; continue; }
      if (fora < Math.abs(u) * (reto ? 1 : 0.06)) {
        cor = k;
        // Na altura do primeiro ponto: gruda, para fechar no esquadro.
        const up = (p0.x - a.x) * q.x + (p0.z - a.z) * q.y, perto = s.naTela(V(a.x + q.x * up, a.y, a.z + q.y * up)), f = l.pts.length > 1 && Math.hypot(perto.x - cx, perto.y - cy) < 12 ? up : m.ima === 'beira' ? u : Math.round(u * 1000) / 1000;
        c = V(a.x + q.x * f, a.y, a.z + q.y * f);
        break;
      }
    }
    l.c = c;
    onde = { p: c, ima: l.fecha ? 'canto' : m.ima };
    s.traco([...l.pts, c], l.fecha ? AZUL : cor);
    if (!dig) x.mostra(texto(mm(c.distanceTo(a))));
  };
  const poePonto = (l: Lin, c: V3) => {
    if (c.distanceTo(l.pts.at(-1)!) < 0.002) return;
    l.pts.push(c.clone()); dig = '';
    pal().traco(l.pts);
    if (l.pts.length === 3) x.dica('Para fechar a face, clique no primeiro ponto ou aperte Enter.');
    if (l.pts.length >= 60) fechaLin(l);
  };
  const fechaLin = (l: Lin) => {
    const pts = l.pts.map(plano);
    if (pts.length < 3 || Math.abs(area(pts)) < 100) { x.dica('Faltam pontos para fechar a face.'); return; }
    if (torto(pts)) { x.dica('As linhas se cruzam. Aperte Backspace para tirar o último ponto.'); return; }
    if (blocos().length >= 400) { x.dica('O projeto chegou no limite de 400 formas.'); return; }
    const b = nova({ pts, y: l.y * 1000, alt: FINO });
    limpa();
    x.grava({ ...x.d(), blocos: [...blocos(), b] });
    x.escolhe(b.id); x.mostra('');
    x.dica(embaixoDe(b, blocos()) ? 'Para abrir o recorte, aperte P e empurre esta face para baixo.' : 'Agora aperte P e puxe a face para dar a espessura.');
  };

  // ---------- Empurrar ----------
  const levaEmp = (q: Emp, cx: number, cy: number) => {
    const m = pal().mira(cx, cy);
    let d: number;
    if (m?.canto && m.bloco !== q.b.id) d = mm(m.p.clone().sub(q.p).dot(q.n));
    else {
      const r = pal().raio(cx, cy), w = q.p.clone().sub(r.origin), b = q.n.dot(r.direction), k = 1 - b * b;
      if (k < 1e-3) return;
      d = Math.round(((b * r.direction.dot(w) - q.n.dot(w)) / k) * 1000);
    }
    d = Math.max(-10000, Math.min(10000, d));
    const novo = d ? empurrar(q.b, q.f, d) : q.b;
    if (!novo) return;
    q.d = d;
    onde = m?.canto && m.bloco !== q.b.id ? { p: m.p, ima: m.ima } : null;
    pal().ensaiar(novo);
    if (!dig) x.mostra(texto(Math.abs(d)));
  };
  const poeEmp = (q: Emp, d: number, antes?: Projeto3D) => {
    const D0 = antes ?? x.d(), pedra = d < 0 && q.f.t === 'topo' ? embaixoDe(q.b, blocos(D0)) : undefined;
    if (pedra) { // face desenhada em cima da pedra e empurrada para dentro: recorte
      limpa();
      x.grava({ ...D0, blocos: blocos(D0).filter((b) => b.id !== q.b.id).map((b) => (b.id === pedra.id ? furar(b, q.b) : b)) }, antes);
      x.escolhe(pedra.id); x.mostra(''); x.dica('Recorte aberto na pedra.');
      feito = null;
      return true;
    }
    const novo = empurrar(q.b, q.f, d);
    if (!novo) { x.dica('Não dá para empurrar tanto assim.'); return false; }
    limpa();
    x.grava({ ...D0, blocos: blocos(D0).map((b) => (b.id === novo.id ? novo : b)) }, antes);
    x.escolhe(novo.id);
    x.mostra(texto(Math.abs(d))); x.dica('');
    feito = { g: { ...q, d }, D0, depois: x.d(), id: novo.id };
    return true;
  };

  // ---------- Mover ----------
  const levaMov = (q: Mov, cx: number, cy: number, reto: boolean) => {
    const s = pal(), m = s.mira(cx, cy);
    let v: V3 | null = null;
    if (q.eixo) {
      if (m?.canto) v = q.eixo.clone().multiplyScalar(m.p.clone().sub(q.p).dot(q.eixo));
      else { const r = s.raio(cx, cy), w = q.p.clone().sub(r.origin), b = q.eixo.dot(r.direction), k = 1 - b * b; if (k > 1e-3) v = q.eixo.clone().multiplyScalar(Math.round(((b * r.direction.dot(w) - q.eixo.dot(w)) / k) * 1000) / 1000); }
    } else {
      const c = mirar(cx, cy, { t: 'h', y: q.p.y });
      if (m?.canto) v = m.p.clone().sub(q.p);
      else if (c) {
        v = c.p.clone().sub(q.p);
        if (!c.gruda || reto) for (const e of [V(q.dir.x, 0, q.dir.y), V(-q.dir.y, 0, q.dir.x)]) { const u = v.dot(e); if (v.clone().addScaledVector(e, -u).length() < Math.abs(u) * (reto ? 1 : 0.05)) { v = e.multiplyScalar(Math.round(u * 1000) / 1000); break; } }
      }
    }
    if (!v || v.length() > 60) return;
    q.v = v;
    onde = { p: q.p.clone().add(v), ima: m?.canto ? m.ima : 'face' };
    mostraMov(q);
  };
  const corDe = (q: Mov) => { const l = q.v.length() || 1, u = Math.abs(q.v.x * q.dir.x + q.v.z * q.dir.y) / l, f = Math.abs(-q.v.x * q.dir.y + q.v.z * q.dir.x) / l; return Math.abs(q.v.y) / l > 0.999 ? AZUL : u > 0.999 ? VERM : f > 0.999 ? VERDE : PRETO; };
  const emMm = (v: V3, k = 1) => ({ x: v.x * 1000 * k, y: v.y * 1000 * k, z: v.z * 1000 * k });
  const mostraMov = (q: Mov) => {
    pal().ensaiar(andar(q.b, emMm(q.v)), q.copia);
    pal().traco([q.p, q.p.clone().add(q.v)], corDe(q));
    if (!dig) x.mostra(texto(q.v.length() * 1000));
  };
  const poeMov = (q: Mov, passos: number[], antes?: Projeto3D) => {
    const D0 = antes ?? x.d();
    if (q.v.length() < 0.0005) { limpa(); x.mostra(''); return; }
    limpa();
    const novos = passos.map((k) => andar(q.b, emMm(q.v, k)));
    let D: Projeto3D = D0;
    if (q.copia) for (const b of novos) D = { ...D, blocos: [...blocos(D), { ...b, id: novoId(), nome: nomeNovo(D, q.b.nome.replace(/ \d+$/, '')) }] };
    else D = { ...D0, blocos: blocos(D0).map((b) => (b.id === q.b.id ? novos[0] : b)) };
    if (blocos(D).length > 400) { x.dica('O projeto chegou no limite de 400 formas.'); return; }
    x.grava(D, antes);
    x.dica('');
    const id = q.copia ? blocos(D).at(-1)!.id : q.b.id;
    x.escolhe(id);
    feito = { g: q, D0, depois: x.d(), id };
  };

  /** Medida digitada + Enter. */
  const aplica = () => {
    const t = dig, atual = g, f = !g && feito && feito.depois === x.d() ? feito : null, alvo = atual ?? f?.g, antes = f?.D0;
    dig = '';
    if (!alvo) { x.mostra(''); return; }
    const ruim = (m: string) => { x.dica(m); x.mostra(''); };
    if (alvo.t === 'ret') {
      const p = lerPar(t), r = alvo.vis ?? alvo, o = r.c ? medidas(r, r.c) : { u: 1, v: 1 };
      if (!p) { ruim('Digite as duas medidas, por exemplo 1200;600, e aperte Enter.'); return; }
      poeRet(r, Math.abs(p[0]) * (o.u < 0 ? -1 : 1), Math.abs(p[1]) * (o.v < 0 ? -1 : 1), antes);
      return;
    }
    const v = lerDigitado(t);
    if (alvo.t === 'mov' && v && !('mm' in v)) {
      if (!f || !alvo.copia) { ruim('Para fazer várias cópias: copie a primeira (M, Ctrl, clique), depois digite 3x e Enter.'); return; }
      const n = 'vezes' in v ? v.vezes : v.divide;
      poeMov(alvo, Array.from({ length: n }, (_, i) => ('vezes' in v ? i + 1 : (i + 1) / n)), antes);
      x.mostra('vezes' in v ? `${n}x` : `/${n}`);
      return;
    }
    if (!v || !('mm' in v) || !v.mm) { ruim('Não entendi a medida. Digite só o número, em milímetros.'); return; }
    if (alvo.t === 'lin') {
      const a = alvo.pts.at(-1)!, e = (alvo.c ?? a.clone().add(V(alvo.dir.x, 0, alvo.dir.y))).clone().sub(a);
      if (e.length() < 1e-4) { ruim('Leve o mouse para o lado que quer e digite de novo.'); return; }
      poePonto(alvo, a.clone().addScaledVector(e.normalize(), v.mm / 1000));
    } else if (alvo.t === 'emp') { const q = { ...alvo }; if (!poeEmp(q, (alvo.d < 0 ? -1 : 1) * v.mm, antes)) x.mostra(''); }
    else {
      const e = alvo.v.length() > 1e-4 ? alvo.v.clone().normalize() : alvo.eixo?.clone() ?? V(alvo.dir.x, 0, alvo.dir.y);
      poeMov({ ...alvo, v: e.multiplyScalar(v.mm / 1000) }, [1], antes);
      x.mostra(texto(Math.abs(v.mm)));
    }
  };

  const pintar = (cx: number, cy: number, todas: boolean, pega = false) => {
    const m = pal().mira(cx, cy), D = x.d();
    // Parede é fina de lado: vale a face que foi tocada, não o canto que está perto.
    if (!m) return;
    const b = m.bloco && blocos().find((q) => q.id === m.bloco);
    if (pega) { const c = b ? b.cor : m.parede != null ? D.tintas?.[m.parede] : m.chao ? D.piso : undefined; if (c) x.conta(c); else x.dica('Aqui ainda não tem acabamento.'); return; }
    const c = x.cor();
    if (!c) { x.dica('Escolha primeiro uma pedra, um piso ou uma tinta na lista.'); return; }
    if (b) x.grava({ ...D, blocos: blocos().map((q) => (q.id === b.id || (todas && q.cor === b.cor) ? { ...q, cor: c } : q)) });
    else if (m.parede != null) x.grava({ ...D, tintas: { ...D.tintas, ...(todas ? Object.fromEntries(paredes(D.sala).map((w) => [w.i, c])) : { [m.parede]: c }) } });
    else if (m.chao) x.grava({ ...D, piso: c });
    else if (m.mod) x.dica('A cor dos módulos vem das chapas: troque na aba Materiais.');
  };

  return {
    get ativo() { return !!g; },
    get onde() { return g ? onde : null; },
    pintar,
    cancela() { if (pal()) limpa(); feito = null; },
    /** Clique do mouse. Devolve true quando era daqui. */
    desce(e: React.PointerEvent, ferr: Ferramenta, escolhido: string | null): boolean {
      const s = pal(), cx = e.clientX, cy = e.clientY;
      if (ferr === 'pintar') { pintar(cx, cy, e.shiftKey, e.altKey); return true; }
      if (ferr === 'retangulo') {
        if (g?.t === 'ret') { const q = levaRet(g, cx, cy); if (q) poeRet(q.r, q.u, q.v); return true; }
        const ini = comeco(cx, cy);
        if (!ini) return true;
        const { m, p, emPe, solto } = ini, dir = direcao(m, p);
        const n = emPe ? { x: m!.n!.x, y: m!.n!.z } : null;
        feito = null; dig = '';
        g = { t: 'ret', a: p.clone(), pl: n ? { t: 'v', p, n } : { t: 'h', y: p.y }, dir: n ? { x: -n.y, y: n.x } : dir, trava: false, solto, eixo: dir, c: null, x: cx, y: cy };
        x.mostra('0 ; 0 mm');
        return true;
      }
      if (ferr === 'linha') {
        if (g?.t === 'lin') { levaLin(g, cx, cy, e.shiftKey); if (g.fecha) fechaLin(g); else if (g.c) poePonto(g, g.c); return true; }
        const ini = comeco(cx, cy);
        if (!ini) return true;
        const { m, p } = ini;
        feito = null; dig = '';
        g = { t: 'lin', pts: [p.clone()], y: p.y, dir: direcao(m, p), c: null, fecha: false };
        x.mostra('0 mm');
        return true;
      }
      if (ferr === 'empurrar') {
        if (g?.t === 'emp') { levaEmp(g, cx, cy); poeEmp(g, g.d); return true; }
        const m = s.mira(cx, cy), b = m?.bloco && blocos().find((q) => q.id === m.bloco);
        if (!b || !m?.n || !m.bate) { x.dica('Clique numa face da pedra. Os módulos mudam de medida no painel da direita.'); return true; }
        const p = m.bate, i = Math.abs(m.n.y) > 0.5 ? 0 : ladoDe(b.pts, { x: m.n.x, y: m.n.z }, { x: p.x * 1000, y: p.z * 1000 });
        // Numa face ainda fina, a beirada vale como a própria face.
        const deitada = b.alt <= FINO + 0.05, f: Face | null = m.n.y > 0.5 || (deitada && m.n.y > -0.5) ? { t: 'topo' } : m.n.y < -0.5 ? { t: 'base' } : i < 0 ? null : { t: 'lado', i };
        if (!f) { x.dica('Para mudar um recorte, use "Tirar recortes" no painel e faça de novo.'); return true; }
        feito = null; dig = '';
        g = { t: 'emp', b, f, p: p.clone(), n: f.t === 'topo' ? V(0, 1, 0) : f.t === 'base' ? V(0, -1, 0) : m.n.clone(), d: 0, x: cx, y: cy };
        x.escolhe(b.id);
        x.mostra(`0 mm (hoje ${texto(grossura(b, f))})`);
        return true;
      }
      if (ferr === 'mover') {
        if (g?.t === 'mov') { levaMov(g, cx, cy, e.shiftKey); poeMov(g, [1]); return true; }
        const m = s.mira(cx, cy), b = blocos().find((q) => q.id === (escolhido ?? m?.bloco));
        if (!b || !m || (escolhido && m.mod)) return false;
        feito = null; dig = '';
        g = { t: 'mov', b, p: m.p.clone(), v: V(0, 0, 0), copia: false, eixo: null, dir: direcao({ ...m, dir: null, bloco: b.id }, m.p), x: cx, y: cy };
        x.escolhe(b.id);
        x.mostra('0 mm');
        return true;
      }
      return false;
    },
    move(e: React.PointerEvent): boolean {
      const cx = e.clientX, cy = e.clientY;
      if (!g) return false;
      if (g.t === 'ret') { const q = levaRet(g, cx, cy); if (q) { g.c = cantosRet(q.r, q.u, q.v)[2]; g.vis = { ...q.r, c: g.c, vis: undefined }; } }
      else if (g.t === 'lin') levaLin(g, cx, cy, e.shiftKey);
      else if (g.t === 'emp') levaEmp(g, cx, cy);
      else levaMov(g, cx, cy, e.shiftKey);
      return true;
    },
    /** Arrastou segurando o botão: soltar termina, como no SketchUp. */
    solta(e: React.PointerEvent): boolean {
      if (!g || g.t === 'lin') return !!g;
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < 7) return true;
      if (g.t === 'ret') { const q = levaRet(g, e.clientX, e.clientY); if (q) poeRet(q.r, q.u, q.v); } else if (g.t === 'emp') poeEmp(g, g.d); else poeMov(g, [1]);
      return true;
    },
    tecla(e: KeyboardEvent, ferr: Ferramenta): boolean {
      const t = e.key.toLowerCase(), q = g;
      if (e.key === 'Escape') { if (!q) { feito = null; return false; } limpa(); x.mostra(''); return true; }
      if (q?.t === 'mov' && e.key === 'Control' && !e.repeat) { q.copia = !q.copia; mostraMov(q); return true; }
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (q && e.key.startsWith('Arrow')) {
        if (q.t === 'mov') { const e2 = e.key === 'ArrowUp' || e.key === 'ArrowDown' ? V(0, 1, 0) : e.key === 'ArrowRight' ? V(q.dir.x, 0, q.dir.y) : V(-q.dir.y, 0, q.dir.x); q.eixo = q.eixo?.equals(e2) ? null : e2; x.dica(!q.eixo ? 'Solto: anda para qualquer lado.' : q.eixo.y ? 'Preso: só sobe e desce.' : 'Preso: só anda nesta direção.'); return true; }
        if (q.t === 'ret') {
          const olha = pal().cam.position.clone().sub(q.a), base = q.dir, d = e.key === 'ArrowLeft' ? { x: -base.y, y: base.x } : base;
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') q.pl = { t: 'h', y: q.a.y };
          else { const n = { x: -d.y, y: d.x }, sg = olha.x * n.x + olha.z * n.y < 0 ? -1 : 1; q.dir = d; q.pl = { t: 'v', p: q.a, n: { x: n.x * sg, y: n.y * sg } }; }
          q.trava = true;
          x.dica(q.pl.t === 'h' ? 'Retângulo deitado.' : 'Retângulo em pé.');
          return true;
        }
        return false;
      }
      const vale = q || (feito && feito.depois === x.d() && ((feito.g.t === 'ret' && ferr === 'retangulo') || (feito.g.t === 'emp' && ferr === 'empurrar') || (feito.g.t === 'mov' && ferr === 'mover')));
      if (!vale) return false;
      if (/^[\d.,;\-/*]$/.test(e.key) || (dig && /^[xmc]$/.test(t))) { dig += t; x.mostra(dig); return true; }
      if (e.key === 'Backspace') { if (dig) { dig = dig.slice(0, -1); x.mostra(dig); } else if (q?.t === 'lin' && q.pts.length > 1) { q.pts.pop(); pal().traco(q.pts); } return true; }
      if (e.key === 'Enter') { if (dig) aplica(); else if (q?.t === 'lin') fechaLin(q); return true; }
      return false;
    },
  };
}
export type Desenho3 = ReturnType<typeof criarDesenho>;

/** Bancada de 20 mm em cima do balcão e dos vizinhos encostados da mesma altura; null = já tem. Com canto em L no meio, sai uma pedra só em L. */
export function bancada(m0: Modulo3D, d: Projeto3D, cor: string): Bloco3D | null {
  const topo = (o: Modulo3D) => o.a + o.rodape, fim = (o: Modulo3D) => o.s + o.l + sobras(o).d, ini0 = (o: Modulo3D) => o.s - sobras(o).e;
  const irmaos = (k: Modulo3D) => d.mods.filter((o) => ehBalcao(o) && o.canto !== 'L' && Math.abs(topo(o) - topo(k)) < 1);
  for (const k of d.mods.filter((o) => o.canto === 'L' && ehBalcao(o) && o.parede !== SOLTO && Math.abs(topo(o) - topo(m0)) < 1)) {
    const w = paredes(d.sala).find((x) => x.i === k.parede), ant = antesDoCanto(d.sala, k.parede), { l2, p2 } = ladoL(k);
    if (!w || !ant) continue;
    let u = fim(k), v = l2 + sobras(k).e, prof = k.p, prof2 = p2;
    const juntos = [k];
    for (let achou = true; achou;) {
      achou = false;
      for (const o of irmaos(k)) {
        if (juntos.includes(o)) continue;
        if (o.parede === w.i && Math.abs(ini0(o) - u) < 5) { u = fim(o); prof = Math.max(prof, o.p); } else if (o.parede === ant.i && Math.abs(ant.comp - fim(o) - v) < 5) { v = ant.comp - ini0(o); prof2 = Math.max(prof2, o.p); } else continue;
        juntos.push(o); achou = true;
      }
    }
    if (!juntos.some((o) => o.id === m0.id)) continue;
    const y = topo(k), em = (a: number, b: number): Ponto => ({ x: r1(w.a.x + w.dir.x * a + w.dentro.x * b), y: r1(w.a.y + w.dir.y * a + w.dentro.y * b) });
    if ((d.blocos ?? []).some((b) => b.y < y + 19 && b.y + b.alt > y + 1 && [em(k.p / 2, k.p / 2), em(k.l - 50, k.p / 2), em(p2 / 2, l2 - 50)].some((q) => dentro(q, b.pts)))) return null;
    return { id: novoId(), nome: nomeNovo(d, 'Bancada'), pts: arruma([em(0, 0), em(u, 0), em(u, prof + 40), em(prof2 + 40, prof + 40), em(prof2 + 40, v), em(0, v)]), y, alt: 20, cor };
  }
  const m = m0;
  const alto = (o: Modulo3D) => o.a + o.rodape, q = quadroDe(m, d.sala);
  if (!q) return null;
  const ms = [m], resto = d.mods.filter((o) => o.id !== m.id && ehBalcao(o) && o.parede === m.parede && m.parede !== SOLTO && Math.abs(alto(o) - alto(m)) < 1);
  for (let achou = true; achou;) { achou = false; for (const o of resto) if (!ms.includes(o) && ms.some((k) => Math.abs(fim(k) - ini0(o)) < 5 || Math.abs(fim(o) - ini0(k)) < 5)) { ms.push(o); achou = true; } }
  const ini = m.parede === SOLTO ? 0 : m.s, y = alto(m), v1 = Math.max(...ms.map((o) => o.p)) + 40;
  let u0 = Math.min(...ms.map((o) => (m.parede === SOLTO ? -sobras(o).e : ini0(o)))) - ini, u1 = Math.max(...ms.map((o) => (m.parede === SOLTO ? o.l + sobras(o).d : fim(o)))) - ini;
  const em = (u: number, v: number): Ponto => ({ x: r1(q.o.x + q.dir.x * u + q.dentro.x * v), y: r1(q.o.y + q.dir.y * u + q.dentro.y * v) });
  const outras = (d.blocos ?? []).filter((b) => b.y < y + 19 && b.y + b.alt > y + 1);
  if (outras.some((b) => dentro(em(m.l / 2, m.p / 2), b.pts))) return null;
  // Encontro com a bancada da parede ao lado (canto): encosta nela, sem entrar uma na outra.
  for (const b of outras) {
    const u = b.pts.map((p) => (p.x - q.o.x) * q.dir.x + (p.y - q.o.y) * q.dir.y), v = b.pts.map((p) => (p.x - q.o.x) * q.dentro.x + (p.y - q.o.y) * q.dentro.y);
    if (Math.max(...v) < 5 || Math.min(...v) > v1 - 5) continue;
    if (Math.abs(Math.max(...u) - u0) < 100) u0 = Math.max(...u);
    if (Math.abs(Math.min(...u) - u1) < 100) u1 = Math.min(...u);
  }
  return { id: novoId(), nome: nomeNovo(d, 'Bancada'), pts: arruma([em(u0, 0), em(u1, 0), em(u1, v1), em(u0, v1)]), y, alt: 20, cor };
}
