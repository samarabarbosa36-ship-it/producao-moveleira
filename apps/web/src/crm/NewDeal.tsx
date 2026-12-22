import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { ErrorBox, Modal } from '../ui';
import { ClientSearch, Meta } from './common';

/** Novo atendimento: cliente existente (busca) ou cliente novo, o que ele quer, valor estimado, origem e o primeiro retorno. */
export default function NewDeal({ meta, clientId, clientName, onClose, onDone }: {
  meta: Meta; clientId?: string; clientName?: string; onClose: () => void; onDone?: (d: any) => void;
}) {
  const { can } = useAuth();
  const nav = useNavigate();
  const [client, setClient] = useState<{ id: string; name: string } | null>(clientId ? { id: clientId, name: clientName ?? '' } : null);
  const [novo, setNovo] = useState(!clientId);
  const [f, setF] = useState({ name: '', phone: '', city: '', title: '', value: '', source: '', sellerId: meta.meMemberId ?? '', nextAt: '', nextText: '', stage: 'NOVO' });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  async function save() {
    try {
      const body: any = {
        title: f.title, value: f.value || null, source: f.source || null, sellerId: f.sellerId || null, stage: f.stage,
        nextAt: f.nextAt ? new Date(f.nextAt).toISOString() : null, nextText: f.nextText || null,
      };
      if (client) body.clientId = client.id;
      else body.client = { name: f.name, phone: f.phone, city: f.city, source: f.source || null };
      const d = await api.post('/crm/atendimentos', body);
      if (onDone) onDone(d);
      else nav(`/crm/clientes/${d.clientId}`);
    } catch (e) { setErr((e as Error).message); }
  }
  return (
    <Modal title="Novo atendimento" onClose={onClose} wide
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={!f.title.trim() || (!client && !f.name.trim())} onClick={save}>💾 Salvar</button></>}>
      <ErrorBox error={err} />
      <h3 style={{ marginTop: 0 }}>Cliente</h3>
      {client ? (
        <p>{client.name} {!clientId && <button className="link" onClick={() => setClient(null)}>trocar</button>}</p>
      ) : novo ? (
        <>
          <div className="form-grid three">
            <label className="f">Nome<input autoFocus value={f.name} onChange={(e) => set('name', e.target.value)} /></label>
            <label className="f">WhatsApp<input value={f.phone} onChange={(e) => set('phone', e.target.value)} placeholder="(38) 99999-1234" inputMode="tel" /></label>
            <label className="f">Cidade<input value={f.city} onChange={(e) => set('city', e.target.value)} /></label>
          </div>
          <button className="link small" onClick={() => setNovo(false)}>É cliente que já temos? Buscar</button>
        </>
      ) : (
        <>
          <ClientSearch onPick={(c) => setClient(c)} />
          <button className="link small" onClick={() => setNovo(true)}>Cliente novo</button>
        </>
      )}
      <h3>Atendimento</h3>
      <div className="form-grid two">
        <label className="f">O que o cliente quer<input value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="Cozinha e closet, painel da sala…" /></label>
        {can('board.values') && <label className="f">Valor estimado (R$)<input value={f.value} onChange={(e) => set('value', e.target.value)} inputMode="decimal" placeholder="0,00" /></label>}
        <label className="f">De onde veio
          <input list="crm-sources" value={f.source} onChange={(e) => set('source', e.target.value)} placeholder="Instagram, indicação…" />
          <datalist id="crm-sources">{meta.sources.map((s) => <option key={s} value={s} />)}</datalist>
        </label>
        <label className="f">Vendedor
          <select value={f.sellerId} onChange={(e) => set('sellerId', e.target.value)}>
            <option value="">— ninguém —</option>
            {meta.team.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="f">Etapa
          <select value={f.stage} onChange={(e) => set('stage', e.target.value)}>{meta.openStages.map((s) => <option key={s} value={s}>{meta.stages[s]}</option>)}</select>
        </label>
        <label className="f">Próximo retorno<input type="datetime-local" value={f.nextAt} onChange={(e) => set('nextAt', e.target.value)} /></label>
      </div>
      <label className="f">O que fazer no retorno<input value={f.nextText} onChange={(e) => set('nextText', e.target.value)} placeholder="Ligar para marcar a visita" /></label>
    </Modal>
  );
}
