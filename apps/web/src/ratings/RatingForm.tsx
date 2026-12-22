import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { ErrorBox } from '../ui';

export type MyRating = { stars: number | null; problem: string | null; idea: string | null; answeredAt: string | null };

const LABEL = ['', 'Muito ruim', 'Ruim', 'Mais ou menos', 'Bom', 'Muito bom'];

export function Stars({ n }: { n: number }) {
  return <span className="aval-stars" role="img" aria-label={`${n} de 5 estrelas`}>{'★'.repeat(n)}<i>{'★'.repeat(5 - n)}</i></span>;
}

/** Janela da avaliação: não fecha ao clicar fora, para ninguém perder o que já escreveu. */
export function RatingForm({ initial, onClose, onSaved }: { initial?: MyRating | null; onClose: () => void; onSaved?: () => void }) {
  const [stars, setStars] = useState(initial?.stars ?? 0);
  const [problem, setProblem] = useState(initial?.problem ?? '');
  const [idea, setIdea] = useState(initial?.idea ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(onClose, 1800);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  const send = async () => {
    setErr(null);
    setBusy(true);
    try {
      await api.put('/avaliacoes/hoje', { stars, problem, idea });
      setDone(true);
      onSaved?.();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="aval-bg no-print">
      <div className="aval-box" ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Avaliação do sistema">
        {done ? (
          <div className="aval-done" role="status"><div className="aval-ok" aria-hidden="true">✔</div><b>Obrigado!</b><p>Sua avaliação foi enviada.</p></div>
        ) : (
          <>
            <h2>O sistema está bom?</h2>
            <fieldset className="aval-pick">
              <legend className="aval-sr">Quantas estrelas</legend>
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className={n <= stars ? 'on' : ''} title={LABEL[n]}>
                  <input type="radio" name="aval-stars" value={n} checked={stars === n} onChange={() => setStars(n)} aria-label={`${n} ${n === 1 ? 'estrela' : 'estrelas'}: ${LABEL[n]}`} />
                  <span aria-hidden="true">★</span>
                </label>
              ))}
            </fieldset>
            <div className="aval-label" aria-live="polite">{LABEL[stars] || 'Toque na estrela'}</div>
            <label className="f">💡 Sua ideia
              <textarea rows={3} maxLength={2000} value={idea} onChange={(e) => setIdea(e.target.value)} placeholder="Escreva aqui, se quiser" />
            </label>
            <label className="f">⚠️ Teve problema?
              <textarea rows={2} maxLength={2000} value={problem} onChange={(e) => setProblem(e.target.value)} placeholder="Escreva aqui, se quiser" />
            </label>
            <ErrorBox error={err} />
            <div className="aval-actions">
              <button type="button" onClick={onClose}>Agora não</button>
              <button type="button" className="aval-send" disabled={!stars || busy} onClick={send}>{busy ? 'Enviando…' : '✔ Enviar'}</button>
            </div>
            <p className="muted small">A chefia vê o seu nome na resposta.</p>
          </>
        )}
      </div>
    </div>
  );
}
