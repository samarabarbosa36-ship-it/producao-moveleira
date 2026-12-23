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
  constructor(public status: number, message: string, public data?: any) {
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
    let data: any;
    try {
      data = await res.json();
      msg = Array.isArray(data.message) ? data.message.join(' ') : data.message ?? msg;
    } catch {
      /* resposta sem JSON */
    }
    // Senha criada pelo administrador: abre a tela de criar a própria.
    if (data?.code === 'CRIAR_SENHA') window.dispatchEvent(new Event('pm-criar-senha'));
    throw new ApiError(res.status, msg, data);
  }
  const type = res.headers.get('content-type') ?? '';
  return type.includes('application/json') ? res.json() : res.text();
}

/** Empresa do CRM escolhida (Paracatu, MD...): vai em todo pedido; o servidor confere o acesso. */
export const COMPANY_KEY = 'crm.empresa';
export const getCompany = (): { id: string; name: string } | null => {
  try { return JSON.parse(localStorage.getItem(COMPANY_KEY) ?? 'null'); } catch { return null; }
};
export const setCompany = (c: { id: string; name: string } | null) => {
  if (c) localStorage.setItem(COMPANY_KEY, JSON.stringify(c)); else localStorage.removeItem(COMPANY_KEY);
  window.dispatchEvent(new Event('pm-empresa'));
};

function headers(extra: Record<string, string> = {}) {
  const t = getToken();
  const co = getCompany();
  return { ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(co ? { 'x-empresa': co.id } : {}), ...extra };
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
  /** Envia arquivos mostrando o progresso no rodapé da tela (vídeos grandes demoram). */
  upload: <T = any>(url: string, form: FormData): Promise<T> => uploadWithProgress<T>(url, form),
  /** Endereço temporário (2 h) para abrir o arquivo direto no navegador: vídeo toca sem baixar tudo. */
  async fileLink(url: string): Promise<string> {
    const r = await api.post<{ url: string }>('/auth/link-arquivo', { path: `/api${url}` });
    return r.url;
  },
  /** Abre o arquivo numa aba nova (vídeo, PDF, foto). */
  async openFile(url: string) {
    const w = window.open('', '_blank');
    try {
      const link = await api.fileLink(url);
      if (w) w.location.href = link;
      else window.location.href = link;
    } catch (e) {
      w?.close();
      throw e;
    }
  },
  /** Baixa o arquivo sem carregar tudo na memória do navegador (serve para vídeos de GB). */
  async saveFile(url: string, name: string) {
    const link = await api.fileLink(url);
    const a = document.createElement('a');
    a.href = `${link}&baixar=1`;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  },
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

/** Tamanho máximo de cada arquivo enviado (o servidor confere de novo). */
export const MAX_UPLOAD_MB = 2000;

/**
 * Arquivo maior que isso vai em pedaços (a Cloudflare, usada no acesso pela internet,
 * recusa requisições acima de 100 MB). Cada pedaço é repetido se a internet cair.
 */
const CHUNK_OVER = 80 * 1024 * 1024;
const CHUNK_SIZE = 32 * 1024 * 1024;
const CHUNK_MARK = '__pm_envio_em_pedacos__.json';

function putPart(id: string, offset: number, blob: Blob, onProgress: (n: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/uploads/${id}?offset=${offset}`);
    const t = getToken();
    if (t) xhr.setRequestHeader('Authorization', `Bearer ${t}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let msg = 'Falha ao enviar o arquivo.';
      try { msg = JSON.parse(xhr.responseText)?.message ?? msg; } catch { /* sem corpo */ }
      reject(new ApiError(xhr.status, Array.isArray(msg) ? msg.join(' ') : msg));
    };
    xhr.onerror = () => reject(new ApiError(0, 'A conexão caiu durante o envio.'));
    xhr.send(blob);
  });
}

