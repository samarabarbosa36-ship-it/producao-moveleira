import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, setCompany } from '../api';
import { ErrorBox } from '../ui';

type Hit = { title: string; note: string; url: string; company?: { id: string; name: string } };
type Group = { key: string; label: string; items: Hit[] };

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Busca geral: botão no topo de todas as telas ou Ctrl+K. Acha projetos, clientes, lotes, materiais e também as telas do menu. */
export function GlobalSearch({ screens }: { screens: { to: string; label: string; module: string }[] }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  return (
    <>
      <button type="button" className="gs-btn" onClick={() => setOpen(true)} title="Buscar em todo o sistema (Ctrl+K)" aria-label="Buscar em todo o sistema"><span aria-hidden="true">🔎</span><b>Buscar</b></button>
      {open && <SearchBox screens={screens} onClose={() => setOpen(false)} />}
    </>
  );
}

function SearchBox({ screens, onClose }: { screens: { to: string; label: string; module: string }[]; onClose: () => void }) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ q: string; groups: Group[] }>({ q: '', groups: [] });
  const [err, setErr] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const term = q.trim();
  useEffect(() => {
    if (!term) return;
    let live = true;
    const t = setTimeout(() => {
      api.get<Group[]>(`/busca?q=${encodeURIComponent(term)}`)
        .then((groups) => { if (live) { setFound({ q: term, groups }); setErr(null); setAt(0); } })
        .catch((e) => { if (live) setErr((e as Error).message); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [term]);
  const groups = useMemo(() => {
    if (!term) return [];
    const words = plain(term).split(/\s+/);
    const pages = screens.filter((s) => words.every((w) => plain(`${s.label} ${s.module}`).includes(w))).slice(0, 5);
    return [...(pages.length ? [{ key: 'telas', label: 'Telas', items: pages.map((s): Hit => ({ title: s.label, note: s.module, url: s.to })) }] : []), ...found.groups];
  }, [term, screens, found]);
  const flat = groups.flatMap((g) => g.items);
  const go = (h: Hit | undefined) => {
    if (!h) return;
    // Cliente e orçamento são de uma empresa do CRM: abre já nela.
    if (h.company) setCompany(h.company);
    onClose();
    nav(h.url);
  };
  const move = (n: number) => {
    const next = Math.max(0, Math.min(flat.length - 1, at + n));
    setAt(next);
    listRef.current?.querySelectorAll('.gs-hit')[next]?.scrollIntoView({ block: 'nearest' });
  };
  let i = -1;
  return (
    <div className="modal-bg gs-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="gs" role="dialog" aria-label="Busca geral">
        <div className="gs-top">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cliente, projeto, lote, material…" aria-label="O que você procura" enterKeyHint="search"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
              else if (e.key === 'Enter') { e.preventDefault(); go(flat[at]); }
              else if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
            }} />
          <button type="button" onClick={onClose} aria-label="Fechar">✕</button>
        </div>
        <ErrorBox error={err} />
        <div className="gs-list" ref={listRef}>
          {!term && <p className="muted">Digite um nome, um número de projeto ou de lote, ou uma tela do sistema.</p>}
          {term && found.q === term && !flat.length && <p className="muted">Não achei nada com “{term}”.</p>}
          {term && found.q !== term && !flat.length && !err && <p className="muted">Procurando…</p>}
          {groups.map((g) => (
            <section key={g.key}>
              <h3>{g.label}</h3>
              {g.items.map((h) => {
                const n = ++i;
                return <button key={`${h.url}${n}`} type="button" className={`gs-hit${n === at ? ' on' : ''}`} onMouseMove={() => n !== at && setAt(n)} onClick={() => go(h)}><b>{h.title}</b>{h.note && <span>{h.note}</span>}</button>;
              })}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
