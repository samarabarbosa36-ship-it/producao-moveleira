import { useEffect, useState } from 'react';
import { api } from './api';

/**
 * Notificações no celular/computador (Web Push).
 * Precisa de HTTPS (link oficial https://sistema.paracatumadeiras.app.br). No iPhone só funciona
 * com o sistema adicionado à Tela de Início (Compartilhar > Adicionar à Tela de Início) e aberto pelo ícone.
 */
export type PushState = 'sem-suporte' | 'precisa-https' | 'iphone-instalar' | 'bloqueado' | 'desligado' | 'ligado';

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;

export function deviceName() {
  const ua = navigator.userAgent;
  const so = /android/i.test(ua) ? 'Android' : isIos() ? 'iPhone' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : 'Aparelho';
  const nav = /edg\//i.test(ua) ? 'Edge' : /chrome|crios/i.test(ua) ? 'Chrome' : /firefox|fxios/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : 'navegador';
  return `${nav} no ${so}`;
}

async function registration() {
  return navigator.serviceWorker.register('/sw.js');
}

export async function pushState(): Promise<PushState> {
  if (!window.isSecureContext) return 'precisa-https';
  if (isIos() && !standalone()) return 'iphone-instalar';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'sem-suporte';
  if (Notification.permission === 'denied') return 'bloqueado';
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    return sub && Notification.permission === 'granted' ? 'ligado' : 'desligado';
  } catch {
    return 'desligado';
  }
}

function keyBytes(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Pede permissão e cadastra este aparelho. Tem que ser chamado num clique (o navegador exige). */
export async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Você não permitiu as notificações. Para liberar, toque no cadeado ao lado do endereço > Notificações > Permitir.');
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const { publicKey } = await api.get<{ publicKey: string }>('/push/chave');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
    } catch {
      throw new Error('O navegador não conseguiu ativar os avisos. Confira se não está numa aba anônima e se o celular tem internet, e tente de novo.');
    }
  }
  await api.post('/push/assinar', { ...sub.toJSON(), device: deviceName() });
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await api.del('/push/assinar', { endpoint: sub.endpoint }).catch(() => undefined);
  await sub.unsubscribe().catch(() => undefined);
}

/** Ao sair do sistema, este aparelho para de receber os avisos daquele usuário. */
export async function pushOnLogout() {
  try {
    if (!('serviceWorker' in navigator)) return;
    await disablePush();
  } catch {
    /* sem internet: o servidor apaga quando o aparelho for de outra pessoa */
  }
}

/** Se o aparelho já estava ligado, confirma o cadastro (o login pode ter mudado ou a chave renovada). */
export async function refreshPush() {
  try {
    if ((await pushState()) !== 'ligado') return;
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    if (sub) await api.post('/push/assinar', { ...sub.toJSON(), device: deviceName() });
  } catch {
    /* tanto faz */
  }
}

const HELP: Record<PushState, string> = {
  'sem-suporte': 'Este navegador não recebe notificações. No celular use o Chrome (Android) ou o app na Tela de Início (iPhone).',
  'precisa-https': 'As notificações só funcionam pelo link oficial: https://sistema.paracatumadeiras.app.br',
  'iphone-instalar': 'No iPhone: toque em Compartilhar (quadrado com a seta) > "Adicionar à Tela de Início". Depois abra o sistema pelo ícone e ative aqui.',
  bloqueado: 'As notificações foram bloqueadas neste aparelho. Toque no cadeado ao lado do endereço (ou Ajustes > Notificações no iPhone) e permita.',
  desligado: 'Seu celular avisa quando um projeto é seu, muda de etapa, recebe comentário, chamado ou agenda — mesmo com o sistema fechado.',
  ligado: 'Os avisos chegam neste aparelho. Para outro celular ou computador, entre nele e ative também.',
};

/** Quadro do "Meu perfil": ligar, testar e desligar os avisos neste aparelho. */
export function PushCard() {
  const [st, setSt] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => pushState().then(setSt);
  useEffect(() => { void load(); }, []);
  const run = async (f: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await f();
      setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
      void load();
    }
  };
  if (!st) return null;
  return (
    <div className="panel push-card">
      <h2 style={{ marginTop: 0 }}>🔔 Avisos no celular</h2>
      <p className={st === 'ligado' ? '' : 'muted'}>{st === 'ligado' ? '✅ ' : ''}{HELP[st]}</p>
      {msg && <div className={`alert ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</div>}
      <div className="row">
        {st === 'desligado' && <button className="primary big-btn" disabled={busy} onClick={() => run(enablePush, 'Pronto! Mandamos uma notificação de teste.').then(() => api.post('/push/teste').catch(() => undefined))}>🔔 Ativar avisos neste aparelho</button>}
        {st === 'ligado' && (
          <>
            <button disabled={busy} onClick={() => run(async () => { const r = await api.post<{ sent: number }>('/push/teste'); if (!r.sent) throw new Error('Nenhum aparelho recebeu. Desative e ative de novo.'); }, 'Notificação de teste enviada. Chegou?')}>Mandar um teste</button>
            <button disabled={busy} onClick={() => run(disablePush, 'Avisos desligados neste aparelho.')}>Desligar neste aparelho</button>
          </>
        )}
      </div>
    </div>
  );
}

/** Faixa no topo para quem ainda não ativou (some ao ativar ou ao tocar em "Agora não"). */
export function PushBanner() {
  const [st, setSt] = useState<PushState | null>(null);
  const [hide, setHide] = useState(() => localStorage.getItem('push.banner') === 'nao');
  const [err, setErr] = useState('');
  useEffect(() => {
    void pushState().then(setSt);
    void refreshPush();
  }, []);
  if (hide || !st || (st !== 'desligado' && st !== 'iphone-instalar')) return null;
  const close = () => { localStorage.setItem('push.banner', 'nao'); setHide(true); };
  return (
    <div className="push-banner">
      <span className="push-banner-ico" aria-hidden="true">🔔</span>
      <div className="push-banner-txt">
        <b>Receba os avisos no celular</b>
        <span>{st === 'iphone-instalar' ? HELP['iphone-instalar'] : 'Projeto seu, mudança de etapa, comentário, chamado e agenda chegam como notificação.'}</span>
        {err && <span className="push-banner-err">{err}</span>}
      </div>
      {st === 'desligado' && (
        <button className="primary" onClick={async () => {
          try {
            await enablePush();
            await api.post('/push/teste').catch(() => undefined);
            setSt('ligado');
          } catch (e) { setErr((e as Error).message); }
        }}>Ativar</button>
      )}
      <button onClick={close}>Agora não</button>
    </div>
  );
}
