import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { ErrorBox } from '../ui';
import { PushCard } from '../push';

type P = { id: string; name: string; email: string; role: string; phone: string | null };
const showPhone = (p: string | null) => (p ? p.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '');

/** Meu perfil: cada usuário muda o próprio nome, WhatsApp e senha. */
export default function Profile() {
  const { reload } = useAuth();
  const [p, setP] = useState<P | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const fill = (x: P) => { setP(x); setName(x.name); setPhone(showPhone(x.phone)); };
  useEffect(() => { api.get<P>('/auth/perfil').then(fill).catch((e) => setErr(e.message)); }, []);

  async function saveData() {
    try {
      fill(await api.patch<P>('/auth/perfil', { name, phone }));
      await reload();
      setErr(null); setOk('Dados salvos.');
    } catch (e) { setOk(null); setErr((e as Error).message); }
  }
  async function savePassword() {
    if (next !== again) { setOk(null); setErr('A nova senha e a confirmação não são iguais.'); return; }
    try {
      await api.patch('/auth/perfil', { currentPassword: cur, newPassword: next });
      setCur(''); setNext(''); setAgain('');
      setErr(null); setOk('Senha alterada. Use a nova senha no próximo login.');
    } catch (e) { setOk(null); setErr((e as Error).message); }
  }

  return (
    <div style={{ maxWidth: 560 }}>
      <div className="page-head"><div><h1>Meu perfil</h1>{p && <p className="muted">{p.email}</p>}</div></div>
      <ErrorBox error={err} />
      {ok && <div className="alert ok">{ok}</div>}
      {p && (
        <>
          <PushCard />
          <div className="panel">
            <h2 style={{ marginTop: 0 }}>Meus dados</h2>
            <label className="f">Nome<input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="f">WhatsApp<input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(38) 99999-1234" inputMode="tel" /></label>
            <p className="small muted" style={{ margin: '4px 0 10px' }}>Usado nos botões de aviso pelo WhatsApp (quadro de projetos e aprovações).</p>
            <button className="primary" disabled={!name.trim()} onClick={saveData}>💾 Salvar</button>
          </div>
          <div className="panel" style={{ marginTop: 12 }}>
            <h2 style={{ marginTop: 0 }}>Trocar senha</h2>
            <form onSubmit={(e) => { e.preventDefault(); savePassword(); }}>
              <input type="email" value={p.email} autoComplete="username" readOnly hidden />
              <label className="f">Senha atual<input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></label>
              <label className="f">Nova senha<input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></label>
              <label className="f">Repita a nova senha<input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" /></label>
              <p className="small muted" style={{ margin: '4px 0 10px' }}>Pelo menos 8 caracteres.</p>
              <button className="primary" type="submit" disabled={!cur || next.length < 8 || !again}>Trocar senha</button>
            </form>
          </div>
        </>
      )}
    </div>
  );
}
