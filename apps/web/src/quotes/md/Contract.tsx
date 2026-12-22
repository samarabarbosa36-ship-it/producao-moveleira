import { useEffect, useMemo, useRef, useState } from 'react';
import { buildSheets, saveFile, sheetsToPdf } from './files';
import { Doc, fd, Options, R, tdy, tot } from './model';
import { logoFor, lookOf, lookVars } from './look';
import { Head, Proposal } from './Proposal';
import {
  BL, clone, ctBlocks, ctF, ctFileName, ctMsg, ctOf, ctSheets, CtState, ctTot, ctV, CT_DEFAULT, Clausula, fTot, garRows, garSrc, garStr,
  isPJ, OBM, obraStr, TEND, tendOf, Template, tplOf, VARS,
} from './contratoModel';
import { waLink } from './model';

/** Campos do orçamento que o contrato grava. */
export type CtPatch = Partial<Pick<Doc, 'doc' | 'end' | 'tend' | 'obm' | 'ob_rua' | 'ob_num' | 'ob_cond' | 'ob_cid' | 'ob_cep' | 'rep' | 'repdoc' | 'ct'>>;

function Tips() {
  return (
    <div className="mdq-tips">
      Campos automáticos, preenchidos com os dados do orçamento: {VARS.map((v) => <code key={v}>{`{${v}}`}</code>)}. Use <code>**texto**</code> para negrito e espaços no início da linha para recuo.
    </div>
  );
}

function Clauses({ L, set }: { L: Clausula[]; set: (L: Clausula[]) => void }) {
  const [arm, setArm] = useState(-1);
  const mv = (j: number, k: number) => { if (k < 0 || k >= L.length) return; const n = [...L]; [n[j], n[k]] = [n[k], n[j]]; set(n); };
  return (
    <>
      {L.map((c, j) => (
        <div className="mdq-card" key={j}>
          <div className="mdq-ch"><b>{j + 1}.</b><span className="mdq-bt">
            <button onClick={() => mv(j, j - 1)} aria-label="Subir">↑</button><button onClick={() => mv(j, j + 1)} aria-label="Descer">↓</button>
            <button className={arm === j ? 'danger' : ''} onClick={() => { if (arm !== j) { setArm(j); setTimeout(() => setArm(-1), 3000); return; } setArm(-1); set(L.filter((_, k) => k !== j)); }}>{arm === j ? 'Confirmar' : 'Excluir'}</button>
          </span></div>
          <label className="mdq-l">Título<input value={c.t} onChange={(e) => set(L.map((x, k) => (k === j ? { ...x, t: e.target.value } : x)))} /></label>
          <label className="mdq-l">Texto<textarea rows={Math.min(18, Math.max(3, String(c.b).split('\n').length + 1))} value={c.b} onChange={(e) => set(L.map((x, k) => (k === j ? { ...x, b: e.target.value } : x)))} /></label>
        </div>
      ))}
      <button className="mini" onClick={() => set([...L, { t: 'NOVA CLÁUSULA', b: '' }])}>+ Adicionar cláusula</button>
    </>
  );
}

