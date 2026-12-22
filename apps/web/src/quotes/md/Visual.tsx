import { useMemo, useState } from 'react';
import { ErrorBox, Modal } from '../../ui';
import { FONTS, FontKey, Look, lookOf, LOOKS } from './look';
import type { Model } from './modelFile';
import { Doc, nDoc, nIt, Options, Versao, withDefaults } from './model';
import { Head, Proposal } from './Proposal';

const COLORS: ['bar' | 'sec' | 'tot' | 'date' | 'hdr' | 'line', string][] = [['bar', 'Títulos das tabelas'], ['sec', 'Faixas e total geral'], ['tot', 'Valor total'], ['date', 'Quadro da data'], ['hdr', 'Fundo do cabeçalho'], ['line', 'Linhas']];
const ORDER: FontKey[] = ['inter', 'montserrat', 'raleway', 'serif', 'marcellus'];

export async function readImage(f: File) {
  if (f.size > 1_000_000) throw new Error('Imagem grande demais (até 1 MB).');
  return await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('Não consegui ler a imagem.')); r.readAsDataURL(f); });
}

/** Orçamento inventado, só para mostrar como o visual fica. */
function example(o: Options): { d: Doc; v: Versao; cliente: string } {
  const base = withDefaults(null);
  const d = nDoc(base, 'Nome do vendedor', '(00) 9 0000-0000');
  d.contato = '(00) 9 0000-0000';
  const it = (amb: string, valor: string, ext2: string) => ({ ...nIt(base), amb, valor, ext2, ext: 'Cinza Real', int: 'Branco TX' });
  d.vers[0].items = [it('Cozinha', '12500', 'Balcões, aéreos e torre quente'), it('Quarto do casal', '8900', 'Guarda-roupa e painel'), it('Lavanderia', '3200', 'Armário aéreo')];
  d.vers[0].pags = (o.pay.length ? o.pay : base.pay).slice(0, 2);
  return { d, v: d.vers[0], cliente: 'Cliente de exemplo' };
}

/**
 * Visual da empresa: copia cabeçalho, rodapé, cores e letra de um PDF ou foto que a empresa já usa,
 * ou parte de um modelo pronto. Só vale depois de "Salvar".
 */
