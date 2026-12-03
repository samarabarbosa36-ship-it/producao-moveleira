import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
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
import LabelTemplates from './labels/LabelTemplates';
import LabelEditor from './labels/LabelEditor';
import LabelPrint from './labels/LabelPrint';

const ROLE_LABEL: Record<string, string> = {
  ADMIN: 'Administrador', PROJETISTA: 'Projetista', OPERADOR_CNC: 'Operador CNC', ALMOXARIFE: 'Almoxarife', GESTOR: 'Gestor',
};

export default function App() {
  const { me, loading, logout, can } = useAuth();
  const loc = useLocation();
  if (loading) return <p className="muted" style={{ padding: 24 }}>Carregando…</p>;
  if (!me) return <Login />;
  // Impressão de etiquetas abre sem o menu, só com as etiquetas.
  if (loc.pathname === '/etiquetas/imprimir') return <LabelPrint />;

  const links: [string, string, boolean][] = [
    ['/', 'Painel', can('lots.view')],
    ['/importar', 'Importar CSV', can('imports.manage')],
    ['/importacoes', 'Importações', can('imports.manage')],
    ['/lotes', 'Lotes', can('lots.view')],
    ['/projetos', 'Projetos', can('projects.view')],
    ['/retalhos', 'Retalhos', can('offcuts.view')],
    ['/etiquetas', 'Etiquetas', can('lots.view')],
    ['/materiais', 'Materiais', can('materials.view')],
    ['/usuarios', 'Usuários', can('users.manage')],
    ['/auditoria', 'Auditoria', can('audit.view')],
  ];

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">Produção Moveleira</div>
        <nav>
          {links.filter(([, , ok]) => ok).map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'}>{label}</NavLink>
          ))}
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
          <Route path="/etiquetas" element={<LabelTemplates />} />
          <Route path="/etiquetas/:id" element={<LabelEditor />} />
          <Route path="/materiais" element={<Materials />} />
          <Route path="/usuarios" element={<Users />} />
          <Route path="/auditoria" element={<Audit />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}
