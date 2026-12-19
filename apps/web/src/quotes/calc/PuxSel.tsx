import { Mod, Pux, PUX_ORI, PUX_POS, PUX_TIPO } from './calcModel';

/** Escolha do puxador do módulo: tipo, posição na porta e se fica em pé ou deitado. */
export function PuxSel({ m, set, cls = 'calc-f calc-pux' }: { m: Mod; set: (p: Partial<Mod>) => void; cls?: string }) {
  const p = m.pux ?? {};
  const up = (x: Partial<Pux>) => {
    const n = { ...p, ...x };
    const vazio = (n.tipo ?? 'normal') === 'normal' && (n.pos ?? 'auto') === 'auto' && (n.ori ?? 'auto') === 'auto';
    set({ pux: vazio ? undefined : n });
  };
  const tipo = p.tipo ?? 'normal';
  return (
    <>
      <label className={cls}>Tipo de puxador
        <select value={tipo} onChange={(e) => up({ tipo: e.target.value as Pux['tipo'] })}>
          {PUX_TIPO.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
        </select>
      </label>
      {tipo !== 'sem' && (
        <label className={cls}>Posição
          <select value={p.pos ?? 'auto'} onChange={(e) => up({ pos: e.target.value as Pux['pos'] })}>
            {PUX_POS.filter(([k]) => tipo !== 'cava' || k !== 'meio').map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
      )}
      {tipo === 'normal' && (
        <label className={cls}>Sentido
          <select value={p.ori ?? 'auto'} onChange={(e) => up({ ori: e.target.value as Pux['ori'] })}>
            {PUX_ORI.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
      )}
    </>
  );
}
