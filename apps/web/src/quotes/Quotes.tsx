import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { fmtMoney } from '../board/common';

export type QuoteItem = { id?: string; title: string; description: string | null; quantity: number; unitPrice: number; total?: number };
export type Quote = {
  id: string; number: number; status: 'RASCUNHO' | 'ENVIADO' | 'APROVADO' | 'RECUSADO'; expired: boolean;
  client: { id: string; number: number; name: string } | null; deal: { id: string; number: number; title: string; stage: string } | null;
  card: { id: string; number: number; title: string; saleValue: number | null } | null;
  clientName: string; phone: string | null; email: string | null; city: string | null; address: string | null; seller: { id: string; name: string; phone: string | null } | null;
  dinaboxCodes: string[]; validUntil: string | null; deliveryDays: number | null; paymentTerms: string | null; notes: string | null; internalNote: string | null;
  createdBy: string; createdAt: string; updatedAt: string; sentAt: string | null; decidedAt: string | null; decisionNote: string | null;
  items: QuoteItem[]; subtotal: number; discount: number; total: number;
};
export type QuoteConfig = {
  company: { name: string; document: string; phone: string; email: string; address: string; city: string; instagram: string };
  defaults: { validityDays: number; deliveryDays: number | null; paymentTerms: string; notes: string };
};

export const QUOTE_STATUS: Record<Quote['status'], [string, string]> = {
  RASCUNHO: ['Rascunho', ''], ENVIADO: ['Enviado ao cliente', 'info'], APROVADO: ['Aprovado', 'ok'], RECUSADO: ['Recusado', 'err'],
};

