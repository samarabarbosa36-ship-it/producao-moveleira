import { useRef, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { AttachmentList, shrink } from '../tickets/attachments';
import type { Ev } from './common';

/**
 * Fotos do compromisso (antes/depois, problema na obra). No celular o botão abre a câmera; a foto é reduzida antes de
 * enviar. Quem está no compromisso envia; apaga quem tirou ou quem organiza a agenda.
 */
export function EventPhotos({ ev, canAdd, onChanged, big }: { ev: Ev; canAdd: boolean; onChanged: (e: Ev) => void; big?: boolean }) {
  const { me, can } = useAuth();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const files = ev.files ?? [];

  const send = async (list: FileList | null) => {
    if (!list?.length) return;
    setErr(null);
    setBusy(true);
    try {
      const form = new FormData();
      for (const f of await Promise.all([...list].slice(0, 10).map(shrink))) form.append('files', f);
      onChanged(await api.upload<Ev>(`/agenda/${ev.id}/fotos`, form));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const reload = async () => onChanged(await api.get<Ev>(`/agenda/${ev.id}`));

  return (
    <div className="ev-photos">
      {files.length > 0 ? (
        <AttachmentList
          base={`/agenda/${ev.id}/fotos`}
          items={files.map((f) => ({ ...f, kind: f.mimeType.startsWith('image/') ? 'FOTO' : 'ARQUIVO', createdBy: { id: f.createdById, name: f.createdBy.name } }))}
          canDelete={(a) => can('agenda.manage') || a.createdBy.id === me?.id}
          onDeleted={reload}
        />
      ) : <p className="muted small" style={{ margin: '4px 0' }}>Nenhuma foto ainda.</p>}
      {err && <div className="alert err">{err}</div>}
      {canAdd && (
        <>
          <button type="button" className={big ? 'm-btn' : ''} disabled={busy} onClick={() => ref.current?.click()}>{busy ? 'Enviando…' : '📷 Foto ou vídeo'}</button>
          <input ref={ref} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { send(e.target.files); e.target.value = ''; }} />
        </>
      )}
    </div>
  );
}
