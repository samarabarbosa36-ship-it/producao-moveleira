import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';

type N = {
  id: string; kind: string; text: string; actorName: string | null; readAt: string | null; createdAt: string;
  card: { id: string; number: number; title: string; column: { name: string } };
};

const ICON: Record<string, string> = { movido: '➜', comentario: '💬', atribuido: '👤', entrega: '📅', anexo: '📎', producao: '🏭' };

/** Avisos do quadro para quem está logado: cartões em que é vendedor, projetista, está no cartão ou é dono da etapa. */
export default function BoardNotifications() {
  const nav = useNavigate();
  const { data, error, loading, reload } = useLoad<{ linked: boolean; unread: number; items: N[] }>(() => api.get('/board/avisos'), []);
  async function readAll() {
    await api.post('/board/avisos/lidos', {});
    window.dispatchEvent(new Event('pm-board-read'));
    reload();
  }
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Meus avisos</h1>
          <p className="muted">O que mudou nos cartões em que você é vendedor, projetista, está no cartão ou é responsável pela etapa.</p>
        </div>
        <div className="row">
          {!!data?.unread && <button onClick={readAll}>Marcar todos como lidos</button>}
          <Link className="btn" to="/quadro">Quadro</Link>
        </div>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      {data && !data.linked && (
        <div className="alert warn">Seu login ainda não está ligado a uma pessoa da equipe. Peça a um chefe para ligar em Comercial › Colunas e equipe.</div>
      )}
      {data?.linked && data.items.length === 0 && <p className="muted">Nenhum aviso por enquanto.</p>}
      <ul className="notif-list">
        {(data?.items ?? []).map((n) => (
          <li key={n.id} className={n.readAt ? '' : 'unread'} onClick={() => nav(`/quadro?cartao=${n.card.id}`)}>
            <span className="notif-icon">{ICON[n.kind] ?? '•'}</span>
            <div>
              <div>{n.text}</div>
              <div className="muted small">
                {n.actorName ? `${n.actorName} · ` : ''}{new Date(n.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · #{n.card.number} em {n.card.column.name}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
