const TOKEN_KEY = 'pm_token';

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}
export function setToken(t: string | null) {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* navegador sem armazenamento: o login vale só nesta aba */
  }
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function handle(res: Response) {
  if (res.status === 401 && !res.url.endsWith('/auth/login')) {
    setToken(null);
    window.dispatchEvent(new Event('pm-logout'));
  }
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    try {
      const body = await res.json();
      msg = Array.isArray(body.message) ? body.message.join(' ') : body.message ?? msg;
    } catch {
      /* resposta sem JSON */
    }
    throw new ApiError(res.status, msg);
  }
  const type = res.headers.get('content-type') ?? '';
  return type.includes('application/json') ? res.json() : res.text();
}

function headers(extra: Record<string, string> = {}) {
  const t = getToken();
  return { ...(t ? { Authorization: `Bearer ${t}` } : {}), ...extra };
}

export const api = {
  get: <T = any>(url: string): Promise<T> => fetch(`/api${url}`, { headers: headers() }).then(handle),
  post: <T = any>(url: string, body?: unknown): Promise<T> =>
    fetch(`/api${url}`, { method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(body ?? {}) }).then(handle),
  patch: <T = any>(url: string, body: unknown): Promise<T> =>
    fetch(`/api${url}`, { method: 'PATCH', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) }).then(handle),
  put: <T = any>(url: string, body: unknown): Promise<T> =>
    fetch(`/api${url}`, { method: 'PUT', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) }).then(handle),
  del: <T = any>(url: string, body?: unknown): Promise<T> =>
    fetch(`/api${url}`, { method: 'DELETE', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(body ?? {}) }).then(handle),
  upload: <T = any>(url: string, form: FormData): Promise<T> =>
    fetch(`/api${url}`, { method: 'POST', headers: headers(), body: form }).then(handle),
  async download(url: string, fallbackName: string) {
    const res = await fetch(`/api${url}`, { headers: headers() });
    if (!res.ok) await handle(res);
    const blob = await res.blob();
    const cd = res.headers.get('content-disposition') ?? '';
    const m = /filename\*=UTF-8''([^;]+)/.exec(cd);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = m ? decodeURIComponent(m[1]) : fallbackName;
    a.click();
    URL.revokeObjectURL(a.href);
  },
};

export const fmtDate = (s?: string | null) => (s ? new Date(s).toLocaleString('pt-BR') : '');
export const fmtMm = (s?: string | number | null) =>
  s === null || s === undefined || s === '' ? '' : Number(s).toLocaleString('pt-BR', { maximumFractionDigits: 3, useGrouping: false });
