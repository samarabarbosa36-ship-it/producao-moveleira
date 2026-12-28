import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { type Mat3D, type Projeto3D } from '../../../api/src/design3d/engine';
import type { Acab3D } from '../../../api/src/design3d/formas';
import { registrar } from './texturas';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { DetalhePeca, useCalc } from './pecas';
import { criarPalco, type Palco } from './scene';
import { Ic } from './icones';
import './estilo';

type V = { code: string; name: string; client: string | null; data: Projeto3D; mats: Mat3D[]; acabs: Acab3D[] };
/** O que abre no QR da peça (/m3d?qrcode=3D0001-M1-1P7-0): o módulo em 3D com a peça marcada em vermelho. */
export default function Visor3D() {
  const [q] = useSearchParams();
  const [cod = '', mod = '', peca = ''] = (q.get('qrcode') ?? '').split('-');
  const { data, error, loading } = useLoad(() => api.get<V>(`/projetos-3d/ver/${encodeURIComponent(cod)}`).then((v) => { registrar(v.acabs); return v; }), [cod]);
  return (
    <div className="p3ui p3v">
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      {data && <Dentro v={data} n={Number(mod.replace(/\D/g, ''))} peca={peca} />}
    </div>
  );
}
function Dentro({ v, n, peca }: { v: V; n: number; peca: string }) {
  const m = v.data.mods.find((x) => x.n === n);
  const [tudo, setTudo] = useState(!m), [explodir, setExplodir] = useState(false), [aberto, setAberto] = useState(false);
  // Só o módulo da peça, ou o ambiente todo.
  const d = useMemo(() => (tudo || !m ? v.data : { ...v.data, mods: [m], blocos: [] }), [v, m, tudo]);
  const calc = useCalc(v.data, v.mats);
  // A etiqueta traz o número da peça (P7); por dentro cada peça tem um nome fixo.
  const [ref, setRef] = useState(() => calc.find((r) => r.m === m)?.pecas.find((p) => `${n}${p.ref}` === peca)?.k ?? '');
  const host = useRef<HTMLDivElement>(null), palco = useRef<Palco | null>(null), clique = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => { const s = criarPalco(host.current!); palco.current = s; return () => { s.fim(); palco.current = null; }; }, []);
  useEffect(() => { palco.current?.mostrar(d, v.mats, { aberto, explodir: explodir ? 0.35 : 0, puxador: !!v.data.ferr.puxador }).then(() => { palco.current?.destacar(m && ref ? [{ mod: m.id, ref }] : []); }); }, [d, aberto, explodir]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { palco.current?.destacar(m && ref ? [{ mod: m.id, ref }] : []); }, [ref]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { palco.current?.mostrar(d, v.mats, { puxador: !!v.data.ferr.puxador }).then(() => { if (tudo || !m) palco.current?.ver(d.sala); else palco.current?.perto(m.id); }); }, [tudo]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="p3v-topo"><b>{m ? `M${m.n} · ${m.nome}` : v.name}</b><span>{v.code} · {v.name}{v.client ? ` · ${v.client}` : ''}</span></div>
      <div className="p3-palco">
        <div ref={host} className="p3-tela" onPointerDown={(e) => { clique.current = { x: e.clientX, y: e.clientY }; }}
          onPointerUp={(e) => { const c = clique.current; if (!c || Math.hypot(e.clientX - c.x, e.clientY - c.y) > 6) return; const h = palco.current?.pegar(e.clientX, e.clientY); if (h && h.mod === m?.id && h.ref) setRef(h.ref); }} />
        <div className="p3-modo">
          <button className={aberto ? 'on' : ''} onClick={() => { setAberto(!aberto); setExplodir(false); }}><Ic n="porta" />{aberto ? 'Fechar' : 'Abrir'}</button>
          <button className={explodir ? 'on' : ''} onClick={() => { setExplodir(!explodir); setAberto(false); }}><Ic n="separar" />Separar peças</button>
          {m && <button className={tudo ? 'on' : ''} onClick={() => setTudo(!tudo)}><Ic n="casa" />{tudo ? 'Só o módulo' : 'Ambiente'}</button>}
        </div>
      </div>
      {m && ref && <div className="p3v-peca"><DetalhePeca calc={calc} mats={v.mats} mod={m.id} peca={ref} /></div>}
    </>
  );
}
