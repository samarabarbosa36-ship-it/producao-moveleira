import { forwardRef } from 'react';
import { Look, logoFor, lookOf, lookVars } from './look';
import { desc, Doc, fd, Options, Pag, payRows, R, soft, sub, tot, U, until, Versao, waLink } from './model';

export type Head = { name: string; lines: string[] };

/**
 * A proposta no visual da empresa: cabeçalho com logo, cliente/vendedor/data, versão, tabela de ambientes,
 * total geral, formas de pagamento e condições. A estrutura (filhos diretos) é a que o gerador de páginas usa.
 */
export const Proposal = forwardRef<HTMLDivElement, { d: Doc; v: Versao; pags: Pag[]; cliente: string; o: Options; head: Head; pre?: React.ReactNode; imgs?: Record<string, string>; look?: Look }>(
  function Proposal({ d, v, pags, cliente, o, head, pre, imgs, look }, ref) {
    // Imagens dos ambientes (3D e IA): cada uma é um bloco, para o gerador de páginas quebrar entre elas.
    const pics = imgs ? v.items.flatMap((it, i) => (it.imgs ?? []).filter((x) => imgs[x.id]).map((x) => ({ key: `${i}-${x.id}`, n: `${i + 1}. ${it.amb || 'Ambiente'}`, src: imgs[x.id], ia: x.kind === 'ia' }))) : [];
    const t = tot(v);
    const u = until(d, v);
    const l = look ?? lookOf(o, head.name);
    const T = l.caps ? U : (s: unknown) => String(s ?? '');
    const logo = logoFor(o, l, head.name);
    const vtel = waLink(d.vtel, `Olá, ${d.vend}! Sou ${cliente} e gostaria de falar sobre o orçamento da ${head.name}.`);
    return (
      <div className="mdq-paper" ref={ref} style={lookVars(l)}>
        {pre}
        {l.banner
          ? <div className="mdq-ph img"><img alt={head.name} src={l.banner} /></div>
          : (
            <div className="mdq-ph">
              {logo ? <img className="mdq-lgi" alt={head.name} src={logo} /> : <b className="mdq-lgn">{head.name}</b>}
              <div className="mdq-ad">{head.lines.map((x, k) => <div key={k}>{x}</div>)}</div>
            </div>
          )}
        <table>
          <tbody>
            <tr><td className="k" style={{ width: 90 }}>CLIENTE</td><td>{T(cliente)}</td><td className="k" style={{ width: 86 }}>CONTATO</td><td style={{ width: 130 }}>{d.contato}</td><td className="bk" style={{ width: 120 }}>DATA</td></tr>
            <tr><td className="k">VENDEDOR</td><td>{T(d.vend)}</td><td className="k">CONTATO</td><td>{vtel ? <a href={vtel} target="_blank" rel="noopener noreferrer">{d.vtel}</a> : d.vtel}</td><td className="bk">{fd(v.data || d.data)}</td></tr>
          </tbody>
        </table>
        {v.nome && <div className="vr">VERSÃO {U(v.nome)}</div>}
        <table className="its">
          <tbody>
            <tr><th className="no">ITEM</th><th>DESCRIÇÃO</th><th className="c">SUBTOTAL</th></tr>
            <tr><td colSpan={3} className="ar">AMBIENTES</td></tr>
            {v.items.map((it, i) => {
              const x = desc(it, l.caps);
              return <tr key={i}><td className="no">{i + 1}</td><td className="dsc"><b>{x.n}{x.n && x.r ? ' - ' : ''}</b>{x.r}</td><td className="c">{R(sub(it))}</td></tr>;
            })}
            <tr className="tt"><td colSpan={2}>TOTAL GERAL</td><td className="gr">{R(t)}</td></tr>
          </tbody>
        </table>
        {pags.length > 0 && <div className="mdq-pt">FORMAS DE PAGAMENTO</div>}
        {pags.map((f, k) => (
          <table className="pay" key={k}>
            <tbody>
              <tr><th colSpan={2}>OPÇÃO {k + 1} - {T(f.nome)}</th></tr>
              {payRows(f, t).map(([a, b, bold], j) => (
                <tr key={j}><td>{bold ? <b>{a}</b> : a}</td><td>{bold ? <b>{typeof b === 'number' ? R(b) : b}</b> : typeof b === 'number' ? R(b) : b}</td></tr>
              ))}
            </tbody>
          </table>
        ))}
        <table className="cond">
          <tbody>
            <tr><th>CONDIÇÕES E OBSERVAÇÕES</th></tr>
            <tr><td>1.1: {l.caps ? U(d.prazo) : soft(d.prazo)}</td></tr>
            <tr><td>1.2: {T('Validade da proposta')} {d.val} {T('dias')}{u ? ` (${T('até')} ${fd(u)})` : ''}</td></tr>
            {d.obs && <tr><td>{d.obs}</td></tr>}
          </tbody>
        </table>
        {pics.length > 0 && <div className="mdq-pt">IMAGENS DO PROJETO</div>}
        {pics.map((p) => (
          <div className="mdq-pic" key={p.key}>
            <div className="mdq-pic-t">{T(p.n)}</div>
            <img src={p.src} alt={p.n} />
            <div className="mdq-pic-n">{p.ia ? 'Imagem ilustrativa gerada por computador. Cores, texturas e detalhes podem variar.' : 'Vista 3D ilustrativa dos módulos.'}</div>
          </div>
        ))}
      </div>
    );
  },
);
