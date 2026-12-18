import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { KIND_ICON } from '../agenda/common';

type CardRef = { id: string; number: number; title: string; clientName: string | null; column: string; dueDate: string | null; enteredAt: string };
type Data = {
  today: string;
  board?: { open: number; late: number; stalled: number; financeMissing: number; doneMonth: number; archived: number; byColumn: { id: string; name: string; count: number }[]; lateList: CardRef[]; stalledList: CardRef[] };
  cancel?: { pending: number };
  approvals?: { pending: number };
  lots?: { waiting: number; released: number; producing: number; issues: number; damages: number };
  agenda?: { today: { id: string; number: number; kind: string; status: string; time: string | null; title: string; clientName: string | null; city: string | null }[] };
  crm?: { due: number; open: number };
  service?: { open: number };
  backup?: { avisos: string[]; nuvemEm: string | null; localEm: string | null };
  sales?: { month: string; soldCount: number; soldTotal: number; soldNoValue: number; negCount: number; negTotal: number; receivableCount: number; receivable: number; saleColumn: { name: string } | null };
};

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');
const dmy = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const days = (s: string) => Math.floor((Date.now() - new Date(s).getTime()) / 86400000);
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Indicador: número, nome e o que fazer. "tone" só muda a cor quando há algo pedindo atenção (nunca só cor: o texto diz o estado). */
function Kpi({ to, value, label, hint, tone }: { to: string; value: string | number; label: string; hint?: string; tone?: 'err' | 'warn' | 'ok' | '' }) {
  return (
    <Link to={to} className={`ov-kpi${tone ? ` ${tone}` : ''}`}>
      <span className="ov-kpi-v">{value}</span>
      <span className="ov-kpi-l">{label}</span>
      {hint && <span className="ov-kpi-h">{hint}</span>}
    </Link>
  );
}

