import type { ReactNode } from 'react';
import { Modal } from '../ui';

/** Ferramentas do editor, com as mesmas teclas do SketchUp. */
export type Ferramenta = 'selecionar' | 'mover' | 'apagar' | 'medir' | 'girar' | 'mao' | 'zoom';
export const TECLA: Record<string, Ferramenta> = { ' ': 'selecionar', m: 'mover', e: 'apagar', t: 'medir', o: 'girar', h: 'mao', z: 'zoom' };
export const DICA: Record<Ferramenta, string> = {
  selecionar: 'Clique para escolher. Arraste para a direita: só os inteiros. Para a esquerda: tudo que tocar. Shift ou Ctrl: escolhe mais.',
  mover: 'Clique no módulo, leve e clique de novo. Digite a medida e aperte Enter. Ctrl faz cópia. Esc cancela.',
  apagar: 'Clique no módulo para apagar.',
  medir: 'Clique num ponto e depois no outro.',
  girar: 'Arraste para girar. Com Shift, arrasta a vista. Dois cliques: põe o ponto no meio.',
  mao: 'Arraste para levar a vista.',
  zoom: 'Arraste para cima para chegar perto e para baixo para afastar.',
};
const I = ({ children }: { children: ReactNode }) => <svg viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{children}</svg>;
const BOTOES: [Ferramenta, string, string, ReactNode][] = [
  ['selecionar', 'Escolher', 'Espaço', <path key="a" d="M6 3l12 10h-6.5l3.5 7-2.6 1.2-3.4-7L6 18z" fill="currentColor" />],
  ['mover', 'Mover', 'M', <path key="a" d="M12 3v18M3 12h18M12 3l-2.5 3M12 3l2.5 3M12 21l-2.5-3M12 21l2.5-3M3 12l3-2.5M3 12l3 2.5M21 12l-3-2.5M21 12l-3 2.5" />],
  ['apagar', 'Apagar', 'E', <path key="a" d="M4 15l9-10 7 6-8 9H8zM9 10l7 6M12 20h8" />],
  ['medir', 'Medir', 'T', <path key="a" d="M3 16L16 3l5 5L8 21zM7 12l2 2M10 9l3 3M13 6l2 2" />],
  ['girar', 'Girar', 'O', <path key="a" d="M4 12c0-2.2 3.6-4 8-4s8 1.8 8 4-3.6 4-8 4M12 3c2.2 0 4 4 4 9s-1.8 9-4 9M12 16l-3-2.5M12 16l-3 2.5" />],
  ['mao', 'Mão', 'H', <path key="a" d="M7 12V6.5a1.5 1.5 0 013 0V11V4.5a1.5 1.5 0 013 0V11V5.5a1.5 1.5 0 013 0V12V8.5a1.5 1.5 0 013 0V15c0 4-2.5 6-6 6-3 0-4.5-1.5-6-4l-2.5-4c-.6-1 .9-2.2 1.9-1.200z" />],
  ['zoom', 'Zoom', 'Z', <path key="a" d="M10.5 17a6.5 6.5 0 100-13 6.5 6.5 0 000 13zM15.5 15.5L21 21M10.5 8v5M8 10.5h5" />],
];
export function Barra({ ferr, usar, trava, enquadrar, ajuda }: { ferr: Ferramenta; usar: (f: Ferramenta) => void; trava: boolean; enquadrar: () => void; ajuda: () => void }) {
  return (
    <div className="p3-barra" role="toolbar" aria-label="Ferramentas">
      {BOTOES.map(([f, nome, tecla, d]) => <button key={f} className={ferr === f ? 'on' : ''} aria-pressed={ferr === f} disabled={trava && (f === 'mover' || f === 'apagar')} aria-label={nome} data-dica={nome} data-tecla={tecla} onClick={(e) => { e.currentTarget.blur(); usar(f); }}><I>{d}</I></button>)}
      <hr /><button aria-label="Ver tudo" data-dica="Ver tudo" data-tecla="Shift Z" onClick={(e) => { e.currentTarget.blur(); enquadrar(); }}><I><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 9h6v6H9z" /></I></button>
      <button aria-label="Mouse e teclas" data-dica="Mouse e teclas" onClick={ajuda}><I><path d="M9 9a3 3 0 116 0c0 2-3 2.3-3 4.5M12 17.5v.1" /></I></button>
    </div>
  );
}
const LISTA: [string, [string, string][]][] = [
  ['Mouse', [['Apertar a roda e arrastar', 'girar a vista'], ['Shift + roda apertada', 'arrastar a vista'], ['Rolar a roda', 'zoom para onde o mouse aponta'], ['Dois cliques na roda', 'põe o ponto no meio da tela']]],
  ['Ferramentas', [['Espaço', 'escolher'], ['M', 'mover'], ['E', 'apagar'], ['T', 'medir'], ['O', 'girar'], ['H', 'mão'], ['Z', 'zoom'], ['Shift + Z', 'ver tudo']]],
  ['Movendo um módulo', [['Levar para longe da parede', 'solta o módulo (ilha); perto da parede, encosta'], ['Digitar 350 e Enter', 'anda 350 mm (também aceita 35cm e 0,35m)'], ['Ctrl', 'faz cópia'], ['3x e Enter, depois da cópia', '3 cópias seguidas'], ['/3 e Enter, depois da cópia', 'divide o espaço em 3'], ['Shift ou setas', 'fica preso na mesma parede ou direção'], ['Esc', 'cancela']]],
  ['Escolher', [['Dois cliques no módulo', 'abre as peças dele'], ['Arrastar para a direita', 'só os que ficaram inteiros na caixa'], ['Arrastar para a esquerda', 'todos os que a caixa tocar'], ['Ctrl + clique', 'soma'], ['Shift + clique', 'soma ou tira'], ['Ctrl + A', 'todos']]],
  ['Editar', [['Ctrl + Z / Ctrl + Y', 'desfazer / refazer'], ['Ctrl + C / Ctrl + V', 'copiar / colar'], ['Delete', 'apagar'], ['Ctrl + S', 'salvar']]],
];
export function Ajuda({ onClose }: { onClose: () => void }) {
  return (
    <Modal wide title="Mouse e teclas (iguais às do SketchUp)" onClose={onClose} actions={<button className="primary" onClick={onClose}>Entendi</button>}>
      <div className="p3-teclas">{LISTA.map(([t, l]) => <section key={t}><h3>{t}</h3><dl>{l.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl></section>)}</div>
    </Modal>
  );
}
