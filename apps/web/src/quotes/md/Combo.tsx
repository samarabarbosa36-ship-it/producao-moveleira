import { useEffect, useRef, useState } from 'react';
import { norm } from './model';

/**
 * Lista com busca (o datalist do navegador não abre no iPad): toca e aparece a lista, digita e filtra.
 * Só aceita o que está na lista; para algo novo existe o "+ Cadastrar novo" ao lado.
 */
export function Combo({ value, options, onChange, label, empty = 'Nada encontrado. Use "+ Cadastrar novo".', create, clear }: {
  value: string; options: string[]; onChange: (v: string) => void; label?: string; empty?: string;
  /** Mostra "+ Cadastrar "texto"" no fim da lista quando o texto digitado não está nela. */
  create?: boolean;
  /** Mostra "(deixar em branco)" no começo da lista. */
  clear?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [hi, setHi] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const t = norm(text);
  const list = options.filter((x) => !t || norm(x).includes(t));
  const novo = create && text.trim() && !options.some((x) => norm(x) === t) ? text.trim().replace(/\s+/g, ' ') : '';
  const pick = (x: string) => { onChange(x); setOpen(false); setText(''); };
  return (
    <div className="mdq-combo" ref={box}>
      <input
        type="text" aria-label={label} value={open ? text : value} placeholder={open ? value || 'digite para filtrar' : ''} autoComplete="off"
        onFocus={() => { setOpen(true); setText(''); setHi(-1); }}
        onChange={(e) => { setText(e.target.value); setHi(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(Math.min(list.length - 1, hi + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(Math.max(0, hi - 1)); }
          else if (e.key === 'Enter') { e.preventDefault(); if (list[hi] !== undefined) pick(list[hi]); else if (list.length === 1) pick(list[0]); else if (novo) pick(novo); }
          else if (e.key === 'Escape') { setOpen(false); (e.target as HTMLInputElement).blur(); }
        }}
      />
      {open && (
        <div className="mdq-cbx" role="listbox">
          {clear && value && !t && <div role="option" aria-selected={false} className="mdq-cbo mdq-cbclear" onMouseDown={(e) => e.preventDefault()} onClick={() => pick('')}>(deixar em branco)</div>}
          {list.length ? list.map((x, k) => (
            <div key={x} role="option" aria-selected={x === value} className={`mdq-cbo${x === value ? ' cur' : ''}${k === hi ? ' on' : ''}`}
              onMouseDown={(e) => e.preventDefault()} onClick={() => pick(x)}>{x}</div>
          )) : !novo && <div className="mdq-cbn">{create ? 'Digite o nome para cadastrar uma opção nova.' : empty}</div>}
          {novo && <div role="option" aria-selected={false} className="mdq-cbo mdq-cbnew" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(novo)}>+ Cadastrar "{novo}"</div>}
          {create && !text.trim() && <div className="mdq-cbn">Não achou? Digite aqui para cadastrar uma opção nova.</div>}
        </div>
      )}
    </div>
  );
}
