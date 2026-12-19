import { useMemo, useState } from 'react';
import { api } from '../../api';
import { useLoad } from '../../hooks';
import { ErrorBox, Loading, Modal } from '../../ui';
import { ImagesTab, QImg } from './Images';
import { Room3D } from './Room3D';
import { PuxSel } from './PuxSel';
import {
  tampBaixoOk, FERR_KEYS,
  CAIXA, CalcAmb, CalcCfg, calcular, FAIXAS_MDF, FITAS, Tabela, TAB0, MatPrice, Mod, ModTipo, nMod, PortaTipo, Precos, PRECO_KEYS, PRECO_LABEL, PrecoKey, precoDe, ProdPrice, R, r2, resumo, TIPOS, uid,
  fitaPara, type FitaEsp,
} from './calcModel';

const n0 = (s: string) => { const t = String(s).trim(); const x = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); return Number.isFinite(x) ? x : 0; };
const PORTAS: [PortaTipo, string][] = [['nenhuma', 'Sem portas'], ['giro', 'Giro'], ['correr', 'Correr'], ['basculante', 'Basculante']];

export type CalcApply = { calc: CalcAmb; venda: number; custo: number; resumo: string; matExt: string; matInt: string; imgs: QImg[] };

/**
 * Calculadora por módulos: o vendedor monta o ambiente com módulos e medidas,
 * e o sistema tira peças, chapas, fita e ferragens e calcula custo e preço de venda.
 */
