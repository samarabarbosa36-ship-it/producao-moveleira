import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDate } from '../api';
import { ApprovalBadge } from '../approvals/common';
import { useAuth } from '../auth';
import { useLoad, usePhone } from '../hooks';
import { ErrorBox, Loading, Modal } from '../ui';
import { AbrirProjeto3D } from './AbrirProjeto3D';
import { Ic } from './icones';
import './estilo';

type Linha = { id: string; code: string; name: string; client: string | null; updatedAt: string; updatedBy: { name: string } | null; modules: number; planta: { x: number; y: number }[][]; rev: number; sentRev: number | null; project: { id: string; code: string; approval: string | null; lots: number } | null };
/** Projetos 3D feitos aqui no sistema. */
export default function Projetos3D() {
  const nav = useNavigate(), fone = usePhone(), { can } = useAuth();
  const { data, error, loading, reload } = useLoad(() => api.get<Linha[]>('/projetos-3d'), []);
  const [q, setQ] = useState('');
  const [novo, setNovo] = useState<{ name: string; client: string; copyOf?: Linha } | null>(null);
  const [apagar, setApagar] = useState<Linha | null>(null);
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const faz = async (f: () => Promise<void>) => { setBusy(true); setErr(null); try { await f(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const criar = () => {
    // A guia abre no clique (depois da resposta o navegador bloquearia) e recebe o endereço quando o projeto existir.
    const g = fone ? null : window.open('', '_blank');
    return faz(async () => {
      try {
        const { id } = await api.post<{ id: string }>('/projetos-3d', { name: novo!.name.trim(), client: novo!.client.trim() || null, copyOf: novo!.copyOf?.id ?? null });
        if (!g) { nav(`/projetos-3d/${id}`); return; }
        g.name = `p3d-${id}`;
        g.location.href = `/projetos-3d/${id}`;
        setNovo(null);
        await reload();
      } catch (e) { g?.close(); throw e; }
    });
  };
  // Voltou da guia do projeto: a lista mostra o que mudou lá.
  useEffect(() => { const f = () => { if (document.visibilityState === 'visible') void reload(); }; document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f); }, [reload]);
  const rows = (data ?? []).filter((r) => !q || `${r.code} ${r.name} ${r.client ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="p3ui p3l">
      <div className="p3l-topo">
        <div><h1>Projeto 3D</h1><p className="muted">Desenhe o ambiente e mande as peças direto para a produção.</p></div>
        {data && data.length > 6 && <label className="p3-acha"><Ic n="busca" /><input type="search" placeholder="Código, nome ou cliente" aria-label="Buscar projeto" value={q} onChange={(e) => setQ(e.target.value)} /></label>}
        <Link to="/sketchup" className="btn"><Ic n="cubo" />Plugin do SketchUp</Link>
        {can('design3d.setup') && <Link to="/projetos-3d/padroes" className="btn"><Ic n="ajustes" />Padrões e biblioteca</Link>}
        <button className="primary" onClick={() => setNovo({ name: '', client: '' })}><Ic n="mais" />Novo projeto</button>
      </div>
      <ErrorBox error={error} />
      <Loading show={loading && !data} />
      <div className="p3-cards">
        {rows.map((r) => (
          <div key={r.id} className="p3-card">
            <AbrirProjeto3D id={r.id} className="p3-card-a">
              <Planta f={r.planta} />
              <span className="p3-card-t"><b>{r.name}</b><span className="muted">{r.client || 'Sem cliente'}</span></span>
            </AbrirProjeto3D>
            <div className="p3-card-s">
              {!r.project ? <span className="badge">Desenhando</span> : r.project.lots ? <span className="badge ok">Já tem lote</span> : r.project.approval ? <ApprovalBadge status={r.project.approval} /> : <span className="badge info">Peças geradas</span>}
              {r.project && r.sentRev != null && r.rev > r.sentRev && !r.project.lots && <span className="badge warn">Mudou depois de mandar</span>}
              <span className="muted small">{r.code} · {r.modules} {r.modules === 1 ? 'módulo' : 'módulos'} · {fmtDate(r.updatedAt)}{r.updatedBy ? ` · ${r.updatedBy.name}` : ''}</span>
            </div>
            <div className="p3-card-b">
              <AbrirProjeto3D id={r.id} className="btn">Abrir</AbrirProjeto3D>
              {r.project && <Link to={`/dinabox/${r.project.id}`} className="btn">Produção</Link>}
              <span className="p3-esp" />
              <button className="p3-so p3-q" title="Duplicar" aria-label={`Duplicar ${r.name}`} onClick={() => setNovo({ name: `${r.name} (cópia)`, client: r.client ?? '', copyOf: r })}><Ic n="copiar" /></button>
              {!r.project && <button className="p3-so p3-q" title="Excluir" aria-label={`Excluir ${r.name}`} onClick={() => setApagar(r)}><Ic n="lixo" /></button>}
            </div>
          </div>
        ))}
      </div>
      {data && !rows.length && <div className="p3-vazio muted">{q ? 'Nada encontrado.' : 'Nenhum projeto 3D ainda. Clique em Novo projeto para começar pelas paredes.'}</div>}
      {novo && (
        <Modal title={novo.copyOf ? `Duplicar ${novo.copyOf.code}` : 'Novo projeto 3D'} onClose={() => setNovo(null)} actions={<><button onClick={() => setNovo(null)}>Cancelar</button><button className="primary" disabled={busy || !novo.name.trim()} onClick={criar}>{busy ? 'Criando…' : novo.copyOf ? 'Duplicar' : 'Criar e desenhar as paredes'}</button></>}>
          <ErrorBox error={err} />
          <form onSubmit={(e) => { e.preventDefault(); if (novo.name.trim() && !busy) void criar(); }}>
            <label className="f">Nome do ambiente<input autoFocus maxLength={120} value={novo.name} placeholder="ex.: Cozinha" onChange={(e) => setNovo({ ...novo, name: e.target.value })} /></label>
            <label className="f">Cliente<input maxLength={120} value={novo.client} onChange={(e) => setNovo({ ...novo, client: e.target.value })} /></label>
            <button hidden />
          </form>
        </Modal>
      )}
      {apagar && <Modal title={`Excluir ${apagar.code}?`} onClose={() => setApagar(null)} actions={<><button onClick={() => setApagar(null)}>Cancelar</button><button className="danger" disabled={busy} onClick={() => faz(async () => { await api.del(`/projetos-3d/${apagar.id}`); setApagar(null); await reload(); })}>Excluir</button></>}>
        <ErrorBox error={err} /><p>O projeto <b>{apagar.name}</b> será apagado e não volta.</p></Modal>}
    </div>
  );
}

/** Planta do projeto em miniatura: a primeira forma é o ambiente, as outras são os módulos. */
function Planta({ f }: { f: Linha['planta'] }) {
  const ps = f.flat();
  if (ps.length < 2) return <span className="p3-planta"><Ic n="paredes" /></span>;
  const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y), x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y, g = Math.max(w, h * 2) * 0.1;
  const pts = (l: Linha['planta'][number]) => l.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ');
  return <span className="p3-planta"><svg viewBox={`${x - g} ${y - g} ${w + 2 * g} ${h + 2 * g}`} aria-hidden>{f.slice(1).map((l, i) => <polygon key={i} points={pts(l)} />)}<polyline points={pts(f[0])} /></svg></span>;
}
