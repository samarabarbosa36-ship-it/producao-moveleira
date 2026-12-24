import { useState } from 'react';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox } from '../ui';

type Other = { id: string; number: number; title: string; column: string; same: boolean };

/** Aviso no cartão quando o mesmo cliente tem outro cartão do mesmo projeto, com o botão para juntar os dois. */
export function DuplicateBanner({ cardId, number, dirty, onDone }: { cardId: string; number: number; dirty: boolean; onDone: () => void }) {
  const { data, reload } = useLoad<Other[]>(() => api.get(`/board/cards/${cardId}/repetidos`), [cardId]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const same = (data ?? []).filter((c) => c.same);
  if (!same.length) return null;
  const join = async (o: Other) => {
    if (dirty) return setErr('Salve o cartão antes de juntar.');
    if (!window.confirm(`Juntar o cartão #${o.number} neste (#${number})?\n\nConversa, anexos, medidas, checklists, pagamentos e orçamentos do #${o.number} vêm para cá e ele some do quadro. Não tem como desfazer.`)) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/board/cards/${cardId}/juntar`, { otherId: o.id });
      reload();
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="alert warn dup-cards">
      <b>⚠ Cartão repetido?</b> Este cliente tem outro cartão do mesmo projeto:
      {same.map((o) => (
        <div key={o.id} className="row" style={{ gap: 8, alignItems: 'center', marginTop: 6 }}>
          <span><b>#{o.number}</b> {o.title} · {o.column}</span>
          <button type="button" className="primary" disabled={busy} onClick={() => join(o)}>{busy ? 'Juntando…' : `Juntar o #${o.number} neste`}</button>
        </div>
      ))}
      <ErrorBox error={err} />
    </div>
  );
}
