import { FormEvent, useState } from 'react';
import { useAuth } from '../auth';
import { ErrorBox } from '../ui';

/** Primeiro acesso: a pessoa troca a senha criada pelo administrador pela própria antes de usar o sistema. */
export default function CreatePassword() {
  const { me, createPassword, knowsPassword, logout } = useAuth();
  // Decidido ao abrir: se a senha recebida não veio do login (página recarregada), pede aqui.
  const [askCurrent] = useState(!knowsPassword);
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const long = next.length >= 8;
  const same = long && next === again;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await createPassword(next, cur);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const type = show ? 'text' : 'password';

  return (
    <div className="login-wrap">
      <form className="panel login create-pass" onSubmit={submit}>
        <img src="/logo.png" alt="Paracatu Madeiras" className="login-logo" />
        <h1 style={{ marginBottom: 4, textAlign: 'center' }}>🔑 Crie a sua senha</h1>
        <p className="muted" style={{ marginTop: 0, marginBottom: 16, textAlign: 'center' }}>Olá, {me?.name}! Escolha uma senha só sua para entrar no sistema.</p>
        <ErrorBox error={error} />
        <input type="email" value={me?.email ?? ''} autoComplete="username" readOnly hidden />
        {askCurrent && <label className="f" style={{ marginBottom: 8 }}>Senha que você recebeu<input type={type} value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required autoFocus /></label>}
        <label className="f">Nova senha<input type={type} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required autoFocus={!askCurrent} /></label>
        <label className="f" style={{ marginTop: 8 }}>Digite de novo<input type={type} value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></label>
        <label className="small" style={{ display: 'block', marginTop: 8 }}><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Mostrar a senha</label>
        <p className={`pass-check${long ? ' ok' : ''}`}>{long ? '✅' : '⬜'} 8 letras ou números, no mínimo</p>
        <p className={`pass-check${same ? ' ok' : ''}`}>{same ? '✅' : '⬜'} As duas senhas iguais</p>
        <button className="primary" style={{ marginTop: 16, width: '100%' }} disabled={busy || !same || (askCurrent && !cur)}>{busy ? 'Salvando…' : '✔ Salvar e entrar'}</button>
        <button type="button" className="link" style={{ marginTop: 12, width: '100%', textAlign: 'center' }} onClick={logout}>Sair</button>
      </form>
    </div>
  );
}
