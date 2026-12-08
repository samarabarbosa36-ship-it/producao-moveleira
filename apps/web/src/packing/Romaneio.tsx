import { Link, useParams } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { KIND_LABEL, VOL_STATUS, View, fmtKg, itemText } from './PackingProject';

const qty = (n: string | number) => String(Math.round(Number(n) * 1000) / 1000).replace('.', ',');

/** Romaneio do projeto: todos os volumes com o conteúdo, para conferir na entrega e assinar. */
export default function Romaneio() {
  const { id } = useParams();
  const { data, error, loading } = useLoad<View>(() => api.get(`/packing/projects/${id}`), [id]);
  if (!data) return <div><ErrorBox error={error} /><Loading show={loading} /></div>;
  const vols = data.volumes;
  const open = vols.filter((v) => v.status === 'ABERTO').length;
  const left = data.expected.filter((e) => e.packed < e.quantity - 1e-9);
  return (
    <div className="romaneio">
      <div className="spread no-print" style={{ marginBottom: 12 }}>
        <Link to={`/embalagem/${id}`}>← Voltar</Link>
        <button className="primary" onClick={() => window.print()}>🖨 Imprimir romaneio</button>
      </div>
      {open > 0 && <p className="badge warn no-print">{open} volume(s) ainda aberto(s): feche antes de imprimir o romaneio final.</p>}
      <div className="rom-head">
        <img src="/logo-icone.png" alt="" />
        <div>
          <h1 style={{ margin: 0 }}>Romaneio de carga</h1>
          <div><b>{data.project.code} {data.project.name}</b></div>
          <div>Cliente: {data.project.client ?? '—'}</div>
        </div>
        <div className="rom-tot">
          <div>{vols.length} volume(s) · {fmtKg(data.weightKg)}</div>
          <div className="muted small">Emitido em {new Date().toLocaleString('pt-BR')}</div>
        </div>
      </div>
      <table className="rom-table">
        <thead><tr><th style={{ width: 50 }}>Vol.</th><th>Conteúdo</th><th style={{ width: 70 }}>Qtd.</th><th style={{ width: 90 }}>Conferido</th></tr></thead>
        <tbody>
          {vols.map((v) => (
            v.items.length ? v.items.map((i, k) => (
              <tr key={i.id} className={k === 0 ? 'first' : ''}>
                {k === 0 && <td rowSpan={v.items.length}><b style={{ fontSize: 16 }}>{v.number}</b><div className="small">{v.code}</div>{v.description && <div className="small">{v.description}</div>}<div className="small"><b>{fmtKg(v.weightKg)}</b></div>{v.status !== 'FECHADO' && <div className="small">{VOL_STATUS[v.status][0]}</div>}</td>}
                <td><span className="muted small">{KIND_LABEL[i.kind]} · </span>{itemText(i)}</td>
                <td>{qty(i.quantity)} {i.unit}</td>
                {k === 0 && <td rowSpan={v.items.length} className="rom-check">☐{v.shippedAt && <div className="small">carregado {fmtDate(v.shippedAt)}</div>}</td>}
              </tr>
            )) : (
              <tr key={v.id} className="first"><td><b>{v.number}</b><div className="small">{v.code}</div></td><td className="muted">vazio</td><td /><td className="rom-check">☐</td></tr>
            )
          ))}
          {!vols.length && <tr><td colSpan={4} className="muted">Nenhum volume.</td></tr>}
        </tbody>
      </table>
      {data.fromDinabox && left.length > 0 && (
        <div className="rom-left">
          <b>Ainda não embalado ({left.length}):</b> {left.map((e) => `${e.reference} ${e.description}${e.unit !== 'un' || e.quantity - e.packed !== 1 ? ` (${qty(e.quantity - e.packed)} ${e.unit})` : ''}`).join('; ')}
        </div>
      )}
      <div className="rom-sign">
        <div>Conferido na fábrica (nome e data)</div>
        <div>Motorista</div>
        <div>Recebido pelo cliente (nome e data)</div>
      </div>
    </div>
  );
}
