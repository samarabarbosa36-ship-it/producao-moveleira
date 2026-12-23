import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Modal } from './ui';

/**
 * Vídeo curto que explica cada tela (public/videos/<arquivo>.mp4). A primeira regra que bate com o endereço vale;
 * tela sem vídeo não mostra o botão. Para um vídeo novo: colocar o .mp4 na pasta e uma linha aqui.
 */
const VIDEOS: [path: RegExp, query: string | null, file: string, title: string][] = [
  [/^\/fabrica$/, null, 'fabrica', 'Início da fábrica'],
  [/^\/apontamento$/, 'etapa=Fitagem', 'fitagem', 'Fitagem'],
  [/^\/apontamento$/, 'etapa=Duplagem', 'duplagem', 'Duplagem'],
  [/^\/apontamento$/, null, 'corte', 'Corte'],
  [/^\/embalagem(\/[^/]+)?$/, 'fazer=carregar', 'carregar', 'Carregar'],
  [/^\/embalagem(\/[^/]+)?$/, null, 'embalar', 'Embalar'],
  [/^\/avarias$/, null, 'avarias', 'Peça com defeito'],
  [/^\/retalhos$/, null, 'retalhos', 'Retalhos'],
  [/^\/lotes$/, null, 'lotes', 'Lotes'],
];

export function HowItWorks() {
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState<string | null>(null);
  // O Apontamento sem ?etapa= abre na última etapa usada neste computador.
  const stage = pathname === '/apontamento' && !search.includes('etapa=') ? `etapa=${localStorage.getItem('scan.stage') ?? 'Corte'}` : '';
  const query = decodeURIComponent(search) + stage;
  const video = VIDEOS.find(([path, q]) => path.test(pathname) && (!q || query.includes(q)));
  if (!video) return null;
  const [, , file, title] = video;
  return (
    <>
      <div className="how-row no-print">
        <button type="button" className="how-btn" onClick={() => setOpen(file)} title={`Vídeo: como funciona ${title}`}><span aria-hidden="true">▶</span><b className="how-long">Como funciona</b><b className="how-short">Vídeo</b></button>
      </div>
      {open === file && (
        <Modal wide title={`Como funciona: ${title}`} onClose={() => setOpen(null)} actions={<button onClick={() => setOpen(null)}>✕ Fechar</button>}>
          <video className="how-video" src={`/videos/${file}.mp4`} controls autoPlay playsInline />
        </Modal>
      )}
    </>
  );
}