/** Orçamentos (CRM): lista, novo orçamento a partir do cliente do CRM ou do projeto do quadro, e dados da empresa na proposta. */
export default function Quotes() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const { data, error, loading } = useLoad<Quote[]>(() => api.get('/orcamentos'), []);
  const [creating, setCreating] = useState(false);
  const [config, setConfig] = useState(false);
  const [q, setQ] = useState('');

  // Vindo do cliente do CRM ou do cartão do quadro: cria e abre.
  const from = params.get('cliente') || params.get('cartao') || params.get('atendimento');
  useEffect(() => {
    if (!from) return;
    const body = { clientId: params.get('cliente'), cardId: params.get('cartao'), dealId: params.get('atendimento'), items: [] };
    api.post<Quote>('/orcamentos', body).then((r) => nav(`/orcamentos/${r.id}`, { replace: true })).catch((e) => alertBox(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from]);
  const [fromErr, alertBox] = useState<string | null>(null);

  const all = data ?? [];
  const month = new Date().toISOString().slice(0, 7);
  const sent = all.filter((x) => x.status === 'ENVIADO');
  const approvedMonth = all.filter((x) => x.status === 'APROVADO' && x.decidedAt?.slice(0, 7) === month);
  const decided = all.filter((x) => x.status === 'APROVADO' || x.status === 'RECUSADO');
  const rate = decided.length ? Math.round((decided.filter((x) => x.status === 'APROVADO').length / decided.length) * 100) : null;
  const list = all.filter((x) => (!status || x.status === status) && (!q || `${x.number} ${x.clientName} ${x.seller?.name ?? ''} ${x.items.map((i) => i.title).join(' ')}`.toLowerCase().includes(q.toLowerCase())));
  const setStatus = (s: string) => setParams(s ? { status: s } : {});

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Orçamentos</h1>
          <p className="muted">Proposta para o cliente com os ambientes, valores, prazo e forma de pagamento. Imprime ou salva em PDF com a logo.</p>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {can('board.setup') && <button onClick={() => setConfig(true)}>Dados da empresa</button>}
          {can('crm.manage') && <button className="primary" onClick={() => setCreating(true)}>Novo orçamento</button>}
        </div>
      </div>
      <ErrorBox error={error || fromErr} />
      {from && !fromErr && <p className="muted">Criando o orçamento…</p>}
      <div className="ov-kpis stock-kpi-row">
        <button className={`ov-kpi${status === 'RASCUNHO' ? ' on' : ''}`} onClick={() => setStatus(status === 'RASCUNHO' ? '' : 'RASCUNHO')}>
          <span className="ov-kpi-v">{all.filter((x) => x.status === 'RASCUNHO').length}</span><span className="ov-kpi-l">Em montagem</span><span className="ov-kpi-h">rascunhos ainda não enviados</span>
        </button>
        <button className={`ov-kpi ${sent.some((x) => x.expired) ? 'warn' : ''}${status === 'ENVIADO' ? ' on' : ''}`} onClick={() => setStatus(status === 'ENVIADO' ? '' : 'ENVIADO')}>
          <span className="ov-kpi-v">{fmtMoney(sent.reduce((a, x) => a + x.total, 0))}</span><span className="ov-kpi-l">Esperando resposta</span><span className="ov-kpi-h">{sent.length} proposta(s){sent.some((x) => x.expired) ? `, ${sent.filter((x) => x.expired).length} vencida(s)` : ''}</span>
        </button>
        <button className={`ov-kpi ok${status === 'APROVADO' ? ' on' : ''}`} onClick={() => setStatus(status === 'APROVADO' ? '' : 'APROVADO')}>
          <span className="ov-kpi-v">{fmtMoney(approvedMonth.reduce((a, x) => a + x.total, 0))}</span><span className="ov-kpi-l">Aprovado este mês</span><span className="ov-kpi-h">{approvedMonth.length} orçamento(s)</span>
        </button>
        <div className="ov-kpi"><span className="ov-kpi-v">{rate == null ? '—' : `${rate}%`}</span><span className="ov-kpi-l">Aprovação</span><span className="ov-kpi-h">dos orçamentos já respondidos</span></div>
      </div>
      <div className="panel" style={{ padding: 0 }}>
        <div className="row" style={{ padding: '12px 16px', gap: 8, alignItems: 'center' }}>
          <input placeholder="Buscar cliente, número, vendedor ou ambiente" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 300 }} />
          {status && <button className="link" onClick={() => setStatus('')}>ver todos</button>}
        </div>
        <Loading show={loading && !data} />
        <table className="tbl">
          <thead><tr><th>Nº</th><th>Cliente</th><th>Ambientes</th><th>Vendedor</th><th className="num">Total</th><th>Situação</th><th>Validade</th></tr></thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.id} className="clickable" onClick={() => nav(`/orcamentos/${x.id}`)}>
                <td><strong>{x.number}</strong></td>
                <td>{x.clientName}{x.city && <span className="muted small"> · {x.city}</span>}</td>
                <td className="small">{x.items.map((i) => i.title).join(', ') || <span className="muted">—</span>}</td>
                <td>{x.seller?.name ?? <span className="muted">—</span>}</td>
                <td className="num">{fmtMoney(x.total)}</td>
                <td><span className={`badge ${QUOTE_STATUS[x.status][1]}`}>{QUOTE_STATUS[x.status][0]}</span>{x.expired && <span className="badge warn" style={{ marginLeft: 4 }}>vencido</span>}</td>
                <td>{x.validUntil ? new Date(`${x.validUntil}T12:00:00`).toLocaleDateString('pt-BR') : ''}</td>
              </tr>
            ))}
            {data && !list.length && <tr><td colSpan={7} className="muted">{all.length ? 'Nenhum orçamento com esse filtro.' : 'Nenhum orçamento ainda.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {creating && <NewQuote onClose={() => setCreating(false)} onCreated={(id) => nav(`/orcamentos/${id}`)} />}
      {config && <ConfigModal onClose={() => setConfig(false)} />}
    </div>
  );
}

