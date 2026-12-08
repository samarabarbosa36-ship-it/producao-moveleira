import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api } from './api';
import { useAuth } from './auth';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import ImportNew from './pages/ImportNew';
import ImportPreview from './pages/ImportPreview';
import Imports from './pages/Imports';
import Lots from './pages/Lots';
import LotDetail from './pages/LotDetail';
import CutPlan from './pages/CutPlan';
import Projects from './pages/Projects';
import ProjectDetail from './pages/ProjectDetail';
import Materials from './pages/Materials';
import Users from './pages/Users';
import Audit from './pages/Audit';
import Offcuts from './pages/Offcuts';
import MachineSettings from './pages/MachineSettings';
import Damages from './pages/Damages';
import OtherSide from './pages/OtherSide';
import { Icon } from './icons';
import LabelTemplates from './labels/LabelTemplates';
import LabelEditor from './labels/LabelEditor';
import LabelPrint from './labels/LabelPrint';
import Tickets from './tickets/Tickets';
import TicketNew from './tickets/TicketNew';
import TicketDetail from './tickets/TicketDetail';
import DinaboxProjects from './dinabox/DinaboxProjects';
import DinaboxProject from './dinabox/DinaboxProject';
import DinaboxNeeds from './dinabox/DinaboxNeeds';
import DinaboxSettings from './dinabox/DinaboxSettings';
import Catalog from './dinabox/Catalog';
import Stock from './stock/Stock';
import Approvals from './approvals/Approvals';
import Scan from './production/Scan';
import ApprovalDetail from './approvals/ApprovalDetail';

const ROLE_LABEL: Record<string, string> = {
  ADMIN: 'Administrador', PROJETISTA: 'Projetista', OPERADOR_CNC: 'Operador CNC', ALMOXARIFE: 'Almoxarife', GESTOR: 'Gestor',
};

