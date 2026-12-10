import { useEffect, useMemo, useState } from 'react';
import { api, getToken } from '../api';

type Stage = { stage: string; expected: number; done: number };
type Lot = {
  id: string; code: string; status: string; replacement: boolean; client: string | null; project: string; pieces: number;
  sheets: { total: number; cut: number }; stages: Stage[];
};
type TvData = {
  now: string;
  today: { sheetsCut: number; scans: Record<string, number>; volumesClosed: number; volumesShipped: number };
  week: { day: string; weekday: number; sheets: number; pieces: number }[];
  waitingPlan: number;
  lots: Lot[];
  damages: { open: number; list: { id: string; lot: string; piece: string; quantity: number; reason: string; createdAt: string }[] };
  agenda: { id: string; kind: string; status: string; time: string | null; title: string; client: string | null; city: string | null; multiDay: boolean; people: string[] }[];
  deliveries: { code: string; name: string; client: string | null; delivery: string; daysLeft: number; late: boolean; current: string; overall: number }[];
};

const LOT_STATUS: Record<string, string> = { EM_PRODUCAO: 'Em produção', COM_PENDENCIAS: 'Com pendências', LIBERADO: 'Liberado' };
const AG_STATUS: Record<string, string> = { AGENDADO: 'Agendado', EM_ANDAMENTO: 'Em andamento', CONCLUIDO: 'Concluído', PENDENCIA: 'Pendência' };
const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const PER_PAGE = 6;
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const ddmm = (s: string) => { const d = new Date(s); return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };

/**
 * Painel da fábrica para a TV (tela cheia, fundo escuro, letras grandes). Atualiza sozinho a cada minuto.
 * Abre de dois jeitos: logado no sistema (/tv) ou pelo link com chave (/tv?chave=...), que não vence.
 */
