import { useMemo, useState } from 'react';
import { api, fmtMm } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';

/**
 * Lista de retalhos livres para marcar (Michael 18/12): o plano de corte encaixa as peças nos marcados primeiro;
 * o que não couber vai para chapa inteira. Agrupa por material; os materiais do lote aparecem primeiro.
 */
export default function OffcutPicker({ lotId, selected, onChange, materials = [] }: { lotId?: string; selected: string[]; onChange: (ids: string[]) => void; materials?: string[] }) {
  const { data, error, loading } = useLoad(() => api.get<any[]>(`/offcuts?status=DISPONIVEL&livresPara=${lotId ?? 'novo'}`), [lotId]);
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const norm = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const mine = new Set(materials.map(norm));
  const groups = useMemo(() => {
    const m = new Map<string, { name: string; ours: boolean; items: any[] }>();
    for (const o of data ?? []) {
      const name = o.material?.name ?? '—';
      if (q && !norm(`${o.code} ${name} ${o.location ?? ''}`).includes(norm(q))) continue;
      const ours = [...mine].some((m) => norm(name).startsWith(m) || norm(o.material?.code ?? '').startsWith(m));
      const g = m.get(name) ?? { name, ours, items: [] as any[] };
      g.items.push(o);
      m.set(name, g);
    }
    for (const g of m.values()) g.items.sort((a, b) => Number(b.lengthMm) * Number(b.widthMm) - Number(a.lengthMm) * Number(a.widthMm));
    return [...m.values()].sort((a, b) => Number(b.ours) - Number(a.ours) || a.name.localeCompare(b.name));
  }, [data, q, materials.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = mine.size && !all && !q ? groups.filter((g) => g.ours || g.items.some((o) => selected.includes(o.id))) : groups;
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <div className="op-picker">
      <ErrorBox error={error} />
      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
        <input placeholder="Procurar retalho (código, material, local)" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1 }} />
        {selected.length > 0 && <span className="badge ok">{selected.length} escolhido(s)</span>}
      </div>
      <Loading show={loading} />
      {data && !data.length && <p className="muted">Nenhum retalho livre no estoque.</p>}
      {shown.map((g) => (
        <div key={g.name} className="op-group">
          <div className="op-mat">{g.name}{g.ours && <span className="badge info small">material do lote</span>}</div>
          <div className="op-list">
            {g.items.map((o) => (
              <label key={o.id} className={`op-item${selected.includes(o.id) ? ' on' : ''}`}>
                <input type="checkbox" checked={selected.includes(o.id)} onChange={() => toggle(o.id)} />
                <span className="op-code">{o.code}</span>
                <span className="op-size">{fmtMm(o.lengthMm)} × {fmtMm(o.widthMm)} mm</span>
                {o.location && <span className="muted small">📍 {o.location}</span>}
              </label>
            ))}
          </div>
        </div>
      ))}
      {mine.size > 0 && !q && groups.length > shown.length && (
        <button className="link" onClick={() => setAll(!all)}>{all ? 'Mostrar só os materiais do lote' : `Mostrar retalhos de outros materiais (${groups.length - shown.length})`}</button>
      )}
    </div>
  );
}