export default function App() {
  const { me, loading, logout, can } = useAuth();
  const loc = useLocation();
  const [mine, setMine] = useState(0);
  const [otherSide, setOtherSide] = useState(0);
  const [approvals, setApprovals] = useState(0);
  const seeTickets = can('tickets.create') || can('tickets.handle');
  // Contador de chamados com o usuário: atualiza ao trocar de tela e a cada minuto.
  useEffect(() => {
    if (!me || !can('tickets.handle')) return;
    const load = () => api.get<{ assignedOpen: number }>('/tickets/summary').then((r) => setMine(r.assignedOpen)).catch(() => undefined);
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, loc.pathname]);
  // Peças para usinar do outro lado: contador para os responsáveis (gestores de produção).
  useEffect(() => {
    if (!me || !can('otherside.handle')) return;
    const load = () => api.get<{ pending: number }>('/other-side/summary').then((r) => setOtherSide(r.pending)).catch(() => undefined);
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, loc.pathname]);
  // Projetos aguardando aprovação: contador para os chefes.
  useEffect(() => {
    if (!me || !can('projects.approve')) return;
    const load = () => api.get<any[]>('/approvals?status=PENDENTE').then((r) => setApprovals(r.length)).catch(() => undefined);
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, loc.pathname]);
  if (loading) return <p className="muted" style={{ padding: 24 }}>Carregando…</p>;
  if (!me) return <Login />;
  // Impressão de etiquetas abre sem o menu, só com as etiquetas.
  if (loc.pathname === '/etiquetas/imprimir') return <LabelPrint />;

  const groups: [string, [string, string, string, boolean][]][] = [
    ['Produção', [
      ['/', 'Painel', 'painel', can('lots.view')],
      ['/dinabox', 'Projetos Dinabox', 'dinabox', can('dinabox.import')],
      ['/aprovacoes', 'Aprovação de projetos', 'aprovacoes', can('projects.view') && (can('projects.approve') || can('dinabox.import'))],
      ['/importar', 'Importar CSV', 'importar', can('imports.manage')],
      ['/importacoes', 'Importações', 'importacoes', can('imports.manage')],
      ['/lotes', 'Lotes', 'lotes', can('lots.view')],
      ['/apontamento', 'Apontamento (bipar)', 'apontamento', can('production.scan')],
      ['/projetos', 'Projetos', 'projetos', can('projects.view')],
      ['/avarias', 'Avarias', 'avarias', can('lots.view')],
      ['/outro-lado', 'Usinar outro lado', 'outrolado', can('lots.view')],
      ['/chamados', 'Chamados', 'chamados', seeTickets],
    ]],
    ['Estoque', [
      ['/estoque', 'Estoque', 'estoque', can('stock.view')],
      ['/retalhos', 'Retalhos', 'retalhos', can('offcuts.view')],
      ['/materiais', 'Materiais', 'materiais', can('materials.view')],
      ['/cadastro', 'Cadastro de produtos', 'cadastro', can('catalog.view')],
    ]],
    ['Configurações', [
      ['/configuracoes', 'Máquina e ferramentas', 'maquina', can('materials.view')],
      ['/etiquetas', 'Etiquetas', 'etiquetas', can('lots.view')],
      ['/configuracoes/dinabox', 'Dinabox', 'dinabox', can('dinabox.settings')],
      ['/usuarios', 'Usuários', 'usuarios', can('users.manage')],
      ['/auditoria', 'Auditoria', 'auditoria', can('audit.view')],
    ]],
  ];

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand"><img src="/logo-icone.png" alt="" className="brand-img" /><div><div className="brand-name">Paracatu Madeiras</div><div className="brand-sub">Production</div></div></div>
        <nav>
          {groups.map(([g, items]) => {
            const ok = items.filter(([, , , show]) => show);
            if (!ok.length) return null;
            return (
              <div key={g} style={{ display: 'contents' }}>
                <div className="group">{g}</div>
                {ok.map(([to, label, icon]) => (
                  <NavLink key={to} to={to} end={to === '/' || to === '/configuracoes'}><Icon name={icon} />{label}{to === '/chamados' && mine > 0 && <span className="nav-count">{mine}</span>}{to === '/outro-lado' && otherSide > 0 && <span className="nav-count">{otherSide}</span>}{to === '/aprovacoes' && approvals > 0 && <span className="nav-count">{approvals}</span>}</NavLink>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="user">
          <div>{me.name}</div>
          <div className="muted">{ROLE_LABEL[me.role] ?? me.role}</div>
          <button onClick={logout}>Sair</button>
        </div>
      </aside>
      <main className="main">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/importar" element={<ImportNew />} />
          <Route path="/importacoes" element={<Imports />} />
          <Route path="/importacoes/:id" element={<ImportPreview />} />
          <Route path="/lotes" element={<Lots />} />
          <Route path="/lotes/:id" element={<LotDetail />} />
          <Route path="/lotes/:id/plano" element={<CutPlan />} />
          <Route path="/projetos" element={<Projects />} />
          <Route path="/projetos/:id" element={<ProjectDetail />} />
          <Route path="/retalhos" element={<Offcuts />} />
          <Route path="/configuracoes" element={<MachineSettings />} />
          <Route path="/avarias" element={<Damages />} />
          <Route path="/outro-lado" element={<OtherSide />} />
          <Route path="/chamados" element={<Tickets />} />
          <Route path="/chamados/novo" element={<TicketNew />} />
          <Route path="/chamados/:id" element={<TicketDetail />} />
          <Route path="/etiquetas" element={<LabelTemplates />} />
          <Route path="/etiquetas/:id" element={<LabelEditor />} />
          <Route path="/materiais" element={<Materials />} />
          <Route path="/dinabox" element={<DinaboxProjects />} />
          <Route path="/dinabox/pedir" element={<DinaboxNeeds />} />
          <Route path="/dinabox/:id" element={<DinaboxProject />} />
          <Route path="/configuracoes/dinabox" element={<DinaboxSettings />} />
          <Route path="/cadastro" element={<Catalog />} />
          <Route path="/estoque" element={<Stock />} />
          <Route path="/aprovacoes" element={<Approvals />} />
          <Route path="/apontamento" element={<Scan />} />
          <Route path="/aprovacoes/:id" element={<ApprovalDetail />} />
          <Route path="/usuarios" element={<Users />} />
          <Route path="/auditoria" element={<Audit />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}
