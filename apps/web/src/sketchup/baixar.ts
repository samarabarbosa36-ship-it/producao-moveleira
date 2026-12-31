import { strToU8, zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import registro from './plugin/paracatu_madeiras.rb?raw';
import principal from './plugin/principal.rb?raw';
import desenho from './plugin/desenho.rb?raw';
import colocar from './plugin/colocar.rb?raw';
import janela from './plugin/janela.rb?raw';

/** Muda quando algum arquivo da pasta plugin muda: quem tem o antigo é avisado para instalar de novo. */
export const VERSAO = '1.1.0';
const icones = import.meta.glob<string>('./plugin/*.svg', { query: '?raw', import: 'default', eager: true });
/** O arquivo de instalar no SketchUp (.rbz é um zip), já com o endereço de onde foi baixado. */
export function arquivoPlugin(endereco: string): Blob {
  const cab = registro.replace('__VERSAO__', VERSAO).replace('__ENDERECO__', endereco.replace(/[^\w:/.-]/g, ''));
  const z = zipSync({
    'paracatu_madeiras.rb': strToU8(cab),
    paracatu_madeiras: { 'principal.rb': strToU8(principal), 'desenho.rb': strToU8(desenho), 'colocar.rb': strToU8(colocar), 'janela.rb': strToU8(janela), ...Object.fromEntries(Object.entries(icones).map(([k, t]) => [k.split('/').pop()!, strToU8(t)])) },
  });
  return new Blob([z as BlobPart], { type: 'application/octet-stream' });
}
