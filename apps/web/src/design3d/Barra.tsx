import type { ReactElement, ReactNode, SVGProps } from 'react';
import { Modal } from '../ui';

/** Ferramentas do editor, com as mesmas teclas do SketchUp. */
export type Ferramenta = 'selecionar' | 'mover' | 'apagar' | 'medir' | 'retangulo' | 'linha' | 'empurrar' | 'pintar' | 'tampar' | 'girar' | 'mao' | 'zoom';
export const TECLA: Record<string, Ferramenta> = { ' ': 'selecionar', m: 'mover', e: 'apagar', t: 'medir', r: 'retangulo', l: 'linha', p: 'empurrar', b: 'pintar', c: 'tampar', o: 'girar', h: 'mao', z: 'zoom' };
export const DICA: Record<Ferramenta, string> = {
  selecionar: 'Clique para escolher. Arraste para a direita: só os inteiros. Para a esquerda: tudo que tocar. Shift ou Ctrl: escolhe mais.',
  retangulo: 'Clique num canto e depois no outro. Ou digite 1200;600 e Enter. Setas: em pé ou deitado.',
  linha: 'Clique ponto a ponto ou digite cada medida e Enter. Para fechar a face, clique no primeiro ponto.',
  empurrar: 'Clique numa face da pedra, puxe e clique de novo. Ou digite a espessura e Enter.',
  pintar: 'Escolha o acabamento à esquerda e clique na pedra, no piso ou na parede. Shift: todas. Alt: pega a cor de onde clicar.',
  tampar: 'Passe o mouse na lateral do módulo e clique: o tamponamento entra no tamanho certo. Clique de novo no mesmo lado para tirar.',
  mover: 'Clique no módulo, na pedra ou na porta, leve e clique de novo. Digite a medida e aperte Enter. Ctrl faz cópia. Esc cancela.',
  apagar: 'Clique no módulo, na pedra, na porta ou na janela para apagar.',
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
  ['retangulo', 'Retângulo', 'R', <path key="a" d="M4 6h16v12H4zM4 6v.1M20 18v.1" />],
  ['linha', 'Linha', 'L', <path key="a" d="M4 20l1.200-4.500L16.500 4.200a1.800 1.800 0 012.600 0l.7.7a1.800 1.800 0 010 2.600L8.500 18.800zM14.500 6.200l3.300 3.300" />],
  ['empurrar', 'Empurrar e puxar', 'P', <path key="a" d="M4 13l8-3 8 3-8 3zM4 13v4l8 3.500 8-3.500v-4M12 10V3M12 3L9.500 5.500M12 3l2.500 2.500" />],
  ['pintar', 'Pintar', 'B', <path key="a" d="M5 11l7-7 8 8-7 7a2 2 0 01-2.800 0L5 13.800a2 2 0 010-2.800zM12 4L9.500 1.500M4.500 12.500h15M20.500 16.500s1.500 2 1.500 3a1.500 1.500 0 01-3 0c0-1 1.500-3 1.500-3z" />],
  ['tampar', 'Tamponamento', 'C', <path key="a" d="M4 7l9-3v13l-9 3zM17 3.500l3-1v13l-3 1zM13 10h3M14.500 8.500L16 10l-1.500 1.500" />],
  ['girar', 'Girar', 'O', <path key="a" d="M4 12c0-2.2 3.6-4 8-4s8 1.8 8 4-3.6 4-8 4M12 3c2.2 0 4 4 4 9s-1.8 9-4 9M12 16l-3-2.5M12 16l-3 2.5" />],
  ['mao', 'Mão', 'H', <path key="a" d="M7 12V6.5a1.5 1.5 0 013 0V11V4.5a1.5 1.5 0 013 0V11V5.5a1.5 1.5 0 013 0V12V8.5a1.5 1.5 0 013 0V15c0 4-2.5 6-6 6-3 0-4.5-1.5-6-4l-2.5-4c-.6-1 .9-2.2 1.9-1.200z" />],
  ['zoom', 'Zoom', 'Z', <path key="a" d="M10.5 17a6.5 6.5 0 100-13 6.5 6.5 0 000 13zM15.5 15.5L21 21M10.5 8v5M8 10.5h5" />],
];
/** Mouse com o desenho da ferramenta: a cruz marca o ponto certo do clique. */
const CENTRO: Ferramenta[] = ['mover', 'girar', 'mao'];
const guardados = new Map<string, string>();
export function cursorDe(f: Ferramenta, tinta?: string): string {
  if (f === 'selecionar') return 'default';
  const k = f + (tinta ?? '');
  if (!guardados.has(k)) {
    const d = (BOTOES.find(([b]) => b === f)![3] as ReactElement<SVGProps<SVGPathElement>>).props.d!, meio = CENTRO.includes(f), cruz = 'M9 1v5M9 12v5M1 9h5M12 9h5';
    const camada = (cor: string, w: number, fundo: string) => `<g fill="none" stroke="${cor}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${meio ? '' : `<path d="${cruz}"/>`}<path transform="${meio ? 'translate(4 4)' : 'translate(13 13) scale(.86)'}" fill="${fundo}" d="${d}"/></g>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 34 34">${camada('#fff', 5, 'none')}${camada('#111', 1.9, f === 'pintar' ? tinta ?? '#fff' : f === 'apagar' || f === 'retangulo' || f === 'linha' ? '#fff' : 'none')}</svg>`;
    const p = meio ? 16 : 9;
    guardados.set(k, `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${p} ${p}, crosshair`);
  }
  return guardados.get(k)!;
}
export function Barra({ ferr, usar, trava, enquadrar, ajuda }: { ferr: Ferramenta; usar: (f: Ferramenta) => void; trava: boolean; enquadrar: () => void; ajuda: () => void }) {
  return (
    <div className="p3-barra" role="toolbar" aria-label="Ferramentas">
      {BOTOES.map(([f, nome, tecla, d]) => <button key={f} className={ferr === f ? 'on' : ''} aria-pressed={ferr === f} disabled={trava && ['mover', 'apagar', 'retangulo', 'linha', 'empurrar', 'pintar', 'tampar'].includes(f)} aria-label={nome} data-dica={nome} data-tecla={tecla} onClick={(e) => { e.currentTarget.blur(); usar(f); }}><I>{d}</I></button>)}
      <hr /><button aria-label="Ver tudo" data-dica="Ver tudo" data-tecla="Shift Z" onClick={(e) => { e.currentTarget.blur(); enquadrar(); }}><I><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 9h6v6H9z" /></I></button>
      <button aria-label="Mouse e teclas" data-dica="Mouse e teclas" onClick={ajuda}><I><path d="M9 9a3 3 0 116 0c0 2-3 2.3-3 4.5M12 17.5v.1" /></I></button>
    </div>
  );
}
const LISTA: [string, [string, string][]][] = [
  ['Mouse', [['Apertar a roda e arrastar', 'girar a vista'], ['Shift + roda apertada', 'arrastar a vista'], ['Rolar a roda', 'zoom para onde o mouse aponta'], ['Dois cliques na roda', 'põe o ponto no meio da tela']]],
  ['Ferramentas', [['Espaço', 'escolher'], ['M', 'mover'], ['E', 'apagar'], ['T', 'medir'], ['R', 'retângulo'], ['L', 'linha'], ['P', 'empurrar e puxar'], ['B', 'pintar'], ['C', 'pôr tamponamento'], ['O', 'girar'], ['H', 'mão'], ['Z', 'zoom'], ['Shift + Z', 'ver tudo']]],
  ['Fazendo uma pedra', [['R, depois 1200;600 e Enter', 'desenha a face com essas medidas'], ['L', 'desenha qualquer forma, linha por linha'], ['P, depois 20 e Enter', 'dá 20 mm de espessura'], ['Face em cima da pedra, empurrada para baixo', 'abre o recorte da cuba'], ['Setas, no retângulo', 'em pé ou deitado'], ['B', 'pinta com o acabamento escolhido'], ['Seta para cima, movendo', 'só sobe e desce']]],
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