export default function Overview() {
  const { data, error, loading, reload } = useLoad<Data>(() => api.get('/gestao/visao-geral'), []);
  if (error) return <div className="alert err">{error}</div>;
  if (!data) return <p className="muted">{loading ? 'Carregando…' : ''}</p>;
  const b = data.board;
  const max = Math.max(1, ...(b?.byColumn.map((c) => c.count) ?? [1]));
  const month = MONTHS[Number(data.today.slice(5, 7)) - 1];
  return (
    <div className="ov">
      <div className="page-head">
        <div>
          <h1>Visão geral</h1>
          <p className="muted">O que pede atenção hoje, {dmy(data.today)}. Os números vêm direto do sistema; clique num quadro para abrir a lista.</p>
        </div>
        <button onClick={reload} disabled={loading}>{loading ? 'Atualizando…' : '↻ Atualizar'}</button>
      </div>

      <section className="ov-sec">
        <h2>Pede atenção</h2>
        <div className="ov-kpis">
          {b && <Kpi to="/quadro?filtro=atrasados" value={b.late} label="Projetos atrasados" hint="data de entrega já passou" tone={b.late ? 'err' : 'ok'} />}
          {b && <Kpi to="/quadro?filtro=sem-financeiro" value={b.financeMissing} label="Sem informações financeiras" hint="vendidos sem valor ou sem pagamento" tone={b.financeMissing ? 'warn' : 'ok'} />}
          {b && <Kpi to="/quadro" value={b.stalled} label="Parados na etapa" hint="passaram do limite de dias da coluna" tone={b.stalled ? 'warn' : 'ok'} />}
          {data.cancel && <Kpi to="/cancelamentos" value={data.cancel.pending} label="Cancelamentos aguardando" hint="pedidos para um chefe decidir" tone={data.cancel.pending ? 'err' : 'ok'} />}
          {data.approvals && <Kpi to="/aprovacoes" value={data.approvals.pending} label="Projetos para aprovar" tone={data.approvals.pending ? 'warn' : 'ok'} />}
          {data.crm && <Kpi to="/crm/retornos" value={data.crm.due} label="Retornos do CRM" hint="para hoje ou atrasados (todos os vendedores)" tone={data.crm.due ? 'warn' : 'ok'} />}
          {data.service && <Kpi to="/assistencia" value={data.service.open} label="Assistências abertas" tone={data.service.open ? 'warn' : 'ok'} />}
          {data.backup && data.backup.avisos.length > 0 && <Kpi to="/configuracoes/backup" value="⚠️" label="Cópia de segurança" hint={data.backup.avisos[0]} tone="err" />}
          {data.lots && <Kpi to="/avarias" value={data.lots.damages} label="Avarias sem reposição" tone={data.lots.damages ? 'warn' : 'ok'} />}
        </div>
      </section>

      {data.sales && (
        <section className="ov-sec">
          <h2>Vendas de {month}</h2>
          <div className="ov-kpis">
            <Kpi to="/quadro/vendas" value={brl(data.sales.soldTotal)} label={`${data.sales.soldCount} vendido(s) no mês`} hint={data.sales.soldNoValue ? `${data.sales.soldNoValue} sem valor informado` : undefined} />
            <Kpi to="/quadro/vendas" value={brl(data.sales.negTotal)} label={`${data.sales.negCount} em negociação`} hint={data.sales.saleColumn ? `antes de "${data.sales.saleColumn.name}"` : 'marque a coluna de venda em Colunas e equipe'} />
            <Kpi to="/quadro/vendas" value={brl(data.sales.receivable)} label={`A receber (${data.sales.receivableCount} projetos)`} hint="valor do contrato menos o recebido" />
          </div>
        </section>
      )}

      <div className="ov-grid">
        {b && (
          <section className="panel">
            <div className="ov-head"><h2>Projetos por etapa</h2><Link to="/quadro" className="btn">Abrir quadro</Link></div>
            <p className="muted small">{b.open} projetos em andamento · {b.doneMonth} concluídos em {month} · {b.archived} arquivados</p>
            <div className="ov-bars" role="table" aria-label="Projetos por etapa">
              {b.byColumn.filter((c) => c.count > 0).map((c) => (
                <div key={c.id} className="ov-bar" role="row" title={`${c.name}: ${c.count}`}>
                  <span className="ov-bar-l" role="cell">{c.name}</span>
                  <span className="ov-bar-t" role="cell"><span style={{ width: `${(c.count / max) * 100}%` }} /></span>
                  <span className="ov-bar-v" role="cell">{c.count}</span>
                </div>
              ))}
              {!b.byColumn.some((c) => c.count) && <p className="muted">Nenhum projeto em andamento.</p>}
            </div>
          </section>
        )}

        <div className="ov-col">
          {data.agenda && (
            <section className="panel">
              <div className="ov-head"><h2>Agenda de hoje</h2><Link to="/agenda" className="btn">Abrir agenda</Link></div>
              {data.agenda.today.length === 0 && <p className="muted">Nada agendado para hoje.</p>}
              <ul className="ov-list">
                {data.agenda.today.map((e) => (
                  <li key={e.id}><span>{KIND_ICON[e.kind] ?? '•'} <b>{e.time ?? '—'}</b> {e.title}</span><span className="muted">{[e.clientName, e.city].filter(Boolean).join(' · ')}</span></li>
                ))}
              </ul>
            </section>
          )}
          {data.lots && (
            <section className="panel">
              <div className="ov-head"><h2>Produção</h2><Link to="/lotes" className="btn">Abrir lotes</Link></div>
              <div className="ov-mini">
                <Link to="/lotes"><b>{data.lots.waiting}</b> aguardando liberação</Link>
                <Link to="/lotes"><b>{data.lots.released}</b> liberados</Link>
                <Link to="/lotes"><b>{data.lots.producing}</b> em produção</Link>
                <Link to="/lotes" className={data.lots.issues ? 'warn' : ''}><b>{data.lots.issues}</b> com pendências</Link>
              </div>
            </section>
          )}
        </div>

        {b && b.lateList.length > 0 && (
          <section className="panel">
            <div className="ov-head"><h2>Atrasados</h2><Link to="/quadro?filtro=atrasados" className="btn">Ver todos ({b.late})</Link></div>
            <ul className="ov-list">
              {b.lateList.map((c) => (
                <li key={c.id}><Link to={`/quadro?cartao=${c.id}`}>#{c.number} {c.title}</Link><span className="muted">{c.column} · entrega {c.dueDate ? dmy(c.dueDate) : '—'}</span></li>
              ))}
            </ul>
          </section>
        )}
        {b && b.stalledList.length > 0 && (
          <section className="panel">
            <div className="ov-head"><h2>Parados há mais tempo</h2></div>
            <ul className="ov-list">
              {b.stalledList.map((c) => (
                <li key={c.id}><Link to={`/quadro?cartao=${c.id}`}>#{c.number} {c.title}</Link><span className="muted">{c.column} · há {days(c.enteredAt)} dias</span></li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
