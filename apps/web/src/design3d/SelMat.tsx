import type { Mat3D } from '../../../api/src/design3d/engine';

/** Lista de chapas por fabricante, só com as espessuras que servem. fixas = opções no começo no lugar do "vazio". */
export function SelMat({ mats, value, vazio, disabled, onChange, de, ate, fixas, atual }: { fixas?: [string, string][]; atual?: string; mats: Mat3D[]; value: string; vazio: string; disabled: boolean; onChange: (v: string) => void; de: number; ate: number }) {
  const op = mats.filter((m) => (m.esp >= de && m.esp <= ate) || m.id === value);
  const fab = [...new Set(op.map((m) => m.fabricante ?? ''))].sort();
  return (
    <select value={fixas ? value || atual || fixas[0][0] : value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {fixas ? fixas.map(([v, t]) => <option key={v} value={v}>{t}</option>) : <option value="">{vazio}</option>}
      {fab.map((f) => { const xs = op.filter((m) => (m.fabricante ?? '') === f).map((m) => <option key={m.id} value={m.id}>{m.nome} {m.esp} mm</option>); return f ? <optgroup key={f} label={f}>{xs}</optgroup> : xs; })}
    </select>
  );
}