function Garantia({ text, pers, set, reset }: { text: string; pers: boolean; set: (t: string) => void; reset?: () => void }) {
  const rows = garRows(text);
  const [all, setAll] = useState('');
  const put = (r: string[][]) => set(garStr(r));
  return (
    <>
      <p className="mdq-calc">{pers ? 'Tabela personalizada só para este contrato; o contrato padrão não foi alterado.' : 'Edite o prazo item por item. O texto da cláusula de garantia acompanha a tabela.'}</p>
      <div className="mdq-g2" style={{ alignItems: 'end' }}>
        <label className="mdq-l">Prazo (contratual e total) para todos os itens<input value={all} onChange={(e) => setAll(e.target.value)} placeholder="Ex.: 5 anos" /></label>
        <button className="mini" onClick={() => { if (all.trim()) put(rows.map((r) => { const n = [...r]; n[2] = all.trim(); n[3] = all.trim(); return n; })); }}>Aplicar a todos</button>
      </div>
      {rows.map((r, j) => (
        <div className="mdq-card" key={j}>
          <div className="mdq-ch"><b>Item {j + 1}</b><span className="mdq-bt"><button onClick={() => put(rows.filter((_, k) => k !== j))}>🗑️ Excluir</button></span></div>
          {[[0, 'Item'], [1, 'Garantia legal'], [2, 'Garantia contratual'], [3, 'Tempo total'], [4, 'Responsabilidade']].map(([k, l]) => (
            <label key={k} className="mdq-l">{l}<input value={r[k as number]} onChange={(e) => put(rows.map((x, i) => (i === j ? x.map((y, c) => (c === k ? e.target.value : y)) : x)))} /></label>
          ))}
        </div>
      ))}
      <button className="mini" onClick={() => put([...rows, ['Novo item', '90 dias', '5 anos', '5 anos', 'Fábrica']])}>+ Adicionar item</button>
      {pers && reset && <p><button className="mini" onClick={reset}>Voltar à tabela do contrato padrão</button></p>}
    </>
  );
}

/**
 * Contrato do orçamento (mode "q") ou contrato padrão da empresa (mode "tpl"), com a prévia ao lado
 * e o espelho do orçamento como Anexo 1, igual ao app da MD.
 */
