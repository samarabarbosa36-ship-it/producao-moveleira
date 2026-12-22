import { useState } from 'react';
import { Modal } from '../../ui';
import { Options, Pag } from './model';
import { useAuth } from '../../auth';
import { AiSettings } from '../calc/Images';

type K = 'ext' | 'pad' | 'pux' | 'acc' | 'alu' | 'pay' | 'prz';
const LS: [K, string][] = [['ext', 'Acabamentos (externo/interno)'], ['pad', 'Padrões de construção'], ['pux', 'Puxadores'], ['acc', 'Acessórios'], ['alu', 'Alumínio e vidro'], ['pay', 'Modelos de pagamento'], ['prz', 'Prazos e condições']];
const nameOf = (k: K, x: unknown) => (typeof x === 'string' ? x : k === 'acc' ? (x as { n: string }).n : (x as Pag).nome);

/** Configurações dos orçamentos da empresa: visual, contrato padrão e listas cadastradas. */
export function Settings({ o, company, set, onClose, onContract, onVisual }: { o: Options; company: string; set: (o: Options) => void; onClose: () => void; onContract: () => void; onVisual: () => void }) {
  const [open, setOpen] = useState<K | null>(null);
  const { can } = useAuth();
  const edit = (k: K, j: number, name: string, val?: string) => {
    const L = [...(o[k] as unknown[])];
    const x = L[j];
    if (val !== undefined) L[j] = { ...(x as object), v: val };
    else if (!name.trim()) return;
    else if (typeof x === 'string') L[j] = name;
    else if (k === 'acc') L[j] = { ...(x as object), n: name };
    else L[j] = { ...(x as object), nome: name };
    set({ ...o, [k]: L });
  };
  const del = (k: K, j: number) => set({ ...o, [k]: (o[k] as unknown[]).filter((_, i) => i !== j) });
  return (
    <Modal title={`Configurações dos orçamentos · ${company}`} onClose={onClose} actions={<button className="primary" onClick={onClose}>✕ Fechar</button>}>
      <h3 className="mdq-h">Visual da empresa</h3>
      <p className="mdq-calc">Logo, cabeçalho, rodapé, cores e letras do orçamento e do contrato. Dá para copiar de um PDF que a empresa já usa.</p>
      <button className="primary" onClick={onVisual}>🎨 Abrir visual da empresa</button>
      <h3 className="mdq-h">Contrato padrão</h3>
      <p className="mdq-calc">Cláusulas, dados da empresa (CNPJ, representante, banco e PIX) e quadro de garantia usados em todos os contratos desta empresa.</p>
      <button onClick={onContract}>Editar contrato padrão</button>
      {can('board.setup') && <>
        <h3 className="mdq-h">IA de imagem (foto realista)</h3>
        <AiSettings />
      </>}
      <h3 className="mdq-h">Listas cadastradas</h3>
      <p className="mdq-calc">Renomeie ou exclua o que foi cadastrado. Os orçamentos já feitos mantêm o texto que tinham.</p>
      {LS.map(([k, t]) => {
        const L = o[k] as unknown[];
        return (
          <details key={k} open={open === k} onToggle={(e) => (e.currentTarget.open ? setOpen(k) : open === k && setOpen(null))}>
            <summary><b>{t}</b> ({L.length})</summary>
            {L.length ? L.map((x, j) => (
              <div className="mdq-nw" key={`${k}${j}${nameOf(k, x)}`} style={{ margin: '4px 0' }}>
                <input defaultValue={nameOf(k, x)} aria-label="Nome" onBlur={(e) => edit(k, j, e.target.value.trim())} />
                {k === 'acc' && <input defaultValue={(x as { v: string }).v} inputMode="decimal" style={{ maxWidth: 110 }} aria-label="Valor de venda (R$)" placeholder="R$" onBlur={(e) => edit(k, j, '', e.target.value.trim())} />}
                <button aria-label="Excluir" onClick={() => del(k, j)}>×</button>
              </div>
            )) : <p className="mdq-calc">Nada cadastrado ainda.</p>}
          </details>
        );
      })}
    </Modal>
  );
}
