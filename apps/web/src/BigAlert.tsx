import { useEffect } from 'react';

/** Sirene pelo alto-falante (Web Audio): sobe e desce de tom, alto, por alguns segundos. */
function siren(seconds = 3.5) {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc2.type = 'square';
    const t0 = ctx.currentTime;
    for (let t = 0; t < seconds; t += 0.6) {
      osc.frequency.setValueAtTime(650, t0 + t);
      osc.frequency.linearRampToValueAtTime(1350, t0 + t + 0.3);
      osc.frequency.linearRampToValueAtTime(650, t0 + t + 0.6);
      osc2.frequency.setValueAtTime(655, t0 + t);
      osc2.frequency.linearRampToValueAtTime(1355, t0 + t + 0.3);
      osc2.frequency.linearRampToValueAtTime(655, t0 + t + 0.6);
    }
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.9, t0 + 0.05);
    gain.gain.setValueAtTime(0.9, t0 + seconds - 0.2);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
    osc.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc2.start();
    osc.stop(t0 + seconds);
    osc2.stop(t0 + seconds);
    osc.onended = () => ctx.close();
  } catch {
    /* navegador sem som */
  }
}

/**
 * Aviso que ninguém deixa de ver: tela inteira vermelha piscando, sirenes girando e som alto.
 * Usado quando falta campo obrigatório (o pessoal precisa entender na hora o que falta).
 */
export default function BigAlert({ title, items, onClose }: { title: string; items: string[]; onClose: () => void }) {
  useEffect(() => {
    siren();
    navigator.vibrate?.([300, 150, 300, 150, 300]);
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="big-alert" role="alertdialog" aria-modal="true" onClick={onClose}>
      <div className="big-alert-box" onClick={(e) => e.stopPropagation()}>
        <div className="big-alert-sirens"><span className="siren">🚨</span><span className="siren">🚨</span><span className="siren">🚨</span></div>
        <h1>{title}</h1>
        <p className="big-alert-sub">Falta preencher:</p>
        <ul>{items.map((i) => <li key={i}>⚠️ {i}</li>)}</ul>
        <button className="big-alert-ok" onClick={onClose} autoFocus>ENTENDI, VOU PREENCHER</button>
      </div>
    </div>
  );
}
