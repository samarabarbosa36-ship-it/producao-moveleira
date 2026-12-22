import { useState } from 'react';
import { Modal } from '../../ui';
import { HDR, Options, Pag } from './model';
import { useAuth } from '../../auth';
import { AiSettings } from '../calc/Images';

type K = 'ext' | 'pad' | 'pux' | 'acc' | 'alu' | 'pay' | 'prz';
const LS: [K, string][] = [['ext', 'Acabamentos (externo/interno)'], ['pad', 'Padrões de construção'], ['pux', 'Puxadores'], ['acc', 'Acessórios'], ['alu', 'Alumínio e vidro'], ['pay', 'Modelos de pagamento'], ['prz', 'Prazos e condições']];
const nameOf = (k: K, x: unknown) => (typeof x === 'string' ? x : k === 'acc' ? (x as { n: string }).n : (x as Pag).nome);

async function readImage(f: File) {
  if (f.size > 1_500_000) throw new Error('Imagem grande demais (até 1,5 MB).');
  return await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('Não consegui ler a imagem.')); r.readAsDataURL(f); });
}

/** Configurações dos orçamentos da empresa: cor do cabeçalho, logo e listas cadastradas. */
export function Settings({ o, company, set, onClose, onContract }: { o: Options; company: string; set: (o: Options) => void; onClose: () => void; onContract: () => void }) {
  const [err, setErr] = useState<string | null>(null);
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
  const logo = async (k: 'logo' | 'logoLight', f?: File) => {
    setErr(null);
    if (!f) return;
    try { set({ ...o, [k]: await readImage(f) }); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <Modal title={`Configurações dos orçamentos · ${company}`} onClose={onClose} actions={<button className="primary" onClick={onClose}>✕ Fechar</button>}>
      <h3 className="mdq-h">Cor do cabeçalho da proposta</h3>
      <div className="mdq-chips">
        {HDR.map(([n, c]) => <button key={c} className={`mdq-chip${o.hdr === c ? ' on' : ''}`} onClick={() => set({ ...o, hdr: c })}><i style={{ background: c }} />{n}</button>)}
      </div>
      <h3 className="mdq-h">Logo da empresa</h3>
      <p className="mdq-calc">Use a logo escura (para cabeçalho claro) e, se tiver, a versão branca (para cabeçalho escuro). PNG ou JPG, até 1,5 MB.</p>
      <div className="mdq-g2">
        <div className="mdq-logo">
          <b className="mdq-lb">Logo escura</b>
          <div className="mdq-logo-box" style={{ background: '#eae5dc' }}>{o.logo ? <img src={o.logo} alt="" /> : <span className="muted small">usa a logo do sistema</span>}</div>
          <label className="btn small">Enviar<input type="file" accept="image/png,image/jpeg" hidden onChange={(e) => logo('logo', e.target.files?.[0])} /></label>
          {o.logo && <button className="link small" onClick={() => set({ ...o, logo: undefined })}>tirar</button>}
        </div>
        <div className="mdq-logo">
          <b className="mdq-lb">Logo branca (opcional)</b>
          <div className="mdq-logo-box" style={{ background: '#374c5b' }}>{o.logoLight ? <img src={o.logoLight} alt="" /> : <span className="small" style={{ color: '#fff' }}>usa a escura</span>}</div>
          <label className="btn small">Enviar<input type="file" accept="image/png,image/jpeg" hidden onChange={(e) => logo('logoLight', e.target.files?.[0])} /></label>
          {o.logoLight && <button className="link small" onClick={() => set({ ...o, logoLight: undefined })}>tirar</button>}
        </div>
      </div>
      {err && <p className="mdq-warn">{err}</p>}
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
