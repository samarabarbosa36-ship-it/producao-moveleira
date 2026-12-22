import { useEffect, useState } from 'react';
import { api, fmtDate } from '../api';
import { ErrorBox } from '../ui';

export default function DinaboxSettings() {
  const [f, setF] = useState({ username: '', password: '' });
  const [info, setInfo] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get('/dinabox/settings').then((s) => { setInfo(s); setF({ username: s.username, password: '' }); }).catch((e) => setErr(e.message));
  }, []);
  const run = async (fn: () => Promise<any>, ok: string) => {
    setErr(null);
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      setMsg(ok);
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = () => run(async () => { setInfo(await api.put('/dinabox/settings', f)); setF({ ...f, password: '' }); }, 'Login salvo.');
  return (
    <>
      <h1>Dinabox</h1>
      <div className="panel" style={{ maxWidth: 520 }}>
        <h2>Login usado para buscar os projetos</h2>
        <ErrorBox error={err} />
        {msg && <div className="alert ok">{msg}</div>}
        <label className="f">Usuário do Dinabox<input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoComplete="off" /></label>
        <label className="f" style={{ marginTop: 8 }}>Senha do Dinabox
          <input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password"
            placeholder={info?.hasPassword ? 'Deixe em branco para manter a senha salva' : ''} />
        </label>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="primary" disabled={busy || !f.username.trim()} onClick={save}>💾 Salvar</button>
          <button disabled={busy || !info?.hasPassword} onClick={() => run(() => api.post('/dinabox/settings/test'), 'O Dinabox aceitou o login.')}>Testar login</button>
        </div>
        <p className="muted small">
          É o mesmo login que o Speedy usa no plugin de importação. A senha fica guardada cifrada no banco do sistema e não aparece em nenhuma tela.
          {info?.updatedAt && <> Alterado em {fmtDate(info.updatedAt)}.</>}
        </p>
      </div>
    </>
  );
}