async function sendChunked(file: File, report: (n: number) => void): Promise<string> {
  const { id } = await api.post<{ id: string }>('/uploads', { name: file.name, mime: file.type, size: file.size });
  for (let off = 0; off < file.size; off += CHUNK_SIZE) {
    const part = file.slice(off, Math.min(file.size, off + CHUNK_SIZE));
    for (let tryNo = 1; ; tryNo++) {
      try {
        await putPart(id, off, part, (n) => report(off + n));
        break;
      } catch (e) {
        // Internet caiu: espera um pouco e manda o mesmo pedaço de novo (até 5 vezes).
        if (!(e instanceof ApiError) || e.status !== 0 || tryNo >= 5) throw e;
        await new Promise((r) => setTimeout(r, 2000 * tryNo));
      }
    }
  }
  report(file.size);
  return id;
}

async function uploadWithProgress<T>(url: string, form: FormData): Promise<T> {
  const entries = [...form.entries()];
  const big = entries.filter(([, v]) => v instanceof File && v.size > CHUNK_OVER) as [string, File][];
  if (!big.length) return sendForm<T>(url, form);
  const id = ++uploadSeq;
  const total = big.reduce((n, [, f]) => n + f.size, 0);
  const emit = (detail: UploadProgress | { id: number; done: true }) => window.dispatchEvent(new CustomEvent('pm-upload', { detail }));
  const ticket = new Map<File, string>();
  let before = 0;
  try {
    for (const [, f] of big) {
      ticket.set(f, await sendChunked(f, (n) => emit({ id, loaded: before + n, total })));
      before += f.size;
    }
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) throw new ApiError(0, 'A conexão caiu durante o envio. Tente de novo (se for vídeo grande, use o Wi-Fi).');
    throw e;
  } finally {
    emit({ id, done: true });
  }
  const out = new FormData();
  for (const [k, v] of entries) {
    const tk = v instanceof File ? ticket.get(v) : undefined;
    if (tk) out.append(k, new File([JSON.stringify({ id: tk })], CHUNK_MARK, { type: 'application/json' }));
    else out.append(k, v);
  }
  return sendForm<T>(url, out);
}

export interface UploadProgress {
  id: number;
  loaded: number;
  total: number;
}
let uploadSeq = 0;

function sendForm<T>(url: string, form: FormData): Promise<T> {
  const id = ++uploadSeq;
  const emit = (detail: UploadProgress | { id: number; done: true }) => window.dispatchEvent(new CustomEvent('pm-upload', { detail }));
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api${url}`);
    const t = getToken();
    if (t) xhr.setRequestHeader('Authorization', `Bearer ${t}`);
    const co = getCompany();
    if (co) xhr.setRequestHeader('x-empresa', co.id);
    xhr.upload.onprogress = (e) => e.lengthComputable && emit({ id, loaded: e.loaded, total: e.total });
    xhr.onload = () => {
      emit({ id, done: true });
      const type = xhr.getResponseHeader('content-type') ?? '';
      const body = xhr.responseText;
      const res = new Response(xhr.status === 204 ? null : body, { status: xhr.status, headers: { 'content-type': type } });
      Object.defineProperty(res, 'url', { value: `${location.origin}/api${url}` });
      if (xhr.status === 413) return reject(new ApiError(413, `Arquivo grande demais. O limite é ${MAX_UPLOAD_MB} MB por arquivo.`));
      handle(res).then(resolve, reject);
    };
    xhr.onerror = () => {
      emit({ id, done: true });
      reject(new ApiError(0, 'A conexão caiu durante o envio. Tente de novo (se for vídeo grande, use o Wi-Fi da fábrica).'));
    };
    xhr.onabort = () => {
      emit({ id, done: true });
      reject(new ApiError(0, 'Envio cancelado.'));
    };
    xhr.send(form);
  });
}

export const fmtDate = (s?: string | null) => (s ? new Date(s).toLocaleString('pt-BR') : '');
export const fmtMm = (s?: string | number | null) =>
  s === null || s === undefined || s === '' ? '' : Number(s).toLocaleString('pt-BR', { maximumFractionDigits: 3, useGrouping: false });
