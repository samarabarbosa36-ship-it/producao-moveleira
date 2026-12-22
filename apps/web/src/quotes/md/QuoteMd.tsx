import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { useLoad } from '../../hooks';
import { ErrorBox, Loading } from '../../ui';
import { fmtMoney } from '../../board/common';
import { useMeta } from '../../crm/common';
import { QUOTE_STATUS, Quote, QuoteConfig } from '../Quotes';
import { Decide, DinaboxPick } from '../QuoteEditor';
import { fileName, makePdf, makeXlsx, printSheets, saveFile } from './files';
import { Doc, fd, fromItems, INT0, Item, nDoc, nIt, nVer, Options, Pag, plain, R, toItems, tot, uid, waLink, withDefaults } from './model';
import { ItemCard, PayEditor } from './Parts';
import { Head, Proposal } from './Proposal';
import { Settings } from './Settings';
import { Visual } from './Visual';
import { lookOf } from './look';
import { Contract, CtPatch } from './Contract';
import { Accessories } from './Accessories';
import { AddDocModal } from '../../board/CardPortal';
import type { Template } from './contratoModel';
import { Calculator } from '../calc/Calculator';
import { withCfg } from '../calc/calcModel';
import { useImgUrls } from '../calc/Images';
import './fonts';

const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o));
const fmtTel = (p: string | null | undefined) => (p ? p.replace(/^55(\d{2})(\d)(\d{4})(\d{4})$/, '($1) $2 $3-$4').replace(/^55(\d{2})(\d{4})(\d{4})$/, '($1) $2-$3') : '');
/** Telefone do cliente para o sistema (WhatsApp): só se der um número válido; senão fica só o texto no orçamento. */
const phoneOk = (s: string) => {
  let d = s.replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return d.length === 12 || d.length === 13 ? d : null;
};

/**
 * Orçamento no jeito do app da MD: à esquerda o editor (cliente, ambientes, pagamento, condições),
 * à direita a proposta como vai sair. Grava sozinho alguns segundos depois de cada mudança.
 */
