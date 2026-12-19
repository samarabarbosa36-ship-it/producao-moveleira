import { CalcAmb, CalcCfg, ferrDe, FUNDO0, FUNDO_ESP, Mod, opcoesFerr, pecas, PRECO_LABEL, PrecoKey, ProdPrice, R } from './calcModel';

/** Fundo do módulo: sem fundo ou a espessura da chapa (padrão 6 mm). */
export function FundoSel({ m, set, cls = 'calc-f' }: { m: Mod; set: (p: Partial<Mod>) => void; cls?: string }) {
  return (
    <label className={cls}>Fundo
      <select value={m.fundo ? String(m.fundoEsp || FUNDO0) : '0'} onChange={(e) => { const v = Number(e.target.value); set(v ? { fundo: true, fundoEsp: v } : { fundo: false }); }}>
        <option value="0">Sem fundo</option>
        {FUNDO_ESP.map((v) => <option key={v} value={v}>Chapa {v} mm</option>)}
      </select>
    </label>
  );
}

/**
 * Ferragens do módulo: o sistema já sabe quais ele leva (porta de giro = dobradiça, gaveta = corrediça, basculante = pistão...);
 * aqui só se escolhe o modelo, entre os produtos do Estoque. O preço vem do cadastro, ninguém digita valor.
 */
export function FerrSel({ m, set, a, cfg, prods, cls = 'calc-f calc-ferr-f' }: { m: Mod; set: (p: Partial<Mod>) => void; a: CalcAmb; cfg: CalcCfg; prods: ProdPrice[]; cls?: string }) {
  const keys = [...new Set(pecas(m, 15).f.map((x) => x.k))] as PrecoKey[];
  if (!keys.length) return null;
  const setF = (k: PrecoKey, id: string) => {
    const f = { ...(m.ferr ?? {}) };
    if (id) f[k] = id; else delete f[k];
    set({ ferr: Object.keys(f).length ? f : undefined });
  };
  return (
    <>
      {keys.map((k) => {
        const ops = opcoesFerr(k, prods);
        const pad = ferrDe(k, { ...m, ferr: undefined }, a, cfg, prods);
        return (
          <label key={k} className={cls}>{k === 'puxador' ? 'Modelo do puxador' : PRECO_LABEL[k][0]}
            <select value={m.ferr?.[k] ?? ''} onChange={(e) => setF(k, e.target.value)} title={ops.length ? '' : 'Nenhum produto desse tipo no Estoque'}>
              <option value="">{pad ? `Padrão: ${pad.name} (${R(pad.cost)})` : 'Sem produto no Estoque'}</option>
              {ops.map((p) => <option key={p.id} value={p.id}>{p.name} · {R(p.cost)}/{p.unit}</option>)}
            </select>
          </label>
        );
      })}
    </>
  );
}
