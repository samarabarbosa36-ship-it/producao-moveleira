import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import CamEditor, { CamDesign, CAM_TYPE_LABEL } from './CamEditor';

type Tpl = { id: string; name: string; design: CamDesign; refWidthMm: string; refLengthMm: string; anchorX: string; anchorY: string; updatedAt: string };
const AX: Record<string, string> = { esquerda: 'da borda esquerda', direita: 'da borda direita', centro: 'do centro', esticar: 'das duas bordas' };
const AY: Record<string, string> = { baixo: 'da ponta de baixo', cima: 'da ponta de cima', centro: 'do centro', esticar: 'das duas pontas' };

/** Modelos de desenho de usinagem (cava, puxador, chanfro): desenhados numa peça de referência e usados em outras. */
export default function CamTemplates() {
  const { can } = useAuth();
  const edit = can('cutplans.manage');
  const list = useLoad<Tpl[]>(() => api.get('/cam/templates'), []);
  const [open, setOpen] = useState<{ tpl: Tpl | null; W: number; L: number; T: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const remove = async (t: Tpl) => {
    if (!window.confirm(`Excluir o modelo "${t.name}"? As peças que já usaram continuam com o desenho.`)) return;
    try {
      await api.del(`/cam/templates/${t.id}`);
      list.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const saveExisting = (t: Tpl) => async (d: CamDesign) => {
    await api.patch(`/cam/templates/${t.id}`, { name: t.name, design: d, refWidthMm: open!.W, refLengthMm: open!.L, anchorX: t.anchorX, anchorY: t.anchorY });
    list.reload();
  };
  return (
    <div>
      <div className="page-head">
        <div>
          <div className="crumb"><Link to="/lotes">Lotes</Link> › Modelos de desenho</div>
          <h1>Modelos de desenho</h1>
          <p className="muted">Desenhos de usinagem prontos (cava, puxador, chanfro), como no Aspire. Na peça, abra o desenho e use "Inserir modelo": ele se ajusta ao tamanho da peça pela âncora escolhida.</p>
        </div>
        {edit && <button className="primary" onClick={() => setOpen({ tpl: null, W: 400, L: 1170, T: 15 })}>+ Novo modelo</button>}
      </div>
      <ErrorBox error={list.error || err} />
      <Loading show={list.loading && !list.data} />
      <div className="panel">
        {list.data && !list.data.length && <p className="muted">Nenhum modelo ainda. Crie aqui ou desenhe numa peça e use "Salvar como modelo".</p>}
        {!!list.data?.length && (
          <table className="table">
            <thead><tr><th>Modelo</th><th>Peça de referência</th><th>Medidas valem</th><th>Percursos</th><th /></tr></thead>
            <tbody>
              {list.data.map((t) => (
                <tr key={t.id}>
                  <td><b>{t.name}</b></td>
                  <td>{Number(t.refWidthMm)} × {Number(t.refLengthMm)} mm</td>
                  <td className="small">{AX[t.anchorX] ?? t.anchorX} · {AY[t.anchorY] ?? t.anchorY}</td>
                  <td className="small">{t.design.toolpaths.map((p) => `${CAM_TYPE_LABEL[p.type]} "${p.name}"`).join(', ') || <span className="muted">só vetores</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button onClick={() => setOpen({ tpl: t, W: Number(t.refWidthMm), L: Number(t.refLengthMm), T: 15 })}>{edit ? 'Editar' : 'Ver'}</button>
                    {edit && <button className="link" onClick={() => remove(t)}>excluir</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {open && (
        <CamEditor key={open.tpl?.id ?? 'novo'} W={open.W} L={open.L} T={open.T} initial={open.tpl?.design ?? null} canEdit={edit}
          title={open.tpl ? `Modelo: ${open.tpl.name}` : 'Novo modelo de desenho'}
          onClose={() => { setOpen(null); list.reload(); }}
          onSave={open.tpl && edit ? saveExisting(open.tpl) : undefined} saveLabel="Salvar modelo"
          refSize={{ onChange: (W, L, T) => setOpen({ ...open, W, L, T }) }} />
      )}
    </div>
  );
}
