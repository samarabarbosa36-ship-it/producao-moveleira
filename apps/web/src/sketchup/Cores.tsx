import { useEffect, useRef, useState } from 'react';
import type { Mat3D, Modulo3D, Peca3D, Projeto3D } from '../../../api/src/design3d/engine';
import { getToken } from '../api';
import { ajustar } from '../design3d/biblioteca';
import { Ic } from '../design3d/icones';
import { corDoNome } from '../design3d/scene';

const simples = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const fotos = new Map<string, Promise<string>>();
const figura = (id: string) => {
  if (!fotos.has(id)) fotos.set(id, fetch(`/api/materials/${encodeURIComponent(id)}/image`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } }).then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : '')).catch(() => { fotos.delete(id); return ''; }));
  return fotos.get(id)!;
};
/** Amostra da chapa. A foto só é buscada quando ela aparece na tela. */
export function Amostra({ m }: { m?: Mat3D }) {
  const ref = useRef<HTMLElement>(null), [u, setU] = useState('');
  useEffect(() => {
    setU('');
    if (!m?.foto || !ref.current) return;
    let vivo = true;
    const o = new IntersectionObserver((l) => { if (l.some((x) => x.isIntersecting)) { o.disconnect(); void figura(m.id).then((x) => vivo && setU(x)); } });
    o.observe(ref.current);
    return () => { vivo = false; o.disconnect(); };
  }, [m?.id, m?.foto]);
  return <i ref={ref} className={`psk-cor${m ? '' : ' vazia'}`} style={m ? { backgroundColor: corDoNome(m.nome), backgroundImage: u ? `url(${u})` : undefined } : undefined} />;
}

