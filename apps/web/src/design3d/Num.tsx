import { useEffect, useState } from 'react';

/** Lê a medida digitada em mm: "3200", "3.200" e "3200,5" valem; vazio ou texto = null. */
export function lerMm(t: string): number | null {
  const x = t.trim();
  if (!x) return null;
  const v = Number((/^\d{1,3}(\.\d{3})+(,\d*)?$/.test(x) ? x.replace(/\./g, '') : x).replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

/** Campo de medida: só vale quando sai do campo ou aperta Enter (não refaz o móvel a cada tecla). */
export function Num({ value, onChange, min = 0, max = 1e5, disabled, title }: { value: number; onChange: (v: number) => void; min?: number; max?: number; disabled?: boolean; title?: string }) {
  const [t, setT] = useState(String(value).replace('.', ','));
  useEffect(() => { setT(String(value).replace('.', ',')); }, [value]);
  const ok = () => {
    const v = lerMm(t);
    if (v == null) { setT(String(value).replace('.', ',')); return; }
    const x = Math.round(Math.max(min, Math.min(max, v)) * 10) / 10;
    setT(String(x).replace('.', ','));
    if (x !== value) onChange(x);
  };
  return <input inputMode="decimal" value={t} disabled={disabled} title={title} onChange={(e) => setT(e.target.value)} onFocus={(e) => e.target.select()} onBlur={ok}
    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } }} />;
}
