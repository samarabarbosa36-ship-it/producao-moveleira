import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';

function UserForm({ user, catalog, onClose, onSaved }: { user?: any; catalog: any; onClose: () => void; onSaved: () => void }) {
  const { me } = useAuth();
  const [f, setF] = useState({ name: user?.name ?? '', email: user?.email ?? '', role: user?.role ?? 'PROJETISTA', password: '', active: user?.active ?? true, phone: user?.phone ?? '' });
  const [extra, setExtra] = useState<string[]>(user?.extraPermissions ?? []);
  const [revoked, setRevoked] = useState<string[]>(user?.revokedPermissions ?? []);
  const [error, setError] = useState<string | null>(null);
  const roleDefaults: string[] = catalog.roles.find((r: any) => r.key === f.role)?.permissions ?? [];

  const toggle = (p: string, on: boolean) => {
    const inRole = roleDefaults.includes(p);
    if (inRole) setRevoked(on ? revoked.filter((x) => x !== p) : [...revoked, p]);
    else setExtra(on ? [...extra, p] : extra.filter((x) => x !== p));
  };
  const has = (p: string) => (roleDefaults.includes(p) && !revoked.includes(p)) || extra.includes(p);

  const save = async () => {
    setError(null);
    const body: any = {
      name: f.name, role: f.role, active: f.active, phone: f.phone,
      extraPermissions: extra.filter((p) => !roleDefaults.includes(p)),
      revokedPermissions: revoked.filter((p) => roleDefaults.includes(p)),
    };
    if (f.password) body.password = f.password;
    try {
      if (user) await api.patch(`/users/${user.id}`, body);
      else await api.post('/users', { ...body, email: f.email, password: f.password });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Modal title={user ? `Editar ${user.name}` : 'Novo usuário'} onClose={onClose}
      actions={<><button onClick={onClose}>✕ Cancelar</button><button className="primary" onClick={save}>💾 Salvar</button></>}>
      <ErrorBox error={error} />
      <div className="row">
        <label className="f" style={{ flex: 1 }}>Nome<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="f" style={{ flex: 1 }}>E-mail<input value={f.email} disabled={!!user} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <label className="f">Perfil
          <select value={f.role} onChange={(e) => { setF({ ...f, role: e.target.value }); setExtra([]); setRevoked([]); }}>
            {catalog.roles.map((r: any) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </label>
        <label className="f">WhatsApp<input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="38 99999-1234" inputMode="tel" title="Para receber avisos (ex.: projeto aguardando aprovação)" /></label>
        <label className="f">{user ? 'Nova senha (opcional)' : 'Senha provisória (mín. 8)'}<input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        {user && <label className="small"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> ativo</label>}
      </div>
      {(!user || user.id !== me?.id) && <p className="muted small" style={{ margin: '6px 0 0' }}>🔑 A senha que você digitar aqui serve só para o próximo acesso: ao entrar, a pessoa é obrigada a criar a própria.</p>}
      <h3 style={{ marginTop: 16 }}>Permissões</h3>
      <p className="muted small">Marcadas por padrão conforme o perfil. Ajustes individuais ficam registrados.</p>
      {catalog.permissions.map((p: any) => (
        <label key={p.key} style={{ display: 'block', padding: '2px 0' }}>
          <input type="checkbox" checked={has(p.key)} onChange={(e) => toggle(p.key, e.target.checked)} /> {p.label}
          {roleDefaults.includes(p.key) ? '' : has(p.key) ? <span className="badge info" style={{ marginLeft: 6 }}>extra</span> : ''}
        </label>
      ))}
    </Modal>
  );
}

export default function Users() {
  const { me } = useAuth();
  const catalog = useLoad(() => api.get('/permissions'), []);
  const users = useLoad(() => api.get<any[]>('/users'), []);
  const [editing, setEditing] = useState<any | null>(null);
  const roleLabel = (k: string) => (catalog.data as any)?.roles.find((r: any) => r.key === k)?.label ?? k;
  return (
    <>
      <div className="spread"><h1>Usuários</h1><button className="primary" onClick={() => setEditing({})}>Novo usuário</button></div>
      <ErrorBox error={users.error} />
      <Loading show={users.loading} />
      {users.data && (
        <table>
          <thead><tr><th>Nome</th><th>E-mail</th><th>WhatsApp</th><th>Perfil</th><th>Situação</th><th></th></tr></thead>
          <tbody>
            {users.data.map((u) => (
              <tr key={u.id}>
                <td>{u.name}{u.id === me?.id && <span className="muted"> (você)</span>}</td><td>{u.email}</td><td>{fmtPhone(u.phone)}</td><td>{roleLabel(u.role)}</td>
                <td>{u.active ? <span className="badge ok">ativo</span> : <span className="badge">inativo</span>}{u.active && u.mustChangePassword && <span className="badge warn" style={{ marginLeft: 6 }} title="Vai criar a própria senha no próximo acesso">🔑 falta criar a senha</span>}</td>
                <td><button className="link" onClick={() => setEditing(u)}>✏️ Editar</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && catalog.data && (
        <UserForm user={editing.id ? editing : undefined} catalog={catalog.data} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); users.reload(); }} />
      )}
    </>
  );
}

/** 5538999991234 → (38) 99999-1234 */
export function fmtPhone(p?: string | null) {
  if (!p) return '';
  const d = p.startsWith('55') ? p.slice(2) : p;
  return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : p;
}
