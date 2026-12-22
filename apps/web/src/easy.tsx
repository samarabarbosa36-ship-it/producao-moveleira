import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from './auth';

/**
 * Visual para quem tem dificuldade de ler: cada serviço da fábrica tem sempre a mesma cor e o mesmo desenho,
 * no Início da fábrica e no topo da tela. Verde fica reservado para "feito / confirmar" e vermelho para defeito ou erro.
 */
const DRAW: Record<string, string> = {
  corte: 'M4 3h16v18H4zM4 10h9M13 3v18M13 14h7',
  duplagem: 'M3 8l9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5',
  fitagem: 'M10 17a7 7 0 1 1 0-14 7 7 0 0 1 0 14zM10 12.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5zM10 17h11v4h-6v-4',
  virar: 'M4 9a8 8 0 0 1 14-3l2 2M20 3v5h-5M20 15a8 8 0 0 1-14 3l-2-2M4 21v-5h5',
  embalar: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7.5 5l9 4',
  carregar: 'M2 5h12v12H2zM14 9h4l4 4v4h-8M6.5 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17.5 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  defeito: 'M4 3h16v18H4zM12 3l-3 6 5 3-4 4 2 5',
  retalho: 'M3 3h10v8h8v10H3zM17 3h4v4h-4z',
  lotes: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  ponto: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l4 2',
  ajuda: 'M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM9.5 8a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.7-.9 1.4M12 14.2v.1',
  maquina: 'M14.5 6.5a4.5 4.5 0 0 1 6-1l-3 3 1 2 2 .5 1-2a4.5 4.5 0 0 1-6 5L8 21.5l-4-4 7.5-7.5a4.5 4.5 0 0 1 3-3.5z',
  leitor: 'M3 5v14M7 5v14M10 5v14M14 5v14M17 5v14M21 5v14',
  chapa: 'M4 3h16v18H4z',
  casa: 'M3 11l9-8 9 8M5 10v11h14V10M10 21v-6h4v6',
  voltar: 'M20 12H5M11 5l-7 7 7 7',
  feito: 'M4 13l5 5L20 6',
  erro: 'M6 6l12 12M18 6L6 18',
  aviso: 'M12 5v9M12 18.5v.1',
  desfazer: 'M4 9h10a6 6 0 0 1 0 12h-3M8 4L3 9l5 5',
};

export function BigIcon({ name }: { name: string }) {
  return (
    <svg className="ez-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={DRAW[name] ?? ''} />
    </svg>
  );
}

/** Serviços da fábrica: o nome da cor vira a classe .t-<cor> do easy.css. */
export type Tone = 'azul' | 'roxo' | 'laranja' | 'petroleo' | 'marrom' | 'chumbo' | 'vermelho' | 'oliva' | 'rosa' | 'ciano' | 'verde';

/** Botão gigante de uma tela: desenho, uma ou duas palavras e quanto falta. */
export function BigTile({ to, icon, tone, label, count, hint }: { to: string; icon: string; tone: Tone; label: string; count?: number | null; hint?: string }) {
  return (
    <Link to={to} className={`ez-tile t-${tone}`}>
      <BigIcon name={icon} />
      <span className="ez-tile-l">{label}</span>
      {count ? <span className="ez-tile-n" title={hint}><b>{count}</b>{hint && <small>{hint}</small>}</span> : null}
    </Link>
  );
}

/** Topo das telas da fábrica: volta ao Início, desenho colorido e nome grande, sem texto comprido. */
export function EasyHead({ icon, tone, title, children }: { icon: string; tone: Tone; title: string; children?: ReactNode }) {
  const { can } = useAuth();
  return (
    <div className="ez-head">
      {can('lots.view') && <Link to="/fabrica" className="ez-back no-print"><BigIcon name="casa" />Início</Link>}
      <span className={`ez-badge t-${tone}`}><BigIcon name={icon} /></span>
      <h1>{title}</h1>
      {children && <div className="ez-head-acts">{children}</div>}
    </div>
  );
}

export type EasyFeedback = { kind: 'ok' | 'warn' | 'err' | 'choose'; title: string; detail?: string };

/** Resposta da bipagem: cor cheia e desenho enorme, para entender de longe sem ler. */
export function BigFeedback({ fb, children }: { fb: EasyFeedback; children?: ReactNode }) {
  return (
    <div className={`ez-fb ${fb.kind}`} role="status">
      <BigIcon name={fb.kind === 'ok' ? 'feito' : fb.kind === 'err' ? 'erro' : 'aviso'} />
      <div>
        <div className="ez-fb-t">{fb.title}</div>
        {fb.detail && <div>{fb.detail}</div>}
        {children}
      </div>
    </div>
  );
}
