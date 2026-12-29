import { useMemo } from 'react';
import { fitaDa, type Mat3D, matDa, type Projeto3D } from '../../../api/src/design3d/engine';
import { api } from '../api';
import { useLoad } from '../hooks';
import { calcular, type CalcAmb, type CalcCfg, type Ferr, type Peca, type Precos, R, withCfg } from '../quotes/calc/calcModel';
import { ErrorBox, Loading, Modal } from '../ui';
import type { Calc } from './pecas';
import type { Puxador3D } from '../../../api/src/design3d/puxadores';

/** Quanto custa o projeto: as mesmas peças que vão para o corte, com os preços de Materiais e do Estoque. */
export function Orcamento3D({ d, lib, calc, mats, onClose }: { d: Projeto3D; lib: Puxador3D[]; calc: Calc; mats: Mat3D[]; onClose: () => void }) {
  const { data, error, loading } = useLoad(() => Promise.all([api.get<Precos>('/orcamentos/precos'), api.get<{ options: { calc?: Partial<CalcCfg> } | null }>('/orcamentos/config')]), []);
  const res = useMemo(() => {
    if (!data) return null;
    const p: Peca[] = [], f: Ferr[] = [], faltam = new Map<string, Precos['products'][number]>();
    for (const r of calc) {
      for (const x of r.pecas) {
        const m = matDa(x, r.mats, mats), fita = (x.fita.left ? x.c : 0) + (x.fita.right ? x.c : 0) + (x.fita.top ? x.l : 0) + (x.fita.bottom ? x.l : 0) + (x.fitaMao ?? 0);
        // A fita é sempre da cor dela: a da caixa que leva fita da frente é cobrada na chapa da frente.
        const ft = fitaDa(x, mats) ?? m;
        const mat = x.grupo === 'fundo' ? 'fundo' : x.grupo === 'caixa' ? 'int' : 'ext';
        p.push({ mod: r.m.id, nome: x.nome, mat, c: x.c, l: x.l, q: 1, fita: ft?.id === m?.id ? fita / 1000 : 0, esp: x.e, matId: m?.id, quem: { caixa: 'caixa', frente: 'frentes', fundo: 'fundo', moldura: 'molduras' }[x.grupo] });
        if (fita && ft && ft.id !== m?.id) p.push({ mod: r.m.id, nome: x.nome, mat: 'ext', c: 0, l: 0, q: 1, fita: fita / 1000, matId: ft.id, quem: 'fita da caixa' });
      }
      for (const x of r.ferr) if (x.k !== 'puxador' || x.pux || d.ferr.puxador) {
        const prod = x.pux ? x.prod ?? `pux:${x.pux}` : x.prod ?? d.ferr[x.k];
        f.push({ k: x.k === 'dobCanto' ? 'dobradica' : x.k, q: x.q, ...(prod ? { prod } : {}) });
        // Puxador sem preço cadastrado aparece como "sem preço", e não com o preço de outro.
        if (x.pux && !data[0].products.some((y) => y.id === prod)) faltam.set(prod!, { id: prod!, code: '', name: lib.concat(d.puxs ?? []).find((y) => y.id === x.pux)?.nome ?? 'Puxador', unit: 'un', category: 'Puxadores', cost: 0 });
      }
    }
    const amb = { mods: [], extras: [], matInt: d.mats.caixa, matExt: d.mats.frente } as unknown as CalcAmb;
    return calcular(amb, withCfg(data[1].options?.calc), { ...data[0], products: [...data[0].products, ...faltam.values()] }, { p, f });
  }, [data, calc, d, mats]);
  return (
    <Modal wide title="Orçamento do projeto" onClose={onClose} actions={<button className="primary" onClick={onClose}>Fechar</button>}>
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      {res && <>
        <div className="p3-total"><span>Valor de venda</span><b>{R(res.venda)}</b></div>
        {res.avisos.length > 0 && <details className="alert warn p3-avisos" open={res.avisos.length < 3}><summary>{res.avisos.length === 1 ? '1 ponto para acertar' : `${res.avisos.length} pontos para acertar no cadastro`}</summary><ul>{res.avisos.map((a) => <li key={a}>{a}</li>)}</ul></details>}
        <div className="table-wrap"><table>
          <thead><tr><th>Item</th><th className="num">Quantidade</th><th className="num">Venda</th></tr></thead>
          <tbody>{res.linhas.map((l, i) => <tr key={i} className={l.falta ? 'p3-falta' : ''}><td>{l.nome}</td><td className="num">{l.q.toLocaleString('pt-BR')} {l.un}</td><td className="num">{l.falta ? 'sem preço' : R(l.venda ?? l.total)}</td></tr>)}</tbody>
        </table></div>
        <p className="muted small">Os preços e as margens vêm de Estoque › Materiais e Preços para orçamento. Não entram montagem, frete nem o que não está no desenho.</p>
      </>}
    </Modal>
  );
}
