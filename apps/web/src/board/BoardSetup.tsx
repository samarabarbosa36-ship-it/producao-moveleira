import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { StageDays } from './StageDays';
import { api } from '../api';
import { useAuth } from '../auth';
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
            <ApprovePassword />
            <Columns data={data} act={act} />
            <StageDays data={data} act={act} />
            <TrelloImport onDone={(m) => act(async () => undefined, m)} />
            <TrelloFiles />
          </div>
        </div>
      )}
    </div>
  );
}

type Act = (fn: () => Promise<unknown>, ok?: string) => Promise<void>;

type ApproveInfo = { active: boolean; updatedAt: string | null; updatedBy: string | null };

/** Senha do botão APROVAR dos cartões. Todos veem se está ligada; só o administrador cria, troca ou desliga. */
function ApprovePassword() {
  const { can } = useAuth();
  const admin = can('users.manage');
  const st = useLoad<ApproveInfo>(() => api.get('/board/senha-aprovacao'), []);
  const [edit, setEdit] = useState(false);
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const s = st.data;
  async function save() {
    if (p1 !== p2) return setErr('As duas senhas não são iguais.');
    try {
      st.setData(await api.put<ApproveInfo>('/board/senha-aprovacao', { password: p1 }));
      setEdit(false); setP1(''); setP2(''); setErr(null);
      setMsg('Senha salva. Passe a senha só para quem pode aprovar.');
    } catch (e) { setErr((e as Error).message); }
  }
  async function remove() {
    if (!window.confirm('Desligar a senha de aprovação? Os cartões voltam a andar livremente (para frente e para trás).')) return;
    try { st.setData(await api.del<ApproveInfo>('/board/senha-aprovacao')); setMsg(null); setErr(null); } catch (e) { setErr((e as Error).message); }
  }
  return (
    <div className="panel">
      <h2>Botão APROVAR dos cartões</h2>
      <p className="small muted">Com a senha criada, os cartões das colunas marcadas com <strong>“precisa de APROVAR”</strong> (abra a coluna abaixo para marcar) mostram o botão verde <strong>APROVAR</strong>. Quem sabe a senha aprova, e só então o cartão pode ir para a próxima etapa. Nas outras colunas o cartão anda livre para a direita. O cartão só anda <strong>para a direita</strong> e <strong>não volta</strong> para a esquerda, nem com o administrador. Para corrigir um engano: desligue a senha, mova o cartão e crie a senha de novo. Sem senha, o quadro funciona como antes.</p>
      {err && <div className="alert err">{err}</div>}
      {msg && <div className="alert ok">{msg}</div>}
      {s && !edit && (
        <p className="small">
          {s.active
            ? <>✅ <strong>Ligado.</strong> Senha criada{s.updatedBy ? ` por ${s.updatedBy}` : ''}{s.updatedAt ? ` em ${new Date(s.updatedAt).toLocaleDateString('pt-BR')}` : ''}.</>
            : <>Desligado: ainda não há senha.</>}
          {admin && <> <button className="link" onClick={() => { setEdit(true); setMsg(null); }}>{s.active ? 'trocar a senha' : 'criar a senha'}</button>{s.active && <> · <button className="link" onClick={remove}>desligar</button></>}</>}
          {!admin && <span className="muted"> Só o administrador cria ou troca a senha.</span>}
        </p>
      )}
      {admin && edit && (
        <div>
          <label className="f">Nova senha<input type="password" value={p1} onChange={(e) => setP1(e.target.value)} autoComplete="new-password" /></label>
          <label className="f">Repita a senha<input type="password" value={p2} onChange={(e) => setP2(e.target.value)} autoComplete="new-password" onKeyDown={(e) => e.key === 'Enter' && p1 && save()} /></label>
          <div className="row" style={{ gap: 6, marginTop: 8 }}>
            <button className="primary" disabled={p1.length < 4 || !p2} onClick={save}>Salvar senha</button>
            <button onClick={() => { setEdit(false); setP1(''); setP2(''); setErr(null); }}>✕ Cancelar</button>
          </div>
          <p className="muted small" style={{ margin: '6px 0 0' }}>Pelo menos 4 caracteres. A senha fica guardada embaralhada (ninguém consegue ver depois, nem o administrador).</p>
        </div>
      )}
    </div>
  );
}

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
    <Modal title={p ? p.name : 'Nova pessoa'} onClose={onClose} actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={!name.trim()} onClick={save}>💾 Salvar</button></>}>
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
    <Modal title="Colar a lista da equipe" onClose={onClose} actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={!text.trim()} onClick={save}>✓ Cadastrar</button></>}>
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
                <strong>{c.name}</strong> {c.done && <span className="badge ok">concluídos</span>}{c.sale && <span className="badge ok">💰 venda fechada</span>}{c.lost && <span className="badge">perdidos</span>}{c.queue && <span className="badge ok">fila separada{c.queueFromColumnId ? ` ← ${data.columns.find((x) => x.id === c.queueFromColumnId)?.name ?? ''}` : ''}</span>}{c.queue && (c.reviewerIds?.length ?? 0) > 0 && <span className="badge">aprova: {data.team.filter((p) => c.reviewerIds!.includes(p.id)).map((p) => p.name.split(' ')[0]).join(', ')}</span>}{c.approval && <span className="badge ok">✓ precisa de APROVAR</span>}{c.phase && <span className="badge">{c.phase}</span>}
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
  const [approval, setApproval] = useState(col?.approval ?? false);
  const [phase, setPhase] = useState(col?.phase ?? '');
  const [fromCol, setFromCol] = useState(col?.queueFromColumnId ?? '');
  const [reviewers, setReviewers] = useState<string[]>(col?.reviewerIds ?? []);
  const [queue, setQueue] = useState(col?.queue ?? false);
  const [auto, setAuto] = useState<string[]>(col?.autoStages ?? []);
  const [required, setRequired] = useState<string[]>(col?.required ?? []);
  const [maxDays, setMaxDays] = useState(col?.maxDays != null ? String(col.maxDays) : '');
  const toggle = (list: string[], set: (v: string[]) => void, k: string, on: boolean) => set(on ? [...list, k] : list.filter((x) => x !== k));
  const usedBy = (stage: string) => (queue ? undefined : data.columns.find((c) => c.id !== col?.id && !c.queue && c.autoStages.includes(stage))?.name);
  const body = { name, ownerIds: owners, done: !queue && done, sale: !queue && sale, lost: !queue && lost, approval: !queue && approval, phase: phase.trim() || null, queue, queueFromColumnId: queue ? fromCol || null : null, reviewerIds: queue ? reviewers : [], autoStages: auto, required, maxDays: maxDays.trim() ? Number(maxDays) : null };
  const save = () => act(() => (col ? api.patch(`/board/columns/${col.id}`, body) : api.post('/board/columns', body))).then(onClose);
  return (
    <Modal title={col ? `Coluna "${col.name}"` : 'Nova coluna'} onClose={onClose}
      actions={<>
        {col && <button className="danger" style={{ marginRight: 'auto' }} onClick={() => window.confirm(`Tirar a coluna "${col.name}" do quadro? Ela precisa estar vazia.`) && act(() => api.patch(`/board/columns/${col.id}`, { archived: true })).then(onClose)}>Tirar do quadro</button>}
        <button onClick={onClose}>✕ Cancelar</button><button className="primary" disabled={!name.trim()} onClick={save}>💾 Salvar</button>
      </>}>
      <label className="f">Nome<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="f">Fase do quadro <span className="muted small">(título e cor; colunas seguidas com a mesma fase ficam juntas)</span>
        <input list="fases-quadro" value={phase} onChange={(e) => setPhase(e.target.value)} placeholder="ex.: ETAPA DE PRODUÇÃO" />
        <datalist id="fases-quadro">{[...new Set(data.columns.map((c) => c.phase).filter(Boolean))].map((p) => <option key={p!} value={p!} />)}</datalist>
      </label>
      <p className="small muted" style={{ marginBottom: 4 }}>Responsáveis pela etapa</p>
      <div className="fn-grid">
        {team.filter((p) => p.active || owners.includes(p.id)).map((p) => (
          <label key={p.id} className="row small" style={{ alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={owners.includes(p.id)} onChange={(e) => setOwners(e.target.checked ? [...owners, p.id] : owners.filter((x) => x !== p.id))} /> {p.name}
          </label>
        ))}
      </div>
      <label className="row small queue-opt" style={{ alignItems: 'flex-start', gap: 6, marginTop: 10, flexWrap: 'nowrap' }}>
        <input type="checkbox" checked={queue} onChange={(e) => setQueue(e.target.checked)} style={{ marginTop: 2 }} />
        <span><b>Fila separada</b> (ex.: Caderno de montagem): no evento marcado abaixo, o cartão do projeto ganha uma <b>cópia</b> aqui e continua andando no quadro.
        A cópia não vai para frente nem para trás: quando fica pronta, vai para a pastinha verde “Prontos” da fila.</span>
      </label>
      {queue && <>
        <label className="f" style={{ marginTop: 10 }}>Criar a cópia quando o cartão do projeto entrar em
          <select value={fromCol} onChange={(e) => setFromCol(e.target.value)}>
            <option value="">— só pelos eventos abaixo —</option>
            {data.columns.filter((c) => !c.queue && c.id !== col?.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <p className="small muted" style={{ margin: '10px 0 4px' }}>Quem aprova o que ficou pronto (recebe o WhatsApp obrigatório quando clicam em Concluído). Ninguém marcado = botão “Pronto” direto.</p>
        <div className="fn-grid">
          {data.team.filter((p) => p.active || reviewers.includes(p.id)).map((p) => (
            <label key={p.id} className="row small" style={{ alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={reviewers.includes(p.id)} onChange={(e) => setReviewers(e.target.checked ? [...reviewers, p.id] : reviewers.filter((x) => x !== p.id))} /> {p.name}{!p.phone && <span className="muted"> (sem WhatsApp)</span>}
            </label>
          ))}
        </div>
      </>}
      {!queue && <>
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
      <label className="row small" style={{ alignItems: 'center', gap: 6, marginTop: 6 }}>
        <input type="checkbox" checked={approval} onChange={(e) => setApproval(e.target.checked)} /> Precisa de APROVAR (senha) para o cartão sair desta coluna para a direita
      </label>
      </>}
      <h3 style={{ margin: '16px 0 4px' }}>{queue ? '⚡ Criar a cópia nesta fila quando…' : '⚡ Mover sozinho para esta coluna quando…'}</h3>
      <p className="small muted" style={{ margin: '0 0 6px' }}>{queue
        ? 'Vale para cartões ligados a um projeto do Dinabox. Para o Caderno de montagem, marque "Aprovado pelos chefes". Projetos já aprovados: abra o cartão e use "Mandar para a fila".'
        : 'Vale para cartões ligados a um projeto do Dinabox. O cartão só anda para frente (menos quando o projeto é recusado).'}</p>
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

type SyncResult = { at: string; cards: number; moved: number; updated: number; comments: number; attachments: number; checks: number; columns: number; downloaded: number; error?: string };
type TrelloStatus = {
  configured: boolean; apiKey: string | null; memberName: string | null; pending: number; failed: number; done: number;
  sync: { boardId: string | null; boardName: string | null; enabled: boolean; minutes: number; lastAt: string | null; last: SyncResult | null } | null;
};

function syncText(r: SyncResult) {
  if (r.error) return `erro: ${r.error}`;
  const parts = [
    r.cards && `${r.cards} cartão(ões) novo(s)`, r.moved && `${r.moved} movido(s)`, r.updated && `${r.updated} alterado(s)`,
    r.comments && `${r.comments} comentário(s)`, r.attachments && `${r.attachments} anexo(s)`, r.checks && `${r.checks} item(ns) de checklist`,
    r.columns && `${r.columns} coluna(s) nova(s)`, r.downloaded && `${r.downloaded} arquivo(s) baixado(s)`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'nada mudou no Trello';
}

/** Sincronização: o sistema busca as novidades do quadro do Trello de tempos em tempos (só do Trello para cá). */
function TrelloSync({ s, onChange }: { s: TrelloStatus; onChange: (s: TrelloStatus) => void }) {
  const [boards, setBoards] = useState<{ id: string; name: string }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [minutes, setMinutes] = useState(String(s.sync?.minutes ?? 5));
  const sync = s.sync!;
  const patch = async (body: object) => {
    try { onChange(await api.patch<TrelloStatus>('/board/trello/sincronizar', body)); setErr(null); } catch (e) { setErr((e as Error).message); }
  };
  async function now() {
    setBusy(true);
    try { await api.post('/board/trello/sincronizar', {}); onChange(await api.get<TrelloStatus>('/board/trello/anexos')); setErr(null); }
    catch (e) { setErr((e as Error).message); onChange(await api.get<TrelloStatus>('/board/trello/anexos')); }
    finally { setBusy(false); }
  }
  return (
    <div style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 10 }}>
      <h3 style={{ margin: '0 0 4px' }}>Sincronizar com o Trello</h3>
      <p className="small muted" style={{ margin: '0 0 8px' }}>Enquanto a equipe ainda usa o Trello, o sistema busca sozinho o que mudar lá: cartões novos, troca de lista, título, descrição, prazo, etiquetas, checklist, comentários e anexos. Só vem do Trello para cá; o que alguém mudar aqui não é desfeito.</p>
      {err && <div className="alert err">{err}</div>}
      <div className="row small" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        Quadro:{' '}
        {boards ? (
          <select value={sync.boardId ?? ''} onChange={(e) => patch({ boardId: e.target.value || null })}>
            <option value="">— escolher —</option>
            {boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        ) : (
          <><strong>{sync.boardName ?? 'nenhum'}</strong> <button className="link" onClick={async () => { try { setBoards(await api.get('/board/trello/quadros')); } catch (e) { setErr((e as Error).message); } }}>{sync.boardId ? 'trocar' : 'escolher'}</button></>
        )}
      </div>
      {sync.boardId && (
        <>
          <label className="row small" style={{ alignItems: 'center', gap: 6, marginTop: 8 }}>
            <input type="checkbox" checked={sync.enabled} onChange={(e) => patch({ enabled: e.target.checked, minutes: Number(minutes) || 5 })} />
            Buscar sozinho a cada
            <input type="number" min={2} max={1440} value={minutes} style={{ width: 70 }} onChange={(e) => setMinutes(e.target.value)} onBlur={() => Number(minutes) !== sync.minutes && patch({ minutes: Number(minutes) })} />
            minutos
          </label>
          <div className="row small" style={{ gap: 8, alignItems: 'center', marginTop: 8 }}>
            <button disabled={busy} onClick={now}>{busy ? 'Sincronizando…' : 'Sincronizar agora'}</button>
            {sync.lastAt && <span className="muted">Última: {new Date(sync.lastAt).toLocaleString('pt-BR')}{sync.last ? ` · ${syncText(sync.last)}` : ''}</span>}
          </div>
        </>
      )}
    </div>
  );
}

/** Anexos do Trello: o administrador cola a chave e o token aqui (nunca no chat), e o sistema baixa os arquivos para dentro dos cartões. */
function TrelloFiles() {
  const st = useLoad<TrelloStatus>(() => api.get('/board/trello/anexos'), []);
  const [key, setKey] = useState('');
  const [token, setToken] = useState('');
  const [edit, setEdit] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [run, setRun] = useState<{ done: number; errors: { fileName: string; error: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);
  const s = st.data;

  async function save() {
    try {
      st.setData(await api.put<TrelloStatus>('/board/trello/acesso', { apiKey: key, token }));
      setKey(''); setToken(''); setEdit(false); setErr(null);
    } catch (e) { setErr((e as Error).message); }
  }
  async function download() {
    setBusy(true); stop.current = false; setErr(null);
    const acc = { done: 0, errors: [] as { fileName: string; error: string }[] };
    setRun({ ...acc });
    try {
      for (;;) {
        const r = await api.post<TrelloStatus & { downloaded: number; errors: { fileName: string; error: string }[] }>('/board/trello/anexos/baixar', { limit: 5 });
        acc.done += r.downloaded; acc.errors.push(...r.errors);
        setRun({ done: acc.done, errors: [...acc.errors] });
        st.setData(r);
        if (r.pending === 0 || stop.current || (r.downloaded === 0 && r.errors.length === 0)) break;
      }
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }
  const tokenUrl = /^[0-9a-f]{32}$/i.test(key.trim())
    ? `https://trello.com/1/authorize?expiration=never&scope=read&response_type=token&name=${encodeURIComponent('Paracatu Madeiras Production')}&key=${key.trim()}`
    : null;

  return (
    <div className="panel">
      <h2>Trello: anexos e sincronização</h2>
      <p className="small muted">Os PDFs e fotos dos cartões vieram como link do Trello (só abrem logado lá). Com a chave e o token da sua conta do Trello, o sistema baixa os arquivos para dentro dos cartões.</p>
      {err && <div className="alert err">{err}</div>}
      {s && s.configured && !edit && (
        <p className="small">Conectado como <strong>{s.memberName ?? '—'}</strong> (chave {s.apiKey}). <button className="link" onClick={() => setEdit(true)}>trocar</button> · <button className="link" onClick={async () => window.confirm('Apagar a chave e o token do Trello do sistema?') && st.setData(await api.del('/board/trello/acesso'))}>apagar</button></p>
      )}
      {s && (!s.configured || edit) && (
        <div className="trello-keys">
          <ol className="small" style={{ paddingLeft: 18, margin: '0 0 8px' }}>
            <li>Entre em <a href="https://trello.com/power-ups/admin" target="_blank" rel="noreferrer">trello.com/power-ups/admin</a> (logado no Trello), crie uma integração (“Novo”) e abra “Chave de API”. Copie a <strong>chave</strong>.</li>
            <li>Cole a chave abaixo e clique em <strong>Gerar token</strong>; no Trello, clique em “Permitir” e copie o token que aparece.</li>
            <li>Cole o token abaixo e salve. O token fica guardado criptografado no servidor e não aparece mais na tela.</li>
          </ol>
          <label className="f">Chave (API key)<input value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} /></label>
          <div className="row small" style={{ margin: '4px 0 8px' }}>
            {tokenUrl ? <a href={tokenUrl} target="_blank" rel="noreferrer">Gerar token →</a> : <span className="muted">Gerar token (cole a chave primeiro)</span>}
          </div>
          <label className="f">Token<input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} /></label>
          <div className="row" style={{ gap: 6, marginTop: 8 }}>
            <button className="primary" disabled={!key.trim() || !token.trim()} onClick={save}>Salvar e testar</button>
            {edit && <button onClick={() => setEdit(false)}>✕ Cancelar</button>}
          </div>
        </div>
      )}
      {s && s.configured && (
        <div style={{ marginTop: 8 }}>
          <p className="small" style={{ margin: '0 0 6px' }}>
            <strong>{s.pending}</strong> para baixar · <strong>{s.done}</strong> já no sistema{s.failed ? <> · <span className="warn-text">{s.failed} com erro</span> <button className="link" onClick={async () => st.setData(await api.post('/board/trello/anexos/tentar-de-novo', {}))}>tentar de novo</button></> : null}
          </p>
          {busy ? <button onClick={() => { stop.current = true; }}>Parar</button> : <button className="primary" disabled={!s.pending} onClick={download}>Baixar anexos ({s.pending})</button>}
          {run && (
            <div className="small" style={{ marginTop: 6 }}>
              {busy ? 'Baixando… ' : 'Terminou. '}{run.done} arquivo(s) baixado(s){run.errors.length ? `, ${run.errors.length} com erro` : ''}.
              {run.errors.length > 0 && <ul className="muted" style={{ margin: '4px 0 0', paddingLeft: 18 }}>{run.errors.slice(-8).map((e, i) => <li key={i}>{e.fileName}: {e.error}</li>)}</ul>}
            </div>
          )}
          <TrelloSync s={s} onChange={st.setData} />
        </div>
      )}
    </div>
  );
}
