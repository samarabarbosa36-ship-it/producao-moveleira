import { useEffect, useState } from 'react';
import type { UploadProgress } from './api';

const mb = (b: number) => (b / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: b > 100 * 1024 * 1024 ? 0 : 1 });

/** Barra no rodapé enquanto arquivos estão sendo enviados (vídeo grande pode levar minutos). */
export default function UploadBar() {
  const [list, setList] = useState<Record<number, UploadProgress>>({});
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail as UploadProgress | { id: number; done: true };
      setList((cur) => {
        const next = { ...cur };
        if ('done' in d) delete next[d.id];
        else next[d.id] = d;
        return next;
      });
    };
    window.addEventListener('pm-upload', on);
    return () => window.removeEventListener('pm-upload', on);
  }, []);
  // Fechar a aba no meio do envio perde o arquivo: o navegador pergunta antes.
  const busy = Object.keys(list).length > 0;
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
  const items = Object.values(list);
  if (!items.length) return null;
  const loaded = items.reduce((n, i) => n + i.loaded, 0);
  const total = items.reduce((n, i) => n + i.total, 0) || 1;
  const pct = Math.min(100, Math.round((loaded / total) * 100));
  return (
    <div className="upload-bar" role="status">
      <div className="upload-bar-text">
        {pct < 100 ? <>Enviando arquivo… <b>{pct}%</b> ({mb(loaded)} de {mb(total)} MB). Não feche esta tela.</> : <>Arquivo enviado, salvando no servidor…</>}
      </div>
      <div className="upload-bar-track"><div className="upload-bar-fill" style={{ width: `${pct}%` }} /></div>
    </div>
  );
}
