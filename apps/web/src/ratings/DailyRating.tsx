import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { RatingForm } from './RatingForm';

const localDay = () => new Date().toLocaleDateString('sv-SE');

/**
 * Telinha de avaliação: aparece na primeira vez que a pessoa abre o sistema no dia. Quem decide é o servidor, então
 * vale para todos os aparelhos dela. Se a aba ficou aberta de um dia para o outro, aparece quando ela volta para a aba.
 */
export default function DailyRating() {
  const [show, setShow] = useState(false);
  const asked = useRef('');
  useEffect(() => {
    const check = () => {
      // Aba em segundo plano não gasta a vez do dia.
      if (document.visibilityState !== 'visible' || asked.current === localDay()) return;
      asked.current = localDay();
      api.post<{ show: boolean }>('/avaliacoes/abrir').then((r) => { if (r.show) setShow(true); }).catch(() => { asked.current = ''; });
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
  return show ? <RatingForm onClose={() => setShow(false)} /> : null;
}
