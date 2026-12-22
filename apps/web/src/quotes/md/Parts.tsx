import { useState } from 'react';
import { Combo } from './Combo';
import {
  Acc, calcF, calcI, COR, DOB, FITA, INT0, Item, LED, MATP, Mom, MT, NEN, nPorta, Options, Pag, Porta, PT, R, tot, Versao,
} from './model';

type ListKey = 'ext' | 'pad' | 'pux' | 'acc' | 'alu' | 'pay' | 'prz';
export type AddOption = (k: ListKey, v: unknown) => void;

const T = ({ label, value, onChange, ...rest }: { label: string; value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>) => (
  <label className="mdq-l">{label}<input type="text" value={value} onChange={(e) => onChange(e.target.value)} {...rest} /></label>
);
const S = ({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) => (
  <label className="mdq-l">{label}<select value={value} onChange={(e) => onChange(e.target.value)}>{(options.includes(value) ? options : [...options, value]).map((x) => <option key={x}>{x}</option>)}</select></label>
);

/** "+ Cadastrar novo": um campo para escrever o nome, Enter ou Salvar grava na lista da empresa. */
function NewName({ placeholder, onSave, onCancel, withValue }: { placeholder: string; onSave: (n: string, v: string) => void; onCancel: () => void; withValue?: boolean }) {
  const [n, setN] = useState('');
  const [v, setV] = useState('');
  const ok = () => { if (n.trim()) onSave(n.trim(), v.trim()); };
  return (
    <div className={withValue ? 'mdq-sub' : 'mdq-nw'}>
      {withValue ? (
        <div className="mdq-g2">
          <label className="mdq-l">Nome do acessório<input autoFocus value={n} onChange={(e) => setN(e.target.value)} placeholder={placeholder} /></label>
          <label className="mdq-l">Valor de venda (R$)<input value={v} onChange={(e) => setV(e.target.value)} inputMode="decimal" onKeyDown={(e) => e.key === 'Enter' && ok()} /></label>
        </div>
      ) : <input autoFocus value={n} onChange={(e) => setN(e.target.value)} placeholder={placeholder} onKeyDown={(e) => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') onCancel(); }} />}
      <div className="mdq-bt">
        <button className="primary" onClick={ok}>{withValue ? 'Salvar e adicionar' : 'Salvar'}</button>
        <button onClick={onCancel}>✕ Cancelar</button>
      </div>
    </div>
  );
}

/** Um ambiente: acabamentos, padrão, gavetas, portas, puxadores, acessórios, LED, valor e acréscimo. */
export function ItemCard({ it, i, n, o, set, move, dup, del, addOption, onCalc }: {
  it: Item; i: number; n: number; o: Options; set: (p: Partial<Item>) => void; move: (d: -1 | 1) => void; dup: () => void; del: () => void; addOption: AddOption; onCalc?: () => void;
}) {
  const [adding, setAdding] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const extSel = [NEN, ...o.ext];
  const intSel = [NEN, INT0, ...o.ext];
  const setPorta = (j: number, p: Partial<Porta>) => set({ portas: it.portas.map((x, k) => (k === j ? { ...x, ...p } : x)) });
  const setAcc = (j: number, p: Partial<Acc>) => set({ accs: (it.accs ?? []).map((x, k) => (k === j ? { ...x, ...p } : x)) });
  const accNames = o.acc.map((x) => x.n);
  return (
    <div className="mdq-card">
      <div className="mdq-ch">
        <b>Item {i + 1}</b>
        <span className="mdq-bt">
          <button onClick={() => move(-1)} disabled={i === 0} aria-label="Subir">↑</button>
          <button onClick={() => move(1)} disabled={i === n - 1} aria-label="Descer">↓</button>
          {onCalc && <button onClick={onCalc} title="Montar o ambiente com módulos e medidas e calcular o preço">{it.calc ? 'Abrir cálculo' : 'Calcular'}</button>}
          <button onClick={dup}>📄 Duplicar</button>
          <button className={armed ? 'danger' : ''} onClick={() => { if (armed) del(); else { setArmed(true); setTimeout(() => setArmed(false), 3000); } }}>{armed ? 'Confirmar' : 'Excluir'}</button>
        </span>
      </div>
      <div className="mdq-g">
        <T label="Ambiente e peça" value={it.amb} onChange={(v) => set({ amb: v })} placeholder="Closet, Corredor – roupeiro…" />
        <div className="mdq-g2">
          <div>
            <label className="mdq-l">Acabamento externo</label>
            <Combo label="Acabamento externo" value={it.ext} options={extSel} onChange={(v) => set({ ext: v })} />
            {(it.exts ?? []).map((x, j) => (
              <div className="mdq-nw" key={j}>
                <Combo label="Acabamento externo adicional" value={x} options={extSel} onChange={(v) => set({ exts: (it.exts ?? []).map((y, k) => (k === j ? v : y)) })} />
                <button onClick={() => set({ exts: (it.exts ?? []).filter((_, k) => k !== j) })} aria-label="Remover acabamento externo">×</button>
              </div>
            ))}
            {adding === 'ext'
              ? <NewName placeholder="Digite o nome" onCancel={() => setAdding(null)} onSave={(nm) => { addOption('ext', nm); set({ ext: nm }); setAdding(null); }} />
              : <div className="mdq-bt"><button className="mini" onClick={() => setAdding('ext')}>+ Cadastrar novo</button><button className="mini" onClick={() => set({ exts: [...(it.exts ?? []), o.ext.find((x) => x !== it.ext) ?? o.ext[0] ?? NEN] })}>+ Outro externo</button></div>}
          </div>
          <div>
            <label className="mdq-l">Acabamento interno</label>
            <Combo label="Acabamento interno" value={it.int} options={intSel} onChange={(v) => set({ int: v })} />
          </div>
        </div>
        <div>
          <S label="Padrão de construção" value={it.pad} options={o.pad.length ? o.pad : [NEN]} onChange={(v) => set({ pad: v })} />
          {adding === 'pad'
            ? <NewName placeholder="Digite o nome" onCancel={() => setAdding(null)} onSave={(nm) => { addOption('pad', nm); set({ pad: nm }); setAdding(null); }} />
            : <button className="mini" onClick={() => setAdding('pad')}>+ Cadastrar novo</button>}
        </div>
        <div>
          <b className="mdq-lb">Gavetas</b>
          {it.gavs.map((g, j) => (
            <div className="mdq-nw" key={j}>
              <select value={g} aria-label={`Gavetas ${j + 1}`} onChange={(e) => set({ gavs: it.gavs.map((x, k) => (k === j ? e.target.value : x)) })}>{(COR.includes(g) ? COR : [...COR, g]).map((x) => <option key={x}>{x}</option>)}</select>
              <button aria-label="Remover gavetas" onClick={() => { const L = it.gavs.filter((_, k) => k !== j); set({ gavs: L.length ? L : [COR[0]] }); }}>×</button>
            </div>
          ))}
          <button className="mini" onClick={() => set({ gavs: [...it.gavs, COR[0]] })}>+ Adicionar gavetas</button>
        </div>
        <div>
          <b className="mdq-lb">Portas</b>
          {it.portas.map((p, j) => (
            <div className="mdq-sub" key={j}>
              <div className="mdq-nw">
                <S label={`Porta ${j + 1}`} value={p.tipo} options={PT} onChange={(v) => setPorta(j, { tipo: v })} />
                <button aria-label="Remover porta" onClick={() => { const L = it.portas.filter((_, k) => k !== j); set({ portas: L.length ? L : [nPorta()] }); }}>×</button>
              </div>
              {p.tipo !== PT[0] && (
                <>
                  <S label="Material da porta" value={p.mat} options={MATP} onChange={(v) => setPorta(j, { mat: v })} />
                  {p.mat === MATP[1] && (
                    <>
                      {o.alu.length > 0 && (
                        <label className="mdq-l">Combinações salvas
                          <select value="" onChange={(e) => e.target.value && setPorta(j, { acab: e.target.value })}>
                            <option value="">— escolher combinação salva —</option>
                            {o.alu.map((x) => <option key={x}>{x}</option>)}
                          </select>
                        </label>
                      )}
                      <T label="Acabamento do alumínio e cor do vidro" value={p.acab} onChange={(v) => setPorta(j, { acab: v })} placeholder="Alumínio bronze, vidro fumê" />
                      <button className="mini" onClick={() => { const t = p.acab.trim(); if (t && !o.alu.includes(t)) addOption('alu', t); }}>Salvar esta combinação na lista</button>
                    </>
                  )}
                  {p.tipo === PT[1] && <S label="Dobradiça" value={p.dob} options={DOB} onChange={(v) => setPorta(j, { dob: v })} />}
                  {p.tipo === PT[2] && <label className="mdq-ck"><input type="checkbox" checked={p.amort} onChange={(e) => setPorta(j, { amort: e.target.checked })} />Abertura e fechamento amortecidos</label>}
                  {p.tipo === PT[3] && <T label="Acessório (ex.: pistão a gás)" value={p.acess} onChange={(v) => setPorta(j, { acess: v })} />}
                </>
              )}
            </div>
          ))}
          <button className="mini" onClick={() => set({ portas: [...it.portas, nPorta()] })}>+ Adicionar porta</button>
        </div>
        <div>
          <b className="mdq-lb">Puxadores</b>
          {it.puxs.map((p, j) => (
            <div className="mdq-nw" key={j}>
              <select value={p} aria-label={`Puxador ${j + 1}`} onChange={(e) => set({ puxs: it.puxs.map((x, k) => (k === j ? e.target.value : x)) })}>{(o.pux.includes(p) ? o.pux : [...o.pux, p]).map((x) => <option key={x}>{x}</option>)}</select>
              <button aria-label="Remover puxador" onClick={() => set({ puxs: it.puxs.filter((_, k) => k !== j) })}>×</button>
            </div>
          ))}
          {adding === 'pux'
            ? <NewName placeholder="Nome do novo puxador" onCancel={() => setAdding(null)} onSave={(nm) => { addOption('pux', nm); set({ puxs: [...it.puxs, nm] }); setAdding(null); }} />
            : <div className="mdq-bt">{o.pux.length > 0 && <button className="mini" onClick={() => set({ puxs: [...it.puxs, o.pux[0]] })}>+ Adicionar puxador</button>}<button className="mini" onClick={() => setAdding('pux')}>+ Cadastrar novo</button></div>}
        </div>
        <div>
          <b className="mdq-lb">Acessórios (somam ao valor do ambiente)</b>
          {(it.accs ?? []).map((x, j) => (
            <div className="mdq-sub" key={j}>
              <div className="mdq-nw">
                <select value={x.n} aria-label="Acessório" onChange={(e) => { const c = o.acc.find((y) => y.n === e.target.value); setAcc(j, { n: e.target.value, ...(c ? { v: c.v } : {}) }); }}>
                  {(accNames.includes(x.n) ? accNames : [...accNames, x.n]).map((y) => <option key={y}>{y}</option>)}
                </select>
                <button aria-label="Remover acessório" onClick={() => set({ accs: (it.accs ?? []).filter((_, k) => k !== j) })}>×</button>
              </div>
              <div className="mdq-g2">
                <T label="Quantidade" value={x.q} onChange={(v) => setAcc(j, { q: v })} inputMode="decimal" />
                <T label="Valor unitário (R$)" value={x.v} onChange={(v) => setAcc(j, { v })} inputMode="decimal" />
              </div>
            </div>
          ))}
          {adding === 'acc'
            ? <NewName withValue placeholder="Lixeira, cesto, sapateira…" onCancel={() => setAdding(null)} onSave={(nm, v) => { addOption('acc', { n: nm, v }); set({ accs: [...(it.accs ?? []), { n: nm, v, q: '1' }] }); setAdding(null); }} />
            : <div className="mdq-bt">{o.acc.length > 0 && <button className="mini" onClick={() => set({ accs: [...(it.accs ?? []), { n: o.acc[0].n, v: o.acc[0].v, q: '1' }] })}>+ Adicionar acessório</button>}<button className="mini" onClick={() => setAdding('acc')}>+ Cadastrar novo acessório</button></div>}
        </div>
        <S label="Acabamento (fita de borda)" value={it.fita || FITA[0]} options={FITA} onChange={(v) => set({ fita: v })} />
        <S label="Iluminação LED" value={it.led || LED[0]} options={LED} onChange={(v) => set({ led: v })} />
        <T label="Outros detalhes" value={it.ext2} onChange={(v) => set({ ext2: v })} placeholder="Cabideiros, espelho, painel ripado…" />
        <div className="mdq-g2">
          <T label="Valor do ambiente (R$)" value={it.valor} onChange={(v) => set({ valor: v })} inputMode="decimal" />
          <T label="Acréscimo de negociação (%)" value={it.acr} onChange={(v) => set({ acr: v })} inputMode="decimal" />
        </div>
        {it.calc && <p className="mdq-calc">Calculado por módulos ({it.calc.mods.length} módulo{it.calc.mods.length === 1 ? '' : 's'}{it.calcCusto ? `, custo ${R(it.calcCusto)}` : ''}). Se mudar o valor acima, vale o que foi digitado.</p>}
        <p className="mdq-calc">{calcI(it)}</p>
      </div>
    </div>
  );
}

const nMom = (): Mom => ({ m: '', t: '%', v: '', n: '1' });

/** Formas de pagamento da versão: opções com desconto/entrada/parcelas ou personalizadas por momentos. */
export function PayEditor({ v, o, set, addOption }: { v: Versao; o: Options; set: (pags: Pag[]) => void; addOption: AddOption }) {
  const [sel, setSel] = useState(0);
  const t = tot(v);
  const setF = (j: number, p: Partial<Pag>) => set(v.pags.map((x, k) => (k === j ? { ...x, ...p } : x)));
  const setM = (j: number, k: number, p: Partial<Mom>) => setF(j, { moms: (v.pags[j].moms ?? []).map((x, i) => (i === k ? { ...x, ...p } : x)) });
  const head = (f: Pag, j: number, title: string) => (
    <div className="mdq-ch"><b>{title}</b><span className="mdq-bt">
      <button onClick={() => { if (f.nome && !o.pay.some((x) => x.nome === f.nome)) addOption('pay', JSON.parse(JSON.stringify(f))); }}>Salvar como modelo</button>
      <button onClick={() => set(v.pags.filter((_, k) => k !== j))}>🗑️ Excluir</button>
    </span></div>
  );
  return (
    <>
      {v.pags.map((f, j) => f.tipo === 'custom' ? (
        <div className="mdq-card" key={j}>
          {head(f, j, `Pagamento personalizado ${j + 1}`)}
          <div className="mdq-g">
            <T label="Nome da forma" value={f.nome} onChange={(x) => setF(j, { nome: x })} />
            <T label="Desconto (%); negativo = acréscimo" value={f.desc} onChange={(x) => setF(j, { desc: x })} />
            {(f.moms ?? []).map((m, k) => (
              <div className="mdq-sub" key={k}>
                <div className="mdq-nw">
                  <T label={`Momento ${k + 1}`} value={m.m} onChange={(x) => setM(j, k, { m: x })} placeholder="Assinatura do contrato, 30 dias após assinatura…" />
                  <button aria-label="Remover momento" onClick={() => setF(j, { moms: (f.moms ?? []).filter((_, i) => i !== k) })}>×</button>
                </div>
                <div className="mdq-g2">
                  <S label="Valor em" value={m.t} options={MT} onChange={(x) => setM(j, k, { t: x })} />
                  {m.t === 'Saldo restante'
                    ? <label className="mdq-l">Valor<input type="text" disabled value="calculado automaticamente" /></label>
                    : <T label={m.t === '%' ? 'Porcentagem' : m.t === 'R$ por parcela' ? 'Valor de cada parcela (R$)' : 'Valor (R$)'} value={m.v} onChange={(x) => setM(j, k, { v: x })} inputMode="decimal" />}
                </div>
                <div className="mdq-g2"><T label="Parcelas (1 = pagamento único)" value={m.n || '1'} onChange={(x) => setM(j, k, { n: x })} inputMode="numeric" /></div>
              </div>
            ))}
            <button className="mini" onClick={() => setF(j, { moms: [...(f.moms ?? []), nMom()] })}>+ Adicionar momento</button>
            <p className="mdq-calc">{calcF(f, t)}</p>
          </div>
        </div>
      ) : (
        <div className="mdq-card" key={j}>
          {head(f, j, `Opção ${j + 1}`)}
          <div className="mdq-g">
            <T label="Nome da forma" value={f.nome} onChange={(x) => setF(j, { nome: x })} />
            <div className="mdq-g2">
              <T label="Desconto (%); negativo = acréscimo" value={f.desc} onChange={(x) => setF(j, { desc: x })} />
              <T label="Entrada (%), 100 = à vista" value={f.ent ?? ''} onChange={(x) => setF(j, { ent: x })} inputMode="decimal" />
            </div>
            <div className="mdq-g2">
              <T label="Parcelas do saldo" value={f.parc ?? ''} onChange={(x) => setF(j, { parc: x })} inputMode="numeric" />
              <T label="Meio (Cartão, boleto…)" value={f.meio ?? ''} onChange={(x) => setF(j, { meio: x })} />
            </div>
            <p className="mdq-calc">{calcF(f, t)}</p>
          </div>
        </div>
      ))}
      {o.pay.length > 0 && (
        <div className="mdq-nw">
          <select value={sel} onChange={(e) => setSel(+e.target.value)} aria-label="Modelo">{o.pay.map((x, k) => <option key={k} value={k}>{x.nome}</option>)}</select>
          <button onClick={() => o.pay[sel] && set([...v.pags, JSON.parse(JSON.stringify(o.pay[sel]))])}>Adicionar modelo</button>
        </div>
      )}
      <div className="mdq-bt" style={{ marginTop: 4 }}>
        <button className="mini" onClick={() => set([...v.pags, { nome: 'Nova forma', desc: '0', ent: '50', parc: '1', meio: 'Cartão' }])}>+ Criar forma em branco</button>
        <button className="mini" onClick={() => set([...v.pags, { nome: 'Pagamento personalizado', tipo: 'custom', desc: '0', moms: [{ m: 'Entrada na assinatura do contrato', t: '%', v: '50', n: '1' }, { m: '30 dias após a assinatura', t: '%', v: '50', n: '1' }] }])}>+ Pagamento personalizado</button>
      </div>
    </>
  );
}
