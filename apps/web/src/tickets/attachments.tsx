import { useEffect, useRef, useState } from 'react';
import { api, getToken, MAX_UPLOAD_MB } from '../api';

export interface Attachment {
  id: string;
  kind: 'FOTO' | 'AUDIO' | 'ARQUIVO';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  createdBy: { id: string; name: string };
}

export const fmtSize = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`);

/** O microfone no navegador só funciona em HTTPS ou num endereço liberado pelo administrador. */
export const canRecordHere = () =>
  typeof window !== 'undefined' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

/** Baixa o anexo com o login do usuário e devolve um endereço local para <img>/<audio>. */
export function useBlobUrl(url: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    let made: string | null = null;
    const t = getToken();
    fetch(`/api${url}`, { headers: t ? { Authorization: `Bearer ${t}` } : {} })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!b || !alive) return;
        made = URL.createObjectURL(b);
        setSrc(made);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [url]);
  return src;
}

function Photo({ url, name, onOpen }: { url: string; name: string; onOpen: (src: string) => void }) {
  const src = useBlobUrl(url);
  return (
    <button type="button" className="tk-thumb" onClick={() => src && onOpen(src)} title={name}>
      {src ? <img src={src} alt={name} /> : <span className="muted small">carregando…</span>}
    </button>
  );
}

function Audio({ url }: { url: string }) {
  const src = useBlobUrl(url);
  return src ? <audio controls src={src} preload="metadata" /> : <span className="muted small">carregando áudio…</span>;
}

// Vídeos e PDFs abrem numa aba nova, tocando sem baixar tudo.
const OPENABLE = /^(video\/(mp4|webm|quicktime|ogg|3gpp)|application\/pdf|image\/(jpeg|png|gif|webp))$/;

/** Fotos em miniatura (clique amplia), áudios com player e demais arquivos para baixar. */
export function AttachmentList({ base, items, canDelete, onDeleted }: { base: string; items: Attachment[]; canDelete: (a: Attachment) => boolean; onDeleted: () => void }) {
  const [big, setBig] = useState<string | null>(null);
  const del = async (a: Attachment) => {
    if (!window.confirm(`Apagar "${a.fileName}"?`)) return;
    try {
      await api.del(`${base}/${a.id}`);
      onDeleted();
    } catch (e) {
      window.alert((e as Error).message);
    }
  };
  const photos = items.filter((a) => a.kind === 'FOTO' && /^image\/(jpeg|png|gif|webp)$/.test(a.mimeType));
  const others = items.filter((a) => !photos.includes(a));
  if (!items.length) return <p className="muted small">Nenhum anexo.</p>;
  return (
    <>
      {photos.length > 0 && (
        <div className="tk-photos">
          {photos.map((a) => (
            <div key={a.id} className="tk-photo">
              <Photo url={`${base}/${a.id}`} name={a.fileName} onOpen={setBig} />
              {canDelete(a) && <button type="button" className="link err-text small" onClick={() => del(a)}>apagar</button>}
            </div>
          ))}
        </div>
      )}
      {others.map((a) => (
        <div key={a.id} className="tk-file">
          {a.kind === 'AUDIO' ? <Audio url={`${base}/${a.id}`} /> : <span>{a.mimeType.startsWith('video/') ? '🎬' : '📎'} {a.fileName}</span>}
          <span className="muted small">{fmtSize(a.sizeBytes)} · {a.createdBy.name}</span>
          {OPENABLE.test(a.mimeType) && <button type="button" className="link small" onClick={() => api.openFile(`${base}/${a.id}`).catch((e) => window.alert(e.message))}>{a.mimeType.startsWith('video/') ? '▶ assistir' : 'abrir'}</button>}
          <button type="button" className="link small" onClick={() => api.saveFile(`${base}/${a.id}`, a.fileName).catch((e) => window.alert(e.message))}>baixar</button>
          {canDelete(a) && <button type="button" className="link err-text small" onClick={() => del(a)}>apagar</button>}
        </div>
      ))}
      {big && (
        <div className="modal-bg" onMouseDown={() => setBig(null)}>
          <img src={big} alt="" className="tk-big" />
        </div>
      )}
    </>
  );
}

/** Reduz fotos grandes do celular (até 2000 px, JPEG) para economizar espaço. Se não der, manda a original. */
export async function shrink(f: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size < 1.5 * 1024 * 1024) return f;
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
    if (!blob || blob.size >= f.size) return f;
    return new File([blob], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return f;
  }
}

const stamp = () => new Date().toLocaleString('pt-BR').replace(/[/:]/g, '-').replace(/,?\s+/g, '_');

/** Grava áudio pelo microfone do navegador (precisa de HTTPS ou endereço liberado). */
function Recorder({ onDone }: { onDone: (f: File) => void }) {
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const start = async () => {
    setErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        window.clearInterval(timer.current);
        const mime = (r.mimeType || 'audio/webm').split(';')[0];
        const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
        onDone(new File(chunks, `audio_${stamp()}.${ext}`, { type: mime }));
        setRec(null);
      };
      r.start();
      setRec(r);
      setSecs(0);
      const t0 = Date.now();
      timer.current = window.setInterval(() => {
        const s = Math.floor((Date.now() - t0) / 1000);
        setSecs(s);
        if (s >= 300 && r.state === 'recording') r.stop(); // até 5 minutos por áudio
      }, 250);
    } catch {
      setErr('Não consegui usar o microfone. Confira se o navegador tem permissão e se há microfone ligado.');
    }
  };
  useEffect(() => () => window.clearInterval(timer.current), []);

  return (
    <>
      {rec ? (
        <button type="button" className="tk-rec on" onClick={() => rec.state === 'recording' && rec.stop()}>
          ⏹ Parar gravação <b>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}</b>
        </button>
      ) : (
        <button type="button" className="tk-rec" onClick={start}>🎙 Gravar áudio</button>
      )}
      {err && <span className="err-text small">{err}</span>}
    </>
  );
}

/** Botões para tirar/escolher fotos, gravar áudio e anexar arquivos, com a lista do que vai ser enviado. */
export function AttachmentPicker({ files, setFiles }: { files: File[]; setFiles: (f: File[]) => void }) {
  const photoRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [previews, setPreviews] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const canRec = canRecordHere();
  const latest = useRef(files);
  latest.current = files;
  const addRef = useRef<((l: File[]) => void) | undefined>(undefined);

  // Print colado com Ctrl+V vira anexo.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const list = [...(e.clipboardData?.files ?? [])];
      if (!list.length) return;
      e.preventDefault();
      addRef.current?.(list.map((f) => (f.name === 'image.png' ? new File([f], `print_${stamp()}.png`, { type: f.type }) : f)));
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  useEffect(() => {
    const urls = files.map((f) => (f.type.startsWith('image/') || f.type.startsWith('audio/') ? URL.createObjectURL(f) : ''));
    setPreviews(urls);
    return () => urls.forEach((u) => u && URL.revokeObjectURL(u));
  }, [files]);

  const add = async (list: FileList | File[] | null) => {
    // Mantém a versão mais recente da lista (gravação e colagem chegam depois).
    if (!list || !list.length) return;
    setBusy(true);
    const out = await Promise.all([...list].map(shrink));
    setBusy(false);
    const max = MAX_UPLOAD_MB * 1024 * 1024;
    const tooBig = out.filter((f) => f.size > max);
    if (tooBig.length) window.alert(`Arquivo acima de ${MAX_UPLOAD_MB} MB não pode ser anexado: ${tooBig.map((f) => f.name).join(', ')}`);
    setFiles([...latest.current, ...out.filter((f) => f.size <= max)].slice(0, 10));
  };

  addRef.current = add;

  return (
    <div className="tk-picker">
      <div className="row" style={{ alignItems: 'center' }}>
        <button type="button" onClick={() => photoRef.current?.click()}>📷 Foto</button>
        <button type="button" onClick={() => videoRef.current?.click()}>🎬 Vídeo</button>
        {canRec ? <Recorder onDone={(f) => add([f])} /> : <button type="button" className="tk-rec" onClick={() => audioRef.current?.click()}>🎙 Gravar áudio</button>}
        <button type="button" onClick={() => fileRef.current?.click()}>📎 Arquivo</button>
        {busy && <span className="muted small">preparando…</span>}
        <input ref={photoRef} type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        {/* No celular abre a câmera ou a galeria de vídeos. */}
        <input ref={videoRef} type="file" accept="video/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        {/* No celular abre o gravador do aparelho; no computador, escolhe um áudio salvo. */}
        <input ref={audioRef} type="file" accept="audio/*" capture="user" hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        <input ref={fileRef} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </div>
      {!canRec && (
        <p className="muted small" style={{ margin: '6px 0 0' }}>
          Neste aparelho o navegador não libera o microfone direto (o sistema está em http). No celular, o botão abre o gravador do aparelho.
          No computador, o administrador libera com o script <b>liberar-microfone.ps1</b>.
        </p>
      )}
      <p className="muted small" style={{ margin: '6px 0 0' }}>Dica: no computador dá para colar um print com Ctrl+V. Vídeos até {MAX_UPLOAD_MB} MB cada.</p>
      {files.length > 0 && (
        <div className="tk-pending">
          {files.map((f, i) => (
            <div key={i} className="tk-pend">
              {f.type.startsWith('image/') && previews[i] ? <img src={previews[i]} alt="" /> : f.type.startsWith('audio/') && previews[i] ? <audio controls src={previews[i]} /> : <span>{f.type.startsWith('video/') ? '🎬' : '📎'} {f.name}</span>}
              <span className="muted small">{fmtSize(f.size)}</span>
              <button type="button" className="link err-text small" onClick={() => setFiles(files.filter((_, j) => j !== i))}>tirar</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