type Onde = 'projeto' | 'modulo' | 'peca';
type Alvo = { k: string; nome: string; valor: string; /** Escolhas que seguem outra cor. */ segue: [string, string][]; de: number; ate: number; muda: (v: string) => void };
/** Cores pela foto: primeiro onde pintar, depois a chapa. */
export function Cores({ d, mats, mod, peca, trava, setD, muda, mostra }: {
  d: Projeto3D; mats: Mat3D[]; mod?: Modulo3D; peca?: Peca3D; trava: boolean; setD: (d: Projeto3D) => void; muda: (q: Partial<Modulo3D>) => void;
  /** Chapa que cada parte usa hoje. */ mostra: (onde: Onde, k: string, v: string) => Mat3D | undefined;
}) {
  const [onde, setOnde] = useState<Onde>('projeto'), [k, setK] = useState('frente'), [acha, setAcha] = useState(''), [fab, setFab] = useState('');
  const o: Onde = onde === 'peca' && !peca ? (mod ? 'modulo' : 'projeto') : onde === 'modulo' && !mod ? 'projeto' : onde;
  const chapa = (q: 'caixa' | 'frente' | 'fundo') => (v: string) => setD({ ...d, mats: { ...d.mats, [q]: v } });
  const fita = (q: 'fitaCaixa' | 'fitaDentro', normal: string) => (v: string) => { const { [q]: _, ...r } = d.mats; setD({ ...d, mats: v === normal ? r : { ...r, [q]: v } }); };
  const extra = mod && peca?.k.startsWith('x.') ? mod.extras?.find((x) => `x.${x.id}` === peca.k) : undefined, aj = extra ? undefined : mod?.aj?.[peca?.k ?? ''];
  const alvos: Alvo[] = o === 'projeto' ? [
    { k: 'frente', nome: 'Frentes', valor: d.mats.frente, segue: [], de: 15, ate: 25, muda: chapa('frente') },
    { k: 'caixa', nome: 'Caixa', valor: d.mats.caixa, segue: [], de: 15, ate: 18, muda: chapa('caixa') },
    { k: 'fundo', nome: 'Fundo', valor: d.mats.fundo ?? '', segue: [['', 'Igual à caixa']], de: 6, ate: 6, muda: chapa('fundo') },
    { k: 'fitaCaixa', nome: 'Fita da caixa', valor: d.mats.fitaCaixa || 'frente', segue: [['frente', 'Igual às frentes'], ['caixa', 'Igual à caixa']], de: 15, ate: 25, muda: fita('fitaCaixa', 'frente') },
    { k: 'fitaDentro', nome: 'Fita de dentro', valor: d.mats.fitaDentro || 'caixa', segue: [['caixa', 'Igual à caixa'], ['frente', 'Igual às frentes']], de: 15, ate: 25, muda: fita('fitaDentro', 'caixa') },
  ] : o === 'modulo' ? [
    { k: 'frente', nome: 'Frentes', valor: mod!.matFrente ?? '', segue: [['', 'Igual ao projeto']], de: 15, ate: 25, muda: (v) => muda({ matFrente: v || undefined }) },
    { k: 'caixa', nome: 'Caixa', valor: mod!.matCaixa ?? '', segue: [['', 'Igual ao projeto']], de: 15, ate: 18, muda: (v) => muda({ matCaixa: v || undefined }) },
  ] : extra ? [] : [
    { k: 'mat', nome: 'Chapa', valor: aj?.mat ?? '', segue: [['', 'Normal do módulo'], ['caixa', 'Igual à caixa'], ['frente', 'Igual às frentes']], de: peca!.e, ate: peca!.e, muda: (v) => muda(ajustar(mod!, peca!.k, { mat: v || undefined })) },
    { k: 'fitaMat', nome: 'Fita', valor: aj?.fitaMat ?? '', segue: [['', 'Normal da peça'], ['caixa', 'Igual à caixa'], ['frente', 'Igual às frentes']], de: 15, ate: 25, muda: (v) => muda(ajustar(mod!, peca!.k, { fitaMat: v || undefined })) },
  ];
  const a = alvos.find((x) => x.k === k) ?? alvos[0];
  const cabem = a ? mats.filter((m) => (m.esp >= a.de && m.esp <= a.ate) || m.id === a.valor) : [], fabs = [...new Set(cabem.map((m) => m.fabricante ?? '').filter(Boolean))].sort();
  const f = simples(acha.trim()), l = cabem.filter((m) => (!fabs.includes(fab) || m.fabricante === fab) && f.split(/\s+/).every((p) => simples(`${m.nome} ${m.esp} ${m.fabricante ?? ''} ${m.linha ?? ''}`).includes(p)));
  return <>
    {(mod || peca) && <div className="tabs" aria-label="Onde vale a cor">{([['projeto', 'Projeto todo'], ['modulo', mod && `Só o M${mod.n}`], ['peca', peca && 'Só esta peça']] as const).map(([q, t]) => t && <button key={q} type="button" className={o === q ? 'on' : ''} onClick={() => setOnde(q)}>{t}</button>)}</div>}
    {extra && o === 'peca' && <p className="muted">A cor desta peça fica na tela Peças.</p>}
    <div className="psk-alvos">{alvos.map((x) => { const m = mostra(o, x.k, x.valor); return <button key={x.k} type="button" aria-pressed={x === a} className={x === a ? 'on' : ''} onClick={() => setK(x.k)}><Amostra m={m} /><b>{x.nome}</b><small className="muted">{m ? `${m.nome} ${m.esp} mm` : 'Escolher'}</small></button>; })}</div>
    {a && <>
      <h3>Cor: {a.nome.toLowerCase()}</h3>
      {a.segue.length > 0 && <div className="p3-chips">{a.segue.map(([v, t]) => <button key={v} type="button" disabled={trava} className={a.valor === v ? 'on' : ''} onClick={() => a.muda(v)}>{t}</button>)}</div>}
      <label className="p3-acha"><Ic n="busca" /><input type="search" value={acha} placeholder="Buscar cor" aria-label="Buscar cor" onChange={(e) => setAcha(e.target.value)} /></label>
      {fabs.length > 1 && <div className="p3-chips psk-fab">{['', ...fabs].map((x) => <button key={x} type="button" className={(fabs.includes(fab) ? fab : '') === x ? 'on' : ''} onClick={() => setFab(x)}>{x || 'Todas'}</button>)}</div>}
      <div className="psk-chapas">{l.map((m) => <button key={m.id} type="button" disabled={trava} aria-pressed={a.valor === m.id} className={a.valor === m.id ? 'on' : ''} title={[m.nome, `${m.esp} mm`, m.fabricante, m.linha].filter(Boolean).join(', ')} onClick={() => a.muda(m.id)}><Amostra m={m} /><span>{m.nome}</span><small className="muted">{m.esp} mm</small></button>)}</div>
      {!l.length && <p className="muted">{cabem.length ? 'Nenhuma cor com esse nome.' : `Nenhuma chapa de ${a.de === a.ate ? a.de : `${a.de} a ${a.ate}`} mm em Estoque › Materiais.`}</p>}
    </>}
  </>;
}
