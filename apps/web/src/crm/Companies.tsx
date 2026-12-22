import { ReactNode, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, getCompany, setCompany } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';

type Co = { id: string; name: string };

/** Ao clicar em CRM: "Qual empresa você quer abrir?" (Paracatu, MD, PHP...). Só aparecem as que a pessoa pode. */
export function CompanyPicker() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const back = params.get('volta') || '/crm';
  const { data, error, loading } = useLoad(() => api.get<Co[]>('/empresas/minhas'), []);
  const cur = getCompany();
  const choose = (c: Co) => { setCompany(c); nav(back, { replace: true }); };
  // Só uma empresa: entra direto.
  useEffect(() => { if (data?.length === 1) choose(data[0]); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="co-pick">
      <h1>Qual empresa você quer abrir?</h1>
      <p className="muted">Cada empresa tem o seu CRM: clientes, atendimentos, retornos e orçamentos separados.</p>
      <ErrorBox error={error} />
      <Loading show={loading} />
      {data && !data.length && <div className="alert warn">Você ainda não tem acesso ao CRM de nenhuma empresa. Peça ao administrador.</div>}
      <div className="co-cards">
        {data?.map((c) => (
          <button key={c.id} className={`co-card${cur?.id === c.id ? ' last' : ''}`} onClick={() => choose(c)}>
            <span className="co-ico">🏢</span>
            <b>{c.name}</b>
            {cur?.id === c.id && <span className="muted small">última aberta</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Telas do CRM: só abrem com uma empresa escolhida (e com acesso). Mostra a empresa no topo com "Trocar". */
export function CompanyGate({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const [cur, setCur] = useState(getCompany());
  const { data } = useLoad(() => api.get<Co[]>('/empresas/minhas'), [cur?.id]);
  useEffect(() => {
    const f = () => setCur(getCompany());
    window.addEventListener('pm-empresa', f);
    return () => window.removeEventListener('pm-empresa', f);
  }, []);
  const back = encodeURIComponent(loc.pathname + loc.search);
  if (!cur) return <Navigate to={`/crm/empresa?volta=${back}`} replace />;
  if (data && !data.some((c) => c.id === cur.id)) { setCompany(null); return <Navigate to={`/crm/empresa?volta=${back}`} replace />; }
  return (
    <>
      <div className="co-bar">
        <span>🏢 CRM da <b>{cur.name}</b></span>
        {(data?.length ?? 0) > 1 && <Link className="btn small" to={`/crm/empresa?trocar=1&volta=${back}`}>Trocar empresa</Link>}
      </div>
      {children}
    </>
  );
}

/** Configurações › Empresas (admin): cadastrar empresas e dizer quem entra no CRM de cada uma. */
export function CompaniesAdmin() {
  const list = useLoad(() => api.get<any[]>('/empresas'), []);
  const users = useLoad(() => api.get<any[]>('/users'), []);
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ id: string; name: string; active: boolean; userIds: string[] } | null>(null);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try { await api.post('/empresas', { name }); setName(''); list.reload(); } catch (x) { setErr((x as Error).message); }
  };
  const save = async () => {
    if (!edit) return;
    setErr(null);
    try {
      await api.patch(`/empresas/${edit.id}`, { name: edit.name, active: edit.active });
      await api.put(`/empresas/${edit.id}/acessos`, { userIds: edit.userIds });
      setEdit(null);
      list.reload();
    } catch (x) { setErr((x as Error).message); }
  };
  const uName = (id: string) => users.data?.find((u) => u.id === id)?.name ?? '';
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Empresas do CRM</h1>
          <p className="muted">Cada empresa tem o seu CRM separado. Marque quem pode entrar em cada uma (administrador entra em todas).</p>
        </div>
      </div>
      <ErrorBox error={err ?? list.error} />
      <form className="panel row" onSubmit={create} style={{ alignItems: 'flex-end', gap: 8 }}>
        <label className="f" style={{ flex: 1 }}>Nova empresa<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: MD Ambientes" /></label>
        <button className="primary" disabled={!name.trim()}>＋ Adicionar empresa</button>
      </form>
      <div className="co-admin">
        {list.data?.map((c) => (
          <div key={c.id} className={`panel co-row${c.active ? '' : ' off'}`}>
            <div>
              <h2 style={{ margin: 0 }}>🏢 {c.name} {!c.active && <span className="badge">desativada</span>}</h2>
              <div className="muted small">{c._count.clients} cliente(s) · {c.userIds.length} pessoa(s) com acesso</div>
              <div className="small" style={{ marginTop: 4 }}>{c.userIds.map(uName).filter(Boolean).join(', ') || 'Ninguém além dos administradores'}</div>
            </div>
            <button onClick={() => setEdit({ id: c.id, name: c.name, active: c.active, userIds: c.userIds })}>✎ Editar e acessos</button>
          </div>
        ))}
      </div>
      {edit && (
        <Modal title={`Empresa: ${edit.name}`} onClose={() => setEdit(null)} actions={<><button onClick={() => setEdit(null)}>✕ Cancelar</button><button className="primary" onClick={save}>💾 Salvar</button></>}>
          <label className="f">Nome<input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <label className="switch" style={{ margin: '8px 0' }}><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Empresa ativa</label>
          <b>Quem pode entrar no CRM desta empresa</b>
          <div className="co-users">
            {users.data?.filter((u) => u.active !== false).map((u) => (
              <label key={u.id} className={`op-item${edit.userIds.includes(u.id) ? ' on' : ''}`}>
                <input type="checkbox" checked={edit.userIds.includes(u.id)} onChange={() => setEdit({ ...edit, userIds: edit.userIds.includes(u.id) ? edit.userIds.filter((x) => x !== u.id) : [...edit.userIds, u.id] })} />
                {u.name}
              </label>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
