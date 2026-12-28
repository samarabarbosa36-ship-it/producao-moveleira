import { useState } from 'react';
import type { Modulo3D } from '../../../api/src/design3d/engine';
import { api, ApiError } from '../api';
import { ErrorBox, Modal } from '../ui';
import type { Modelo } from './biblioteca';

/** Guarda o módulo na biblioteca da empresa, com as medidas, a montagem e as peças mudadas. */
export function Guardar({ m, id, modelos, onClose, onSave }: { /** Mudando um que já está na biblioteca. */ id?: string; m: Modulo3D; modelos: Modelo[]; onClose: () => void; onSave: (l: Modelo[], nome: string) => void }) {
  const [nome, setNome] = useState(m.nome), [grupo, setGrupo] = useState(() => modelos.find((x) => (id ? x.id === id : x.m.nome === m.nome))?.grupo ?? modelos.at(-1)?.grupo ?? 'Meus módulos');
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const igual = modelos.find((x) => x.id !== id && x.m.nome.trim().toLowerCase() === nome.trim().toLowerCase() && x.grupo.trim().toLowerCase() === (grupo.trim() || 'Meus módulos').toLowerCase());
  const salvar = async () => {
    setBusy(true); setErr(null);
    try { onSave(await api.post<Modelo[]>('/projetos-3d/biblioteca', { id: id ?? igual?.id ?? null, nome: nome.trim(), grupo: grupo.trim() || null, m }), nome.trim()); }
    catch (e) { setErr(e instanceof ApiError || e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <Modal title="Salvar na biblioteca" onClose={onClose} actions={<><button onClick={onClose}>Cancelar</button><button className={igual ? 'danger' : 'primary'} disabled={busy || !nome.trim() || !!(id && igual)} onClick={() => void salvar()}>{igual && !id ? 'Trocar o que já existe' : '★ Salvar'}</button></>}>
      <div className="p3-form">
        <label className="f">Nome do módulo<input autoFocus value={nome} maxLength={60} onChange={(e) => setNome(e.target.value)} /></label>
        <label className="f">Grupo<input value={grupo} maxLength={40} list="p3-grupos" onChange={(e) => setGrupo(e.target.value)} /></label>
        <datalist id="p3-grupos">{[...new Set(modelos.map((x) => x.grupo))].map((g) => <option key={g} value={g} />)}</datalist>
        {igual && <div className="alert warn">Já existe "{igual.m.nome}" em "{igual.grupo}". {id ? 'Use outro nome ou outro grupo.' : 'Salvar troca ele por este. Os projetos já feitos não mudam.'}</div>}
        <p className="muted small">Guarda as medidas, a montagem e as peças que você mudou. A cor não vai junto: cada projeto usa a dele. Aparece para toda a equipe.</p>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
