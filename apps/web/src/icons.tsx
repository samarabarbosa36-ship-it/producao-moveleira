/** Ícones simples de traço (24×24), no estilo de contorno. */
const P: Record<string, string> = {
  financeiro: 'M12 2v20M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
  quadro: 'M3 4h5v16H3zM10 4h5v11h-5zM17 4h4v7h-4z',
  painel: 'M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z',
  importar: 'M12 3v12m0 0-4-4m4 4 4-4M4 17v3h16v-3',
  importacoes: 'M4 4h16v4H4zM4 10h16v4H4zM4 16h16v4H4z',
  lotes: 'M3 7l9-4 9 4-9 4-9-4zM3 12l9 4 9-4M3 17l9 4 9-4',
  projetos: 'M3 6h6l2 2h10v11H3z',
  avarias: 'M12 3l10 18H2zM12 10v5M12 18h.01',
  retalhos: 'M3 3h11v7h7v11H3zM14 3l7 7',
  materiais: 'M4 5h16v4H4zM4 11h16v4H4zM4 17h16v3H4z',
  etiquetas: 'M3 12V3h9l9 9-9 9zM7.5 7.5h.01',
  maquina: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  usuarios: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  chamados: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM8 9h8M8 13h5',
  outrolado: 'M4 7h13l-3-3M20 17H7l3 3M4 7v4M20 17v-4',
  dinabox: 'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
  embalagem: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7.5 5l9 4',
  apontamento: 'M3 5v14M7 5v14M10 5v14M14 5v14M17 5v14M21 5v14',
  aprovacoes: 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9',
  estoque: 'M3 21V8l9-5 9 5v13M7 21v-8h10v8M7 17h10',
  cadastro: 'M4 4h16v16H4zM8 8h8M8 12h8M8 16h5',
  auditoria: 'M14 2H6v20h12V6zM14 2v4h4M8 13h8M8 17h8M8 9h2',
};

export function Icon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] ?? ''} />
    </svg>
  );
}
