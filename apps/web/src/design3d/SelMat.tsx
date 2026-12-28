import type { Chapas3D, Mat3D } from '../../../api/src/design3d/engine';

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

/** Cor da fita da caixa e das peças de dentro: vale para o projeto e para os padrões. */
export function FitasProjeto({ v, mats, disabled, onChange }: { v: Chapas3D; mats: Mat3D[]; disabled: boolean; onChange: (v: Chapas3D) => void }) {
  const campo = (k: 'fitaCaixa' | 'fitaDentro', nome: string, normal: 'caixa' | 'frente') => {
    const x = v[k] || normal;
    return <label className="f">{nome}<SelMat mats={mats} de={15} ate={25} value={x === 'caixa' || x === 'frente' ? '' : x} atual={x} vazio="" disabled={disabled} fixas={[['frente', 'Igual às frentes'], ['caixa', 'Igual à caixa']]} onChange={(n) => { const { [k]: _, ...r } = v; onChange(n === normal ? r : { ...r, [k]: n }); }} /></label>;
  };
  return <>{campo('fitaCaixa', 'Fita da caixa (laterais, base e topo)', 'frente')}{campo('fitaDentro', 'Fita das prateleiras e gavetas', 'caixa')}</>;
}
