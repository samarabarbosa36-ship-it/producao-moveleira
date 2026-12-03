import { FormEvent, useState } from 'react';
import { useAuth } from '../auth';
import { ErrorBox } from '../ui';

export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap">
    <form className="panel login" onSubmit={submit}>
      <div className="brand-logo">PM</div>
      <h1 style={{ marginBottom: 4 }}>Produção Moveleira</h1>
      <p className="muted small" style={{ marginTop: 0, marginBottom: 16 }}>Entre com seu e-mail e senha.</p>
      <ErrorBox error={error} />
      <label className="f">E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
      <label className="f" style={{ marginTop: 8 }}>Senha<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
      <button className="primary" style={{ marginTop: 16, width: '100%' }} disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
    </form>
    </div>
  );
}
