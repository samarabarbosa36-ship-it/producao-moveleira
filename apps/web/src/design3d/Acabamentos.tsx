import { useEffect, useMemo, useRef, useState } from 'react';
import type { Acab3D, TipoAcab } from '../../../api/src/design3d/formas';
import { api, getToken } from '../api';
import { ErrorBox, Modal } from '../ui';
import { DESENHOS, encolher, pintarQuadro, registrar, SISTEMA, TIPOS } from './texturas';
import { Ic } from './icones';
import { Num } from './Num';

export const listar = (empresa: Acab3D[], tipo?: TipoAcab) => [...empresa.filter((x) => !x.fora), ...SISTEMA].filter((x) => !tipo || x.tipo === tipo);

const figuras = new Map<string, Promise<string>>();
/** Quadradinho do acabamento: a foto ou o desenho, em miniatura. */
function figura(x: Acab3D): Promise<string> {
  const k = JSON.stringify(x);
  if (!figuras.has(k)) figuras.set(k, (async () => {
    if (x.foto) {
      const r = await fetch(`/api/projetos-3d/acabamentos/${encodeURIComponent(x.id)}/foto?v=${x.foto}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } });
      if (!r.ok) throw new Error();
      return URL.createObjectURL(await r.blob());
    }
    return x.desenho === 'liso' ? '' : pintarQuadro(x, 220).toDataURL('image/jpeg', 0.85);
  })().catch(() => { figuras.delete(k); return ''; }));
  return figuras.get(k)!;
}
export function Cor({ x }: { x: Acab3D }) {
  const [u, setU] = useState('');
  useEffect(() => { let vivo = true; void figura(x).then((v) => vivo && setU(v)); return () => { vivo = false; }; }, [x]);
  return <i className="p3-cor" style={{ backgroundColor: x.cor, backgroundImage: u ? `url(${u})` : undefined }} />;
}

/** Lista para escolher (e, para quem pode, criar e mudar) pedras, pisos e tintas. */
export function Acabamentos({ empresa, setEmpresa, pode, escolhido, onEscolher, tipo, setTipo }: {
  empresa: Acab3D[]; setEmpresa: (l: Acab3D[]) => void; /** Pode mudar a biblioteca. */ pode: boolean; escolhido?: string; onEscolher?: (x: Acab3D) => void; tipo: TipoAcab; setTipo: (t: TipoAcab) => void;
}) {
  const [ed, setEd] = useState<Partial<Acab3D> | null>(null);
  const l = useMemo(() => listar(empresa, tipo), [empresa, tipo]), nome = TIPOS.find(([k]) => k === tipo)![2];
  return (
    <div className="p3-acabs">
      <div className="tabs">{TIPOS.map(([k, t]) => <button key={k} type="button" className={tipo === k ? 'on' : ''} onClick={() => setTipo(k)}>{t}</button>)}</div>
      <div className="p3-cores">
        {l.map((x) => {
          const sis = x.id.startsWith('sis-');
          return <div key={x.id}>
            <button type="button" className={escolhido === x.id ? 'on' : ''} aria-pressed={onEscolher ? escolhido === x.id : undefined} title={x.nome} disabled={!onEscolher && (sis || !pode)} onClick={() => (onEscolher ? onEscolher(x) : setEd(x))}><Cor x={x} /><span>{x.nome}</span></button>
            {pode && !sis && <button type="button" className="p3-x" title={`Mudar ${x.nome}`} aria-label={`Mudar ${x.nome}`} onClick={() => setEd(x)}><Ic n="lapis" /></button>}
          </div>;
        })}
      </div>
      {pode && <button type="button" onClick={() => setEd({ tipo })}><Ic n="mais" />{tipo === 'piso' ? 'Novo piso' : `Nova ${nome}`}</button>}
      {ed && <Form x={ed} onClose={() => setEd(null)} onSave={(lista, id) => { registrar(lista); setEmpresa(lista); setEd(null); const n = id && lista.find((q) => q.id === id); if (n) { setTipo(n.tipo); onEscolher?.(n); } }} />}
    </div>
  );
}

function Form({ x, onClose, onSave }: { x: Partial<Acab3D>; onClose: () => void; onSave: (l: Acab3D[], id?: string) => void }) {
  const [v, setV] = useState<Acab3D>({ id: '', nome: '', tipo: 'pedra', cor: x.tipo === 'tinta' ? '#dccfb8' : '#c9c6bf', desenho: x.tipo === 'piso' ? 'placa' : x.tipo === 'tinta' ? 'liso' : 'granito', w: x.tipo === 'piso' ? 600 : 1000, h: x.tipo === 'piso' ? 600 : 1000, brilho: x.tipo === 'tinta' ? 'fosco' : 'polido', ...x });
  const [foto, setFoto] = useState<{ b: Blob; u: string } | null>(null), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), arq = useRef<HTMLInputElement>(null);
  const muda = (q: Partial<Acab3D>) => setV({ ...v, ...q }), temFoto = !!foto || !!v.foto;
  useEffect(() => () => { if (foto) URL.revokeObjectURL(foto.u); }, [foto]);
  const pega = async (f?: File | null) => { if (!f) return; setErr(null); try { const { b, prop } = await encolher(f); setFoto({ b, u: URL.createObjectURL(b) }); setV((o) => ({ ...o, h: Math.max(50, Math.min(6000, Math.round(o.w * prop))) })); /* altura na proporção da foto */ } catch (e) { setErr((e as Error).message); } };
  useEffect(() => {
    const cola = (e: ClipboardEvent) => { const f = [...(e.clipboardData?.files ?? [])].find((q) => q.type.startsWith('image/')); if (f) { e.preventDefault(); void pega(f); } };
    window.addEventListener('paste', cola);
    return () => window.removeEventListener('paste', cola);
  }, []);
  const salvar = async () => {
    setBusy(true); setErr(null);
    try {
      const f = new FormData();
      f.append('dados', JSON.stringify({ ...v, id: v.id || undefined, semFoto: !temFoto }));
      if (foto && v.tipo !== 'tinta') f.append('file', foto.b, 'foto.jpg');
      const r = await api.upload<{ id: string; lista: Acab3D[] }>('/projetos-3d/acabamentos', f);
      onSave(r.lista, r.id);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const apagar = async () => {
    if (!confirm(`Tirar "${v.nome}" da biblioteca de todos? Os projetos que já usam não mudam.`)) return;
    setBusy(true);
    try { onSave(await api.del<Acab3D[]>(`/projetos-3d/acabamentos/${v.id}`)); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const tinta = v.tipo === 'tinta';
  const amostra = { ...v, foto: foto ? undefined : v.foto };
  return (
    <Modal title={v.id ? 'Mudar acabamento' : v.tipo === 'piso' ? 'Novo piso' : tinta ? 'Nova tinta' : 'Nova pedra'} onClose={onClose}
      actions={<>{v.id && <button className="danger" disabled={busy} onClick={() => void apagar()}><Ic n="lixo" />Tirar</button>}<button onClick={onClose}>Cancelar</button><button className="primary" disabled={busy || !v.nome.trim()} onClick={() => void salvar()}>{busy ? 'Salvando…' : 'Salvar na biblioteca'}</button></>}>
      <div className="p3-form p3-acab-f">
        <ErrorBox error={err} />
        <div className="p3-acab-t">
          {foto ? <i className="p3-cor" style={{ backgroundImage: `url(${foto.u})` }} /> : <Cor x={amostra} />}
          <div>
            <label className="f">Nome<input autoFocus value={v.nome} maxLength={60} placeholder={tinta ? 'Ex.: Fendi da sala' : v.tipo === 'piso' ? 'Ex.: Porcelanato da obra' : 'Ex.: Preto São Gabriel'} onChange={(e) => muda({ nome: e.target.value })} /></label>
            {!tinta && <div className="p3-linha">
              <input ref={arq} type="file" accept="image/*" hidden onChange={(e) => { void pega(e.target.files?.[0]); e.target.value = ''; }} />
              <button type="button" onClick={() => arq.current?.click()}><Ic n="foto" />{temFoto ? 'Trocar foto' : 'Pôr foto'}</button>
              {temFoto && <button type="button" onClick={() => { setFoto(null); muda({ foto: undefined }); }}>Tirar foto</button>}
            </div>}
          </div>
        </div>
        {!tinta && <p className="muted small">{v.tipo === 'piso' ? 'Foto de uma peça só, bem de frente. Também dá para colar com Ctrl+V.' : 'Foto da chapa, bem de frente e sem reflexo. Também dá para colar com Ctrl+V.'}</p>}
        {!temFoto && <div className="p3-duas">
          <label className="f">Cor<input type="color" value={v.cor} onChange={(e) => muda({ cor: e.target.value })} /></label>
          {!tinta && <label className="f">Desenho<select value={v.desenho} onChange={(e) => muda({ desenho: e.target.value as Acab3D['desenho'] })}>{DESENHOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>}
        </div>}
        <div className="p3-tres">
          {!tinta && <><label className="f">{temFoto ? 'Largura da foto' : 'Largura'} (mm)<Num value={v.w} min={50} max={6000} onChange={(w) => muda({ w })} /></label>
            <label className="f">{temFoto ? 'Altura da foto' : 'Altura'} (mm)<Num value={v.h} min={50} max={6000} onChange={(h) => muda({ h })} /></label></>}
          <label className="f">Brilho<select value={v.brilho} onChange={(e) => muda({ brilho: e.target.value as Acab3D['brilho'] })}><option value="polido">Polido</option><option value="acetinado">Acetinado</option><option value="fosco">Fosco</option></select></label>
        </div>
        {!tinta && <p className="muted small">{v.tipo === 'piso' ? 'Medida de uma peça do piso.' : 'Quanto o pedaço da foto mede de verdade, para o desenho da pedra sair no tamanho certo.'}</p>}
      </div>
    </Modal>
  );
}