export default function QuoteMd() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can, me } = useAuth();
  const manage = can('crm.manage');
  const { data: q, error, loading, setData } = useLoad<Quote>(() => api.get(`/orcamentos/${id}`), [id]);
  const cfg = useLoad<QuoteConfig>(() => api.get('/orcamentos/config'), []);
  const meta = useMeta();
  const [d, setD] = useState<Doc | null>(null);
  const [cliente, setCliente] = useState('');
  const [o, setO] = useState<Options | null>(null);
  const [st, setSt] = useState<'ok' | 'dirty' | 'saving' | 'err'>('ok');
  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [view, setView] = useState<'ed' | 'pv'>('ed');
  const [settings, setSettings] = useState(false);
  const [visual, setVisual] = useState(false);
  const [dina, setDina] = useState(false);
  const [decide, setDecide] = useState<boolean | null>(null);
  const [busy, setBusy] = useState('');
  const [armV, setArmV] = useState(false);
  const [ct, setCt] = useState<null | 'q' | 'tpl'>(null);
  const [toPortal, setToPortal] = useState<{ blob: Blob; fileName: string } | null>(null);
  const [acc, setAcc] = useState(false);
  const [calcAt, setCalcAt] = useState<number | 'new' | null>(null);
  const ctTimer = useRef<number | undefined>(undefined);
  const paper = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const optTimer = useRef<number | undefined>(undefined);
  const latest = useRef<{ d: Doc | null; cliente: string }>({ d: null, cliente: '' });

  const say = (m: string) => { setToast(m); window.setTimeout(() => setToast((t) => (t === m ? null : t)), 2200); };

  // Abre: usa o orçamento guardado; orçamento antigo (só itens) vira uma versão com um ambiente por item.
  useEffect(() => {
    if (!q || !cfg.data || d) return;
    const opts = withDefaults(cfg.data.options as Partial<Options> | null);
    setO(opts);
    const vend = q.seller?.name ?? me?.name ?? '';
    const vtel = fmtTel(q.seller?.phone);
    const doc = (q.doc as Doc | null) ?? (q.items.length ? fromItems(q.items, opts, vend, vtel) : nDoc(opts, vend, vtel));
    if (!doc.vers?.length) doc.vers = [nVer(opts)];
    doc.av = Math.min(Math.max(0, doc.av ?? 0), doc.vers.length - 1);
    if (!doc.contato && q.phone) doc.contato = fmtTel(q.phone);
    setD(doc);
    setCliente(q.clientName);
    latest.current = { d: doc, cliente: q.clientName };
  }, [q, cfg.data, d, me]);
  useEffect(() => { setD(null); setSt('ok'); }, [id]);

  const editable = !!q && manage && (q.status === 'RASCUNHO' || q.status === 'ENVIADO');

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const { d: doc, cliente: c } = latest.current;
    if (!doc || !q) return true;
    setSt('saving');
    try {
      const phone = phoneOk(doc.contato);
      const n = await api.patch<Quote>(`/orcamentos/${q.id}`, { clientName: c.trim() || q.clientName, ...(phone ? { phone } : {}), doc, items: toItems(doc) });
      setData({ ...n, doc: undefined } as Quote);
      setSt((s) => (s === 'saving' ? 'ok' : s));
      setErr(null);
      return true;
    } catch (x) {
      setSt('err');
      setErr((x as Error).message);
      return false;
    }
  }, [q, setData]);

  const touch = (doc: Doc, c = cliente) => {
    setD(doc);
    latest.current = { d: doc, cliente: c };
    if (!editable) return;
    setSt('dirty');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 1200);
  };
  /** Contrato: grava só os dados do contrato, em qualquer situação do orçamento (o contrato vem depois da aprovação). */
  const saveCt = (p: CtPatch) => {
    const doc = { ...latest.current.d!, ...p };
    setD(doc);
    latest.current = { ...latest.current, d: doc };
    if (!manage || !q) return;
    setSt('dirty');
    window.clearTimeout(ctTimer.current);
    ctTimer.current = window.setTimeout(async () => {
      const cur = latest.current.d!;
      const keys = ['doc', 'end', 'tend', 'obm', 'ob_rua', 'ob_num', 'ob_cond', 'ob_cid', 'ob_cep', 'rep', 'repdoc', 'ct'] as const;
      const body: Record<string, unknown> = {};
      keys.forEach((k) => { body[k] = cur[k] ?? null; });
      setSt('saving');
      try {
        await api.patch(`/orcamentos/${q.id}/contrato`, { doc: body, init: cur });
        setSt((s) => (s === 'saving' ? 'ok' : s));
        setErr(null);
      } catch (x) { setSt('err'); setErr((x as Error).message); }
    }, 900);
  };
  useEffect(() => () => { window.clearTimeout(timer.current); window.clearTimeout(ctTimer.current); }, []);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (st === 'dirty' || st === 'saving') { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [st]);

  const saveOptions = (n: Options) => {
    setO(n);
    window.clearTimeout(optTimer.current);
    optTimer.current = window.setTimeout(() => {
      api.put('/orcamentos/opcoes', { options: n }).catch((x) => setErr((x as Error).message));
    }, 500);
  };
  const addOption = (k: 'ext' | 'pad' | 'pux' | 'acc' | 'alu' | 'pay' | 'prz', v: unknown) => {
    if (!o) return;
    const L = o[k] as unknown[];
    if (L.some((x) => JSON.stringify(x) === JSON.stringify(v) || (k === 'acc' && (x as { n: string }).n === (v as { n: string }).n))) return;
    saveOptions({ ...o, [k]: [...L, v] });
    say(k === 'pay' ? 'Modelo salvo' : k === 'prz' ? 'Prazo salvo' : k === 'alu' ? 'Combinação salva' : 'Cadastrado');
  };

  const imgIds = d ? (d.vers[d.av]?.items ?? []).flatMap((it) => (it.imgs ?? []).map((x) => x.id)) : [];
  const imgUrls = useImgUrls(imgIds);

  if (!q || !d || !o) return <><ErrorBox error={error ?? cfg.error} /><Loading show={loading || cfg.loading || !d} /></>;

  const v = d.vers[d.av];
  const c = cfg.data!.company;
  const head: Head = { name: c.name, lines: [c.address, c.city, c.phone].filter(Boolean) };
  const look = lookOf(o, c.name);
  const setDoc = (p: Partial<Doc>) => touch({ ...d, ...p });
  const setV = (p: Partial<typeof v>) => touch({ ...d, vers: d.vers.map((x, k) => (k === d.av ? { ...x, ...p } : x)) });
  const setItems = (items: Item[]) => setV({ items });
  const st0 = QUOTE_STATUS[q.status];
  const total = tot(v);

  async function act(fn: () => Promise<Quote>, done: string) {
    setErr(null);
    try {
      if (!(await flush())) return;
      setData(await fn());
      say(done);
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  async function run(what: string, fn: () => Promise<void>) {
    setBusy(what);
    try { await flush(); await fn(); } catch (x) { setErr((x as Error).message || 'Não foi possível gerar o arquivo.'); } finally { setBusy(''); }
  }
  const nm = fileName(cliente, d, v);
  const text = () => plain(d, cliente, head.name);

  return (
    <div className="mdq-page">
      <div className="mdq-top no-print">
        <Link className="btn" to="/orcamentos">← Orçamentos</Link>
        <h1>Orçamento nº {q.number} <span className={`badge ${st0[1]}`}>{st0[0]}</span>{q.expired && <span className="badge warn" style={{ marginLeft: 6 }}>validade vencida</span>}</h1>
        <span className="mdq-st">{st === 'saving' ? 'Salvando…' : st === 'dirty' ? 'Alterado…' : st === 'err' ? 'Não salvou' : editable ? 'Salvo' : ''}</span>
        <span className="mdq-sp" />
        <span className="mdq-seg"><button className={view === 'ed' ? 'on' : ''} onClick={() => setView('ed')}>✏️ Editar</button><button className={view === 'pv' ? 'on' : ''} onClick={() => setView('pv')}>Prévia</button></span>
        {manage && <button onClick={() => setVisual(true)}>🎨 Visual da empresa</button>}
        {manage && <button onClick={() => setSettings(true)}>Configurações</button>}
        {manage && <button onClick={() => setCt('q')}>Contrato</button>}
        <button onClick={() => setAcc(true)}>Lista de acessórios</button>
        <button onClick={async () => { try { await navigator.clipboard.writeText(text()); say('Texto copiado'); } catch { say('Não foi possível copiar'); } }}>Copiar texto</button>
        {waLink(d.contato) && <a className="btn" href={waLink(d.contato, text())} target="_blank" rel="noopener noreferrer">WhatsApp</a>}
        <button disabled={!!busy} onClick={() => run('pr', () => printSheets(paper.current!, nm, look))}>🖨️ Imprimir</button>
        <button disabled={!!busy} onClick={() => run('xl', async () => { if (await saveFile(nm + '.xlsx', await makeXlsx(d, v, cliente, o, head))) say('Excel salvo'); })}>{busy === 'xl' ? 'Gerando…' : 'Baixar Excel'}</button>
        <button className="primary" disabled={!!busy} onClick={() => run('pdf', async () => { if (await saveFile(nm + '.pdf', await makePdf(paper.current!, look))) say('PDF salvo'); })}>{busy === 'pdf' ? 'Gerando…' : 'Baixar PDF'}</button>
      </div>
      <div className="mdq-top2 no-print">
        <span className="muted small">
          {q.client ? <Link to={`/crm/clientes/${q.client.id}`}>cliente no CRM</Link> : 'sem cliente no CRM'}
          {q.card && <> · <Link to={`/quadro?cartao=${q.card.id}`}>projeto #{q.card.number}</Link></>}
          {' · '}feito por {q.createdBy} em {new Date(q.createdAt).toLocaleDateString('pt-BR')}{q.decisionNote && <> · {q.decisionNote}</>}
        </span>
        <span className="mdq-sp" />
        {editable && q.status === 'RASCUNHO' && <button onClick={() => act(() => api.post(`/orcamentos/${q.id}/enviar`, {}), 'Marcado como enviado ao cliente.')}>Marcar como enviado</button>}
        {editable && <button className="primary" onClick={() => setDecide(true)}>Cliente aprovou</button>}
        {editable && <button className="danger" onClick={() => setDecide(false)}>Recusou</button>}
        {manage && <button onClick={() => act(async () => { await flush(); const n = await api.post<Quote>(`/orcamentos/${q.id}/copiar`, {}); nav(`/orcamentos/${n.id}`); return n; }, 'Cópia criada.')}>Duplicar orçamento</button>}
      </div>
      <ErrorBox error={err} />

      <div className={`mdq-main${view === 'pv' ? ' showpv' : ''}${editable ? '' : ' ro'}`}>
        {editable && (
          <div className="mdq-ed no-print">
            <div className="mdq-tabs">
              {d.vers.map((x, i) => (
                <button key={x.id} className={`mdq-tab${i === d.av ? ' on' : ''}`} onClick={() => setDoc({ av: i })}>
                  {x.nome || 'Versão ' + (i + 1)}<small>{fd(x.data || d.data)} · {R(tot(x))}</small>
                </button>
              ))}
              <button onClick={() => { const cp = clone(v); cp.id = uid(); cp.nome = (v.nome || 'Versão') + ' (cópia)'; cp.data = new Date().toLocaleDateString('sv-SE'); touch({ ...d, vers: [...d.vers, cp], av: d.vers.length }); }}>Duplicar versão</button>
              {d.vers.length > 1 && <button className={armV ? 'danger' : ''} onClick={() => {
                if (!armV) { setArmV(true); setTimeout(() => setArmV(false), 3000); return; }
                setArmV(false);
                touch({ ...d, vers: d.vers.filter((_, k) => k !== d.av), av: Math.max(0, d.av - 1) });
              }}>{armV ? 'Confirmar exclusão' : 'Excluir versão'}</button>}
            </div>

            <section className="mdq-sec">
              <h2>Cliente e proposta</h2>
              <div className="mdq-g">
                <label className="mdq-l">Cliente<input value={cliente} onChange={(e) => { setCliente(e.target.value); touch(d, e.target.value); }} /></label>
                <label className="mdq-l">Projeto (aparece só na lista, não na proposta)<input value={d.proj} onChange={(e) => setDoc({ proj: e.target.value })} placeholder="Casa de campo, Apto 302…" /></label>
                <div className="mdq-g2">
                  <label className="mdq-l">WhatsApp do cliente (com DDD)<input value={d.contato} onChange={(e) => setDoc({ contato: e.target.value })} /></label>
                  <label className="mdq-l">Data desta versão<input type="date" value={v.data || d.data} onChange={(e) => setV({ data: e.target.value })} /></label>
                </div>
                <div className="mdq-g2">
                  <label className="mdq-l">Vendedor
                    <input value={d.vend} list="mdq-team" onChange={(e) => setDoc({ vend: e.target.value })} />
                    <datalist id="mdq-team">{(meta.data?.team ?? []).map((m) => <option key={m.id} value={m.name} />)}</datalist>
                  </label>
                  <label className="mdq-l">Contato do vendedor<input value={d.vtel} onChange={(e) => setDoc({ vtel: e.target.value })} /></label>
                </div>
                <label className="mdq-l">Nome da versão (ex.: MDF Poente Tear Placas do Brasil)<input value={v.nome} onChange={(e) => setV({ nome: e.target.value })} /></label>
              </div>
            </section>

            {v.items.map((it, i) => (
              <ItemCard key={`${v.id}-${i}`} it={it} i={i} n={v.items.length} o={o} addOption={addOption}
                set={(p) => setItems(v.items.map((x, k) => (k === i ? { ...x, ...p } : x)))}
                move={(dd) => { const L = [...v.items]; const j = i + dd; if (j < 0 || j >= L.length) return; [L[i], L[j]] = [L[j], L[i]]; setItems(L); }}
                dup={() => { const L = [...v.items]; L.splice(i + 1, 0, clone(it)); setItems(L); }}
                del={() => { const L = v.items.filter((_, k) => k !== i); setItems(L.length ? L : [nIt(o)]); }}
                onCalc={() => setCalcAt(i)} />
            ))}
            <div className="mdq-bt" style={{ marginBottom: 12 }}>
              <button className="primary" style={{ flex: 1 }} onClick={() => setItems([...v.items, nIt(o)])}>Adicionar ambiente</button>
              <button onClick={() => setCalcAt('new')}>Calcular por módulos</button>
              <button onClick={() => setDina(true)}>Trazer do Dinabox</button>
            </div>

            <section className="mdq-sec">
              <h2>Formas de pagamento desta versão</h2>
              <PayEditor v={v} o={o} addOption={addOption} set={(pags: Pag[]) => setV({ pags })} />
            </section>

            <section className="mdq-sec">
              <h2>Condições</h2>
              <div className="mdq-g">
                <label className="mdq-l">Prazo de entrega e montagem<textarea value={d.prazo} onChange={(e) => setDoc({ prazo: e.target.value })} /></label>
                <PrazoPick list={o.prz} onUse={(p) => setDoc({ prazo: p })} />
                <button className="mini" onClick={() => { if (d.prazo && !o.prz.includes(d.prazo)) addOption('prz', d.prazo); }}>Salvar o texto acima como novo prazo</button>
                <label className="mdq-l">Validade da proposta (dias)<input value={d.val} inputMode="numeric" onChange={(e) => setDoc({ val: e.target.value })} /></label>
                <label className="mdq-l">Observações (opcional)<textarea value={d.obs} onChange={(e) => setDoc({ obs: e.target.value })} /></label>
              </div>
            </section>
          </div>
        )}
        <div className="mdq-pvw">
          {!editable && d.vers.length > 1 && (
            <div className="mdq-tabs no-print">
              {d.vers.map((x, i) => <button key={x.id} className={`mdq-tab${i === d.av ? ' on' : ''}`} onClick={() => setD({ ...d, av: i })}>{x.nome || 'Versão ' + (i + 1)}<small>{fd(x.data || d.data)} · {R(tot(x))}</small></button>)}
            </div>
          )}
          <Proposal ref={paper} d={d} v={v} pags={v.pags} cliente={cliente} o={o} head={head} imgs={imgUrls} />
        </div>
      </div>

      {settings && <Settings o={o} company={c.name} set={saveOptions} onClose={() => setSettings(false)} onVisual={() => { setSettings(false); setVisual(true); }} onContract={() => { setSettings(false); setCt('tpl'); }} />}
      {visual && <Visual o={o} head={head} sample={tot(v) ? { d, v, cliente } : undefined} onClose={() => setVisual(false)} onSave={async (n) => {
        window.clearTimeout(optTimer.current);
        await api.put('/orcamentos/opcoes', { options: n });
        setO(n);
        setVisual(false);
        say('Visual salvo');
      }} />}
      {acc && <Accessories d={d} cliente={cliente} proj={d.proj} say={say} onClose={() => setAcc(false)} />}
      {ct && <Contract mode={ct} d={d} cliente={cliente} o={o} head={head} say={say} save={saveCt}
        openTpl={ct === 'q' ? () => setCt('tpl') : undefined}
        saveTpl={(t: Template) => saveOptions({ ...o, ct: t })} onClose={() => setCt(null)}
        toPortal={ct === 'q' && q.card ? (blob, fileName) => { setCt(null); setToPortal({ blob, fileName }); } : undefined} />}
      {toPortal && q.card && <AddDocModal cardId={q.card.id} preset={{ title: 'Contrato', kind: 'CONTRATO', quoteId: q.id, ...toPortal }} onClose={() => setToPortal(null)}
        onDone={(a) => { setToPortal(null); say(a.token ? 'Contrato mandado ao portal do cliente. Mande o link pelo cartão do projeto.' : 'Contrato mandado. Crie o link do portal no cartão do projeto para o cliente abrir.'); }} />}
      {calcAt !== null && (() => {
        const cur = calcAt === 'new' ? undefined : v.items[calcAt];
        return <Calculator quoteId={q.id} amb={cur?.amb ?? ''} start={cur?.calc} startImgs={cur?.imgs} readOnly={!editable} cfg={withCfg(o.calc)} onCfg={(c) => saveOptions({ ...o, calc: c })} onClose={() => setCalcAt(null)}
          onApply={(r) => {
            setCalcAt(null);
            const p: Partial<Item> = {
              amb: r.amb.trim() || cur?.amb || '', calc: r.calc, calcCusto: r.custo, imgs: r.imgs, valor: r.venda.toFixed(2).replace('.', ','), ext2: r.resumo,
              // A proposta já escreve "MDF" antes do acabamento: tira do nome do material para não repetir.
              ...(r.matExt ? { ext: r.matExt.replace(/^mdf\s+/i, ''), int: r.matInt && r.matInt !== r.matExt ? r.matInt.replace(/^mdf\s+/i, '') : INT0 } : {}),
            };
            if (cur) setItems(v.items.map((x, k) => (k === calcAt ? { ...x, ...p } : x)));
            else {
              const it: Item = { ...nIt(o), ...p };
              const empty = v.items.length === 1 && !v.items[0].amb && !v.items[0].valor;
              setItems(empty ? [it] : [...v.items, it]);
            }
            say('Valor calculado incluído no orçamento');
          }} />;
      })()}
      {dina && <DinaboxPick codes={q.dinaboxCodes} onClose={() => setDina(false)} onAdd={(r, useRef) => {
        setDina(false);
        const it: Item = { ...nIt(o), amb: r.title, ext2: r.description.replace(/\s*\n\s*/g, ' - '), valor: useRef ? String(r.reference.total).replace('.', ',') : '' };
        const empty = v.items.length === 1 && !v.items[0].amb && !v.items[0].valor;
        setItems(empty ? [it] : [...v.items, it]);
      }} />}
      {decide !== null && <Decide approved={decide} q={q} total={total} onClose={() => setDecide(null)} onSend={(note, setCardValue) => {
        const approved = decide;
        setDecide(null);
        act(() => api.post(`/orcamentos/${q.id}/decidir`, { approved, note, setCardValue }), approved ? `Orçamento aprovado (${fmtMoney(total)}).` : 'Orçamento marcado como recusado.');
      }} />}
      {toast && <div className="mdq-toast">{toast}</div>}
    </div>
  );
}

function PrazoPick({ list, onUse }: { list: string[]; onUse: (p: string) => void }) {
  const [p, setP] = useState(list[0] ?? '');
  if (!list.length) return null;
  return (
    <div className="mdq-nw">
      <select value={p} onChange={(e) => setP(e.target.value)} aria-label="Prazos cadastrados">{list.map((x) => <option key={x}>{x}</option>)}</select>
      <button onClick={() => onUse(p || list[0])}>Usar</button>
    </div>
  );
}
