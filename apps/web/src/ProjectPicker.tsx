import { useState } from 'react';

/** Escolha de um ou mais projetos; o primeiro da lista é o principal. */
export default function ProjectPicker({ all, ids, setIds }: { all: any[]; ids: string[]; setIds: (ids: string[]) => void }) {
  const [search, setSearch] = useState('');
  const byId = new Map(all.map((p) => [p.id, p]));
  const q = search.trim().toLowerCase();
  const found = q
    ? all.filter((p) => p.code !== 'SEM-PROJETO' && !p.cancelledAt && !ids.includes(p.id) && `${p.code} ${p.name} ${p.client ?? ''}`.toLowerCase().includes(q)).slice(0, 12)
    : [];
  return (
    <div>
      <p className="muted small" style={{ marginTop: 0 }}>Escolha um ou mais projetos. O primeiro da lista é o principal (aparece no lote, nas etiquetas e no painel); todos mostram o lote na tela deles.</p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        {ids.map((id, i) => {
          const p = byId.get(id);
          return (
            <span key={id} className="badge" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              {i === 0 ? '★ ' : ''}{p ? `${p.code} · ${p.name}` : id}
              {i > 0 && <button type="button" className="link small" onClick={() => setIds([id, ...ids.filter((x) => x !== id)])}>principal</button>}
              <button type="button" className="link small" aria-label="Tirar" onClick={() => setIds(ids.filter((x) => x !== id))}>✕</button>
            </span>
          );
        })}
        {!ids.length && <span className="muted small">Nenhum projeto escolhido.</span>}
      </div>
      <label className="f">Procurar projeto (código, nome ou cliente)
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ex.: 0717815036 ou Kinross" />
      </label>
      {found.length > 0 && (
        <div className="table-wrap" style={{ maxHeight: 240, overflow: 'auto' }}>
          <table><tbody>
            {found.map((p) => (
              <tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => { setIds([...ids, p.id]); setSearch(''); }}>
                <td><b>{p.code}</b></td><td>{p.name}</td><td className="muted">{p.client}</td><td><button type="button" className="link">+ adicionar</button></td>
              </tr>
            ))}
          </tbody></table>
        </div>
      )}
      {q && !found.length && <p className="muted small">Nenhum projeto encontrado.</p>}
    </div>
  );
}
