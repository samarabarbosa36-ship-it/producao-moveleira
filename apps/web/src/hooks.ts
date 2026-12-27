import { DependencyList, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

/** Texto de busca da tela que começa com o ?q= do endereço (é assim que a busca geral abre a lista já filtrada). */
export function useUrlQuery() {
  const { search, key } = useLocation();
  const [q, setQ] = useState(() => new URLSearchParams(search).get('q') ?? '');
  useEffect(() => {
    const v = new URLSearchParams(search).get('q');
    if (v != null) setQ(v);
  }, [search, key]);
  return [q, setQ] as const;
}

/** Carrega dados da API e expõe recarregar/erro/carregando. */
export function useLoad<T>(fn: () => Promise<T>, deps: DependencyList) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Busca enquanto digita: só vale a resposta do último pedido (uma resposta atrasada não sobrescreve a nova).
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);
  const reload = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const d = await run();
      if (my !== seq.current) return;
      setData(d);
      setError(null);
    } catch (e) {
      if (my !== seq.current) return;
      setError((e as Error).message);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [run]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, setData, error, loading, reload };
}

/**
 * Busca enquanto digita: chama `apply` sozinho quando a pessoa para de digitar por um instante
 * (não precisa apertar Enter). O Enter continua funcionando na hora.
 */
export function useSearchAsYouType<T>(value: T, apply: (v: T) => void, ms = 350) {
  const first = useRef(true);
  const fn = useRef(apply);
  fn.current = apply;
  const key = JSON.stringify(value);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => fn.current(value), ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ms]);
}

/** Tela de celular (mesma largura do phone.css). Só para quando o CSS sozinho não resolve: outra ordem ou outro lugar na tela. */
const PHONE = '(max-width: 640px)';
export function usePhone() {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE);
    const on = () => setPhone(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}
