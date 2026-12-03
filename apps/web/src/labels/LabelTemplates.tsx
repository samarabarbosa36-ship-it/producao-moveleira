import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { LabelSvg, LabelTemplate } from './LabelRender';

const TYPE_LABEL = { PECA: 'Etiquetas de peças', RETALHO: 'Etiquetas de retalhos' } as const;

export default function LabelTemplates() {
  const { can } = useAuth();
  const nav = useNavigate();
  const { data, error, loading, reload } = useLoad<LabelTemplate[]>(() => api.get('/label-templates'), []);
  const [err, setErr] = useState<string | null>(null);
  const edit = can('labels.manage');

  const duplicate = async (t: LabelTemplate) => {
    setErr(null);
    try {
      const c = await api.post<LabelTemplate>('/label-templates', { ...t, id: undefined, name: `${t.name} (cópia)`, isDefault: false });
      nav(`/etiquetas/${c.id}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const remove = async (t: LabelTemplate) => {
    if (!window.confirm(`Excluir o modelo "${t.name}"?`)) return;
    setErr(null);
    try {
      await api.del(`/label-templates/${t.id}`);
      reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const makeDefault = async (t: LabelTemplate) => {
    setErr(null);
    try {
      await api.patch(`/label-templates/${t.id}`, { isDefault: true });
      reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div>
      <div className="spread">
        <h1 style={{ margin: 0 }}>Modelos de etiqueta</h1>
        {edit && (
          <div className="row">
            <Link className="btn" to="/etiquetas/novo?tipo=PECA">+ Modelo de peça</Link>
            <Link className="btn" to="/etiquetas/novo?tipo=RETALHO">+ Modelo de retalho</Link>
          </div>
        )}
      </div>
      <p className="muted small">
        Para imprimir, abra o plano de corte de um lote e use o botão <b>Etiquetas</b>, ou selecione retalhos na tela <Link to="/retalhos">Retalhos</Link>.
        O modelo marcado como padrão já vem escolhido na impressão.
      </p>
      <ErrorBox error={error || err} />
      <Loading show={loading} />
      {(['PECA', 'RETALHO'] as const).map((type) => (
        <div key={type} className="panel">
          <h2>{TYPE_LABEL[type]}</h2>
          <div className="lt-grid">
            {(data ?? []).filter((t) => t.type === type).map((t) => (
              <div key={t.id} className="lt-card">
                <div className="lt-prev"><LabelSvg template={t} /></div>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <b>{t.name}</b> {t.isDefault && <span className="badge ok">padrão</span>}
                    <div className="muted small">{Number(t.widthMm)} × {Number(t.heightMm)} mm · {t.elements.length} elementos</div>
                  </div>
                </div>
                {edit && (
                  <div className="row" style={{ marginTop: 6 }}>
                    <Link className="btn" to={`/etiquetas/${t.id}`}>Editar</Link>
                    <button onClick={() => duplicate(t)}>Duplicar</button>
                    {!t.isDefault && <button onClick={() => makeDefault(t)}>Tornar padrão</button>}
                    <button className="link err-text" onClick={() => remove(t)}>Excluir</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
