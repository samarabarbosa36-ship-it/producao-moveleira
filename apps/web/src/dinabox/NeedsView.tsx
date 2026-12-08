import { useState } from 'react';

export interface NeedRow {
  reference: string; description: string; unit: string; quantity: number;
  productName: string | null; location: string | null; stock: number | null; reserved: number | null; available: number | null;
  missing: boolean; warning: string | null; projects: string[];
  module?: { id: string; mid: string | null; lengthMm: number | null; widthMm: number | null; thicknessMm: number | null } | null;
}
export interface NeedGroup { operation: string; rows: NeedRow[] }

const qty = (n: number | null, unit?: string) =>
  n === null ? '' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: unit === 'un' ? 0 : 3 })}`;
const UNIT: Record<string, string> = { m2: 'm²', m: 'm', un: 'un', ch: 'chapa' };

/** Abas por etapa / lista (Corte, Almoxarifado, Chapas e Fitas de borda...), como as listas do Speedy. */
export function NeedsView({ groups, showProjects }: { groups: NeedGroup[]; showProjects?: boolean }) {
  const [tab, setTab] = useState(groups[0]?.operation ?? '');
  const g = groups.find((x) => x.operation === tab) ?? groups[0];
  if (!g) return <p className="muted">Nenhum item.</p>;
  const missing = (x: NeedGroup) => x.rows.filter((r) => r.missing).length;
  const warn = (x: NeedGroup) => x.rows.filter((r) => r.warning).length;
  const mods = g ? g.rows.some((r) => r.module) : false;
  const mm = (v: number | null | undefined) => (v === null || v === undefined ? '' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }));
  return (
    <>
      <div className="tabs">
        {groups.map((x) => (
          <button key={x.operation} className={x.operation === g.operation ? 'on' : ''} onClick={() => setTab(x.operation)}>
            {x.operation} ({x.rows.length}){missing(x) > 0 && <span className="badge err" style={{ marginLeft: 6 }}>{missing(x)} sem estoque</span>}
          </button>
        ))}
      </div>
      {warn(g) > 0 && <div className="alert warn small">{warn(g)} item(ns) com aviso: referência sem cadastro, sem roteiro ou repetida no cadastro. Confira no Cadastro de produtos.</div>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Referência</th><th>Descrição</th>
              {mods && <><th>ID</th><th className="num">Comp.</th><th className="num">Larg.</th><th className="num">Esp.</th><th>Cód. Dinabox</th></>}
              <th className="num">Quantidade</th><th>Un.</th>
              <th className="num">Estoque</th><th className="num">Reservado</th><th className="num">Disponível</th><th>Local</th>
              {showProjects && <th>Projetos</th>}<th></th>
            </tr>
          </thead>
          <tbody>
            {g.rows.map((r, i) => (
              <tr key={i} className={r.missing ? 'err' : ''}>
                <td><b>{r.reference}</b></td>
                <td>{r.description}{r.productName && r.productName.toUpperCase() !== r.description.toUpperCase() && <div className="muted small">{r.productName}</div>}</td>
                {mods && (r.module
                  ? <><td><b>{r.module.id}</b></td><td className="num">{mm(r.module.lengthMm)}</td><td className="num">{mm(r.module.widthMm)}</td><td className="num">{mm(r.module.thicknessMm)}</td><td className="small">{r.module.mid}</td></>
                  : <><td /><td /><td /><td /><td /></>)}
                <td className="num"><b>{qty(r.quantity, r.unit)}</b></td>
                <td>{UNIT[r.unit] ?? r.unit}</td>
                <td className="num">{qty(r.stock, r.unit)}</td>
                <td className="num">{qty(r.reserved, r.unit)}</td>
                <td className={`num ${r.missing ? 'err-text' : ''}`}>{qty(r.available, r.unit)}</td>
                <td>{r.location}</td>
                {showProjects && <td className="small">{r.projects.join(', ')}</td>}
                <td>{r.missing && <span className="badge err">Sem produto</span>}{r.warning && <span className="badge warn" title={r.warning}>{r.warning}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">Estoque e reservado vêm da tela Estoque. Em vermelho: produto comprado com disponível menor que o necessário.</p>
    </>
  );
}
