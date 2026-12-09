import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';

/** Botão nas telas do projeto (Dinabox e produção): abre o cartão do quadro ou cria um já ligado ao projeto. */
export default function ProjectCardLink({ projectId }: { projectId: string }) {
  const { can } = useAuth();
  const nav = useNavigate();
  const { data } = useLoad<{ id: string; number: number; title: string; column: { name: string } }[]>(
    () => (can('board.view') ? api.get(`/board/projeto/${projectId}/cartoes`) : Promise.resolve([])), [projectId]);
  if (!can('board.view') || !data) return null;
  if (data.length) {
    return <button onClick={() => nav(`/quadro?cartao=${data[0].id}`)} title={`#${data[0].number} em ${data[0].column.name}`}>Cartão no quadro · {data[0].column.name}</button>;
  }
  if (!can('board.manage')) return null;
  return (
    <button onClick={async () => { const c = await api.post(`/board/projeto/${projectId}/cartao`); nav(`/quadro?cartao=${c.id}`); }}>
      + Cartão no quadro
    </button>
  );
}
