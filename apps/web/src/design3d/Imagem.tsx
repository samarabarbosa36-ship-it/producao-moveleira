import { useEffect, useState } from 'react';
import { type Mat3D, type Projeto3D } from '../../../api/src/design3d/engine';
import { ErrorBox, Modal } from '../ui';
import { cenaCompleta, type Palco, abrirParedes, soltar, type Vista } from './scene';
import { Ic } from './icones';

export const baixar = (href: string, nome: string) => { const a = document.createElement('a'); a.href = href; a.download = nome; a.click(); };
/** Imagem bonita, feita no próprio navegador (grátis), do mesmo ângulo em que o projeto está na tela. */
export function Imagem({ d, mats, palco, vista, nome, onClose }: { d: Projeto3D; mats: Mat3D[]; palco: Palco; vista: Vista; nome: string; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [parede, setParede] = useState('#f1eee9');
  const [aberto, setAberto] = useState(!!vista.aberto);
  useEffect(() => {
    let vivo = true;
    setUrl(null); setErr(null);
    const t = setTimeout(async () => { // deixa a janela aparecer antes: o desenho ocupa o computador por alguns segundos
      try {
        const { renderGrupo } = await import('../quotes/calc/render');
        const g = await cenaCompleta(d, mats, { aberto, puxador: vista.puxador });
        if (!vivo) return soltar(g);
        abrirParedes(g.children[0], palco.cam.position);
        const u = renderGrupo(g, palco.cam, palco.ctl.target, { parede });
        soltar(g);
        if (vivo) setUrl(u);
      } catch (e) { if (vivo) setErr(`Não deu para fazer a imagem neste computador. ${(e as Error).message}`); }
    }, 60);
    return () => { vivo = false; clearTimeout(t); };
  }, [parede, aberto]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal wide title="Imagem do projeto" onClose={onClose} actions={<><button onClick={onClose}>Fechar</button><button className="primary" disabled={!url} onClick={() => baixar(url!, `${nome}.jpg`)}><Ic n="baixar" />Baixar imagem</button></>}>
      <ErrorBox error={err} />
      <div className="p3-img">{url ? <img src={url} alt="Imagem do projeto" /> : !err && <span><span className="spinner" /> Fazendo a imagem…</span>}</div>
      <div className="p3-linha">
        <label className="p3-ck">Cor das paredes <input type="color" value={parede} onChange={(e) => setParede(e.target.value)} /></label>
        <label className="p3-ck"><input type="checkbox" checked={aberto} onChange={(e) => setAberto(e.target.checked)} />Portas e gavetas abertas</label>
      </div>
      <p className="small muted">Sai do ângulo em que o projeto está na tela. Para outro ângulo, feche, gire e faça de novo.</p>
    </Modal>
  );
}
