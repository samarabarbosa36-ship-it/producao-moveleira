import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { labelStyle } from './common';
import { CANCEL_PENDING } from './Finance';

type Tag = { name: string; color: string | null; uses: number };

const COLORS: [string, string][] = [
  ['#dc2626', 'vermelho'], ['#ea580c', 'laranja'], ['#facc15', 'amarelo'], ['#16a34a', 'verde'], ['#0f766e', 'petróleo'], ['#0ea5e9', 'azul claro'],
  ['#1d4ed8', 'azul'], ['#7c3aed', 'roxo'], ['#db2777', 'rosa'], ['#78350f', 'marrom'], ['#6b7280', 'cinza'], ['#111827', 'preto'],
];

/** Nome + cor, com a prévia de como fica no cartão. Serve para criar e para mudar. */
function TagForm({ tag, onDone, onCancel }: { tag?: Tag; onDone: (t: Tag) => void; onCancel?: () => void }) {
  const [name, setName] = useState(tag?.name ?? '');
  const [color, setColor] = useState(tag?.color ?? COLORS[0][0]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const t = tag
        ? await api.put<Tag>('/board/etiquetas', { name: tag.name, newName: name, color })
        : await api.post<Tag>('/board/etiquetas', { name, color });
      onDone(t);
      if (!tag) setName('');
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="lbl-form">
      <ErrorBox error={err} />
      <label className="f">Nome da etiqueta<input autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} placeholder="Ex.: Aguardando cliente" /></label>
      <div className="lbl-colors" role="group" aria-label="Cor">
        {COLORS.map(([hex, label]) => <button key={hex} type="button" className={color === hex ? 'on' : ''} style={labelStyle('', hex)} title={label} aria-label={label} aria-pressed={color === hex} onClick={() => setColor(hex)}>{color === hex ? '✓' : ''}</button>)}
      </div>
      <div className="lbl-demo" style={labelStyle(name, color)}>{name.trim() || 'Assim fica no cartão'}</div>
      <div className="row" style={{ gap: 8 }}>
        {onCancel && <button type="button" onClick={onCancel}>Cancelar</button>}
        <button type="button" className="primary" disabled={!name.trim() || busy} onClick={save}>{busy ? 'Salvando…' : tag ? 'Salvar' : 'Criar etiqueta'}</button>
      </div>
    </div>
  );
}

/** Esc fecha só esta janela, não o cartão que está atrás. */
function useEsc(onClose: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
}

/** Janela do administrador: criar, mudar nome e cor, apagar. */
export function LabelManager({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const { data, error, loading, reload } = useLoad<Tag[]>(() => api.get('/board/etiquetas'), []);
  const [edit, setEdit] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEsc(onClose);
  const done = () => { setEdit(null); setErr(null); reload(); onChanged(); };
  const remove = async (t: Tag) => {
    if (!window.confirm(`Apagar a etiqueta "${t.name}"?${t.uses ? `\n\nEla sai de ${t.uses} cartão(ões).` : ''}`)) return;
    try {
      await api.del('/board/etiquetas', { name: t.name });
      done();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <Modal title="Etiquetas do quadro" onClose={onClose}>
      <ErrorBox error={error ?? err} />
      {edit === null && <TagForm onDone={done} />}
      <Loading show={loading && !data} />
      <div className="lbl-list">
        {data?.map((t) => (edit === t.name
          ? <TagForm key={t.name} tag={t} onDone={done} onCancel={() => setEdit(null)} />
          : (
            <div key={t.name} className="lbl-row">
              <span className="lbl-demo" style={labelStyle(t.name, t.color)}>{t.name}</span>
              <span className="muted small">{t.uses} {t.uses === 1 ? 'cartão' : 'cartões'}</span>
              <button type="button" onClick={() => setEdit(t.name)} aria-label={`Mudar ${t.name}`}>Mudar</button>
              <button type="button" className="danger" onClick={() => remove(t)} aria-label={`Apagar ${t.name}`}>Apagar</button>
            </div>
          )))}
      </div>
    </Modal>
  );
}

function NewTag({ onClose, onDone }: { onClose: () => void; onDone: (t: Tag) => void }) {
  useEsc(onClose);
  return <Modal title="Nova etiqueta" onClose={onClose}><TagForm onDone={onDone} /></Modal>;
}

/** Etiquetas no cartão: toque para colocar ou tirar. Criar uma nova é só para quem pode. */
export function LabelPicker({ labels, disabled, onChange }: { labels: string[]; disabled?: boolean; onChange: (v: string[]) => void }) {
  const { can } = useAuth();
  const { data, reload } = useLoad<Tag[]>(() => api.get('/board/etiquetas'), []);
  const [adding, setAdding] = useState(false);
  const all: Tag[] = [...(data ?? []), ...labels.filter((l) => l !== CANCEL_PENDING && data && !data.some((t) => t.name === l)).map((name) => ({ name, color: null, uses: 0 }))];
  return (
    <div className="lbl-pick">
      {all.map((t) => {
        const on = labels.includes(t.name);
        return <button key={t.name} type="button" disabled={disabled} className={on ? 'on' : ''} aria-pressed={on} style={labelStyle(t.name, t.color)} onClick={() => onChange(on ? labels.filter((l) => l !== t.name) : [...labels, t.name])}>{on ? '✓ ' : ''}{t.name}</button>;
      })}
      {can('board.labels') && !disabled && <button type="button" className="lbl-new" onClick={() => setAdding(true)}>+ Nova etiqueta</button>}
      {data && !all.length && !can('board.labels') && <span className="muted small">Nenhuma etiqueta criada. Peça a um administrador.</span>}
      {adding && <NewTag onClose={() => setAdding(false)} onDone={(t) => { setAdding(false); reload(); onChange([...labels, t.name]); }} />}
    </div>
  );
}
