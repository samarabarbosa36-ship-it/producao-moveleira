import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import OffcutPicker from './OffcutPicker';

const n2 = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

/**
 * Criar lote (como no Dinabox): à esquerda os projetos aprovados que esperam produção, separados por cliente;
 * o botão + põe o projeto no lote. À direita os dados do lote, os projetos escolhidos e os retalhos que o plano
 * deve usar. Clientes diferentes podem ir no mesmo lote.
 */
export default function CreateLot() {
  const nav = useNavigate();
  const { data, error, loading } = useLoad(() => api.get<any[]>('/dinabox/aguardando'), []);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [due, setDue] = useState('');
  const [notes, setNotes] = useState('');
  const [offcuts, setOffcuts] = useState<string[]>([]);
  const [pick, setPick] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api.get<{ code: string }>('/dinabox/next-lot-code').then((r) => setCode((c) => c || r.code)).catch(() => undefined); }, []);

  const norm = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const byClient = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const p of data ?? []) {
      if (q && !norm(`${p.code} ${p.name} ${p.client ?? ''}`).includes(norm(q))) continue;
      const k = (p.client || 'Sem cliente').trim().toUpperCase();
      m.set(k, [...(m.get(k) ?? []), p]);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [data, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = (data ?? []).filter((p) => sel.includes(p.id));
  const tot = chosen.reduce((a, p) => ({ pieces: a.pieces + p.pieces, modules: a.modules + p.modules, area: a.area + p.areaM2, edge: a.edge + p.edgeM }), { pieces: 0, modules: 0, area: 0, edge: 0 });
  const mats = [...new Set(chosen.flatMap((p) => p.materials))];
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);

  const create = async () => {
    setErr(null);
    if (!sel.length) return setErr('Clique no botão + de pelo menos um projeto.');
    if (!code.trim()) return setErr('Digite o número do lote.');
    setBusy(true);
    try {
      const r = await api.post('/dinabox/lot', { projectIds: sel, lotCode: code.trim(), name, dueDate: due || null, notes, offcutIds: offcuts });
      nav(`/importacoes/${r.importId}?projeto=${(r.projectIds ?? [r.projectId]).join(',')}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="cl">
      <div className="cl-head">
        <h1>Criar lote</h1>
        <p>Toque no <b className="cl-plus-ex">+</b> dos projetos que vão juntos para a produção. Pode misturar clientes diferentes.</p>
      </div>
      <div className="cl-body">
        <section className="cl-left">
          <div className="cl-bar">
            <span className="badge">{data?.length ?? 0}</span> <b>projetos aprovados esperando produção</b>
            <input className="cl-search" placeholder="🔎 Procurar cliente ou projeto" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <ErrorBox error={error} />
          <Loading show={loading} />
          {data && !data.length && (
            <p className="cl-empty">Nenhum projeto aprovado sem lote. Os projetos aparecem aqui depois que os chefes aprovam (<Link to="/aprovacoes">Aprovação de projetos</Link>).</p>
          )}
          {byClient.map(([client, ps]) => (
            <div key={client} className="cl-client">
              <div className="cl-client-name">👤 {client}</div>
              {ps.map((p) => {
                const on = sel.includes(p.id);
                return (
                  <div key={p.id} className={`cl-proj${on ? ' on' : ''}`}>
                    <button className={`cl-add${on ? ' on' : ''}`} onClick={() => toggle(p.id)} title={on ? 'Tirar do lote' : 'Pôr no lote'} aria-label={on ? 'Tirar do lote' : 'Pôr no lote'}>{on ? '✓' : '+'}</button>
                    <div className="cl-proj-main">
                      <div className="cl-proj-name">{p.name}</div>
                      <div className="cl-proj-sub"><span className="badge">{p.code}</span> <Link to={`/dinabox/${p.id}`}>👁 ver projeto</Link></div>
                    </div>
                    <div className="cl-stats">
                      <span title="Peças">▦ {p.pieces} peças</span>
                      <span title="Módulos">▣ {p.modules} módulos</span>
                      <span title="Área de chapa">◫ {n2(p.areaM2)} m²</span>
                      <span title="Fita de borda">═ {n2(p.edgeM)} m fita</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </section>
        <aside className="cl-right">
          <div className="cl-totals">
            <div><b>{tot.pieces}</b><span>peças</span></div>
            <div><b>{tot.modules}</b><span>módulos</span></div>
            <div><b>{n2(tot.area)}</b><span>m² chapa</span></div>
            <div><b>{n2(tot.edge)}</b><span>m fita</span></div>
          </div>
          <label className="cl-f">Número do lote<input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" /></label>
          <label className="cl-f">Nome do lote<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Cozinhas da semana" /></label>
          <label className="cl-f">Previsão de entrega<input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
          <label className="cl-f">Observações<textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="Observações sobre este lote" /></label>
          <div className="cl-f">
            <span>Projetos escolhidos</span>
            {chosen.length ? (
              <ul className="cl-chosen">
                {chosen.map((p) => <li key={p.id}><span><b>{p.name}</b> · {p.client}</span><button className="link err-text" onClick={() => toggle(p.id)}>tirar</button></li>)}
              </ul>
            ) : <div className="cl-chosen-empty">Toque no <b>+</b> para pôr projetos neste lote</div>}
          </div>
          <div className="cl-f">
            <span>Retalhos para este lote</span>
            <button className="cl-offcuts" onClick={() => setPick(true)}>
              {offcuts.length ? `♻ ${offcuts.length} retalho(s) escolhido(s) · trocar` : '♻ Escolher retalhos do estoque (opcional)'}
            </button>
            <small className="muted">O plano de corte põe peças nos retalhos escolhidos primeiro. O que não couber vai para chapa inteira.</small>
          </div>
          <ErrorBox error={err} />
          <button className="primary cl-create" disabled={busy} onClick={create}>{busy ? 'Gerando as peças…' : `＋ Criar lote${sel.length ? ` com ${sel.length} projeto(s)` : ''}`}</button>
          <small className="muted">Depois abre a conferência das peças. Confirme e o lote fica pronto para o plano de corte.</small>
        </aside>
      </div>
      {pick && (
        <Modal title="Retalhos para este lote" onClose={() => setPick(false)} wide actions={<button className="primary" onClick={() => setPick(false)}>Pronto ({offcuts.length})</button>}>
          <OffcutPicker selected={offcuts} onChange={setOffcuts} materials={mats} />
        </Modal>
      )}
    </div>
  );
}
