import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import HScroll from '../board/HScroll';
import { Avatar, fmtMoney } from '../board/common';
import { Deal, Meta, NextBadge, useMeta } from './common';
import NewDeal from './NewDeal';

type Data = { days: number; deals: Deal[]; conversion: { won: number; lost: number; rate: number | null; reasons: { reason: string; count: number }[] } };

/** Funil do CRM: cada atendimento é um cartão que anda pelas etapas, do primeiro contato até fechado ou perdido. */
export default function Funnel() {
  const meta = useMeta();
  const { can } = useAuth();
  const nav = useNavigate();
  const [seller, setSeller] = useState<string>(() => sessionStorage.getItem('crm.seller') ?? '');
  const { data, error, loading, reload, setData } = useLoad<Data>(() => api.get(`/crm/atendimentos${seller ? `?sellerId=${seller}` : ''}`), [seller]);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [losing, setLosing] = useState<Deal | null>(null);
  const drag = useRef<Deal | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const manage = can('crm.manage');
  const m = meta.data;

  async function move(d: Deal, stage: string, lostReason?: string) {
    if (d.stage === stage) return;
    if (stage === 'PERDIDO' && !lostReason) return setLosing(d);
    const prev = data;
    if (data) setData({ ...data, deals: data.deals.map((x) => (x.id === d.id ? { ...x, stage } : x)) });
    try {
      await api.patch(`/crm/atendimentos/${d.id}`, { stage, lostReason });
      setErr(null);
      reload();
    } catch (e) { setData(prev); setErr((e as Error).message); }
  }
  const pickSeller = (v: string) => { setSeller(v); sessionStorage.setItem('crm.seller', v); };
  if (!m) return <><ErrorBox error={meta.error} /><Loading show /></>;
  const stages = [...m.openStages, 'GANHO', 'PERDIDO'];
  const open = (data?.deals ?? []).filter((d) => m.openStages.includes(d.stage));
  const openValue = open.reduce((s, d) => s + (d.value ?? 0), 0);
  const now = new Date();
  const todayKey = now.toDateString();
  const late = open.filter((d) => d.nextAt && new Date(d.nextAt) < now && new Date(d.nextAt).toDateString() !== todayKey).length;
  const today = open.filter((d) => d.nextAt && new Date(d.nextAt).toDateString() === todayKey).length;
  const noNext = open.filter((d) => !d.nextAt).length;

  return (
    <div className="board-page">
      <div className="page-head">
        <div>
          <h1>Funil de atendimento</h1>
          <p className="muted">Cada atendimento anda pelas etapas, do primeiro contato até fechado ou perdido. Arraste o cartão para mudar de etapa.</p>
        </div>
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <select value={seller} onChange={(e) => pickSeller(e.target.value)}>
            <option value="">Todos os vendedores</option>
            {m.meMemberId && <option value={m.meMemberId}>Só os meus</option>}
            {m.team.filter((p) => p.id !== m.meMemberId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="-">Sem vendedor</option>
          </select>
          <Link className="btn" to="/crm/clientes">Clientes</Link>
          {manage && <button className="primary" onClick={() => setAdding(true)}>+ Novo atendimento</button>}
        </div>
      </div>
      {data && (
        <div className="ov-kpis funnel-kpis">
          <div className="ov-kpi"><span className="ov-kpi-v">{open.length}</span><span className="ov-kpi-l">Em aberto</span><span className="ov-kpi-h">{can('board.values') && openValue ? `${fmtMoney(openValue)} estimados` : 'atendimentos'}</span></div>
          <Link className={`ov-kpi ${late ? 'err' : 'ok'}`} to="/crm/retornos"><span className="ov-kpi-v">{late}</span><span className="ov-kpi-l">Retornos atrasados</span><span className="ov-kpi-h">ver meus retornos</span></Link>
          <Link className={`ov-kpi ${today ? 'warn' : 'ok'}`} to="/crm/retornos"><span className="ov-kpi-v">{today}</span><span className="ov-kpi-l">Retornos para hoje</span><span className="ov-kpi-h">ligar ou mandar mensagem</span></Link>
          <div className={`ov-kpi ${noNext ? 'warn' : 'ok'}`}><span className="ov-kpi-v">{noNext}</span><span className="ov-kpi-l">Sem próximo retorno</span><span className="ov-kpi-h">marque quando falar de novo</span></div>
          <div className="ov-kpi"><span className="ov-kpi-v">{data.conversion.rate != null ? `${data.conversion.rate}%` : '—'}</span><span className="ov-kpi-l">Fechamento em 90 dias</span><span className="ov-kpi-h">{data.conversion.won} ganhos, {data.conversion.lost} perdidos</span></div>
        </div>
      )}
      <ErrorBox error={error ?? err} />
      <Loading show={loading && !data} />
      {data && (
        <HScroll className="board" storeKey="crm-funnel">
          {stages.map((st) => {
            const list = data.deals.filter((d) => d.stage === st);
            const total = list.reduce((s, d) => s + (d.value ?? 0), 0);
            return (
              <section key={st} data-col={st}
                className={`board-col${st === 'GANHO' ? ' done' : ''}${st === 'PERDIDO' ? ' lost' : ''}${over === st ? ' over' : ''}`}
                onDragOver={(e) => { if (drag.current) { e.preventDefault(); if (over !== st) setOver(st); } }}
                onDrop={(e) => { e.preventDefault(); const d = drag.current; drag.current = null; setOver(null); if (d) move(d, st); }}>
                <header>
                  <div className="col-title"><span>{m.stages[st]}</span><span className="col-count">{list.length}</span></div>
                  {can('board.values') && total > 0 && <div className="muted small">{fmtMoney(total)}</div>}
                  {(st === 'GANHO' || st === 'PERDIDO') && <div className="muted small">Últimos {data.days} dias</div>}
                </header>
                <div className="board-list">
                  {list.map((d) => (
                    <article key={d.id} className="tile" draggable={manage}
                      onDragStart={(e) => { drag.current = d; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', d.id); }}
                      onDragEnd={() => { drag.current = null; setOver(null); }}
                      onClick={() => nav(`/crm/clientes/${d.clientId}?atendimento=${d.id}`)} tabIndex={0}>
                      <div className="tile-title">{d.client?.name}</div>
                      <div className="tile-sub">{d.title}{d.client?.city ? ` · ${d.client.city}` : ''}</div>
                      {d.stage === 'PERDIDO' && d.lostReason && <div className="small muted">Motivo: {d.lostReason}</div>}
                      {d.card && <div className="small muted">🗂 Cartão #{d.card.number} · {d.card.column.name}</div>}
                      <div className="tile-foot">
                        <NextBadge at={d.nextAt} text={d.nextText} />
                        {d.source && <span className="badge">{d.source}</span>}
                        {d.value != null && <span className="tile-value">{fmtMoney(d.value)}</span>}
                        <span className="tile-people">{d.seller && <Avatar name={d.seller.name} title={`Vendedor: ${d.seller.name}`} size={22} />}</span>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </HScroll>
      )}
      {adding && <NewDeal meta={m} onClose={() => setAdding(false)} />}
      {losing && <LostModal meta={m} deal={losing} onClose={() => setLosing(null)} onSave={(r) => { const d = losing; setLosing(null); move(d, 'PERDIDO', r); }} />}
    </div>
  );
}

export function LostModal({ meta, deal, onClose, onSave }: { meta: Meta; deal: Deal; onClose: () => void; onSave: (reason: string) => void }) {
  const [r, setR] = useState('');
  const [other, setOther] = useState('');
  const reason = r === 'Outro' ? other.trim() || 'Outro' : r;
  return (
    <Modal title={`Atendimento perdido: ${deal.client?.name ?? deal.title}`} onClose={onClose}
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="danger" disabled={!reason} onClick={() => onSave(reason)}>Marcar como perdido</button></>}>
      <p className="small muted">Por que não fechou? Isso aparece no resumo de perdas.</p>
      <div className="fn-grid">
        {meta.lostReasons.map((x) => <label key={x} className="row small" style={{ gap: 6, alignItems: 'center' }}><input type="radio" checked={r === x} onChange={() => setR(x)} /> {x}</label>)}
      </div>
      {r === 'Outro' && <label className="f">Qual?<input autoFocus value={other} onChange={(e) => setOther(e.target.value)} /></label>}
    </Modal>
  );
}