export default function TvPanel() {
  const key = useMemo(() => new URLSearchParams(window.location.search).get('chave'), []);
  const [data, setData] = useState<TvData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastOk, setLastOk] = useState<Date | null>(null);
  const [clock, setClock] = useState(new Date());
  const [page, setPage] = useState(0);

  useEffect(() => {
    document.title = 'Fábrica · Paracatu Madeiras Production';
    const load = async () => {
      try {
        let d: TvData;
        if (key) {
          const res = await fetch('/api/tv/painel', { headers: { 'x-tv-key': key } });
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.message ?? `Erro ${res.status}`);
          }
          d = await res.json();
        } else {
          if (!getToken()) throw new Error('Entre no sistema ou abra o link da TV (Configurações › Painel da TV).');
          d = await api.get<TvData>('/tv');
        }
        setData(d);
        setError(null);
        setLastOk(new Date());
      } catch (e) {
        setError((e as Error).message);
      }
    };
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
  }, [key]);

  useEffect(() => {
    const t = window.setInterval(() => setClock(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Muitos lotes: troca de página a cada 15 segundos.
  const pages = Math.max(1, Math.ceil((data?.lots.length ?? 0) / PER_PAGE));
  useEffect(() => {
    if (pages <= 1) { setPage(0); return; }
    const t = window.setInterval(() => setPage((p) => (p + 1) % pages), 15_000);
    return () => window.clearInterval(t);
  }, [pages]);

  const full = () => { document.documentElement.requestFullscreen?.().catch(() => undefined); };

  if (!data) {
    return (
      <div className="tv tv-empty">
        <img src="/logo.png" alt="" className="tv-logo" />
        <p>{error ?? 'Carregando o painel…'}</p>
      </div>
    );
  }

  const t = data.today;
  const lots = data.lots.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE);
  const maxWeek = Math.max(1, ...data.week.map((w) => w.sheets));
  const stale = lastOk && Date.now() - lastOk.getTime() > 3 * 60_000;
  const tile = (v: number, label: string, tone = '') => (
    <div className={`tv-kpi ${tone}`}><span className="tv-kpi-v">{v}</span><span className="tv-kpi-l">{label}</span></div>
  );

  return (
    <div className="tv" onDoubleClick={full} title="Dois cliques: tela cheia">
      <header className="tv-head">
        <img src="/logo.png" alt="" className="tv-logo" />
        <div className="tv-title">Produção da fábrica</div>
        {(error || stale) && <span className="tv-offline">⚠ Sem atualizar desde {lastOk?.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>}
        <div className="tv-clock">
          <b>{clock.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</b>
          <span>{clock.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}</span>
        </div>
      </header>

      <section className="tv-kpis">
        <div className="tv-kpis-label">Hoje</div>
        {tile(t.sheetsCut, 'Chapas cortadas')}
        {tile(t.scans.Corte ?? 0, 'Peças no corte')}
        {tile(t.scans.Duplagem ?? 0, 'Peças na duplagem')}
        {tile(t.scans.Fitagem ?? 0, 'Peças na fitagem')}
        {tile(t.volumesClosed, 'Volumes embalados')}
        {tile(t.volumesShipped, 'Volumes carregados')}
        {tile(data.damages.open, 'Avarias sem reposição', data.damages.open ? 'err' : 'ok')}
        {tile(data.waitingPlan, 'Lotes esperando plano', data.waitingPlan ? 'warn' : '')}
      </section>

      <main className="tv-main">
        <section className="tv-col tv-lots">
          <h2>
            Lotes na fábrica <span className="tv-count">{data.lots.length}</span>
            {pages > 1 && <span className="tv-page">página {page + 1} de {pages}</span>}
          </h2>
          {!data.lots.length && <p className="tv-none">Nenhum lote liberado ou em produção agora.</p>}
          <div className="tv-lot-grid">
            {lots.map((l) => (
              <div key={l.id} className={`tv-lot ${l.status === 'COM_PENDENCIAS' ? 'warn' : ''}`}>
                <div className="tv-lot-top">
                  <span className="tv-lot-code">Lote {l.code}</span>
                  {l.replacement && <span className="tv-chip avaria">⚠ Avaria</span>}
                  <span className={`tv-chip st-${l.status}`}>{LOT_STATUS[l.status] ?? l.status}</span>
                </div>
                <div className="tv-lot-name">{l.client || l.project}</div>
                <div className="tv-lot-sub">{l.pieces} peças{l.client && l.project !== l.client ? ` · ${l.project}` : ''}</div>
                <div className="tv-bars">
                  {l.sheets.total > 0 && <Bar label="Chapas" done={l.sheets.cut} total={l.sheets.total} />}
                  {l.stages.map((s) => <Bar key={s.stage} label={s.stage} done={s.done} total={s.expected} />)}
                </div>
              </div>
            ))}
          </div>
        </section>

        <aside className="tv-col tv-side">
          <div className="tv-box">
            <h2>Hoje na agenda <span className="tv-count">{data.agenda.length}</span></h2>
            {!data.agenda.length && <p className="tv-none">Nenhuma entrega ou montagem hoje.</p>}
            <ul className="tv-list">
              {data.agenda.slice(0, 6).map((e) => (
                <li key={e.id} className={e.status === 'CONCLUIDO' ? 'done' : ''}>
                  <span className="tv-when">{e.time ?? (e.multiDay ? 'vários dias' : 'dia todo')}</span>
                  <div>
                    <b>{e.kind}: {e.client || e.title}</b>
                    <span>{[e.city, e.people.join(', '), AG_STATUS[e.status]].filter(Boolean).join(' · ')}</span>
                  </div>
                </li>
              ))}
              {data.agenda.length > 6 && <li className="tv-more">+ {data.agenda.length - 6}</li>}
            </ul>
          </div>

          <div className="tv-box">
            <h2>Entregas nos próximos 7 dias</h2>
            {!data.deliveries.length && <p className="tv-none">Nenhum projeto com entrega perto ou atrasada.</p>}
            <ul className="tv-list">
              {data.deliveries.slice(0, 6).map((p) => (
                <li key={p.code} className={p.late ? 'late' : p.daysLeft <= 2 ? 'soon' : ''}>
                  <span className="tv-when">{ddmm(p.delivery)}</span>
                  <div>
                    <b>{p.client || p.name}</b>
                    <span>{p.late ? `Atrasado ${-p.daysLeft} dia(s)` : p.daysLeft === 0 ? 'Entrega hoje' : `Faltam ${p.daysLeft} dia(s)`} · {p.current} · {p.overall}%</span>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {data.damages.list.length > 0 && (
            <div className="tv-box">
              <h2>Avarias abertas <span className="tv-count err">{data.damages.open}</span></h2>
              <ul className="tv-list">
                {data.damages.list.slice(0, 4).map((d) => (
                  <li key={d.id}>
                    <span className="tv-when">Lote {d.lot}</span>
                    <div><b>{d.quantity > 1 ? `${d.quantity}× ` : ''}{d.piece}</b><span>{d.reason}</span></div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="tv-box">
            <h2>Chapas cortadas · 7 dias</h2>
            <div className="tv-week">
              {data.week.map((w, i) => (
                <div key={w.day} className={`tv-week-col${i === data.week.length - 1 ? ' today' : ''}`} title={`${w.pieces} peças no corte`}>
                  <span className="tv-week-v">{w.sheets}</span>
                  <span className="tv-week-bar"><span style={{ height: `${(w.sheets / maxWeek) * 100}%` }} /></span>
                  <span className="tv-week-l">{i === data.week.length - 1 ? 'hoje' : WD[w.weekday]}</span>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </main>
    </div>
  );
}

function Bar({ label, done, total }: { label: string; done: number; total: number }) {
  const p = pct(done, total);
  return (
    <div className={`tv-bar${p >= 100 ? ' full' : ''}`}>
      <span className="tv-bar-l">{label}</span>
      <span className="tv-bar-t"><span style={{ width: `${p}%` }} /></span>
      <span className="tv-bar-v">{done}/{total}</span>
    </div>
  );
}