export function Visual({ o, head, sample, onSave, onClose }: { o: Options; head: Head; sample?: { d: Doc; v: Versao; cliente: string }; onSave: (o: Options) => void | Promise<void>; onClose: () => void }) {
  const [l, setL] = useState<Look>(() => lookOf(o, head.name));
  const [logos, setLogos] = useState({ logo: o.logo, logoLight: o.logoLight });
  const [m, setM] = useState<Model | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const s = useMemo(() => sample ?? example(o), [sample, o]);
  const draft: Options = { ...o, ...logos, look: l };
  const up = (p: Partial<Look>) => setL((x) => ({ ...x, ...p }));

  async function open(f?: File) {
    if (!f) return;
    setErr(null);
    setBusy(true);
    try { setM(await (await import('./modelFile')).readModel(f)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  async function image(f: File | undefined, put: (src: string) => void) {
    if (!f) return;
    setErr(null);
    try { put(await readImage(f)); } catch (e) { setErr((e as Error).message); }
  }
  async function save() {
    setErr(null);
    setBusy(true);
    try { await onSave(draft); } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  if (m) return <Cutter m={m} keepColors={m.guess && l.id !== 'areia'} onClose={() => setM(null)} onUse={(p) => { up({ ...p, id: 'arquivo' }); setM(null); }} />;

  const file = (label: string, put: (src: string) => void) => <label className="btn small">{label}<input type="file" accept="image/png,image/jpeg" hidden onChange={(e) => { void image(e.target.files?.[0], put); e.target.value = ''; }} /></label>;
  return (
    <Modal title={`Visual da empresa · ${head.name}`} wide onClose={onClose} actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={busy} onClick={save}>💾 Salvar visual</button></>}>
      <ErrorBox error={err} />
      <div className="vis">
        <div className="vis-side">
          <section className="vis-box hi">
            <h3>Copiar de um modelo</h3>
            <p className="small">Envie um orçamento ou contrato que a empresa já usa. O sistema copia o cabeçalho, o rodapé, as cores e a letra.</p>
            <label className={`btn primary${busy ? ' disabled' : ''}`}>{busy ? 'Lendo o arquivo…' : '📄 Escolher PDF ou foto'}<input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" hidden disabled={busy} onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ''; }} /></label>
            <p className="muted small" style={{ margin: '8px 0 0' }}>Word ou Excel: abra o arquivo e use “Salvar como PDF”.</p>
          </section>
          <section className="vis-box">
            <h3>Ou comece por um modelo pronto</h3>
            <div className="mdq-chips">
              {LOOKS.map(([n, x]) => <button key={x.id} className={`mdq-chip${l.id === x.id ? ' on' : ''}`} onClick={() => setL({ ...x, banner: l.banner, footer: l.footer })}><i style={{ background: x.bar }} /><i style={{ background: x.tot }} />{n}</button>)}
            </div>
          </section>
          <section className="vis-box">
            <h3>Cabeçalho e rodapé</h3>
            {l.banner
              ? <><div className="vis-img"><img src={l.banner} alt="Cabeçalho" /></div><div className="mdq-bt">{file('Trocar cabeçalho', (banner) => up({ banner }))}<button className="small" onClick={() => up({ banner: undefined })}>Usar logo e endereço</button></div></>
              : <>
                <p className="small">Hoje sai a logo com os dados da empresa.</p>
                <div className="mdq-g2">
                  <div className="mdq-logo"><b className="mdq-lb">Logo</b><div className="mdq-logo-box" style={{ background: '#fff' }}>{logos.logo ? <img src={logos.logo} alt="" /> : <span className="small" style={{ color: '#666' }}>sem logo enviada</span>}</div>{file('Enviar', (logo) => setLogos((x) => ({ ...x, logo })))}{logos.logo && <button className="link small" onClick={() => setLogos((x) => ({ ...x, logo: undefined }))}>tirar</button>}</div>
                  <div className="mdq-logo"><b className="mdq-lb">Logo branca (fundo escuro)</b><div className="mdq-logo-box" style={{ background: '#374c5b' }}>{logos.logoLight ? <img src={logos.logoLight} alt="" /> : <span className="small" style={{ color: '#fff' }}>opcional</span>}</div>{file('Enviar', (logoLight) => setLogos((x) => ({ ...x, logoLight })))}{logos.logoLight && <button className="link small" onClick={() => setLogos((x) => ({ ...x, logoLight: undefined }))}>tirar</button>}</div>
                </div>
              </>}
            <div style={{ marginTop: 12 }}>
              {l.footer && <div className="vis-img"><img src={l.footer} alt="Rodapé" /></div>}
              <div className="mdq-bt">{file(l.footer ? 'Trocar rodapé' : 'Enviar rodapé (opcional)', (footer) => up({ footer }))}{l.footer && <button className="small" onClick={() => up({ footer: undefined })}>Tirar rodapé</button>}</div>
            </div>
          </section>
          <section className="vis-box">
            <h3>Cores</h3>
            <div className="vis-colors">{COLORS.map(([k, t]) => <label key={k}><input type="color" value={l[k]} onChange={(e) => up({ [k]: e.target.value })} />{t}</label>)}</div>
          </section>
          <section className="vis-box">
            <h3>Letras</h3>
            <div className="mdq-g2">
              <label className="mdq-l">Textos<select value={l.font} onChange={(e) => up({ font: e.target.value as FontKey })}>{ORDER.map((k) => <option key={k} value={k}>{FONTS[k][0]}</option>)}</select></label>
              <label className="mdq-l">Títulos<select value={l.title} onChange={(e) => up({ title: e.target.value as FontKey })}>{ORDER.map((k) => <option key={k} value={k}>{FONTS[k][0]}</option>)}</select></label>
            </div>
            <label className="mdq-ck"><input type="checkbox" checked={l.caps} onChange={(e) => up({ caps: e.target.checked })} />Descrição em MAIÚSCULAS</label>
            <label className="mdq-ck"><input type="checkbox" checked={l.center} onChange={(e) => up({ center: e.target.checked })} />Descrição no centro</label>
          </section>
        </div>
        <div className="vis-prev">
          <Proposal d={s.d} v={s.v} pags={s.v.pags} cliente={s.cliente} o={draft} head={head} look={l} />
          {l.footer && <img src={l.footer} alt="" style={{ display: 'block', width: '100%', maxWidth: 820, margin: '10px auto 0' }} />}
        </div>
      </div>
    </Modal>
  );
}

/** Conferir o que foi achado no arquivo: onde acaba o cabeçalho, onde começa o rodapé e as cores. */
function Cutter({ m, keepColors, onUse, onClose }: { m: Model; keepColors: boolean; onUse: (p: Partial<Look>) => void; onClose: () => void }) {
  const [cut, setCut] = useState(m.cut);
  const [err, setErr] = useState<string | null>(null);
  const src = useMemo(() => m.page.toDataURL('image/jpeg', 0.85), [m]);
  const pc = (n: number) => `${(n * 100).toFixed(2)}%`;
  const slider = (label: string, val: number, min: number, max: number, set: (n: number) => void) => (
    <label className="mdq-l">{label}<input type="range" min={min} max={max} step={0.001} value={val} onChange={(e) => set(Number(e.target.value))} /></label>
  );
  async function use() {
    const { crop } = await import('./modelFile');
    const banner = crop(m.page, cut.top, cut.head), footer = crop(m.page, cut.foot, cut.bottom);
    if (!banner) { setErr('A parte azul de cima está vazia. Arraste “Fim do cabeçalho” até passar da logo.'); return; }
    onUse({ banner, footer, ...(keepColors ? {} : m.colors), ...(m.font ? { font: m.font, title: m.font } : {}) });
  }
  const names: [keyof Model['colors'], string][] = [['bar', 'Títulos'], ['tot', 'Valor total'], ['date', 'Data'], ['hdr', 'Cabeçalho']];
  return (
    <Modal title="Confira o que vai ser copiado" wide onClose={onClose} actions={<><button onClick={onClose}>← Voltar</button><button className="primary" onClick={use}>✓ Usar este visual</button></>}>
      <ErrorBox error={err} />
      <div className="vis">
        <div className="vis-side">
          <section className="vis-box hi">
            <h3>A parte azul é o que será copiado</h3>
            <p className="small">Ela deve pegar só a logo e os dados da empresa, <b>sem nome nem dados de cliente</b>. Se precisar, arraste.</p>
            {slider('Começo do cabeçalho', cut.top, 0, 0.3, (top) => setCut({ ...cut, top: Math.min(top, cut.head) }))}
            {slider('Fim do cabeçalho', cut.head, 0, 0.45, (h) => setCut({ ...cut, head: Math.max(h, cut.top) }))}
            {slider('Começo do rodapé (todo para a direita = sem rodapé)', cut.foot, 0.6, 1, (foot) => setCut({ ...cut, foot, bottom: Math.max(foot, cut.bottom) }))}
          </section>
          <section className="vis-box">
            <h3>Cores encontradas</h3>
            {keepColors ? <p className="small">Este arquivo não tem tabela de orçamento colorida. As cores atuais da empresa continuam.</p> : <div className="mdq-chips">{names.filter(([k]) => m.colors[k]).map(([k, t]) => <span key={k} className="mdq-chip"><i style={{ background: m.colors[k] }} />{t}</span>)}</div>}
            <p className="muted small" style={{ margin: '8px 0 0' }}>Dá para mudar cada cor e a letra na próxima tela.</p>
          </section>
        </div>
        <div className="vis-prev">
          <div className="vis-page">
            <img src={src} alt="Primeira folha do modelo" />
            <div className="vis-cut h" style={{ top: pc(cut.top), height: pc(cut.head - cut.top) }}><span>cabeçalho</span></div>
            {cut.bottom - cut.foot > 0.005 && <div className="vis-cut f" style={{ bottom: pc(1 - cut.bottom), height: pc(cut.bottom - cut.foot) }}><span>rodapé</span></div>}
          </div>
        </div>
      </div>
    </Modal>
  );
}
