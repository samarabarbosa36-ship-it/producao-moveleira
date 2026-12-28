import type { AnchorHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';
import { usePhone } from '../hooks';

/** Cada projeto abre na própria guia, com a tela toda; se já estiver aberto, volta para a guia dele. No celular, na mesma tela. */
export function AbrirProjeto3D({ id, ...a }: { id: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const fone = usePhone();
  return fone ? <Link to={`/projetos-3d/${id}`} {...a} /> : <a href={`/projetos-3d/${id}`} target={`p3d-${id}`} {...a} />;
}
