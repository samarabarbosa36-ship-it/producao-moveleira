import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { comTamp, type Cat3D, type Corr3D, limparPadroes, type Mat3D, type Modulo3D, novoModulo, PADROES0, type Padroes3D, type PadraoMod, type Prod3D, RECUO_PRAT, type Regras3D, vestir } from '../../../api/src/design3d/engine';
import type { Acab3D, TipoAcab } from '../../../api/src/design3d/formas';
import { Acabamentos } from './Acabamentos';
import { Puxadores, todosPux } from './Puxadores';
import type { Puxador3D } from '../../../api/src/design3d/puxadores';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { Amostra, projetoAmostra } from './Amostra';
import { ajustar, criar, deModelo, type Modelo, nomeChave, PRONTOS } from './biblioteca';
import { Desenho, type Qual } from './Desenho';
import { Guardar } from './Guardar';
import { FERR } from './Materiais';
import { Mini, Props } from './Modulo';
import { Num } from './Num';
import { MaisPecas, PecaEdit } from './PecaEdit';
import { DetalhePeca, useCalc } from './pecas';
import { FitasProjeto, SelMat } from './SelMat';
import { Ic } from './icones';
import './estilo';

type Sala = { rev: number; p: Padroes3D };
type Base = { mats: Mat3D[]; prods: Prod3D[] };
/** Tela dos administradores: como os módulos novos nascem, as medidas de fabricação e os módulos da empresa. */
export default function Padroes() {
  const { data, error } = useLoad(() => Promise.all([api.get<Sala>('/projetos-3d/padroes'), api.get<Base>('/projetos-3d/base'), api.get<Modelo[]>('/projetos-3d/biblioteca'), api.get<Acab3D[]>('/projetos-3d/acabamentos'), api.get<Puxador3D[]>('/projetos-3d/puxadores')]), []);
  if (!data) return error ? <div className="p3ui p3"><ErrorBox error={error} /></div> : <Loading show />;
  return <Tela v={data[0]} base={data[1]} modelos0={data[2]} acabs0={data[3]} puxs0={data[4]} />;
}

const MENU = [
  ['Módulos', [['balcao', 'Balcões'], ['aereo', 'Aéreos'], ['torre', 'Torres'], ['nicho', 'Nichos'], ['lib', 'Biblioteca da empresa']]],
  ['Fabricação', [['portas', 'Portas e dobradiças'], ['gavetas', 'Gavetas e corrediças'], ['rodape', 'Rodapé'], ['furos', 'Furos e fundo']]],
  ['Ambiente', [['acab', 'Pedras, pisos e tintas']]],
  ['Projeto novo', [['mats', 'Chapas e ferragens'], ['pux', 'Puxadores']]],
] as const;
type Aba = (typeof MENU)[number][1][number][0];
const CATS: Record<Cat3D, { t: string; m: Partial<Modulo3D> & Pick<Modulo3D, 'tipo'>; des: Qual }> = {
  balcao: { t: 'Todo balcão novo, de porta ou de gaveta, já entra no projeto assim.', m: { tipo: 'portas', l: 800, portas: 2 }, des: 'balcao' },
  aereo: { t: 'Todo aéreo novo com porta já entra no projeto assim.', m: { tipo: 'aereo', l: 800, portas: 2 }, des: 'aereo' },
  torre: { t: 'Torre e armário alto, que ficam no chão.', m: { tipo: 'aereo', nome: 'Torre', l: 600, a: 2100, portas: 2, prateleiras: 4, rodape: 100 }, des: 'aereo' },
  nicho: { t: 'Caixa aberta, sem porta.', m: { tipo: 'aereo', nome: 'Nicho', l: 800, portas: 0, prateleiras: 1 }, des: 'aereo' },
};
/** Campo de medida com a letra do desenho. */
function M({ l, t, v, set, min = 0, max = 1000, foco, un = 'mm', nota }: { l?: string; t: string; v: number; set: (v: number) => void; min?: number; max?: number; foco: (l: string) => void; un?: string; nota?: string }) {
  return <label className="p3-med-c" onFocus={() => foco(l ?? '')} onMouseEnter={() => foco(l ?? '')}><i className={l ? '' : 'vz'}>{l}</i><span>{t}{nota && <small className="muted">{nota}</small>}</span><Num value={v} min={min} max={max} onChange={set} /><small>{un}</small></label>;
}

