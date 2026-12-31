/** Ícones do Projeto 3D: um traço só, na cor do texto. */
const D = {
  voltar: 'M15 5l-7 7 7 7', x: 'M6 6l12 12M18 6L6 18', certo: 'M5 12.5l4.5 4.5L19 7.5', mais: 'M12 5v14M5 12h14',
  desfazer: 'M8 5L4 9l4 4M4 9h10a5.5 5.5 0 010 11h-3', refazer: 'M16 5l4 4-4 4M20 9H10a5.5 5.5 0 000 11h3', normal: 'M5 4v5h5M5.5 9A8 8 0 114 13.5',
  salvar: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6', baixar: 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14', lixo: 'M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5',
  lapis: 'M4.5 19.5l1-4L16.5 4.5l3 3-11 11zM14 7l3 3', copiar: 'M9 9h11v11H9zM5 15H4V4h11v1', estrela: 'M12 4l2.5 5.2 5.7.7-4.2 3.9 1.1 5.7L12 16.7l-5.1 2.8L8 13.8 3.8 9.9l5.7-.7z',
  busca: 'M10.5 17a6.5 6.5 0 100-13 6.5 6.5 0 000 13zM15.5 15.5L21 21', dinheiro: 'M3 7h18v11H3zM12 15a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM6 10v.1M18 15v.1', fabrica: 'M4 20V9l5 3.5V9l5 3.5V5h5v15zM8 16.5v.1M12 16.5v.1M16 16.5v.1',
  paredes: 'M4 20V4h16v9h-8v7zM12 13V4', casa: 'M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-6h4v6', cima: 'M5 5h14v14H5zM5 12h7v7M12 5v3', perto: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 9h6v6H9z', cheia: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  porta: 'M6 21V4h12v17M3 21h18M14.5 12.5v1', separar: 'M9.5 9.5h5v5h-5zM12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4', foto: 'M4 7.5h4L9.5 5h5L16 7.5h4V19H4zM12 16.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z', cubo: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  girar: 'M19 5v5h-5M18.5 10A7.5 7.5 0 1019.5 14', lados: 'M8 8l-4 4 4 4M16 8l4 4-4 4M4 12h16', aviso: 'M12 4l9 15.5H3zM12 10v4.5M12 17v.1', painelE: 'M4 5h16v14H4zM9.5 5v14', painelD: 'M4 5h16v14H4zM14.5 5v14', ajustes: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.2a2.2 2.2 0 100-4.4 2.2 2.2 0 000 4.4zM9 19.2a2.2 2.2 0 100-4.4 2.2 2.2 0 000 4.4z',
  pedra: 'M3 9l9-4 9 4-9 4zM3 9v3l9 4 9-4V9', balde: 'M5 11l7-7 8 8-7 7a2 2 0 01-2.800 0L5 13.800a2 2 0 010-2.800zM4.500 12.500h15M20.500 16.500s1.500 2 1.500 3a1.500 1.500 0 01-3 0c0-1 1.500-3 1.500-3z',
  quadro: 'M5 5h14v14H5z',
  modulos: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', regua: 'M3 15.500L15.500 3 21 8.500 8.500 21zM7 11.500l2 2M10 8.500l2.500 2.500M13 5.500l2 2', camadas: 'M12 3.500l9 4.500-9 4.500L3 8zM3 12l9 4.500 9-4.500M3 16l9 4.500 9-4.500',
  paleta: 'M12 3.500a8.500 8.500 0 100 17c1.500 0 2-1 1.500-2.200-.5-1.300.3-2.300 1.700-2.300h2.300c2 0 3-1.500 3-3.500 0-5-3.800-9-8.500-9zM7.500 12v.1M9.500 7.700v.1M14.500 7.700v.1', puxador: 'M6 3h12v18H6zM14.500 9v6', ferragem: 'M4 5h6v14H4zM14 5h6v14h-6zM10 9h4M10 15h4M7 8v.1M7 16v.1M17 8v.1M17 16v.1',
  olho: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 15a3 3 0 100-6 3 3 0 000 6z', cota: 'M4 6v12M20 6v12M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3', pe: 'M6 3h12v18H6zM15 6v6', deitado: 'M6 3h12v18H6zM11 6.500h4.500', topo: 'M3 7h18v10H3zM9 9.500h6', meio: 'M3 7h18v10H3zM9 12h6', nao: 'M12 20.500a8.500 8.500 0 100-17 8.500 8.500 0 000 17zM6 6l12 12',
} as const;
export type Icone = keyof typeof D;
export const Ic = ({ n }: { n: Icone }) => <svg className="p3-ic" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={D[n]} /></svg>;
