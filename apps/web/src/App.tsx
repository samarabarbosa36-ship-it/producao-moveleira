import { useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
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
import Packing from './packing/Packing';
import PackingProject from './packing/PackingProject';
import Romaneio from './packing/Romaneio';
import ProgressList from './projects/Progress';
import ApprovalDetail from './approvals/ApprovalDetail';
import Board from './board/Board';
import BoardDone from './board/BoardDone';
import Archived from './board/Archived';
import ManualLot from './lots/ManualLot';
import Presets from './lots/Presets';
import CancelRequests from './projects/CancelRequests';
import SalesPanel from './board/Sales';
import Profile from './pages/Profile';
import Funnel from './crm/Funnel';
import Clients from './crm/Clients';
import ClientDetail from './crm/ClientDetail';
import FollowUps from './crm/FollowUps';
import Agenda, { MyAgenda } from './agenda/Agenda';
import ServiceList, { PostSale } from './service/ServiceList';
import ServiceDetail from './service/ServiceDetail';
import BoardSetup from './board/BoardSetup';
import BoardNotifications from './board/Notifications';

const ROLE_LABEL: Record<string, string> = {
  ADMIN: 'Administrador', PROJETISTA: 'Projetista', OPERADOR_CNC: 'Operador CNC', ALMOXARIFE: 'Almoxarife', GESTOR: 'Gestor', VENDEDOR: 'Vendedor',
};

export default function App() {
  const { me, loading, logout, can } = useAuth();
  const loc = useLocation();
  const [mine, setMine] = useState(0);
  const [otherSide, setOtherSide] = useState(0);
  const [approvals, setApprovals] = useState(0);
  const [boardUnread, setBoardUnread] = useState(0);
  const [crmDue, setCrmDue] = useState(0);
  const [agendaToday, setAgendaToday] = useState(0);
  const [serviceOpen, setServiceOpen] = useState(0);
  const [cancelPending, setCancelPending] = useState(0);
  const [openGroups, setOpenGroups] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('menu.open') ?? '[]'); } catch { return []; } });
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
  // Avisos do quadro de projetos (cartão movido, comentado, atribuído): contador no menu.
  useEffect(() => {
    if (!me || !can('board.view')) return;
    const load = () => api.get<{ unread: number }>('/board/avisos/contagem').then((r) => setBoardUnread(r.unread)).catch(() => undefined);
    load();
    const t = window.setInterval(load, 30_000);
    window.addEventListener('pm-board-read', load);
    return () => { window.clearInterval(t); window.removeEventListener('pm-board-read', load); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, loc.pathname, loc.search]);
  // Retornos do CRM para hoje (ou atrasados) do vendedor logado.
  useEffect(() => {
    if (!me || !can('crm.view')) return;
    const load = () => api.get<{ due: number }>('/crm/retornos/contagem').then((r) => setCrmDue(r.due)).catch(() => undefined);
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, loc.pathname]);
  // Compromissos meus de hoje (montador / motorista).
  useEffect(() => {
    if (!me || !can('agenda.view')) return;
    const load = () => api.get<{ count: number }>('/agenda/minha/hoje').then((r) => setAgendaToday(r.count)).catch(() => undefined);
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, loc.pathname]);
  // Chamados de assistência abertos (sem visita marcada ou esperando peça).
  useEffect(() => {
    if (!me || !can('service.manage')) return;
    const load = () => api.get<{ open: number }>('/assistencia/contagem').then((r) => setServiceOpen(r.open)).catch(() => undefined);
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, loc.pathname]);
  // Pedidos de cancelamento aguardando um chefe.
  useEffect(() => {
    if (!me || !can('projects.cancel')) return;
    const load = () => api.get<{ pending: number }>('/cancelamento/pedidos/contagem').then((r) => setCancelPending(r.pending)).catch(() => undefined);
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

  // Menu por áreas: cada área abre e fecha; a área da página atual fica sempre aberta.
  const groups: [string, string, [string, string, string, boolean][]][] = [
    ['Comercial', 'quadro', [
      ['/quadro', 'Quadro de projetos', 'quadro', can('board.view')],
      ['/quadro/avisos', 'Meus avisos', 'chamados', can('board.view')],
      ['/quadro/vendas', 'Painel de vendas', 'painel', can('board.values')],
      ['/quadro/concluidos', 'Concluídos por mês', 'aprovacoes', can('board.view')],
      ['/quadro/arquivados', 'Projetos arquivados', 'importacoes', can('board.view')],
      ['/quadro/configurar', 'Colunas e equipe', 'usuarios', can('board.setup')],
    ]],
    ['CRM', 'usuarios', [
      ['/crm', 'Funil de atendimento', 'quadro', can('crm.view')],
      ['/crm/retornos', 'Meus retornos', 'chamados', can('crm.view')],
      ['/crm/clientes', 'Clientes', 'usuarios', can('crm.view')],
    ]],
    ['Entregas e montagens', 'embalagem', [
      ['/agenda', 'Agenda', 'embalagem', can('agenda.view')],
      ['/agenda/minha', 'Minha agenda', 'chamados', can('agenda.view')],
    ]],
    ['Pós-venda', 'chamados', [
      ['/assistencia', 'Assistência', 'chamados', can('service.view')],
      ['/assistencia/pos-venda', 'Pós-venda a fazer', 'aprovacoes', can('service.view')],
    ]],
    ['Projetos', 'projetos', [
      ['/dinabox', 'Projetos Dinabox', 'dinabox', can('dinabox.import')],
      ['/aprovacoes', 'Aprovação de projetos', 'aprovacoes', can('projects.view') && (can('projects.approve') || can('dinabox.import'))],
      ['/acompanhamento', 'Acompanhamento', 'projetos', can('projects.view')],
      ['/cancelamentos', 'Cancelamentos', 'avarias', can('projects.cancel.request')],
      ['/projetos', 'Todos os projetos', 'projetos', can('projects.view')],
      ['/chamados', 'Chamados', 'chamados', seeTickets],
    ]],
    ['Produção', 'lotes', [
      ['/lotes', 'Lotes', 'lotes', can('lots.view')],
      ['/lotes/manual', 'Criar lote manual', 'importar', can('lots.manual')],
      ['/usinagens-padrao', 'Usinagens padrão', 'maquina', can('lots.view')],
      ['/apontamento', 'Apontamento', 'apontamento', can('production.scan')],
      ['/embalagem', 'Embalagem e carregamento', 'embalagem', can('lots.view')],
      ['/outro-lado', 'Usinar outro lado', 'outrolado', can('lots.view')],
      ['/avarias', 'Avarias', 'avarias', can('lots.view')],
    ]],
    ['Importar do Speedy', 'importar', [
      ['/importar', 'Importar CSV', 'importar', can('imports.manage')],
      ['/importacoes', 'Importações', 'importacoes', can('imports.manage')],
    ]],
    ['Estoque', 'estoque', [
      ['/estoque', 'Estoque', 'estoque', can('stock.view')],
      ['/retalhos', 'Retalhos', 'retalhos', can('offcuts.view')],
      ['/materiais', 'Materiais', 'materiais', can('materials.view')],
      ['/cadastro', 'Cadastro de produtos', 'cadastro', can('catalog.view')],
    ]],
    ['Configurações', 'maquina', [
      ['/configuracoes', 'Máquina e ferramentas', 'maquina', can('materials.view')],
      ['/etiquetas', 'Etiquetas', 'etiquetas', can('lots.view')],
      ['/configuracoes/dinabox', 'Dinabox', 'dinabox', can('dinabox.settings')],
      ['/usuarios', 'Usuários', 'usuarios', can('users.manage')],
      ['/auditoria', 'Auditoria', 'auditoria', can('audit.view')],
    ]],
  ];
  const countOf = (to: string) => (to === '/chamados' ? mine : to === '/outro-lado' ? otherSide : to === '/aprovacoes' ? approvals : to === '/quadro/avisos' ? boardUnread : to === '/crm/retornos' ? crmDue : to === '/agenda/minha' ? agendaToday : to === '/assistencia' ? serviceOpen : to === '/cancelamentos' ? cancelPending : 0);
  const isActive = (to: string) => (to === '/lotes' ? loc.pathname.startsWith('/lotes') && loc.pathname !== '/lotes/manual' : to === '/' ? loc.pathname === '/' : to === '/configuracoes' || to === '/quadro' || to === '/agenda' || to === '/assistencia' ? loc.pathname === to : loc.pathname === to || loc.pathname.startsWith(`${to}/`));
  const toggleGroup = (g: string) => {
    const next = openGroups.includes(g) ? openGroups.filter((x) => x !== g) : [...openGroups, g];
    setOpenGroups(next);
    localStorage.setItem('menu.open', JSON.stringify(next));
  };

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand"><img src="/logo-icone.png" alt="" className="brand-img" /><div><div className="brand-name">Paracatu Madeiras</div><div className="brand-sub">Production</div></div></div>
        <nav>
          {can('lots.view') && <NavLink to="/" end className="nav-home"><Icon name="painel" />Painel</NavLink>}
          {groups.map(([g, gicon, items]) => {
            const ok = items.filter(([, , , show]) => show);
            if (!ok.length) return null;
            const here = ok.some(([to]) => isActive(to));
            const open = here || openGroups.includes(g);
            const total = ok.reduce((n, [to]) => n + countOf(to), 0);
            return (
              <div key={g} className={`nav-group${open ? ' open' : ''}${here ? ' here' : ''}`}>
                <button type="button" className="nav-group-head" onClick={() => toggleGroup(g)} aria-expanded={open} disabled={here}>
                  <Icon name={gicon} /><span>{g}</span>
                  {!open && total > 0 && <span className="nav-count">{total}</span>}
                  <span className="chev" aria-hidden="true">{open ? '▾' : '▸'}</span>
                </button>
                {open && (
                  <div className="nav-items">
                    {ok.map(([to, label]) => (
                      <NavLink key={to} to={to} end={to === '/lotes' || to === '/configuracoes' || to === '/quadro' || to === '/crm' || to === '/agenda' || to === '/assistencia'}>{label}{countOf(to) > 0 && <span className="nav-count">{countOf(to)}</span>}</NavLink>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
        <div className="user">
          <div>{me.name}</div>
          <div className="muted">{ROLE_LABEL[me.role] ?? me.role}</div>
          <div className="row" style={{ gap: 6 }}>
            <Link to="/perfil" className="btn" style={{ marginTop: 6 }}>Meu perfil</Link>
            <button onClick={logout}>Sair</button>
          </div>
        </div>
      </aside>
      <main className="main">
        <Routes>
          <Route path="/" element={!can('lots.view') && can('board.view') ? <Navigate to="/quadro" replace /> : <Dashboard />} />
          <Route path="/importar" element={<ImportNew />} />
          <Route path="/importacoes" element={<Imports />} />
          <Route path="/importacoes/:id" element={<ImportPreview />} />
          <Route path="/lotes" element={<Lots />} />
          <Route path="/lotes/manual" element={<ManualLot />} />
          <Route path="/usinagens-padrao" element={<Presets />} />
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
          <Route path="/embalagem" element={<Packing />} />
          <Route path="/acompanhamento" element={<ProgressList />} />
          <Route path="/quadro" element={<Board />} />
          <Route path="/quadro/concluidos" element={<BoardDone />} />
          <Route path="/quadro/arquivados" element={<Archived />} />
          <Route path="/cancelamentos" element={<CancelRequests />} />
          <Route path="/quadro/vendas" element={<SalesPanel />} />
          <Route path="/perfil" element={<Profile />} />
          <Route path="/crm" element={<Funnel />} />
          <Route path="/crm/clientes" element={<Clients />} />
          <Route path="/crm/clientes/:id" element={<ClientDetail />} />
          <Route path="/crm/retornos" element={<FollowUps />} />
          <Route path="/agenda" element={<Agenda />} />
          <Route path="/agenda/minha" element={<MyAgenda />} />
          <Route path="/assistencia" element={<ServiceList />} />
          <Route path="/assistencia/pos-venda" element={<PostSale />} />
          <Route path="/assistencia/:id" element={<ServiceDetail />} />
          <Route path="/quadro/avisos" element={<BoardNotifications />} />
          <Route path="/quadro/configurar" element={<BoardSetup />} />
          <Route path="/embalagem/:id" element={<PackingProject />} />
          <Route path="/embalagem/:id/romaneio" element={<Romaneio />} />
          <Route path="/aprovacoes/:id" element={<ApprovalDetail />} />
          <Route path="/usuarios" element={<Users />} />
          <Route path="/auditoria" element={<Audit />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}
