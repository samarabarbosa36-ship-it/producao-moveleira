import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { Avatar, BoardData, Column, Person } from './common';

/** Configurar o quadro: equipe (com funções), colunas e importação do Trello. */
export default function BoardSetup() {
  const { data, error, loading, reload } = useLoad<BoardData>(() => api.get('/board'), []);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  async function act(fn: () => Promise<unknown>, ok?: string) {
    try {
      await fn();
      setErr(null);
      setMsg(ok ?? null);
      await reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Colunas e equipe do quadro</h1>
          <p className="muted">Quem é quem na empresa, as etapas do quadro e a importação do Trello.</p>
        </div>
        <Link className="btn" to="/quadro">← Quadro</Link>
      </div>
      <ErrorBox error={error ?? err} />
      {msg && <div className="alert ok">{msg}</div>}
      <Loading show={loading && !data} />
      {data && (
        <div className="setup-grid">
          <Team data={data} act={act} />
          <div>
            <Columns data={data} act={act} />
            <TrelloImport onDone={(m) => act(async () => undefined, m)} />
          </div>
        </div>
      )}
    </div>
  );
}

type Act = (fn: () => Promise<unknown>, ok?: string) => Promise<void>;

function Team({ data, act }: { data: BoardData; act: Act }) {
  const [edit, setEdit] = useState<Person | 'new' | null>(null);
  const [bulk, setBulk] = useState(false);
  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Equipe <span className="muted small">{data.team.filter((p) => p.active).length} pessoas</span></h2>
        <div className="row">
          <button onClick={() => act(async () => { const r = await api.post('/board/team/ligar-logins'); return r; }, 'Logins ligados pelo nome. Confira na lista quem ficou sem login.')} title="Liga cada pessoa ao login do sistema com o mesmo nome">Ligar aos logins</button>
          <button onClick={() => setBulk(true)}>Colar lista</button>
          <button className="primary" onClick={() => setEdit('new')}>+ Pessoa</button>
        </div>
      </div>
      <p className="muted small">Não precisa ter login no sistema: montadores e marketing também entram, para aparecer nos cartões. Vendedor e projetista aparecem nas listas do cartão pela função.</p>
      <table className="tbl">
        <tbody>
          {data.team.map((p) => (
            <tr key={p.id} className={`clickable${p.active ? '' : ' muted'}`} onClick={() => setEdit(p)}>
              <td style={{ width: 34 }}><Avatar name={p.name} /></td>
              <td>
                <strong>{p.name}</strong>{!p.active && ' (inativo)'}
                <div className="muted small">
                  {p.phone ? `WhatsApp ${p.phone.replace(/^55(\d{2})(\d+)(\d{4})$/, '($1) $2-$3')}` : 'sem WhatsApp'} · {p.user ? `login ${p.user.name}` : 'sem login'}
                </div>
              </td>
              <td>{p.functions.map((f) => <span key={f} className="badge" style={{ marginRight: 4 }}>{data.functions[f] ?? f}</span>)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {edit && <PersonModal p={edit === 'new' ? null : edit} fns={data.functions} team={data.team} onClose={() => setEdit(null)} act={act} />}
      {bulk && <BulkModal onClose={() => setBulk(false)} act={act} />}
    </div>
  );
}

function PersonModal({ p, fns, team, onClose, act }: { p: Person | null; fns: Record<string, string>; team: Person[]; onClose: () => void; act: Act }) {
  const [name, setName] = useState(p?.name ?? '');
  const [sel, setSel] = useState<string[]>(p?.functions ?? []);
  const [active, setActive] = useState(p?.active ?? true);
  const [phone, setPhone] = useState(p?.phone ? p.phone.replace(/^55/, '') : '');
  const [userId, setUserId] = useState(p?.userId ?? '');
  const [into, setInto] = useState('');
  const logins = useLoad<{ id: string; name: string; email: string; teamMember: { id: string } | null }[]>(() => api.get('/board/logins'), []);
  const body = { name, functions: sel, phone, userId: userId || null };
  const save = () => act(() => (p ? api.patch(`/board/team/${p.id}`, { ...body, active }) : api.post('/board/team', body))).then(onClose);
  const merge = () => {
    const target = team.find((t) => t.id === into);
    if (!p || !target || !window.confirm(`Juntar "${p.name}" com "${target.name}"? Os cartões de ${p.name} passam para ${target.name} e "${p.name}" sai da equipe.`)) return;
    act(() => api.post(`/board/team/${p.id}/juntar`, { intoId: into }), `${p.name} foi juntado com ${target.name}.`).then(onClose);
  };
  return (
    <Modal title={p ? p.name : 'Nova pessoa'} onClose={onClose} actions={<><button onClick={onClose}>Cancelar</button><button className="primary" disabled={!name.trim()} onClick={save}>Salvar</button></>}>
      <label className="f">Nome<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
      <p className="small muted" style={{ marginBottom: 4 }}>Funções (pode marcar várias)</p>
      <div className="fn-grid">
        {Object.entries(fns).map(([k, v]) => (
          <label key={k} className="row small" style={{ alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={sel.includes(k)} onChange={(e) => setSel(e.target.checked ? [...sel, k] : sel.filter((x) => x !== k))} /> {v}
          </label>
        ))}
      </div>
      <div className="form-grid two" style={{ marginTop: 12 }}>
        <label className="f">WhatsApp (DDD + número)<input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="38 99999-9999" inputMode="tel" /></label>
        <label className="f">Login no sistema (recebe os avisos no sino)
          <select value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">— sem login —</option>
            {(logins.data ?? []).filter((u) => !u.teamMember || u.teamMember.id === p?.id || u.id === userId).map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
          </select>
        </label>
      </div>
      {p && (
        <div className="row small" style={{ alignItems: 'center', gap: 6, marginTop: 12 }}>
          <span className="muted">Pessoa repetida (ex.: veio do Trello com outro nome)? Juntar com</span>
          <select value={into} onChange={(e) => setInto(e.target.value)} style={{ width: 'auto' }}>
            <option value="">—</option>
            {team.filter((t) => t.id !== p.id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <button disabled={!into} onClick={merge}>Juntar</button>
        </div>
      )}
      {p && <label className="row small" style={{ alignItems: 'center', gap: 6, marginTop: 10 }}><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Ativo (desmarque quem saiu da empresa; os cartões antigos continuam com o nome)</label>}
    </Modal>
  );
}

function BulkModal({ onClose, act }: { onClose: () => void; act: Act }) {
  const [text, setText] = useState('');
  const save = () => act(async () => {
    const r = await api.post('/board/team/varios', { text });
    if (r.skipped.length) throw new Error(`Linhas não entendidas: ${r.skipped.join(' | ')}`);
  }, 'Equipe atualizada.').then(onClose);
  return (
    <Modal title="Colar a lista da equipe" onClose={onClose} actions={<><button onClick={onClose}>Cancelar</button><button className="primary" disabled={!text.trim()} onClick={save}>Cadastrar</button></>}>
      <p className="small muted">Uma pessoa por linha, nome e funções separados por dois-pontos. Quem já existe só ganha as funções novas.</p>
      <textarea rows={12} style={{ width: '100%' }} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Vittor: projetista\nPablo: chefe, chefe de produção, vendedor\nMarcus Tulio: montador, eletricista'} />
    </Modal>
  );
}

function Columns({ data, act }: { data: BoardData; act: Act }) {
  const [edit, setEdit] = useState<Column | 'new' | null>(null);
  const team = new Map(data.team.map((p) => [p.id, p]));
  const count = (id: string) => data.cards.filter((c) => c.columnId === id).length;
  const moveCol = (i: number, d: number) => {
    const ids = data.columns.map((c) => c.id);
    const [x] = ids.splice(i, 1);
    ids.splice(i + d, 0, x);
    act(() => api.put('/board/columns/order', { ids }));
  };
  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Colunas (etapas)</h2>
        <button className="primary" onClick={() => setEdit('new')}>+ Coluna</button>
      </div>
      <table className="tbl">
        <tbody>
          {data.columns.map((c, i) => (
            <tr key={c.id}>
              <td style={{ width: 60, whiteSpace: 'nowrap' }}>
                <button className="link" disabled={i === 0} onClick={() => moveCol(i, -1)} aria-label="Subir">▲</button>{' '}
                <button className="link" disabled={i === data.columns.length - 1} onClick={() => moveCol(i, 1)} aria-label="Descer">▼</button>
              </td>
              <td className="clickable" onClick={() => setEdit(c)}>
                <strong>{c.name}</strong> {c.done && <span className="badge ok">concluídos</span>}{c.sale && <span className="badge ok">💰 venda fechada</span>}{c.lost && <span className="badge">perdidos</span>}
                <div className="muted small">{c.ownerIds.map((id) => team.get(id)?.name).filter(Boolean).join(', ') || 'sem responsável'}</div>
                {(c.autoStages.length > 0 || c.required.length > 0 || c.maxDays != null) && (
                  <div className="small" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 3 }}>
                    {c.autoStages.map((s) => <span key={s} className="badge" title="O cartão vem sozinho para cá quando isso acontece">⚡ {data.autoStages[s] ?? s}</span>)}
                    {c.required.length > 0 && <span className="badge warn" title={c.required.map((f) => data.requiredFields[f] ?? f).join(', ')}>obrigatórios: {c.required.length}</span>}
                    {c.maxDays != null && <span className="badge">⏱ até {c.maxDays} dias</span>}
                  </div>
                )}
              </td>
              <td className="num muted small">{count(c.id)} cartões</td>
            </tr>
          ))}
        </tbody>
      </table>
      {edit && <ColumnModal col={edit === 'new' ? null : edit} data={data} onClose={() => setEdit(null)} act={act} />}
    </div>
  );
}

function ColumnModal({ col, data, onClose, act }: { col: Column | null; data: BoardData; onClose: () => void; act: Act }) {
  const team = data.team;
  const [name, setName] = useState(col?.name ?? '');
  const [owners, setOwners] = useState<string[]>(col?.ownerIds ?? []);
  const [done, setDone] = useState(col?.done ?? false);
  const [sale, setSale] = useState(col?.sale ?? false);
  const [lost, setLost] = useState(col?.lost ?? false);
  const [auto, setAuto] = useState<string[]>(col?.autoStages ?? []);
  const [required, setRequired] = useState<string[]>(col?.required ?? []);
  const [maxDays, setMaxDays] = useState(col?.maxDays != null ? String(col.maxDays) : '');
  const toggle = (list: string[], set: (v: string[]) => void, k: string, on: boolean) => set(on ? [...list, k] : list.filter((x) => x !== k));
  const usedBy = (stage: string) => data.columns.find((c) => c.id !== col?.id && c.autoStages.includes(stage))?.name;
  const body = { name, ownerIds: owners, done, sale, lost, autoStages: auto, required, maxDays: maxDays.trim() ? Number(maxDays) : null };
  const save = () => act(() => (col ? api.patch(`/board/columns/${col.id}`, body) : api.post('/board/columns', body))).then(onClose);
  return (
    <Modal title={col ? `Coluna "${col.name}"` : 'Nova coluna'} onClose={onClose}
      actions={<>
        {col && <button className="danger" style={{ marginRight: 'auto' }} onClick={() => window.confirm(`Tirar a coluna "${col.name}" do quadro? Ela precisa estar vazia.`) && act(() => api.patch(`/board/columns/${col.id}`, { archived: true })).then(onClose)}>Tirar do quadro</button>}
        <button onClick={onClose}>Cancelar</button><button className="primary" disabled={!name.trim()} onClick={save}>Salvar</button>
      </>}>
      <label className="f">Nome<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
      <p className="small muted" style={{ marginBottom: 4 }}>Responsáveis pela etapa</p>
      <div className="fn-grid">
        {team.filter((p) => p.active || owners.includes(p.id)).map((p) => (
          <label key={p.id} className="row small" style={{ alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={owners.includes(p.id)} onChange={(e) => setOwners(e.target.checked ? [...owners, p.id] : owners.filter((x) => x !== p.id))} /> {p.name}
          </label>
        ))}
      </div>
      <label className="row small" style={{ alignItems: 'center', gap: 6, marginTop: 10 }}>
        <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} /> Coluna de concluídos (o cartão que entra ganha a data de conclusão e conta no mês)
      </label>
      <label className="row small" style={{ alignItems: 'center', gap: 6, marginTop: 6 }}>
        <input type="checkbox" checked={sale} onChange={(e) => setSale(e.target.checked)} /> Venda fechada: o cartão que entra aqui (ou em qualquer coluna depois desta) conta como vendido no Painel de vendas
      </label>
      {sale && data.columns.some((c) => c.sale && c.id !== col?.id) && <p className="small muted" style={{ margin: '2px 0 0 22px' }}>Hoje é “{data.columns.find((c) => c.sale && c.id !== col?.id)!.name}”; marcar aqui tira de lá.</p>}
      <label className="row small" style={{ alignItems: 'center', gap: 6, marginTop: 6 }}>
        <input type="checkbox" checked={lost} onChange={(e) => setLost(e.target.checked)} /> Perdidos/declinados: não conta como negociação nem venda
      </label>
      <h3 style={{ margin: '16px 0 4px' }}>⚡ Mover sozinho para esta coluna quando…</h3>
      <p className="small muted" style={{ margin: '0 0 6px' }}>Vale para cartões ligados a um projeto do Dinabox. O cartão só anda para frente (menos quando o projeto é recusado).</p>
      <div className="fn-grid">
        {Object.entries(data.autoStages).map(([k, label]) => {
          const other = usedBy(k);
          return (
            <label key={k} className="row small" style={{ alignItems: 'flex-start', gap: 6, flexWrap: 'nowrap' }} title={other ? `Hoje está na coluna "${other}"; marcar aqui tira de lá.` : undefined}>
              <input type="checkbox" checked={auto.includes(k)} onChange={(e) => toggle(auto, setAuto, k, e.target.checked)} style={{ marginTop: 2 }} /> <span>{label}{other && !auto.includes(k) && <span className="muted"> (em {other})</span>}</span>
            </label>
          );
        })}
      </div>
      <h3 style={{ margin: '16px 0 4px' }}>Campos obrigatórios para entrar</h3>
      <div className="fn-grid">
        {Object.entries(data.requiredFields).map(([k, label]) => (
          <label key={k} className="row small" style={{ alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={required.includes(k)} onChange={(e) => toggle(required, setRequired, k, e.target.checked)} /> {label}
          </label>
        ))}
      </div>
      <label className="f" style={{ marginTop: 14, maxWidth: 260 }}>Avisar “parado” depois de quantos dias?
        <input type="number" min={1} placeholder="sem limite" value={maxDays} onChange={(e) => setMaxDays(e.target.value)} />
      </label>
    </Modal>
  );
}

function TrelloImport({ onDone }: { onDone: (msg: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<'abertos' | 'tudo'>('abertos');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function run() {
    if (!file) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('modo', mode);
      const r = await api.upload('/board/importar-trello', form);
      setErr(null);
      onDone(`Trello importado: ${r.cards} cartões, ${r.columns} colunas, ${r.checklists} checklists, ${r.comments} comentários e ${r.attachments} anexos (como link).${r.skipped ? ` ${r.skipped} cartões já tinham vindo antes e foram pulados.` : ''}${r.people ? ` ${r.people} pessoas do Trello não estavam na equipe e foram criadas sem função.` : ''}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="panel">
      <h2>Importar do Trello</h2>
      <p className="muted small">No Trello: menu do quadro › Imprimir, exportar e compartilhar › Exportar como JSON. Cadastre a equipe antes, para os cartões já virem com projetista e vendedor. Pode importar de novo: o que já veio é pulado.</p>
      <ErrorBox error={err} />
      <div className="row" style={{ alignItems: 'center' }}>
        <input type="file" accept=".json,application/json" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <select value={mode} onChange={(e) => setMode(e.target.value as any)}>
          <option value="abertos">Só os cartões em aberto</option>
          <option value="tudo">Também os concluídos antigos (histórico)</option>
        </select>
        <button className="primary" disabled={!file || busy} onClick={run}>{busy ? 'Importando…' : 'Importar'}</button>
      </div>
    </div>
  );
}
