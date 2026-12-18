import { forwardRef } from 'react';
import { desc, Doc, fd, isLight, Options, Pag, payRows, R, sub, tot, U, until, Versao, waLink } from './model';

export type Head = { name: string; lines: string[] };

/** Logo do cabeçalho: a clara sobre fundo escuro (se foi enviada), senão a normal; sem nenhuma, a do sistema. */
export const logoFor = (o: Options) => (isLight(o.hdr) ? o.logo : o.logoLight || o.logo) || '/logo.png';

/**
 * A proposta, igual à do app da MD: cabeçalho com logo, cliente/vendedor/data, versão, tabela de ambientes,
 * total geral, formas de pagamento e condições. A estrutura (filhos diretos) é a que o gerador de páginas usa.
 */
export const Proposal = forwardRef<HTMLDivElement, { d: Doc; v: Versao; pags: Pag[]; cliente: string; o: Options; head: Head; pre?: React.ReactNode; imgs?: Record<string, string> }>(
  function Proposal({ d, v, pags, cliente, o, head, pre, imgs }, ref) {
    // Imagens dos ambientes (3D e IA): cada uma é um bloco, para o gerador de páginas quebrar entre elas.
    const pics = imgs ? v.items.flatMap((it, i) => (it.imgs ?? []).filter((x) => imgs[x.id]).map((x) => ({ key: `${i}-${x.id}`, n: `${i + 1}. ${U(it.amb) || 'AMBIENTE'}`, src: imgs[x.id], ia: x.kind === 'ia' }))) : [];
    const t = tot(v);
    const u = until(d, v);
    const light = isLight(o.hdr);
    const vtel = waLink(d.vtel, `Olá, ${d.vend}! Sou ${cliente} e gostaria de falar sobre o orçamento da ${head.name}.`);
    return (
      <div className="mdq-paper" ref={ref}>
        {pre}
        <div className="mdq-ph" style={{ background: o.hdr, color: light ? '#000' : '#fff' }}>
          <img className="mdq-lgi" alt={head.name} src={logoFor(o)} />
          <div className="mdq-ad">{head.lines.map((l, k) => <div key={k}>{l}</div>)}</div>
        </div>
        <table>
          <tbody>
            <tr><td className="k" style={{ width: 90 }}>CLIENTE:</td><td>{U(cliente)}</td><td style={{ width: 90 }}>CONTATO:</td><td style={{ width: 130 }}>{d.contato}</td><td className="bk" style={{ width: 110 }}>DATA</td></tr>
            <tr><td className="k">VENDEDOR</td><td>{U(d.vend)}</td><td>CONTATO:</td><td>{vtel ? <a href={vtel} target="_blank" rel="noopener noreferrer">{d.vtel}</a> : d.vtel}</td><td className="bk">{fd(v.data || d.data)}</td></tr>
          </tbody>
        </table>
        {v.nome && <div className="vr">VERSÃO {U(v.nome)}</div>}
        <table>
          <tbody>
            <tr><th className="no">ITEM</th><th>DESCRIÇÃO</th><th className="c">SUBTOTAL</th></tr>
            <tr><td colSpan={3} className="ar">AMBIENTES</td></tr>
            {v.items.map((it, i) => {
              const x = desc(it);
              return <tr key={i}><td className="no">{i + 1}</td><td className="dsc"><b>{x.n}{x.n ? ' - ' : ''}</b>{x.r}</td><td className="c">{R(sub(it))}</td></tr>;
            })}
            <tr className="tt"><td></td><td>TOTAL GERAL</td><td className="gr">{R(t)}</td></tr>
          </tbody>
        </table>
        {pags.length > 0 && <div className="pt">FORMAS DE PAGAMENTO</div>}
        {pags.map((f, k) => (
          <table className="pay" key={k}>
            <tbody>
              <tr><th colSpan={2}>OPÇÃO {k + 1} - {U(f.nome)}</th></tr>
              {payRows(f, t).map(([a, b, bold], j) => (
                <tr key={j}><td>{bold ? <b>{a}</b> : a}</td><td>{bold ? <b>{typeof b === 'number' ? R(b) : b}</b> : typeof b === 'number' ? R(b) : b}</td></tr>
              ))}
            </tbody>
          </table>
        ))}
        <table className="cond">
          <tbody>
            <tr><td>1.1: {U(d.prazo)}</td></tr>
            <tr><td>1.2: VALIDADE DA PROPOSTA {d.val} DIAS{u ? ` (ATÉ ${fd(u)})` : ''}</td></tr>
            {d.obs && <tr><td>{d.obs}</td></tr>}
          </tbody>
        </table>
        {pics.length > 0 && <div className="pt">IMAGENS DO PROJETO</div>}
        {pics.map((p) => (
          <div className="mdq-pic" key={p.key}>
            <div className="mdq-pic-t">{p.n}</div>
            <img src={p.src} alt={p.n} />
            <div className="mdq-pic-n">{p.ia ? 'IMAGEM ILUSTRATIVA GERADA POR COMPUTADOR. CORES, TEXTURAS E DETALHES PODEM VARIAR.' : 'VISTA 3D ILUSTRATIVA DOS MÓDULOS.'}</div>
          </div>
        ))}
      </div>
    );
  },
);
