import { useMemo, useState } from 'react';
import { api } from '../../api';
import { useLoad } from '../../hooks';
import { ErrorBox, Loading, Modal } from '../../ui';
import { ImagesTab, QImg } from './Images';
import { Room3D } from './Room3D';
import { PuxSel } from './PuxSel';
import { FerrSel, FundoSel, RodapeSel } from './ModOpts';
import { PuxModels } from './PuxModels';
import { ModEditor } from './ModEditor';
import { novoVao } from './estr';
import { fromModelo, fromPronto, ModModelo, PRONTOS, prontoKey, toModelo } from './library';
import { useAuth } from '../../auth';
import {
  tampBaixoOk, FERR_KEYS, opcoesFerr, ferrDe,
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
  const { can } = useAuth();
  const [imgs, setImgs] = useState<QImg[]>(startImgs ?? []);
  const pr = useLoad<Precos>(() => api.get('/orcamentos/precos'), []);
  const [nome, setNome] = useState(amb);
  const [a0, setA] = useState<CalcAmb>(() => start ?? { mods: [], matInt: '', matExt: '', extras: [] });
  // Material vazio usa o que está marcado em "Preços e padrões" como padrão.
  const a: CalcAmb = { ...a0, matInt: a0.matInt || cfg.matInt || '', matExt: a0.matExt || cfg.matExt || '' };
  const [tab, setTab] = useState<'mods' | 'precos' | 'pecas' | 'img' | '3d' | 'bib'>('mods');
  const res = useMemo(() => (pr.data ? calcular(a, cfg, pr.data) : null), [a, cfg, pr.data]);

  const setMod = (id: string, p: Partial<Mod>) => setA({ ...a, mods: a.mods.map((m) => (m.id === id ? { ...m, ...p } : m)) });
  const mats = pr.data?.materials ?? [];
  const matName = (id: string) => mats.find((m) => m.id === id)?.name ?? '';
  const matCaixa = mats.find((m) => m.id === (a.matInt || cfg.matInt));
  const fitaAuto = matCaixa ? fitaPara(matCaixa.thicknessMm) : 0;
  const podeBib = can('board.setup');
  /** Editor peça por peça aberto: o módulo e o que fazer ao salvar. */
  const [edit, setEdit] = useState<{ m: Mod; titulo: string; salvar: string; onSave: (m: Mod) => void } | null>(null);
  const editMod = (m: Mod) => setEdit({ m, titulo: 'Montar módulo peça por peça', salvar: 'Usar no orçamento', onSave: (n) => { setMod(m.id, n); setEdit(null); } });
  /** Guarda o módulo na biblioteca da empresa (nome repetido ganha número). */
  const saveModelo = (m: Mod) => {
    const L = cfg.modelos ?? [];
    let nome = m.nome || TIPOS[m.tipo].nome, i = 2;
    while (L.some((x) => x.m.nome === nome)) nome = `${m.nome} (${i++})`;
    onCfg({ ...cfg, modelos: [...L, toModelo({ ...m, nome }, 'Meus módulos')] });
    window.alert(`"${nome}" foi salvo na biblioteca (grupo Meus módulos). Edite na aba Biblioteca.`);
  };

  return (
    <Modal title="Calcular por módulos" onClose={onClose} wide actions={<>
      <button onClick={onClose}>✕ Cancelar</button>
      {!readOnly && <button className="primary" disabled={!res || !a.mods.length || !res.venda || !a.matInt}
        onClick={() => res && onApply({ amb: nome, calc: a, venda: res.venda, custo: res.custo, resumo: resumo(a), matExt: matName(a.matExt) || matName(a.matInt), matInt: matName(a.matInt), imgs })}>
        Usar {res ? R(res.venda) : ''} no orçamento
      </button>}
    </>}>
      <ErrorBox error={pr.error} />
      <Loading show={pr.loading} />
      {pr.data && res && (
        <div className="calc">
          {edit && <ModEditor mod={edit.m} a={a} cfg={cfg} precos={pr.data} titulo={edit.titulo} salvar={edit.salvar} onSave={edit.onSave} onClose={() => setEdit(null)} />}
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
            <button className={tab === 'bib' ? 'on' : ''} onClick={() => setTab('bib')}>Biblioteca{cfg.modelos?.length ? ` (${cfg.modelos.length})` : ''}</button>
            <button className={tab === 'precos' ? 'on' : ''} onClick={() => setTab('precos')}>Padrões</button>
          </div>

          {tab === '3d' && <Room3D a={a} setA={setA} mats={mats} res={res} cfg={cfg} prods={pr.data.products} onSaveModelo={podeBib && !readOnly ? saveModelo : undefined} onEdit={readOnly ? undefined : editMod} />}
          <div className="calc-body" hidden={tab === '3d'}>
            <div className="calc-left">
              {tab === 'mods' && <>
                {a.mods.map((m) => <ModRow key={m.id} m={m} a={a} cfg={cfg} prods={pr.data?.products ?? []} set={(p) => setMod(m.id, p)} saveBib={podeBib && !readOnly ? () => saveModelo(m) : undefined} onEdit={readOnly ? undefined : () => editMod(m)}
                  dup={() => { const i = a.mods.findIndex((x) => x.id === m.id); const L = [...a.mods]; L.splice(i + 1, 0, { ...m, id: uid() }); setA({ ...a, mods: L }); }}
                  del={() => setA({ ...a, mods: a.mods.filter((x) => x.id !== m.id) })} />)}
                {!a.mods.length && <p className="muted">Clique nos módulos abaixo para montar o ambiente. Medidas em milímetros (largura × altura × profundidade).</p>}
                <div className="calc-add">
                  <b className="mdq-lb">Adicionar módulo</b>
                  {(Object.keys(TIPOS) as ModTipo[]).map((t) => <button key={t} onClick={() => setA({ ...a, mods: [...a.mods, nMod(t)] })}>+ {TIPOS[t].nome}</button>)}
                </div>
                {!!cfg.modelos?.length && <div className="calc-add">
                  <b className="mdq-lb">Meus módulos (biblioteca)</b>
                  {cfg.modelos.map((x) => <button key={x.id} onClick={() => setA({ ...a, mods: [...a.mods, fromModelo(x)] })}>+ {x.m.nome}</button>)}
                </div>}
                <AcessBox a={a} setA={setA} prods={pr.data.products} />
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
              {tab === 'bib' && <BibliotecaTab cfg={cfg} set={onCfg} a={a} prods={pr.data.products} can={podeBib} onEdit={(m, onSave) => setEdit({ m, titulo: 'Módulo da biblioteca, peça por peça', salvar: 'Salvar na biblioteca', onSave: (n) => { onSave(n); setEdit(null); } })} />}
              {tab === 'img' && <ImagesTab quoteId={quoteId} a={a} mats={mats} imgs={imgs} setImgs={setImgs} readOnly={readOnly} cfg={cfg} prods={pr.data.products}
                matNames={[matName(a.matInt) && `caixa ${matName(a.matInt)}`, matName(a.matExt) && matName(a.matExt) !== matName(a.matInt) && `frentes ${matName(a.matExt)}`].filter(Boolean).join(', ')} />}
              {tab === 'precos' && <>
                <PrecosTab cfg={cfg} set={onCfg} prods={pr.data.products} mats={mats} can={can('board.setup')} />
                <PuxModels prods={pr.data.products} can={can('stock.manage')} onSaved={() => void pr.reload()} />
              </>}
            </div>

            <div className="calc-right">
              <h3>Resultado</h3>
              {res.avisos.map((x) => <div key={x} className="calc-warn">{x}</div>)}
              <table className="calc-t calc-res">
                <thead><tr><th>Item</th><th>Custo</th><th>Venda</th></tr></thead>
                <tbody>
                  {res.linhas.map((x, i) => (
                    <tr key={i} className={x.falta ? 'falta' : ''}>
                      <td>{x.nome}<small>{x.q.toLocaleString('pt-BR')} {x.un} × {R(x.unit)} · {x.mx && x.mx !== 1 ? `margem ${String(r2((x.mx - 1) * 100)).replace('.', ',')}%` : 'sem margem (pelo custo)'}</small></td>
                      <td>{R(x.total)}</td>
                      <td><b>{R(x.venda ?? x.total)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="calc-sum">
                <div><span>Custo</span><b>{R(res.custo)}</b></div>
                <small className="muted">Cada item vende com a margem do próprio cadastro (Estoque › Materiais e Preços para orçamento). Sem margem, sai pelo valor cadastrado.</small>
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

function ModRow({ m, set, dup, del, a, cfg, prods, saveBib, onEdit }: { m: Mod; set: (p: Partial<Mod>) => void; dup: () => void; del: () => void; a: CalcAmb; cfg: CalcCfg; prods: ProdPrice[]; saveBib?: () => void; onEdit?: () => void }) {
  const caixa = CAIXA.includes(m.tipo);
  const fina = m.tipo === 'prateleira' || m.tipo === 'tampo';
  return (
    <div className="calc-mod">
      <div className="calc-mod-h">
        <input className="calc-nome" value={m.nome} onChange={(e) => set({ nome: e.target.value })} aria-label="Nome do módulo" />
        <span className="muted small">{TIPOS[m.tipo].nome}</span>
        <span className="mdq-sp" />
        {caixa && onEdit && <button className="mini" onClick={onEdit} title="Abre o editor: dividir vãos, prateleiras, divisórias, gavetas e portas">✏️ Montar peça por peça</button>}
        {saveBib && <button className="mini" onClick={saveBib} title="Guarda este módulo, com as medidas e escolhas, na biblioteca">★ Salvar na biblioteca</button>}
        <button className="mini" onClick={dup}>📄 Duplicar</button>
        <button className="mini" onClick={del} aria-label="Remover módulo">×</button>
      </div>
      <div className="calc-fs">
        <Num label="Qtd" v={m.qtd} set={(qtd) => set({ qtd })} w={56} />
        <Num label="Largura" v={m.l} set={(l) => set({ l })} />
        {!fina && <Num label="Altura" v={m.a} set={(a) => set({ a })} />}
        {m.tipo !== 'painel' && <Num label="Profund." v={m.p} set={(p) => set({ p })} />}
        {caixa && m.estr && <span className="calc-f calc-estr">Montado peça por peça
          <span><button className="mini" onClick={onEdit} disabled={!onEdit}>✏️ Editar</button> <button className="mini" onClick={() => set({ estr: undefined })} title="Volta a usar portas, gavetas e prateleiras pelos números">Voltar ao automático</button></span>
        </span>}
        {caixa && !m.estr && <>
          <label className="calc-f">Portas
            <select value={m.porta} onChange={(e) => { const porta = e.target.value as PortaTipo; set({ porta, portas: porta === 'nenhuma' ? 0 : m.portas || (porta === 'basculante' ? 1 : 2) }); }}>
              {PORTAS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            </select>
          </label>
          {m.porta !== 'nenhuma' && <Num label="Nº portas" v={m.portas} set={(portas) => set({ portas })} w={70} />}
          <Num label="Gavetas" v={m.gavetas} set={(gavetas) => set({ gavetas })} w={70} />
          <Num label="Prateleiras" v={m.prateleiras} set={(prateleiras) => set({ prateleiras })} w={80} />
          <Num label="Divisões" v={m.divisoes} set={(divisoes) => set({ divisoes })} w={70} />
        </>}
        {caixa && <>
          <FundoSel m={m} set={set} />
          <RodapeSel m={m} set={set} />
          <FerrSel m={m} set={set} a={a} cfg={cfg} prods={prods} />
          {(m.estr || m.portas > 0 && m.porta !== 'nenhuma' || m.gavetas > 0) && <PuxSel m={m} set={set} />}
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
          {res.pecas.map((p, i) => <tr key={i}><td>{byMod(p.mod)}</td><td>{p.nome}</td><td>{p.mat === 'int' ? 'Caixa' : p.mat === 'fundo' ? `Fundo ${p.esp ?? 6} mm` : 'Frente'}</td><td>{p.c} × {p.l}</td><td>{p.q}</td><td>{r2(p.fita * p.q).toLocaleString('pt-BR')}</td></tr>)}
        </tbody>
      </table>
    </>
  );
}

function PrecosTab({ cfg, set, prods, mats, can }: { cfg: CalcCfg; set: (c: CalcCfg) => void; prods: ProdPrice[]; mats: MatPrice[]; can: boolean }) {
  const setPad = (k: PrecoKey, id: string) => { const p = { ...(cfg.padrao ?? {}) }; if (id) p[k] = id; else delete p[k]; set({ ...cfg, padrao: p }); };
  const fundos = mats.filter((m) => m.thicknessMm <= 9);
  return (
    <fieldset disabled={!can} className="calc-cfg-fs">
      <p className="muted small">Valem para todos os orçamentos desta empresa{can ? '' : ' (só o administrador muda)'}. O preço de cada chapa e fita vem de Estoque › Materiais, e o de cada ferragem e acessório vem de Estoque › Preços para orçamento. No orçamento ninguém digita valor.</p>
      <div className="calc-cfg">
        <label className="calc-f">Perda das chapas (%)<input inputMode="decimal" value={String(cfg.perda).replace('.', ',')} onChange={(e) => set({ ...cfg, perda: n0(e.target.value) })} /></label>
        <label className="calc-f">Sobra da fita (%)<input inputMode="decimal" value={String(cfg.perdaFita).replace('.', ',')} onChange={(e) => set({ ...cfg, perdaFita: n0(e.target.value) })} /></label>
        <label className="calc-f">Arredondar venda para (R$)<input inputMode="decimal" value={String(cfg.arred).replace('.', ',')} onChange={(e) => set({ ...cfg, arred: n0(e.target.value) })} /></label>
      </div>
      <p className="muted small">Cada material, fita, ferragem e acessório vende com a margem do próprio cadastro; sem margem, sai pelo valor cadastrado. A perda do material (em Materiais) vale antes da perda daqui. Para cobrar só a área das peças, como o Dinabox, deixe a perda em 0.</p>
      <div className="calc-cfg">
        <MatSel label="Material da caixa que já vem escolhido" mats={mats} value={cfg.matInt ?? ''} onChange={(v) => set({ ...cfg, matInt: v || undefined })} />
        <MatSel label="Material das frentes que já vem escolhido" mats={mats} value={cfg.matExt ?? ''} onChange={(v) => set({ ...cfg, matExt: v || undefined })} empty="Igual à caixa" />
        <MatSel label="Material do fundo (chapa fina)" mats={fundos} value={cfg.matFundo ?? ''} onChange={(v) => set({ ...cfg, matFundo: v || undefined })} empty="Automático (primeiro de 6 mm)" />
      </div>
      <h3 className="mdq-h">Ferragem padrão de cada tipo</h3>
      <p className="muted small">O sistema já sabe o que cada módulo leva (porta de giro = dobradiça, gaveta = corrediça, basculante = pistão). Aqui fica o modelo que vem escolhido; no módulo dá para trocar. A lista vem do Estoque.</p>
      <table className="calc-t calc-precos">
        <tbody>
          {FERR_KEYS.map((k) => {
            const ops = opcoesFerr(k, prods);
            const cur = ferrDe(k, null, { mods: [], matInt: '', matExt: '', extras: [] }, cfg, prods);
            return (
              <tr key={k} className={cur ? '' : 'falta'}>
                <td>{PRECO_LABEL[k][0]}<small>{cur ? `${R(cur.cost)}/${cur.unit}${cur.margem != null ? ` · margem ${String(cur.margem).replace('.', ',')}%` : ' · sem margem'}` : 'nenhum produto desse tipo no Estoque'}</small></td>
                <td>
                  <select value={cfg.padrao?.[k] ?? ''} onChange={(e) => setPad(k, e.target.value)}>
                    <option value="">{cur ? `Automático (${cur.name})` : 'Cadastre no Estoque'}</option>
                    {ops.map((p) => <option key={p.id} value={p.id}>{p.name} · {R(p.cost)}/{p.unit}</option>)}
                  </select>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </fieldset>
  );
}

/** Acessórios do estoque (lixeira, cesto, LED...) com quantidade; o preço e a margem vêm do cadastro. */
function AcessBox({ a, setA, prods }: { a: CalcAmb; setA: (a: CalcAmb) => void; prods: ProdPrice[] }) {
  const estoque = prods.filter((p) => !p.id.startsWith('dbx'));
  const acess = a.acess ?? [];
  const setAc = (L: { prod: string; q: number }[]) => setA({ ...a, acess: L.length ? L : undefined });
  const venda = (p?: ProdPrice) => (p?.margem != null ? ` · margem ${String(p.margem).replace('.', ',')}%` : '');
  return (
    <div className="calc-extras calc-ferr">
      <b className="mdq-lb">Acessórios (lixeira, cesto, LED, cabideiro…)</b>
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

/**
 * Biblioteca de módulos da empresa: cria e edita os módulos próprios (aparecem no "Montar em 3D" e em "Adicionar módulo")
 * e esconde os prontos do sistema que não usa. Fica em Configurações do orçamento (vale para todos os orçamentos da empresa).
 */
function BibliotecaTab({ cfg, set, a, prods, can, onEdit }: { cfg: CalcCfg; set: (c: CalcCfg) => void; a: CalcAmb; prods: ProdPrice[]; can: boolean; onEdit: (m: Mod, onSave: (m: Mod) => void) => void }) {
  const L = cfg.modelos ?? [];
  const setL = (n: ModModelo[]) => set({ ...cfg, modelos: n });
  const upd = (id: string, p: Partial<ModModelo>) => setL(L.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const add = (x: ModModelo) => setL([...L, x]);
  const ocultos = new Set(cfg.ocultos ?? []);
  const setOculto = (k: string, on: boolean) => { const o = new Set(ocultos); if (on) o.add(k); else o.delete(k); set({ ...cfg, ocultos: [...o] }); };
  const gs = [...new Set(['Meus módulos', ...L.map((x) => x.grupo), ...PRONTOS.map((p) => p.grupo)])];
  return (
    <fieldset disabled={!can} className="calc-cfg-fs">
      <p className="muted small">Os módulos daqui aparecem na biblioteca do "Montar em 3D" e em "Adicionar módulo", para todos os orçamentos da empresa{can ? '' : ' (só o administrador muda)'}.
        Cada um guarda medidas, portas, gavetas, prateleiras, fundo, rodapé, puxador, tamponamento e as ferragens escolhidas. O preço continua saindo do Estoque e dos Materiais.
        Dá também para salvar um módulo do orçamento com o botão "★ Salvar na biblioteca".</p>
      <h3 className="mdq-h">Meus módulos ({L.length})</h3>
      {!L.length && <p className="muted">Nenhum ainda. Crie abaixo a partir de um tipo, ou copie um dos prontos.</p>}
      {L.map((x) => (
        <div key={x.id} className="calc-bib">
          <label className="calc-f calc-bib-g">Grupo na biblioteca<input list="calc-bib-gs" value={x.grupo} onChange={(e) => upd(x.id, { grupo: e.target.value })} /></label>
          <ModRow m={{ ...x.m, id: x.id }} a={a} cfg={cfg} prods={prods}
            onEdit={can ? () => onEdit({ ...x.m, id: x.id }, (n) => { const { id: _i, pos: _p, ...rest } = n; void _i; void _p; set({ ...cfg, modelos: (cfg.modelos ?? []).map((y) => (y.id === x.id ? { ...y, m: rest } : y)) }); }) : undefined}
            set={(p) => { const { id: _i, pos: _p, ...rest } = p; void _i; void _p; upd(x.id, { m: { ...x.m, ...rest } }); }}
            dup={() => { const i = L.findIndex((y) => y.id === x.id); const n = [...L]; n.splice(i + 1, 0, { ...toModelo({ ...x.m, id: '', nome: `${x.m.nome} (cópia)` }, x.grupo) }); setL(n); }}
            del={() => { if (window.confirm(`Apagar "${x.m.nome}" da biblioteca? Os orçamentos que já usam continuam iguais.`)) setL(L.filter((y) => y.id !== x.id)); }} />
        </div>
      ))}
      <datalist id="calc-bib-gs">{gs.map((g) => <option key={g} value={g} />)}</datalist>
      <div className="calc-add">
        <b className="mdq-lb">Montar do zero, peça por peça</b>
        {(['balcao', 'aereo', 'torre', 'roupeiro', 'gaveteiro', 'nicho'] as ModTipo[]).map((t) => (
          <button key={t} onClick={() => {
            const base = { ...nMod(t), nome: `Meu ${TIPOS[t].nome.toLowerCase()}`, estr: { topo: t === 'balcao' || t === 'gaveteiro' ? 'travessas' as const : 'inteiro' as const, base: true, vao: novoVao() } };
            onEdit(base, (n) => set({ ...cfg, modelos: [...(cfg.modelos ?? []), toModelo(n, 'Meus módulos')] }));
          }}>✏️ {TIPOS[t].nome}</button>
        ))}
      </div>
      <div className="calc-add">
        <b className="mdq-lb">Criar módulo novo (pelos números)</b>
        {(Object.keys(TIPOS) as ModTipo[]).map((t) => <button key={t} onClick={() => add(toModelo({ ...nMod(t), nome: `Meu ${TIPOS[t].nome.toLowerCase()}` }, 'Meus módulos'))}>+ {TIPOS[t].nome}</button>)}
      </div>
      <h3 className="mdq-h">Módulos prontos do sistema</h3>
      <p className="muted small">Desmarque os que não quer ver na biblioteca. "Copiar" cria um módulo seu a partir dele, para mudar o que quiser.</p>
      <table className="calc-t">
        <tbody>
          {PRONTOS.map((p) => {
            const k = prontoKey(p);
            return (
              <tr key={k}>
                <td><label className="calc-ck"><input type="checkbox" checked={!ocultos.has(k)} onChange={(e) => setOculto(k, !e.target.checked)} />{p.nome}</label></td>
                <td className="muted small">{p.grupo}</td>
                <td><button className="mini" onClick={() => add(toModelo(fromPronto(p), p.grupo))}>Copiar para meus módulos</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </fieldset>
  );
}