export function Contract({ mode, d, cliente, o, head, openTpl, save, saveTpl, onClose, say, toPortal }: {
  mode: 'q' | 'tpl'; d: Doc; cliente: string; o: Options; head: Head; openTpl?: () => void;
  save: (p: CtPatch) => void; saveTpl: (T: Template) => void; onClose: () => void; say: (m: string) => void;
  /** Projeto ligado no quadro: o mesmo PDF vai para o portal do cliente assinar pelo celular. */
  toPortal?: (blob: Blob, fileName: string) => void;
}) {
  const T = useMemo(() => tplOf(o), [o]);
  const look = useMemo(() => lookOf(o, head.name), [o, head.name]);
  const c = useMemo(() => ctOf(d), [d]);
  const v = ctV(d, c), f = ctF(d, c), total = ctTot(d, c);
  const anexo = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [armAll, setArmAll] = useState(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const setC = (p: Partial<CtState>) => save({ ct: { ...c, ...p } as Record<string, unknown> });
  const setT = (p: Partial<Template>) => saveTpl({ ...T, ...p });
  const blocks = ctBlocks(d, c, T, cliente, look.banner ? null : logoFor(o, { ...look, hdr: '#ffffff' }, head.name));
  const msg = ctMsg(d, c, cliente, head.name);
  const changed = c.gen && Math.abs(c.gen.t - total) > 0.009;

  async function pdf(portal = false) {
    setBusy(true);
    say('Gerando contrato…');
    try {
      const blob = await sheetsToPdf(async (host) => [...(await ctSheets(host, blocks, look)), ...(await buildSheets(host, anexo.current!, look))]);
      if (portal && toPortal) { setC({ gen: { d: tdy(), t: total } }); toPortal(blob, ctFileName(cliente, c) + '.pdf'); return; }
      if (await saveFile(ctFileName(cliente, c) + '.pdf', blob)) { setC({ gen: { d: tdy(), t: total } }); say('Contrato salvo'); }
    } catch (x) {
      say('Não foi possível gerar: ' + ((x as Error).message || 'tente de novo'));
    } finally { setBusy(false); }
  }

  const inp = (k: keyof CtPatch, l: string, x?: { num?: boolean }) => (
    <label className="mdq-l">{l}<input value={String(d[k] ?? '')} inputMode={x?.num ? 'numeric' : undefined} onChange={(e) => save({ [k]: e.target.value })} /></label>
  );

  const editor = mode === 'tpl' ? (
    <>
      <div className="mdq-ctbar"><b style={{ flex: 1 }}>Contrato padrão · {head.name}</b><button onClick={onClose}>✕ Fechar</button></div>
      <p className="mdq-calc">Vale para todos os contratos desta empresa que não tiveram cláusulas personalizadas. A prévia ao lado usa o orçamento aberto como exemplo. Estes dados ficam guardados no sistema, não vão para o código.</p>
      <section className="mdq-sec"><h2>Título e abertura</h2><div className="mdq-g">
        <label className="mdq-l">Título do contrato<input value={T.titulo} onChange={(e) => setT({ titulo: e.target.value })} /></label>
        <label className="mdq-l">Frase de abertura<textarea value={T.abertura} onChange={(e) => setT({ abertura: e.target.value })} /></label>
        <label className="mdq-l">Cidade da assinatura e do foro (ex.: Unaí - MG)<input value={T.cidade} onChange={(e) => setT({ cidade: e.target.value })} /></label>
      </div></section>
      <section className="mdq-sec"><h2>Dados da contratada</h2><div className="mdq-g">
        {([['nome', 'Razão social'], ['cnpj', 'CNPJ'], ['end', 'Endereço']] as const).map(([k, l]) => <label key={k} className="mdq-l">{l}<input value={T.emp[k]} onChange={(e) => setT({ emp: { ...T.emp, [k]: e.target.value } })} /></label>)}
        <div className="mdq-g2">
          <label className="mdq-l">Representante<input value={T.emp.rep} onChange={(e) => setT({ emp: { ...T.emp, rep: e.target.value } })} /></label>
          <label className="mdq-l">CPF do representante<input value={T.emp.repdoc} inputMode="numeric" onChange={(e) => setT({ emp: { ...T.emp, repdoc: e.target.value } })} /></label>
        </div>
        <label className="mdq-l">Dados bancários e PIX (entram no lugar de {'{DADOS_BANCARIOS}'}; uma informação por linha)<textarea rows={5} value={T.banco ?? ''} onChange={(e) => setT({ banco: e.target.value })} placeholder={'Titular: …\nBanco: …\nAgência: …  Conta: …\nChave PIX: …'} /></label>
      </div></section>
      <section className="mdq-sec"><h2>Quadro de garantia</h2><Garantia text={T.gar} pers={false} set={(gar) => setT({ gar })} /></section>
      <section className="mdq-sec"><h2>Cláusulas padrão</h2><Tips /><Clauses L={T.cls} set={(cls) => setT({ cls })} />
        <p style={{ marginTop: 10 }}><button className={armAll ? 'danger' : ''} onClick={() => {
          if (!armAll) { setArmAll(true); setTimeout(() => setArmAll(false), 3000); return; }
          setArmAll(false);
          saveTpl({ ...clone(CT_DEFAULT), emp: T.emp, cidade: T.cidade, banco: T.banco });
        }}>{armAll ? 'Confirmar: restaurar as cláusulas' : 'Restaurar as cláusulas originais'}</button></p>
        <p className="mdq-calc">Restaurar mantém os dados da contratada, a cidade e os dados bancários.</p>
      </section>
    </>
  ) : (
    <>
      <div className="mdq-ctbar"><b style={{ flex: 1 }}>Contrato · {cliente || 'sem cliente'}</b>
        {openTpl && <button onClick={openTpl}>Contrato padrão</button>}
        <button className="primary" disabled={busy} onClick={() => pdf()}>{busy ? 'Gerando…' : 'Baixar PDF'}</button>
        {toPortal && <button disabled={busy} onClick={() => pdf(true)} title="O cliente assina pelo celular no portal do cliente">Mandar para assinar no portal</button>}<button onClick={onClose}>✕ Fechar</button></div>
      {changed ? <p className="mdq-warn">O valor mudou desde o último PDF gerado ({fd(c.gen!.d)}: {R(c.gen!.t)}). Confira antes de reenviar.</p> : c.gen ? <p className="mdq-okm">Último PDF gerado em {fd(c.gen.d)}.</p> : null}
      {!T.emp.nome && <p className="mdq-warn">Os dados da empresa (razão social, CNPJ, representante, banco) ainda não foram preenchidos. {openTpl ? 'Abra "Contrato padrão" para preencher.' : 'Peça a quem gerencia o CRM para preencher em Contrato padrão.'}</p>}
      <section className="mdq-sec"><h2>Contratante</h2><div className="mdq-g">
        <p className="mdq-calc">Nome: <b>{cliente || '—'}</b> (o nome é o do orçamento)</p>
        {inp('doc', 'CPF ou CNPJ', { num: true })}
        {inp('end', 'Endereço completo do contratante (rua, nº, bairro, CEP, cidade – UF)')}
        <label className="mdq-l">O endereço acima é<select value={tendOf(d)} onChange={(e) => save({ tend: e.target.value })}>{TEND.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="mdq-l">Endereço da obra (onde os móveis serão instalados)<select value={d.obm || OBM[0]} onChange={(e) => save({ obm: e.target.value })}>{OBM.map((x) => <option key={x}>{x}</option>)}</select></label>
        {d.obm !== OBM[1] && <>
          <div className="mdq-g2">{inp('ob_rua', 'Rua')}{inp('ob_num', 'Número')}</div>
          {inp('ob_cond', 'Condomínio / bairro (opcional)')}
          <div className="mdq-g2">{inp('ob_cid', 'Cidade')}{inp('ob_cep', 'CEP', { num: true })}</div>
        </>}
        {isPJ(d) && <div className="mdq-g2">{inp('rep', 'Representante legal')}{inp('repdoc', 'CPF do representante', { num: true })}</div>}
        {(!d.doc || !d.end) && <p className="mdq-warn">CPF/CNPJ ou endereço em branco: o contrato sai com linha para preencher à mão.</p>}
        {obraStr(d) === BL && <p className="mdq-warn">Endereço da obra em branco: a cláusula 1 sai com linha para preencher à mão.</p>}
        <p className="mdq-calc">Contrato em nome de outra pessoa ou empresa? Use "Duplicar orçamento" e preencha o novo cliente.</p>
      </div></section>
      <section className="mdq-sec"><h2>Orçamento aprovado</h2><div className="mdq-g">
        <label className="mdq-l">Versão<select value={c.vid} onChange={(e) => setC({ vid: e.target.value, pi: 0 })}>{d.vers.map((x, k) => <option key={x.id} value={x.id}>{(x.nome || 'Versão ' + (k + 1)) + ' · ' + fd(x.data || d.data) + ' · ' + R(tot(x))}</option>)}</select></label>
        {v.pags.length
          ? <label className="mdq-l">Forma de pagamento escolhida pelo cliente<select value={c.pi} onChange={(e) => setC({ pi: +e.target.value })}>{v.pags.map((p, k) => <option key={k} value={k}>{`Opção ${k + 1} - ${p.nome} · ${R(fTot(p, tot(v)))}`}</option>)}</select></label>
          : <p className="mdq-warn">Esta versão não tem forma de pagamento cadastrada.</p>}
        <p className="mdq-calc">Valor do contrato: <b>{R(total)}</b></p>
        <div className="mdq-g2"><label className="mdq-l">Data do contrato<input type="date" value={c.data} onChange={(e) => setC({ data: e.target.value })} /></label><span /></div>
        <div className="mdq-g2">
          <label className="mdq-l">Fabricação (dias úteis)<input value={c.fab} inputMode="numeric" onChange={(e) => setC({ fab: e.target.value })} /></label>
          <label className="mdq-l">Montagem (dias úteis por ambiente)<input value={c.mont} inputMode="numeric" onChange={(e) => setC({ mont: e.target.value })} /></label>
        </div>
        <div><b className="mdq-lb">Ambientes listados em materiais e acabamentos (cláusula 2)</b>
          {v.items.map((it, i) => (
            <label key={i} className="mdq-ck"><input type="checkbox" checked={!(c.skip ?? []).includes(i)} onChange={(e) => setC({ skip: e.target.checked ? (c.skip ?? []).filter((x) => x !== i) : [...(c.skip ?? []), i] })} />
              {it.amb || 'Item ' + (i + 1)} <span className="mdq-calc" style={{ margin: 0 }}>· {it.pad}</span></label>
          ))}
        </div>
      </div></section>
      <section className="mdq-sec"><h2>Pré-confirmação com o cliente</h2>
        <p className="mdq-calc">Envie antes de gerar o contrato, para o cliente confirmar valor e forma de pagamento.</p>
        <textarea readOnly rows={10} value={msg} style={{ width: '100%' }} />
        <div className="mdq-bt" style={{ marginTop: 6 }}>
          <button onClick={async () => { try { await navigator.clipboard.writeText(msg); say('Texto copiado'); } catch { say('Não foi possível copiar'); } }}>Copiar texto</button>
          {waLink(d.contato) && <a className="btn" href={waLink(d.contato, msg)} target="_blank" rel="noopener noreferrer">Enviar pelo WhatsApp</a>}
        </div>
        <label className="mdq-ck" style={{ marginTop: 8 }}><input type="checkbox" checked={!!c.ok} onChange={(e) => setC({ ok: e.target.checked ? tdy() : '' })} />Cliente confirmou os termos{c.ok ? ' em ' + fd(c.ok) : ''}</label>
      </section>
      <section className="mdq-sec"><h2>Quadro de garantia deste contrato</h2>
        <Garantia text={garSrc(c, T)} pers={c.gar !== undefined} set={(gar) => setC({ gar })} reset={() => { const n = { ...c }; delete n.gar; save({ ct: n as Record<string, unknown> }); }} />
      </section>
      <section className="mdq-sec"><h2>Testemunhas</h2>
        <label className="mdq-ck"><input type="checkbox" checked={c.witOn !== false} onChange={(e) => setC({ witOn: e.target.checked })} />Incluir campo de duas testemunhas na assinatura</label>
        {c.witOn !== false && [0, 1].map((k) => {
          const w = (c.wit ?? [])[k] ?? {};
          const setW = (p: object) => { const L = [...(c.wit ?? [{}, {}])]; while (L.length < 2) L.push({}); L[k] = { ...L[k], ...p }; setC({ wit: L }); };
          return (
            <div className="mdq-card" key={k}><b>Testemunha {k + 1}</b><div className="mdq-g">
              <label className="mdq-l">Nome completo<input value={w.n ?? ''} onChange={(e) => setW({ n: e.target.value })} /></label>
              <label className="mdq-l">CPF<input value={w.d ?? ''} inputMode="numeric" onChange={(e) => setW({ d: e.target.value })} /></label>
              <label className="mdq-l">Outras informações (RG, telefone, endereço…)<input value={w.x ?? ''} onChange={(e) => setW({ x: e.target.value })} /></label>
            </div></div>
          );
        })}
        <p className="mdq-calc">Em branco, o contrato sai com linhas para preencher à mão.</p>
      </section>
      <section className="mdq-sec"><h2>Cláusulas deste contrato</h2>
        {c.cls
          ? <><p className="mdq-calc">Cláusulas personalizadas só para este contrato. O contrato padrão não foi alterado.</p><button className="mini" onClick={() => { const n = { ...c }; delete n.cls; save({ ct: n as Record<string, unknown> }); }}>Voltar às cláusulas do contrato padrão</button></>
          : <p className="mdq-calc">Usando o contrato padrão. Qualquer alteração aqui vale só para este contrato.</p>}
        <Tips />
        <Clauses L={c.cls ?? T.cls} set={(cls) => setC({ cls })} />
      </section>
    </>
  );

  return (
    <div className="mdq-ctm" role="dialog" aria-label="Contrato">
      <div className="mdq-ctw">
        <div className="mdq-cte">{editor}</div>
        <div className="mdq-ctv">
          <div className="mdq-ctp" style={lookVars(look)}>
            {look.banner && <img className="mdq-ctb" src={look.banner} alt={head.name} />}
            <div className="mdq-ctd" dangerouslySetInnerHTML={{ __html: blocks.map((b) => b.h).join('') }} />
            {look.footer && <img className="mdq-ctb foot" src={look.footer} alt="" />}
          </div>
          <Proposal ref={anexo} d={d} v={v} pags={f ? [f] : []} cliente={cliente} o={o} head={head}
            pre={<div className="mdq-anx">ANEXO 1 – ESPELHO DO ORÇAMENTO APROVADO</div>} />
        </div>
      </div>
    </div>
  );
}
