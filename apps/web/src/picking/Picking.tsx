import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad } from '../hooks';
import { ErrorBox, Loading } from '../ui';
import { PICK_STATUS, day, q } from './common';
import './picking.css';

type Row = {
  id: string; project: { id: string; code: string; name: string; client: string | null }; approvedAt: string | null; approvedBy: string | null;
  deliveryDate: string | null; items: number; need: number; separated: number; delivered: number; missing: number; percent: number; status: string;
};

/** Estoque › Separação: fila dos projetos aprovados para o almoxarifado separar e entregar. */
export default function Picking() {
  const [all, setAll] = useState(false);
  const [find, setFind] = useState('');
  const [only, setOnly] = useState('');
  const list = useLoad<Row[]>(() => api.get(`/separacao${all ? '?todos=1' : ''}`), [all]);
  const rows = useMemo(() => {
    const f = find.trim().toLowerCase();
    return (list.data ?? []).filter((r) => (!only || r.status === only) && (!f || `${r.project.code} ${r.project.name} ${r.project.client ?? ''}`.toLowerCase().includes(f)));
  }, [list.data, find, only]);
  const count = (s: string) => (list.data ?? []).filter((r) => r.status === s).length;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <div className="spread">
        <div>
          <h1 style={{ marginBottom: 4 }}>Separação por projeto</h1>
          <div className="muted">Projetos aprovados: separe pela lista da prateleira, bipe ou marque, e entregue anotando quem recebeu.</div>
        </div>
      </div>
      <div className="kpis">
        {(['A_SEPARAR', 'SEPARANDO', 'SEPARADO'] as const).map((s) => (
          <button key={s} className={`kpi kpi-btn ${only === s ? 'on' : ''}`} onClick={() => setOnly(only === s ? '' : s)}>
            <div className="muted small">{PICK_STATUS[s].label}</div><b>{count(s)}</b>
          </button>
        ))}
        <div className="kpi"><div className="muted small">Com falta (esperando compra)</div><b style={{ color: 'var(--err)' }}>{(list.data ?? []).filter((r) => r.missing > 0).length}</b></div>
      </div>
      <div className="row no-print" style={{ margin: '8px 0' }}>
        <input placeholder="Buscar projeto ou cliente" value={find} onChange={(e) => setFind(e.target.value)} style={{ minWidth: 240 }} />
        <label className="row small"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Mostrar os já entregues</label>
      </div>
      <ErrorBox error={list.error} />
      <Loading show={list.loading && !list.data} />
      <div className="pk-queue">
        {rows.map((r) => {
          const st = PICK_STATUS[r.status] ?? { label: r.status, cls: '' };
          const late = r.deliveryDate && r.deliveryDate.slice(0, 10) < today && r.status !== 'ENTREGUE';
          return (
            <Link key={r.id} to={`/separacao/${r.id}`} className={`pk-card ${r.status === 'ENTREGUE' ? 'done' : ''}`}>
              <div className="spread">
                <b className="pk-code">{r.project.code}</b>
                <span className={`badge ${st.cls}`}>{st.label}</span>
              </div>
              <div className="pk-name">{r.project.name}</div>
              {r.project.client && <div className="muted small">{r.project.client}</div>}
              <div className="pk-bar"><i style={{ width: `${Math.min(100, r.percent)}%` }} /></div>
              <div className="spread small">
                <span>{r.percent}% separado · {r.items} itens</span>
                <span className={late ? 'pk-late' : 'muted'}>Entrega {day(r.deliveryDate)}</span>
              </div>
              {r.missing > 0 && <div className="pk-miss small">{r.missing} item(ns) em falta, esperando compra</div>}
              {r.delivered > 0 && r.status !== 'ENTREGUE' && <div className="muted small">Já entregue: {q(r.delivered)} de {q(r.need)}</div>}
            </Link>
          );
        })}
      </div>
      {list.data && !rows.length && <div className="panel muted">{list.data.length ? 'Nada com este filtro.' : 'Nenhum projeto aprovado esperando separação.'}</div>}
    </>
  );
}