export function Calculator({ quoteId, amb, start, startImgs, cfg, onCfg, onClose, onApply, readOnly }: {
  quoteId: string; amb: string; start?: CalcAmb; startImgs?: QImg[]; cfg: CalcCfg; onCfg: (c: CalcCfg) => void; onClose: () => void; onApply: (r: CalcApply & { amb: string }) => void; readOnly?: boolean;
}) {
  const [imgs, setImgs] = useState<QImg[]>(startImgs ?? []);
  const pr = useLoad<Precos>(() => api.get('/orcamentos/precos'), []);
  const [nome, setNome] = useState(amb);
  const [a0, setA] = useState<CalcAmb>(() => start ?? { mods: [], matInt: '', matExt: '', extras: [] });
  // Material vazio usa o que está marcado em "Preços e fator" como padrão.
  const a: CalcAmb = { ...a0, matInt: a0.matInt || cfg.matInt || '', matExt: a0.matExt || cfg.matExt || '' };
  const [tab, setTab] = useState<'mods' | 'precos' | 'pecas' | 'img' | '3d'>('mods');
  const res = useMemo(() => (pr.data ? calcular(a, cfg, pr.data) : null), [a, cfg, pr.data]);

  const setMod = (id: string, p: Partial<Mod>) => setA({ ...a, mods: a.mods.map((m) => (m.id === id ? { ...m, ...p } : m)) });
  const mats = pr.data?.materials ?? [];
  const matName = (id: string) => mats.find((m) => m.id === id)?.name ?? '';
  const matCaixa = mats.find((m) => m.id === (a.matInt || cfg.matInt));
  const fitaAuto = matCaixa ? fitaPara(matCaixa.thicknessMm) : 0;

  return (
    <Modal title="Calcular por módulos" onClose={onClose} wide actions={<>
      <button onClick={onClose}>Cancelar</button>
      {!readOnly && <button className="primary" disabled={!res || !a.mods.length || !res.venda || !a.matInt}
        onClick={() => res && onApply({ amb: nome, calc: a, venda: res.venda, custo: res.custo, resumo: resumo(a), matExt: matName(a.matExt) || matName(a.matInt), matInt: matName(a.matInt), imgs })}>
        Usar {res ? R(res.venda) : ''} no orçamento
      </button>}
    </>}>
      <ErrorBox error={pr.error} />
      <Loading show={pr.loading} />
      {pr.data && res && (
        <div className="calc">
          <div className="calc-top">
            <label className="mdq-l">Ambiente<input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Cozinha, Quarto casal…" /></label>
            <MatSel label="Material da caixa" mats={mats} value={a.matInt} onChange={(v) => setA({ ...a, matInt: v })} />
            <MatSel label="Material das frentes (portas, gavetas, painéis)" mats={mats} value={a.matExt} onChange={(v) => setA({ ...a, matExt: v })} empty="Igual à caixa" />
            <label className="mdq-l">Fita de borda
              <select value={a.fitaLarg ?? 0} onChange={(e) => setA({ ...a, fitaLarg: Number(e.target.value) || undefined })}>
                <option value={0}>Pela espessura da chapa{fitaAuto ? ` (${fitaAuto} mm)` : ''}</option>
                {FITAS.map((w) => <option key={w} value={w}>{w} mm</option>)}
              </select>
            </label>
            <label className="mdq-l">Espessura da fita
              <select value={a.fitaEsp ?? ''} onChange={(e) => setA({ ...a, fitaEsp: (e.target.value || undefined) as FitaEsp | undefined })}>
                <option value="">Normal (sem acréscimo)</option>
                <option value="0.45">0,45 mm</option>
                <option value="1.0">1,0 mm</option>
              </select>
            </label>
          </div>
          <div className="seg calc-tabs">
            <button className={tab === 'mods' ? 'on' : ''} onClick={() => setTab('mods')}>Módulos ({a.mods.length})</button>
            <button className={tab === '3d' ? 'on' : ''} onClick={() => setTab('3d')}>Montar em 3D</button>
            <button className={tab === 'pecas' ? 'on' : ''} onClick={() => setTab('pecas')}>Lista de peças ({res.pecas.reduce((s, x) => s + x.q, 0)})</button>
            <button className={tab === 'img' ? 'on' : ''} onClick={() => setTab('img')}>Imagem 3D e IA{imgs.length ? ` (${imgs.length})` : ''}</button>
            <button className={tab === 'precos' ? 'on' : ''} onClick={() => setTab('precos')}>Preços e fator</button>
          </div>

          {tab === '3d' && <Room3D a={a} setA={setA} mats={mats} res={res} />}
          <div className="calc-body" hidden={tab === '3d'}>
            <div className="calc-left">
              {tab === 'mods' && <>
                {a.mods.map((m) => <ModRow key={m.id} m={m} set={(p) => setMod(m.id, p)}
                  dup={() => { const i = a.mods.findIndex((x) => x.id === m.id); const L = [...a.mods]; L.splice(i + 1, 0, { ...m, id: uid() }); setA({ ...a, mods: L }); }}
                  del={() => setA({ ...a, mods: a.mods.filter((x) => x.id !== m.id) })} />)}
                {!a.mods.length && <p className="muted">Clique nos módulos abaixo para montar o ambiente. Medidas em milímetros (largura × altura × profundidade).</p>}
                <div className="calc-add">
                  <b className="mdq-lb">Adicionar módulo</b>
                  {(Object.keys(TIPOS) as ModTipo[]).map((t) => <button key={t} onClick={() => setA({ ...a, mods: [...a.mods, nMod(t)] })}>+ {TIPOS[t].nome}</button>)}
                </div>
                <FerrBox a={a} setA={setA} cfg={cfg} prods={pr.data.products} />
                <div className="calc-extras">
                  <b className="mdq-lb">Outros custos deste ambiente (vidro, LED, serralheria, frete…)</b>
                  {a.extras.map((x, i) => (
                    <div className="mdq-nw" key={i}>
                      <input value={x.n} placeholder="Descrição" onChange={(e) => setA({ ...a, extras: a.extras.map((y, k) => (k === i ? { ...y, n: e.target.value } : y)) })} />
                      <input className="calc-num" inputMode="decimal" value={x.v ? String(x.v).replace('.', ',') : ''} placeholder="Custo R$"
                        onChange={(e) => setA({ ...a, extras: a.extras.map((y, k) => (k === i ? { ...y, v: n0(e.target.value) } : y)) })} />
                      <button aria-label="Remover" onClick={() => setA({ ...a, extras: a.extras.filter((_, k) => k !== i) })}>×</button>
                    </div>
                  ))}
                  <button className="mini" onClick={() => setA({ ...a, extras: [...a.extras, { n: '', v: 0 }] })}>+ Outro custo</button>
                </div>
              </>}
              {tab === 'pecas' && <PecasTab a={a} res={res} />}
              {tab === 'img' && <ImagesTab quoteId={quoteId} a={a} mats={mats} imgs={imgs} setImgs={setImgs} readOnly={readOnly}
                matNames={[matName(a.matInt) && `caixa ${matName(a.matInt)}`, matName(a.matExt) && matName(a.matExt) !== matName(a.matInt) && `frentes ${matName(a.matExt)}`].filter(Boolean).join(', ')} />}
              {tab === 'precos' && <PrecosTab cfg={cfg} set={onCfg} prods={pr.data.products} mats={mats} dinabox={pr.data.dinabox} />}
            </div>

            <div className="calc-right">
              <h3>Resultado</h3>
              {res.avisos.map((x) => <div key={x} className="calc-warn">{x}</div>)}
              <table className="calc-t">
                <tbody>
                  {res.linhas.map((x, i) => (
                    <tr key={i} className={x.falta ? 'falta' : ''}>
                      <td>{x.nome}<small>{x.q.toLocaleString('pt-BR')} {x.un} × {R(x.unit)}{x.mx ? ` · venda × ${String(r2(x.mx)).replace('.', ',')}` : ''}</small></td>
                      <td>{R(x.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="calc-sum">
                <div><span>Custo</span><b>{R(res.custo)}</b></div>
                {cfg.tabela?.on && <small className="muted">Chapas × {String(r2(res.mults.mdf)).replace('.', ',')} (margem MDF) · fita × {String(r2(res.mults.fita)).replace('.', ',')} (margem fita) · resto × fator</small>}
                <div>
                  <span>Fator de venda</span>
                  <input className="calc-num" inputMode="decimal" value={a.fator ? String(a.fator).replace('.', ',') : ''} placeholder={String(cfg.fator).replace('.', ',')}
                    onChange={(e) => setA({ ...a, fator: n0(e.target.value) || undefined })} title="Deixe vazio para usar o fator padrão" />
                </div>
                <div className="big"><span>Preço de venda</span><b>{R(res.venda)}</b></div>
                {res.venda > 0 && <small className="muted">Margem sobre a venda: {Math.round((1 - res.custo / res.venda) * 100)}% · chapas: {r2(res.chapas.int + res.chapas.ext).toLocaleString('pt-BR')}</small>}
              </div>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

function MatSel({ label, mats, value, onChange, empty }: { label: string; mats: MatPrice[]; value: string; onChange: (v: string) => void; empty?: string }) {
  return (
    <label className="mdq-l">{label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{empty ?? '— escolher —'}</option>
        {[['Cadastro (Materiais)', mats.filter((m) => !m.source)], ['Do Dinabox (custo dos projetos)', mats.filter((m) => m.source === 'dinabox')]].map(([g, L]) => (L as MatPrice[]).length > 0 && (
          <optgroup key={g as string} label={g as string}>
            {(L as MatPrice[]).map((m) => <option key={m.id} value={m.id}>{m.name}{m.source ? '' : ` · ${m.thicknessMm} mm`} · {m.pricing?.valor ? `${R(m.pricing.valor)}/${m.pricing.modo === 'chapa' ? 'chapa' : 'm²'} (preço do material)` : m.costM2 ? `${R(m.costM2)}/m² (${R(m.costPerSheet ?? 0)}/chapa)` : m.costPerSheet ? R(m.costPerSheet) + '/chapa' : 'sem preço'}</option>)}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

function Num({ label, v, set, w }: { label: string; v: number; set: (n: number) => void; w?: number }) {
  return (
    <label className="calc-f" style={w ? { width: w } : undefined}>{label}
      <input inputMode="numeric" value={v || v === 0 ? String(v) : ''} onChange={(e) => set(Math.max(0, Math.round(n0(e.target.value))))} onFocus={(e) => e.target.select()} />
    </label>
  );
}

function ModRow({ m, set, dup, del }: { m: Mod; set: (p: Partial<Mod>) => void; dup: () => void; del: () => void }) {
  const caixa = CAIXA.includes(m.tipo);
  const fina = m.tipo === 'prateleira' || m.tipo === 'tampo';
  return (
    <div className="calc-mod">
      <div className="calc-mod-h">
        <input className="calc-nome" value={m.nome} onChange={(e) => set({ nome: e.target.value })} aria-label="Nome do módulo" />
        <span className="muted small">{TIPOS[m.tipo].nome}</span>
        <span className="mdq-sp" />
        <button className="mini" onClick={dup}>Duplicar</button>
        <button className="mini" onClick={del} aria-label="Remover módulo">×</button>
      </div>
      <div className="calc-fs">
        <Num label="Qtd" v={m.qtd} set={(qtd) => set({ qtd })} w={56} />
        <Num label="Largura" v={m.l} set={(l) => set({ l })} />
        {!fina && <Num label="Altura" v={m.a} set={(a) => set({ a })} />}
        {m.tipo !== 'painel' && <Num label="Profund." v={m.p} set={(p) => set({ p })} />}
        {caixa && <>
          <label className="calc-f">Portas
            <select value={m.porta} onChange={(e) => { const porta = e.target.value as PortaTipo; set({ porta, portas: porta === 'nenhuma' ? 0 : m.portas || (porta === 'basculante' ? 1 : 2) }); }}>
              {PORTAS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            </select>
          </label>
          {m.porta !== 'nenhuma' && <Num label="Nº portas" v={m.portas} set={(portas) => set({ portas })} w={70} />}
          <Num label="Gavetas" v={m.gavetas} set={(gavetas) => set({ gavetas })} w={70} />
          <Num label="Prateleiras" v={m.prateleiras} set={(prateleiras) => set({ prateleiras })} w={80} />
          <Num label="Divisões" v={m.divisoes} set={(divisoes) => set({ divisoes })} w={70} />
          <label className="calc-f calc-ck"><input type="checkbox" checked={m.fundo} onChange={(e) => set({ fundo: e.target.checked })} />Fundo</label>
          {(m.portas > 0 && m.porta !== 'nenhuma' || m.gavetas > 0) && <PuxSel m={m} set={set} />}
          <span className="calc-f calc-tamp">Tamponamento
            <span>
              {([['e', 'Esq.'], ['d', 'Dir.'], ['c', 'Cima'], ['b', 'Baixo']] as const).map(([k, n]) => (k !== 'b' || tampBaixoOk(m)) && (
                <label key={k} className="calc-ck"><input type="checkbox" checked={!!m.tamp?.[k]} onChange={(e) => { const t = { ...(m.tamp ?? {}), [k]: e.target.checked }; set({ tamp: t.e || t.d || t.c || t.b ? t : undefined }); }} />{n}</label>
              ))}
            </span>
          </span>
        </>}
      </div>
    </div>
  );
}

function PecasTab({ a, res }: { a: CalcAmb; res: ReturnType<typeof calcular> }) {
  const byMod = (id: string) => a.mods.find((m) => m.id === id)?.nome ?? '';
  return (
    <>
      <p className="muted small">Peças calculadas pelas regras padrão (caixa com laterais inteiras, folga de 4 mm nas frentes). Servem para o preço; o projeto de produção continua sendo feito no Dinabox.
        Área: caixa {res.m2.int.toLocaleString('pt-BR')} m², frentes {res.m2.ext.toLocaleString('pt-BR')} m².</p>
      <table className="calc-t calc-pecas">
        <thead><tr><th>Módulo</th><th>Peça</th><th>Material</th><th>Medida (mm)</th><th>Qtd</th><th>Fita (m)</th></tr></thead>
        <tbody>
          {res.pecas.map((p, i) => <tr key={i}><td>{byMod(p.mod)}</td><td>{p.nome}</td><td>{p.mat === 'int' ? 'Caixa' : 'Frente'}</td><td>{p.c} × {p.l}</td><td>{p.q}</td><td>{r2(p.fita * p.q).toLocaleString('pt-BR')}</td></tr>)}
        </tbody>
      </table>
    </>
  );
}

function PrecosTab({ cfg, set, prods, mats, dinabox }: { cfg: CalcCfg; set: (c: CalcCfg) => void; prods: ProdPrice[]; mats: MatPrice[]; dinabox: Precos['dinabox'] }) {
  const setP = (k: PrecoKey, p: { v?: number; prod?: string }) => set({ ...cfg, precos: { ...cfg.precos, [k]: { ...cfg.precos[k], ...p } } });
  return (
    <>
      <p className="muted small">Valem para todos os orçamentos desta empresa. O custo da chapa vem de Materiais ou do Dinabox. Cada item pode usar um valor digitado, o custo de um produto do Estoque (atualiza quando entra compra nova) ou o preço de fábrica de uma ferragem/fita do Dinabox (atualiza quando um projeto novo é buscado).</p>
      {dinabox ? <p className="muted small">Preços do Dinabox: {dinabox.projects} projeto{dinabox.projects === 1 ? '' : 's'} buscado{dinabox.projects === 1 ? '' : 's'}, o mais novo é o {dinabox.lastCode} ({new Date(dinabox.lastAt).toLocaleDateString('pt-BR')}). Para atualizar, busque um projeto em Projetos Dinabox.</p>
        : <p className="muted small">Nenhum projeto do Dinabox buscado ainda: busque um em Projetos Dinabox para os preços de lá aparecerem aqui.</p>}
      <div className="calc-cfg">
        <label className="calc-f">Fator de venda (custo ×)<input inputMode="decimal" value={String(cfg.fator).replace('.', ',')} onChange={(e) => set({ ...cfg, fator: n0(e.target.value) })} /></label>
        <label className="calc-f">Perda das chapas (%)<input inputMode="decimal" value={String(cfg.perda).replace('.', ',')} onChange={(e) => set({ ...cfg, perda: n0(e.target.value) })} /></label>
        <label className="calc-f">Sobra da fita (%)<input inputMode="decimal" value={String(cfg.perdaFita).replace('.', ',')} onChange={(e) => set({ ...cfg, perdaFita: n0(e.target.value) })} /></label>
        <label className="calc-f">Arredondar venda para (R$)<input inputMode="decimal" value={String(cfg.arred).replace('.', ',')} onChange={(e) => set({ ...cfg, arred: n0(e.target.value) })} /></label>
      </div>
      <div className="calc-cfg">
        <MatSel label="Material da caixa que já vem escolhido" mats={mats} value={cfg.matInt ?? ''} onChange={(v) => set({ ...cfg, matInt: v || undefined })} />
        <MatSel label="Material das frentes que já vem escolhido" mats={mats} value={cfg.matExt ?? ''} onChange={(v) => set({ ...cfg, matExt: v || undefined })} empty="Igual à caixa" />
      </div>
      <TabelaBox cfg={cfg} set={set} />
      <h3 className="mdq-h">Ferragens, fundo e mão de obra{cfg.tabela?.on ? '' : ' (e fita, se a tabela estiver desligada)'}</h3>
      <table className="calc-t calc-precos">
        <thead><tr><th>Item</th><th>Valor (R$)</th><th>ou custo do Estoque / Dinabox</th></tr></thead>
        <tbody>
          {PRECO_KEYS.map((k) => {
            const x = cfg.precos[k];
            const cur = x.prod ? prods.find((p) => p.id === x.prod) : undefined;
            const val = precoDe(k, cfg, prods);
            return (
              <tr key={k} className={val ? '' : 'falta'}>
                <td>{PRECO_LABEL[k][0]}<small>{PRECO_LABEL[k][1]}</small></td>
                <td><input className="calc-num" inputMode="decimal" disabled={!!cur} value={cur ? String(cur.cost).replace('.', ',') : x.v ? String(x.v).replace('.', ',') : ''} onChange={(e) => setP(k, { v: n0(e.target.value) })} /></td>
                <td><ProdPick prods={prods} cur={cur} onPick={(id) => setP(k, { prod: id })} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

const fmt = (v: number | undefined) => (v ? String(v).replace('.', ',') : '');

/** Tabela de preços por espessura do MDF e largura da fita, com margens (mesma ideia da precificação do Dinabox). */
function TabelaBox({ cfg, set }: { cfg: CalcCfg; set: (c: CalcCfg) => void }) {
  const t: Tabela = { ...TAB0, ...(cfg.tabela ?? {}) };
  const st = (p: Partial<Tabela>) => set({ ...cfg, tabela: { ...t, ...p } });
  return (
    <section className={`calc-tab${t.on ? ' on' : ''}`}>
      <label className="calc-ck" style={{ fontSize: 'inherit' }}>
        <input type="checkbox" checked={t.on} onChange={(e) => st({ on: e.target.checked })} />
        <b>Usar tabela de preços por espessura (MDF e fita), como no Dinabox</b>
      </label>
      {t.on && <>
        <p className="muted small">Faixa vazia usa o custo do material escolhido. Com a tabela ligada, a chapa e a fita vendem com a margem de lucro delas, e o resto (ferragens, fundo, mão de obra, outros) com o fator de venda.</p>
        <div className="calc-tab-g">
          <div>
            <div className="calc-tab-r"><span>Política de precificação</span>
              <select value={t.modo} onChange={(e) => st({ modo: e.target.value as Tabela['modo'] })}><option value="m2">Por metro quadrado</option><option value="chapa">Por chapa</option></select>
            </div>
            {FAIXAS_MDF.map((f) => (
              <div className="calc-tab-r" key={f.k}><span>{f.nome}</span>
                <input inputMode="decimal" value={fmt(t.mdf[f.k])} placeholder={t.modo === 'm2' ? 'R$/m²' : 'R$/chapa'} onChange={(e) => st({ mdf: { ...t.mdf, [f.k]: n0(e.target.value) } })} />
              </div>
            ))}
            <div className="calc-tab-r"><span>Margem de lucro para MDF (%)</span><input inputMode="decimal" value={fmt(t.mMdf)} onChange={(e) => st({ mMdf: n0(e.target.value) })} /></div>
            <div className="calc-tab-r"><span>Margem de desperdício (%)</span><input inputMode="decimal" value={fmt(cfg.perda)} onChange={(e) => set({ ...cfg, perda: n0(e.target.value), tabela: t })} /></div>
          </div>
          <div>
            <div className="calc-tab-r"><span>Valor da fita</span>
              <span className="calc-tab-u">
                <select value={t.fitaUn} onChange={(e) => st({ fitaUn: e.target.value as Tabela['fitaUn'] })}><option value="m">por metro</option><option value="rolo">por rolo de</option></select>
                {t.fitaUn === 'rolo' && <><input inputMode="numeric" value={fmt(t.rolo)} onChange={(e) => st({ rolo: n0(e.target.value) })} style={{ width: 60 }} /> m</>}
              </span>
            </div>
            {FITAS.map((w) => (
              <div className="calc-tab-r" key={w}><span>Fita de borda {w} mm</span>
                <input inputMode="decimal" value={fmt(t.fita[String(w)])} placeholder={t.fitaUn === 'm' ? 'R$/m' : 'R$/rolo'} onChange={(e) => st({ fita: { ...t.fita, [String(w)]: n0(e.target.value) } })} />
              </div>
            ))}
            <div className="calc-tab-r"><span>Margem de lucro para fita (%)</span><input inputMode="decimal" value={fmt(t.mFita)} onChange={(e) => st({ mFita: n0(e.target.value) })} /></div>
            <div className="calc-tab-r"><span>Acréscimo para espessura 0,45 mm (%)</span><input inputMode="decimal" value={fmt(t.acr045)} onChange={(e) => st({ acr045: n0(e.target.value) })} /></div>
            <div className="calc-tab-r"><span>Acréscimo para espessura 1,0 mm (%)</span><input inputMode="decimal" value={fmt(t.acr10)} onChange={(e) => st({ acr10: n0(e.target.value) })} /></div>
            <div className="calc-tab-r"><span>Espessura da fita usada</span>
              <select value={t.espFita} onChange={(e) => st({ espFita: e.target.value as Tabela['espFita'] })}><option value="">sem acréscimo</option><option value="0.45">0,45 mm</option><option value="1.0">1,0 mm</option></select>
            </div>
          </div>
        </div>
        <p className="muted small">A largura da fita sai da espessura da chapa: 15 mm usa a de 19 mm, 18 mm usa a de 22 mm, 25 mm usa a de 29 mm, e assim por diante.</p>
      </>}
    </section>
  );
}

/** Ferragens que este ambiente usa (troca a padrão de "Preços e fator") e acessórios do estoque com quantidade. */
function FerrBox({ a, setA, cfg, prods }: { a: CalcAmb; setA: (a: CalcAmb) => void; cfg: CalcCfg; prods: ProdPrice[] }) {
  const estoque = prods.filter((p) => !p.id.startsWith('dbx'));
  const setF = (k: PrecoKey, id: string | undefined) => {
    const f = { ...(a.ferr ?? {}) };
    if (id) f[k] = id; else delete f[k];
    setA({ ...a, ferr: Object.keys(f).length ? f : undefined });
  };
  const acess = a.acess ?? [];
  const setAc = (L: { prod: string; q: number }[]) => setA({ ...a, acess: L.length ? L : undefined });
  const venda = (p?: ProdPrice) => (p?.margem != null ? ` · margem ${String(p.margem).replace('.', ',')}%` : '');
  return (
    <div className="calc-extras calc-ferr">
      <b className="mdq-lb">Ferragens deste ambiente</b>
      <p className="muted small">Escolha a marca/modelo de cada ferragem. Sem escolher, vale a padrão de “Preços e fator”. Preço e margem de cada produto ficam em Estoque › Preços para orçamento.</p>
      <table className="calc-t calc-ferr-t">
        <tbody>
          {FERR_KEYS.map((k) => {
            const cur = a.ferr?.[k] ? prods.find((p) => p.id === a.ferr![k]) : undefined;
            const pad = cfg.precos[k]?.prod ? prods.find((p) => p.id === cfg.precos[k].prod) : undefined;
            return (
              <tr key={k}>
                <td>{PRECO_LABEL[k][0]}<small>{cur ? `${R(cur.cost)}/${cur.unit}${venda(cur)}` : pad ? `padrão: ${pad.name}` : `padrão: ${R(cfg.precos[k]?.v ?? 0)} ${PRECO_LABEL[k][1]}`}</small></td>
                <td><ProdPick prods={estoque.length ? estoque : prods} cur={cur} onPick={(id) => setF(k, id)} label="Escolher" /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <b className="mdq-lb" style={{ marginTop: 10 }}>Acessórios (lixeira, cesto, LED, cabideiro…)</b>
      {acess.map((x, i) => {
        const p = prods.find((y) => y.id === x.prod);
        return (
          <div className="mdq-nw" key={i}>
            <span className="calc-prod" style={{ flex: 1 }}>{p ? `${p.name} · ${R(p.cost)}/${p.unit}${venda(p)}` : 'Produto não encontrado'}</span>
            <input className="calc-num" inputMode="decimal" value={x.q ? String(x.q).replace('.', ',') : ''} placeholder="Qtd." onChange={(e) => setAc(acess.map((y, k) => (k === i ? { ...y, q: n0(e.target.value) } : y)))} />
            <button aria-label="Remover" onClick={() => setAc(acess.filter((_, k) => k !== i))}>×</button>
          </div>
        );
      })}
      <ProdPick prods={estoque.length ? estoque : prods} onPick={(id) => id && setAc([...acess, { prod: id, q: 1 }])} label="+ Acessório do estoque" />
    </div>
  );
}

function ProdPick({ prods, cur, onPick, label }: { prods: ProdPrice[]; cur?: ProdPrice; onPick: (id: string | undefined) => void; label?: string }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const words = norm(q.trim()).split(/\s+/).filter(Boolean);
  const hits = q.trim().length < 2 ? [] : prods.filter((p) => { const t = norm(`${p.code} ${p.name} ${p.category ?? ''}`); return words.every((w) => t.includes(w)); }).slice(0, 10);
  if (cur) return <span className="calc-prod">{cur.id.startsWith('dbx') ? 'Dinabox · ' : ''}{cur.code} · {cur.name} <small>({R(cur.cost)}/{cur.unit})</small> <button className="mini" onClick={() => onPick(undefined)}>trocar</button></span>;
  if (!open) return <button className="mini" onClick={() => setOpen(true)} disabled={!prods.length} title={prods.length ? '' : 'Nenhum produto com custo no Estoque nem no Dinabox'}>{label ?? 'Ligar a um produto'}</button>;
  return (
    <div className="calc-pp">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar no Estoque ou Dinabox (código ou nome)" />
      {hits.map((p) => <button key={p.id} className="mini" onClick={() => { onPick(p.id); setOpen(false); setQ(''); }}>{p.id.startsWith('dbx') ? 'Dinabox' : 'Estoque'} · {p.code} · {p.name} ({R(p.cost)}/{p.unit})</button>)}
      <button className="mini" onClick={() => setOpen(false)}>cancelar</button>
    </div>
  );
}