/** Novo orçamento: cliente do CRM (busca) ou só o nome. */
function NewQuote({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const found = useLoad<{ rows: { id: string; number: number; name: string; city: string | null; phone: string | null }[] }>(
    () => (q.trim().length >= 2 ? api.get(`/crm/clientes?q=${encodeURIComponent(q.trim())}`) : Promise.resolve({ rows: [] })), [q]);
  async function create(body: object) {
    setErr(null);
    try {
      const r = await api.post<Quote>('/orcamentos', { ...body, items: [] });
      onCreated(r.id);
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  return (
    <Modal title="Novo orçamento" onClose={onClose} actions={<button onClick={onClose}>Cancelar</button>}>
      <label className="f">Cliente do CRM<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, telefone ou cidade" autoFocus /></label>
      <div className="client-search">
        <ul>
          {(found.data?.rows ?? []).slice(0, 8).map((c) => (
            <li key={c.id}><button className="link" onClick={() => create({ clientId: c.id })}><b>{c.name}</b></button> <span className="muted small">nº {c.number}{c.city ? ` · ${c.city}` : ''}</span></li>
          ))}
        </ul>
      </div>
      <p className="muted small">Não está no CRM? Escreva só o nome (dá para completar depois).</p>
      <div className="row" style={{ gap: 6 }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do cliente" style={{ flex: 1 }} />
        <button className="primary" disabled={!name.trim()} onClick={() => create({ clientName: name })}>Criar</button>
      </div>
      <p className="muted small">Também dá para começar pelo projeto no quadro ou pela ficha do cliente no CRM (botão “Fazer orçamento”).</p>
      <ErrorBox error={err} />
    </Modal>
  );
}

function ConfigModal({ onClose }: { onClose: () => void }) {
  const { data } = useLoad<QuoteConfig>(() => api.get('/orcamentos/config'), []);
  const [c, setC] = useState<QuoteConfig | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (data) setC(data); }, [data]);
  async function save() {
    try {
      await api.put('/orcamentos/config', c);
      onClose();
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  if (!c) return null;
  const co = (k: keyof QuoteConfig['company'], label: string) => <label className="f">{label}<input value={c.company[k]} onChange={(e) => setC({ ...c, company: { ...c.company, [k]: e.target.value } })} /></label>;
  return (
    <Modal title="Dados da empresa na proposta" onClose={onClose} wide actions={<><button onClick={onClose}>Cancelar</button><button className="primary" onClick={save}>Salvar</button></>}>
      <div className="form-grid">
        {co('name', 'Nome da empresa')}{co('document', 'CNPJ')}{co('phone', 'Telefone / WhatsApp')}{co('email', 'E-mail')}{co('address', 'Endereço')}{co('city', 'Cidade / UF')}{co('instagram', 'Instagram')}
      </div>
      <h3>Padrão de cada orçamento novo</h3>
      <div className="form-grid">
        <label className="f">Validade (dias)<input type="number" min={1} value={c.defaults.validityDays} onChange={(e) => setC({ ...c, defaults: { ...c.defaults, validityDays: Number(e.target.value) } })} /></label>
        <label className="f">Prazo de entrega (dias úteis)<input type="number" min={1} value={c.defaults.deliveryDays ?? ''} onChange={(e) => setC({ ...c, defaults: { ...c.defaults, deliveryDays: e.target.value ? Number(e.target.value) : null } })} /></label>
      </div>
      <label className="f" style={{ marginTop: 10 }}>Forma de pagamento<textarea rows={2} value={c.defaults.paymentTerms} onChange={(e) => setC({ ...c, defaults: { ...c.defaults, paymentTerms: e.target.value } })} /></label>
      <label className="f" style={{ marginTop: 10 }}>Observações e condições (aparecem no fim da proposta)<textarea rows={4} value={c.defaults.notes} onChange={(e) => setC({ ...c, defaults: { ...c.defaults, notes: e.target.value } })} /></label>
      <p className="muted small">Nada disso é preenchido pelo sistema: escreva os dados reais da empresa. Campo vazio não aparece na proposta.</p>
      <ErrorBox error={err} />
    </Modal>
  );
}

