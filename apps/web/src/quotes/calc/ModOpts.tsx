import { CalcAmb, CalcCfg, ferrDe, FUNDO0, FUNDO_ESP, Mod, opcoesFerr, pecas, PRECO_LABEL, PrecoKey, ProdPrice, R, RODAPE0, RODAPE_ALT, temRodape } from './calcModel';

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

/** Rodapé de madeira maciça fitada (módulos de chão): altura e se vai também nas laterais. */
export function RodapeSel({ m, set, cls = 'calc-f' }: { m: Mod; set: (p: Partial<Mod>) => void; cls?: string }) {
  if (!temRodape(m)) return null;
  const r = m.rodape ?? {};
  const alt = r.sem ? 0 : r.alt || RODAPE0;
  const up = (p: Partial<NonNullable<Mod['rodape']>>) => set({ rodape: { ...r, ...p } });
  return (
    <>
      <label className={`${cls} calc-rod`}>Rodapé maciço
        <select value={alt} onChange={(e) => { const v = Number(e.target.value); up(v ? { sem: false, alt: v } : { sem: true }); }}>
          <option value={0}>Sem rodapé</option>
          {[...new Set([...RODAPE_ALT, alt].filter(Boolean))].sort((x, y) => x - y).map((v) => <option key={v} value={v}>{v} mm de altura</option>)}
        </select>
      </label>
      {!!alt && <span className={`${cls} calc-rod-l`}>Rodapé nas laterais
        <span>
          <label className="calc-ck"><input type="checkbox" checked={!!r.e} onChange={(e) => up({ e: e.target.checked })} />Esquerda</label>
          <label className="calc-ck"><input type="checkbox" checked={!!r.d} onChange={(e) => up({ d: e.target.checked })} />Direita</label>
        </span>
      </span>}
    </>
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
          <label key={k} className={cls}>{k === 'puxador' ? 'Modelo do puxador' : k === 'rodape' ? 'Madeira do rodapé' : k === 'fitaRodape' ? 'Fita do rodapé' : PRECO_LABEL[k][0]}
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