function Tela({ v, base, modelos0, acabs0, puxs0 }: { v: Sala; base: Base; modelos0: Modelo[]; acabs0: Acab3D[]; puxs0: Puxador3D[] }) {
  const [puxs, setPuxs] = useState(puxs0), [prods, setProds] = useState(base.prods);
  const [acabs, setAcabs] = useState(acabs0), [tipoAc, setTipoAc] = useState<TipoAcab>('pedra');
  const [rev, setRev] = useState(v.rev), [p, setP] = useState(v.p), [salvo, setSalvo] = useState(() => JSON.stringify(v.p));
  const [aba, setAba] = useState<Aba>('balcao'), [foco, setFoco] = useState(''), [corr, setCorr] = useState(p.regras.corrs[0].id);
  const [modelos, setModelos] = useState(modelos0), [ed, setEd] = useState<{ id?: string; m: Modulo3D } | null>(null);
  const [err, setErr] = useState<string | null>(null), [ok, setOk] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const sujo = JSON.stringify(p) !== salvo;
  const R = p.regras, setR = (q: Partial<Regras3D>) => setP({ ...p, regras: { ...R, ...q } });
  useEffect(() => { const t = document.title; document.title = 'Padrões do Projeto 3D'; return () => { document.title = t; }; }, []);
  useEffect(() => { if (!ok) return; const t = setTimeout(() => setOk(null), 5000); return () => clearTimeout(t); }, [ok]);
  useEffect(() => {
    if (!sujo) return;
    const f = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', f);
    return () => window.removeEventListener('beforeunload', f);
  }, [sujo]);
  const salvar = async () => {
    setBusy(true); setErr(null);
    try { const r = await api.put<Sala>('/projetos-3d/padroes', { rev, p }); setRev(r.rev); setP(r.p); setSalvo(JSON.stringify(r.p)); setOk('Padrões salvos. Valem para os próximos projetos.'); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const vai = (k: Aba) => { if (ed && !confirm('Sair sem salvar este módulo?')) return; setEd(null); setAba(k); setFoco(''); };

  // O móvel de amostra acompanha o que está sendo configurado.
  const cs = R.corrs.find((x) => x.id === corr) ?? R.corrs[0];
  const am = useMemo(() => {
    const limpo = limparPadroes(p);
    const m = aba in CATS ? vestir(novoModulo(CATS[aba as Cat3D].m.tipo, 1, CATS[aba as Cat3D].m), aba as Cat3D, limpo)
      : aba === 'gavetas' ? { ...vestir(novoModulo('gavetas', 1, { l: 600, gavetas: 3 }), 'balcao', limpo), corr: cs.id }
      : vestir(novoModulo('portas', 1, { l: aba === 'rodape' ? 1200 : 800, portas: 2 }), 'balcao', limpo);
    return { ...m, id: `amostra-${aba}` };
  }, [p, aba, cs.id]);
  const d = useMemo(() => projetoAmostra(am, p, base.mats, todosPux(puxs)), [am, p, base, puxs]), calc = useCalc(d, base.mats);

  const cat = aba in CATS ? (aba as Cat3D) : null, x = cat && p.mods[cat];
  const setM = (q: Partial<PadraoMod>) => cat && setP({ ...p, mods: { ...p.mods, [cat]: Object.fromEntries(Object.entries({ ...p.mods[cat], ...q }).filter(([, y]) => y !== undefined)) } });
  const f = { foco: setFoco };
  const sel = (t: string, val: string, op: [string, string][], set: (s: string) => void) => <label className="f">{t}<select value={val} onChange={(e) => set(e.target.value)}>{op.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>;
  const ck = (t: string, on: boolean, set: (b: boolean) => void) => <label className="p3-ck"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />{t}</label>;
  const Tit = ({ t, s }: { t: string; s: string }) => <div><h2>{t}</h2><p className="muted">{s}</p></div>;
  const dob = R.dob, setDob = (q: Partial<Regras3D['dob']>) => setR({ dob: { ...dob, ...q } });
  const faixa = (i: 0 | 1 | 2, val: number) => { const n = [...dob.faixas] as [number, number, number]; n[i] = val; for (let j = i + 1; j < 3; j++) n[j] = Math.max(n[j], n[j - 1]); for (let j = i - 1; j >= 0; j--) n[j] = Math.min(n[j], n[j + 1]); setDob({ faixas: n }); };
  const setC = (q: Partial<Corr3D>) => setR({ corrs: R.corrs.map((c) => (c.id === cs.id ? { ...c, ...q } : c)) });

  let corpo: ReactNode = null, des: Qual | null = null;
  if (cat && x) {
    des = CATS[cat].des;
    const chao = cat === 'balcao' || cat === 'torre';
    corpo = <>
      <Tit t={MENU[0][1].find(([k]) => k === cat)![1]} s={CATS[cat].t} />
      <div className="p3-meds">
        <M l="A" t="Altura da caixa" v={x.a!} set={(a) => setM({ a })} min={100} max={2700} {...f} />
        <M l="B" t="Profundidade" v={x.p!} set={(q) => setM({ p: q })} min={100} max={1200} {...f} />
        <M l="C" t={chao ? 'Altura do rodapé' : 'Altura do chão até embaixo'} v={x.rodape!} set={(rodape) => setM({ rodape })} min={chao ? 0 : 401} max={chao ? 400 : 4000} {...f} />
        {cat !== 'nicho' && <>
          <M l="D" t="Folga em cima da frente" v={x.folgaTopo!} set={(folgaTopo) => setM({ folgaTopo })} max={60} {...f} />
          <M l="E" t="Folga embaixo da frente" v={x.folgaBaixo ?? R.folga} set={(q) => setM({ folgaBaixo: q === R.folga ? undefined : q })} min={-60} max={60} {...f} />
        </>}
        {cat === 'balcao' && <M l="F" t="Largura da travessa" v={x.travLarg!} set={(travLarg) => setM({ travLarg })} min={40} max={500} {...f} />}
        <M l="G" t="Recuo da prateleira" v={x.recuoPrat ?? RECUO_PRAT} set={(q) => setM({ recuoPrat: q === RECUO_PRAT ? undefined : q })} max={600} {...f} />
        {cat === 'balcao' && <M l="H" t="Recuo do rodapé" v={R.rod.recuo} set={(recuo) => setR({ rod: { ...R.rod, recuo } })} max={300} {...f} />}
      </div>
      <div className="p3-duas">
        {cat !== 'nicho' && sel('Frentes', x.provencal ? 'p' : 'l', [['l', 'Lisas'], ['p', 'Provençais']], (s) => setM({ provencal: s === 'p' || undefined }))}
        {sel('Fundo', x.fundo!, [['sem', 'Sem fundo'], ['encaixado', 'Encaixado no rasgo'], ['sobreposto', 'Por trás (sobreposto)']], (s) => setM({ fundo: s as Modulo3D['fundo'] }))}
        {cat === 'balcao' && sel('Travessa da frente', x.travFrente!, [['pe', 'Em pé'], ['deitada', 'Deitada']], (s) => setM({ travFrente: s as 'pe' | 'deitada' }))}
        {cat === 'balcao' && sel('Corrediça das gavetas', x.corr ?? 'tele', R.corrs.map((c) => [c.id, c.nome]), (s) => setM({ corr: s === 'tele' ? undefined : s }))}
      </div>
      {cat === 'balcao' && ck('Travessa atrás', !!x.travTras, (travTras) => setM({ travTras }))}
      {ck('Prateleira parafusada', !!x.pratFixa, (b) => setM({ pratFixa: b || undefined }))}
      {chao && ck('Rodapé de madeira embaixo', !x.semQuadro, (b) => setM({ semQuadro: b ? undefined : true }))}
      {cat === 'balcao' && <p className="muted small">Com a travessa em pé, a gaveta de cima fica mais baixa para passar por baixo dela.</p>}
    </>;
  } else if (aba === 'acab') {
    corpo = <>
      <Tit t="Pedras, pisos e tintas" s="O que você salvar aqui aparece em todos os projetos. Clique num item seu para mudar; os que já vêm no sistema ficam fixos." />
      <Acabamentos empresa={acabs} setEmpresa={setAcabs} pode tipo={tipoAc} setTipo={setTipoAc} />
    </>;
  } else if (aba === 'portas') {
    des = 'porta';
    corpo = <>
      <Tit t="Portas e dobradiças" s="Vale para todas as portas e frentes de gaveta." />
      <div className="p3-meds">
        <M l="A" t="Folga entre as frentes e nas bordas" v={R.folga} set={(folga) => setR({ folga })} min={1} max={10} {...f} />
        <M l="B" t="Dobradiça até a ponta da porta" v={dob.ponta} set={(ponta) => setDob({ ponta })} min={50} max={300} {...f} />
        <M l="C" t="Centro do caneco até a borda" v={dob.borda} set={(borda) => setDob({ borda })} min={18} max={40} {...f} />
        <M l="D" t="Diâmetro do caneco" v={dob.d} set={(q) => setDob({ d: q })} min={20} max={40} {...f} />
        <M t="Profundidade do caneco" v={dob.z} set={(z) => setDob({ z })} min={8} max={14.5} {...f} />
        <M t="Parafusos da dobradiça até a borda" v={dob.parafuso} set={(parafuso) => setDob({ parafuso })} min={18} max={50} {...f} />
        <M t="Parafusos da dobradiça até o centro do caneco" v={dob.abre} set={(abre) => setDob({ abre })} min={10} max={40} {...f} />
        <M t="Calço na lateral, até a frente" v={dob.calcoFrente} set={(calcoFrente) => setDob({ calcoFrente })} min={20} max={80} {...f} />
        <M t="Parafusos do calço até o centro" v={dob.calcoAbre} set={(calcoAbre) => setDob({ calcoAbre })} min={8} max={40} {...f} />
        <M t="Largura da moldura provençal" v={R.moldura} set={(moldura) => setR({ moldura })} min={20} max={120} {...f} />
      </div>
      <h3>Quantas dobradiças</h3>
      <div className="p3-meds">
        {([0, 1, 2] as const).map((i) => <M key={i} t={`${i + 2} dobradiças: porta até`} v={dob.faixas[i]} set={(q) => faixa(i, q)} min={300} max={2750} {...f} />)}
      </div>
      <p className="muted small">Porta mais alta que a última medida leva 5.</p>
    </>;
  } else if (aba === 'gavetas') {
    des = 'gaveta';
    const comp = (i: number, q: Partial<Corr3D['comps'][number]>) => setC({ comps: cs.comps.map((c, j) => (j === i ? { ...c, ...q } : c)) });
    corpo = <>
      <Tit t="Gavetas e corrediças" s="A gaveta usa sempre a corrediça mais comprida que cabe no fundo do móvel." />
      <div className="p3-chips">
        {R.corrs.map((c) => <button key={c.id} type="button" className={c.id === cs.id ? 'on' : ''} onClick={() => setCorr(c.id)}>{c.nome}</button>)}
        <button type="button" onClick={() => { const id = `c${Date.now().toString(36)}`; setR({ corrs: [...R.corrs, { ...structuredClone(cs), id, nome: `${cs.nome} (cópia)`.slice(0, 40) }] }); setCorr(id); }}><Ic n="mais" />Novo tipo</button>
      </div>
      <label className="f">Nome<input value={cs.nome} maxLength={40} onChange={(e) => setC({ nome: e.target.value })} /></label>
      <div className="p3-meds">
        <M l="B" t="Furo da frente, até a frente do móvel" v={cs.frente} set={(frente) => setC({ frente })} min={10} max={150} {...f} />
        <M l="D" t="Gaveta acima do pé da frente" v={cs.base} set={(q) => setC({ base: q })} min={5} max={80} {...f} />
        <M l="E" t="Lateral mais baixa que a frente" nota="no total, em cima e embaixo" v={cs.menor} set={(menor) => setC({ menor })} min={40} max={300} {...f} />
        <M l="F" t="Folga da corrediça" nota="os dois lados somados" v={cs.folga} set={(folga) => setC({ folga })} max={80} {...f} />
        {cs.furo != null && <M t="Altura dos furos, a partir de baixo da gaveta" v={cs.furo} set={(furo) => setC({ furo })} min={5} max={200} {...f} />}
      </div>
      {ck('Furos no meio da altura da gaveta', cs.furo == null, (b) => setC({ furo: b ? null : 18 }))}
      {ck('Corrediça por baixo da gaveta (com furos de pino)', cs.pinos, (pinos) => setC({ pinos }))}
      <h3>Comprimentos que a fábrica usa</h3>
      <div className="p3-comps">
        <span>A</span><span>C, furo de trás</span><span>Produto do estoque</span><span />
        {cs.comps.map((c, i) => [
          <Num key={`a${i}`} value={c.c} min={200} max={800} onChange={(q) => comp(i, { c: q, tras: Math.min(c.tras, q - 10) })} />,
          <Num key={`b${i}`} value={c.tras} min={60} max={c.c - 10} onChange={(tras) => comp(i, { tras })} />,
          <select key={`c${i}`} value={c.prod ?? ''} aria-label={`Produto da corrediça de ${c.c} mm`} onChange={(e) => comp(i, { prod: e.target.value || undefined })}><option value="">O escolhido no projeto</option>{base.prods.filter((q) => FERR[1].serve(q.name) || q.id === c.prod).map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</select>,
          <button key={`d${i}`} type="button" className="p3-so danger" disabled={cs.comps.length < 2} aria-label={`Tirar a de ${c.c} mm`} onClick={() => setC({ comps: cs.comps.filter((_, j) => j !== i) })}><Ic n="x" /></button>,
        ])}
      </div>
      <div className="p3-linha">
        <button type="button" onClick={() => { const u = cs.comps.at(-1)!, c = Math.min(800, u.c + 50); setC({ comps: [...cs.comps, { c, tras: u.tras + c - u.c }] }); }}><Ic n="mais" />Comprimento</button>
        {cs.id !== 'tele' && <button type="button" className="danger" onClick={() => { if (!confirm(`Tirar "${cs.nome}" dos padrões? Os projetos já feitos não mudam.`)) return; const b = p.mods.balcao; setP({ ...p, regras: { ...R, corrs: R.corrs.filter((c) => c.id !== cs.id) }, mods: b.corr === cs.id ? { ...p.mods, balcao: { ...b, corr: undefined } } : p.mods }); setCorr(R.corrs[0].id); }}><Ic n="lixo" />Tirar este tipo</button>}
      </div>
      <p className="muted small">Confira os furos no manual da corrediça ou numa gaveta pronta antes de cortar para um cliente. A corrediça que o balcão novo usa se escolhe em Balcões.</p>
    </>;
  } else if (aba === 'rodape') {
    des = 'rodape';
    const setQ = (q: Partial<Regras3D['rod']>) => setR({ rod: { ...R.rod, ...q } });
    corpo = <>
      <Tit t="Rodapé" s="Quadro de madeira maciça embaixo dos balcões. Vale também para o rodapé do orçamento." />
      <div className="p3-meds">
        <M l="A" t="Recuo da frente do balcão" v={R.rod.recuo} set={(recuo) => setQ({ recuo })} max={300} {...f} />
        <M l="B" t="Divisória no máximo a cada" v={R.rod.apoio} set={(apoio) => setQ({ apoio })} min={200} max={2000} {...f} />
        <M l="C" t="Comprimento máximo do quadro" v={R.rod.max} set={(max) => setQ({ max })} min={500} max={6000} {...f} />
        <M l="D" t="Espessura da madeira" v={R.rod.esp} set={(esp) => setQ({ esp })} min={10} max={40} {...f} />
      </div>
      {ck('Um quadro só para os balcões encostados', R.rod.junto, (junto) => setQ({ junto }))}
    </>;
  } else if (aba === 'furos') {
    des = 'furos';
    const setF = (q: Partial<Regras3D['fix']>) => setR({ fix: { ...R.fix, ...q } });
    corpo = <>
      <Tit t="Furos e fundo" s="Os furos de parafuso que juntam as peças da caixa." />
      <div className="p3-meds">
        <M l="A" t="Parafuso até a ponta" v={R.fix.ponta} set={(ponta) => setF({ ponta })} min={15} max={60} {...f} />
        <M l="B" t="Nas junções de até 120 mm" v={R.fix.curta} set={(curta) => setF({ curta })} min={10} max={25} {...f} />
        <M l="C" t="Leva um parafuso no meio a partir de" v={R.fix.meio} set={(meio) => setF({ meio })} min={150} max={3000} {...f} />
        <M l="D" t="Diâmetro do furo" v={R.fix.broca} set={(broca) => setF({ broca })} min={2} max={10} {...f} />
        <M t="Fundo encaixado: distância da parede" v={R.fundo} set={(fundo) => setR({ fundo })} min={8} max={60} {...f} />
      </div>
      <p className="muted small">O diâmetro precisa ser de uma broca que está na CNC, senão o furo não sai no programa.</p>
    </>;
  } else if (aba === 'pux') {
    corpo = <>
      <Tit t="Puxadores" s="O puxador que o projeto novo já traz, onde ele fica, e a biblioteca de puxadores da empresa." />
      <Puxadores lib={puxs} prods={prods} pode onLista={(l) => { setPuxs(l.lista); if (l.prods) setProds(l.prods); }} escolhido={() => p.pux} pos={p.puxPos} onPos={(puxPos) => setP({ ...p, puxPos })}
        onEscolher={(id) => { const { puxador: _, ...ferr } = p.ferr; setP({ ...p, ferr, pux: id }); }} />
    </>;
  } else if (aba === 'mats') {
    const mat = (k: 'caixa' | 'frente' | 'fundo') => (s: string) => setP({ ...p, mats: { ...p.mats, [k]: s || (k === 'fundo' ? undefined : '') } });
    corpo = <>
      <Tit t="Chapas e ferragens" s="O que o projeto novo já traz escolhido. O projetista troca no projeto quando o cliente quiser outra cor." />
      <div className="p3-form">
        <label className="f">Caixa (por dentro)<SelMat mats={base.mats} de={15} ate={18} value={p.mats.caixa} vazio="Escolher em cada projeto" disabled={false} onChange={mat('caixa')} /></label>
        <label className="f">Frentes (portas e gavetas)<SelMat mats={base.mats} de={15} ate={25} value={p.mats.frente} vazio="Escolher em cada projeto" disabled={false} onChange={mat('frente')} /></label>
        <label className="f">Fundo (6 mm)<SelMat mats={base.mats} de={6} ate={6} value={p.mats.fundo ?? ''} vazio="Igual à caixa" disabled={false} onChange={mat('fundo')} /></label>
        <FitasProjeto v={p.mats} mats={base.mats} disabled={false} onChange={(m) => setP({ ...p, mats: m })} />
        {FERR.map((q) => <label key={q.k} className="f">{q.nome}<select value={p.ferr[q.k] ?? ''} onChange={(e) => { const { [q.k]: _, ...r } = p.ferr; setP({ ...p, ferr: e.target.value ? { ...r, [q.k]: e.target.value } : r }); }}>
          <option value="">Escolher em cada projeto</option>{base.prods.filter((o) => q.serve(o.name) || o.id === p.ferr[q.k]).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>)}
      </div>
    </>;
  } else {
    const tirar = async (id: string, nome: string) => {
      if (!confirm(`Tirar "${nome}" da biblioteca de todos? Os projetos já feitos não mudam.`)) return;
      try { setModelos(await api.del<Modelo[]>(`/projetos-3d/biblioteca/${id}`)); } catch (e) { setErr((e as Error).message); }
    };
    const abrir = (q: ReturnType<typeof deModelo>, id?: string) => setEd({ id, m: { ...criar(q, 1, limparPadroes(p)), id: `lib-${id ?? q.k}` } });
    corpo = <>
      <Tit t="Biblioteca da empresa" s="Módulos prontos do jeito da fábrica, com as medidas, a montagem e as peças que você definir. Aparecem para toda a equipe." />
      {modelos.length > 0 ? <div className="p3-libs">{modelos.map((o) => { const q = deModelo(o), m = criar(q, 1, p); return (
        <div key={o.id} className="p3-grade"><Mini m={m} /><b>{q.nome}</b><small className="muted">{o.grupo} · {m.l} × {m.a} × {m.p}</small>
          <div className="p3-linha"><button type="button" onClick={() => abrir(q, o.id)}><Ic n="lapis" />Mudar</button><button type="button" className="p3-so danger" aria-label={`Tirar ${q.nome}`} onClick={() => void tirar(o.id, q.nome)}><Ic n="lixo" /></button></div></div>); })}</div>
        : <p className="panel muted">Ainda não há módulo da empresa. Comece por um dos módulos do sistema aqui embaixo.</p>}
      <h3>Módulos do sistema</h3>
      <p className="muted small">Criar a partir deste abre uma cópia para você mudar e salvar. Desmarque os que a fábrica não usa: eles somem da lista dos projetistas.</p>
      <div className="p3-libs">{PRONTOS.map((q) => { const m = criar(q, 1, p), some = p.ocultos.includes(q.k); return (
        <div key={q.k} className={`p3-grade${some ? ' some' : ''}`}><Mini m={m} /><b>{q.nome}</b>
          {ck('Aparece', !some, (b) => setP({ ...p, ocultos: b ? p.ocultos.filter((k) => k !== q.k) : [...p.ocultos, q.k] }))}
          {q.k !== 'ro' && <button type="button" onClick={() => abrir({ ...q, id: undefined })}>Criar a partir deste</button>}</div>); })}</div>
    </>;
  }
  const padraoDaTela = () => {
    const Z = PADROES0, z = Z.regras;
    if (!confirm('Voltar esta tela para os valores de fábrica do sistema?')) return;
    if (cat) setP({ ...p, mods: { ...p.mods, [cat]: Z.mods[cat] } });
    else if (aba === 'portas') setR({ folga: z.folga, dob: z.dob, moldura: z.moldura });
    else if (aba === 'gavetas') { const o = z.corrs.find((c) => c.id === cs.id); if (o) setC(o); }
    else if (aba === 'rodape') setR({ rod: z.rod });
    else if (aba === 'furos') setR({ fix: z.fix, fundo: z.fundo });
  };
  const semVolta = aba === 'lib' || aba === 'acab' || aba === 'mats' || (aba === 'gavetas' && !PADROES0.regras.corrs.some((c) => c.id === cs.id));
  return (
    <div className="p3ui p3 p3-pad">
      <div className="p3-topo">
        <Link to="/projetos-3d" className="btn p3-so p3-q" title="Voltar para os projetos" aria-label="Voltar para os projetos" onClick={(e) => { if ((sujo || ed) && !confirm('Sair sem salvar as mudanças?')) e.preventDefault(); }}><Ic n="voltar" /></Link>
        <b className="p3-nome">Padrões do Projeto 3D</b>
        <span className="p3-esp" />
        {!ed && <>{sujo && <button onClick={() => setP(JSON.parse(salvo) as Padroes3D)}>Desfazer mudanças</button>}
          <button className={sujo ? 'primary' : 'p3-q'} disabled={!sujo || busy} onClick={() => void salvar()}>{sujo ? 'Salvar padrões' : <><Ic n="certo" />Salvo</>}</button></>}
      </div>
      <ErrorBox error={err} />
      {ok && <div className="alert ok">{ok}</div>}
      <div className={`p3-pad-c${(aba === 'lib' || aba === 'acab') && !ed ? ' larga' : ''}`}>
        <nav className="p3-pad-n">{MENU.map(([g, xs]) => <div key={g}><b>{g}</b>{xs.map(([k, t]) => <button key={k} type="button" className={aba === k ? 'on' : ''} onClick={() => vai(k)}>{t}</button>)}</div>)}</nav>
        {ed ? <EditorModulo puxs={puxs} key={ed.m.id} m0={ed.m} id={ed.id} p={p} mats={base.mats} modelos={modelos} onClose={() => setEd(null)} onSave={(l, n) => { setModelos(l); setEd(null); setOk(`"${n}" salvo na biblioteca.`); }} />
          : <>
            <div className="p3-pad-f">
              {corpo}
              {!semVolta && <button type="button" className="link small" onClick={padraoDaTela}><Ic n="normal" />Voltar aos valores do sistema</button>}
            </div>
            {aba !== 'lib' && aba !== 'acab' && <aside className="p3-pad-v">
              {des && <Desenho qual={des} foco={foco} />}
              <Amostra d={d} calc={calc} mats={base.mats} aberto={aba === 'gavetas' || aba === 'furos'} />
            </aside>}
          </>}
      </div>
    </div>
  );
}

/** Cria ou muda um módulo da biblioteca, com a montagem e as peças, sem precisar de um projeto. */
function EditorModulo({ puxs, m0, id, p, mats, modelos, onClose, onSave }: { puxs: Puxador3D[]; m0: Modulo3D; id?: string; p: Padroes3D; mats: Mat3D[]; modelos: Modelo[]; onClose: () => void; onSave: (l: Modelo[], nome: string) => void }) {
  const [hist, setHist] = useState([m0]), m = hist[hist.length - 1];
  const [aba, setAba] = useState<'modulo' | 'pecas'>(m0.tipo === 'pecas' ? 'pecas' : 'modulo'), [k, setK] = useState<string>(), [guardar, setGuardar] = useState(false), [aberto, setAberto] = useState(false);
  const muda = (q: Partial<Modulo3D>) => setHist([...hist.slice(-60), { ...m, ...q }]);
  const d = useMemo(() => projetoAmostra(m, p, mats, todosPux(puxs)), [m, p, mats, puxs]), calc = useCalc(d, mats), r = calc[0], peca = r.pecas.find((x) => x.k === k);
  const erro = r.avisos.some((a) => a.nivel === 'erro');
  return (
    <>
      <div className="p3-pad-f">
        <div className="p3-linha"><button type="button" onClick={() => { if (hist.length < 2 || confirm('Sair sem salvar este módulo?')) onClose(); }}><Ic n="voltar" />Biblioteca</button>
          <button type="button" disabled={hist.length < 2} onClick={() => setHist(hist.slice(0, -1))}><Ic n="desfazer" />Desfazer</button>
          <button type="button" className="primary" disabled={erro} onClick={() => setGuardar(true)}><Ic n="estrela" />Salvar na biblioteca</button></div>
        <div className="tabs">{([['modulo', 'Medidas e montagem'], ['pecas', `Peças (${r.pecas.length})`]] as const).map(([q, t]) => <button key={q} type="button" className={aba === q ? 'on' : ''} onClick={() => setAba(q)}>{t}</button>)}</div>
        {aba === 'modulo' ? <Props so puxs={puxs} m={m} d={d} mats={mats} trava={false} avisos={[]} muda={muda} aberto={aberto} onAbrir={() => setAberto(!aberto)} onPecas={() => setAba('pecas')} onTamp={(l, chao) => muda({ extras: comTamp(m, l, chao, mats.find((x) => x.id === d.mats.frente)?.esp ?? 15).extras })} />
          : <>
            {peca && <><DetalhePeca calc={calc} mats={mats} mod={m.id} peca={peca.k} /><PecaEdit puxs={puxs} key={peca.k} m={m} r={r} mats={mats} muda={muda} trava={false} p={peca} escolher={(q) => setK(q ?? undefined)} /></>}
            {!r.pecas.length && Object.keys(m.aj ?? {}).map((q) => <button key={q} type="button" onClick={() => muda(ajustar(m, q, null))}><Ic n="normal" />{nomeChave(q)}: voltar ao normal</button>)}
            {!peca && <p className="muted small">Clique numa peça, no desenho ou na lista, para mudar chapa, fita, medida e lugar.</p>}
            <MaisPecas m={m} muda={muda} trava={false} escolher={setK} />
          </>}
      </div>
      <aside className="p3-pad-v"><Amostra d={d} calc={calc} mats={mats} aberto={aberto} peca={k} onPeca={(q) => { setK(q); if (q) setAba('pecas'); }} /></aside>
      {guardar && <Guardar m={m} id={id} modelos={modelos} onClose={() => setGuardar(false)} onSave={onSave} />}
    </>
  );
}
