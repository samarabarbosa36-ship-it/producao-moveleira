import { Component, lazy, Suspense, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api } from './api';
import { useAuth } from './auth';
import Login from './pages/Login';
import CreatePassword from './pages/CreatePassword';
/**
 * Cada tela é baixada só quando é aberta (o sistema abre mais rápido). Depois de uma atualização do servidor, uma aba
 * antiga pode pedir um arquivo que não existe mais: aí recarrega a página uma vez.
 */
const loaders: (() => Promise<unknown>)[] = [];
function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  loaders.push(() => load().catch(() => null));
  return lazy(() => load().catch((e) => {
    // Recarrega no máximo uma vez a cada 20 s (se o servidor ainda estava reiniciando, tenta de novo depois).
    const last = Number(sessionStorage.getItem('pm-chunk-reload') || 0);
    if (Date.now() - last > 20000) { sessionStorage.setItem('pm-chunk-reload', String(Date.now())); window.location.reload(); }
    throw e;
  }));
}
/** Depois que o sistema abriu, baixa as outras telas aos poucos, sem atrapalhar: o clique seguinte abre na hora. */
let prefetched = false;
function prefetchPages() {
  if (prefetched) return;
  prefetched = true;
  const conn = (navigator as any).connection;
  if (conn?.saveData) return;
  setTimeout(async () => { for (const l of loaders) await l(); }, 3000);
}
/** Se uma tela não carregar (internet caiu, sistema atualizou), mostra o aviso com botão em vez de travar. */
class PageBoundary extends Component<{ children: ReactNode; k: string }, { err: boolean; msg: string }> {
  state = { err: false, msg: '' };
  static getDerivedStateFromError(e: unknown) { return { err: true, msg: e instanceof Error ? `${e.name}: ${e.message}` : String(e) }; }
  componentDidUpdate(prev: { k: string }) { if (prev.k !== this.props.k && this.state.err) this.setState({ err: false, msg: '' }); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="page-loading" style={{ flexDirection: 'column', gap: 10 }}>
        <b>Não foi possível abrir esta tela.</b>
        <span className="muted">O sistema pode ter sido atualizado agora ou a internet caiu.</span>
        <button className="primary" onClick={() => window.location.reload()}>Recarregar a página</button>
        {/* Detalhe do erro: tire um print e mande para o suporte se continuar depois de recarregar. */}
        {this.state.msg && <small className="muted" style={{ maxWidth: 640, textAlign: 'center', overflowWrap: 'anywhere' }}>Detalhe: {this.state.msg}</small>}
      </div>
    );
  }
}
const PageLoading = () => <div className="page-loading"><span className="spinner" /> Carregando…</div>;

const Dashboard = lazyPage(() => import('./pages/Dashboard'));
const ImportNew = lazyPage(() => import('./pages/ImportNew'));
const ImportPreview = lazyPage(() => import('./pages/ImportPreview'));
const Imports = lazyPage(() => import('./pages/Imports'));
const Lots = lazyPage(() => import('./pages/Lots'));
const LotDetail = lazyPage(() => import('./pages/LotDetail'));
const CutPlan = lazyPage(() => import('./pages/CutPlan'));
const Projects = lazyPage(() => import('./pages/Projects'));
const ProjectDetail = lazyPage(() => import('./pages/ProjectDetail'));
const Materials = lazyPage(() => import('./pages/Materials'));
const Users = lazyPage(() => import('./pages/Users'));
const Audit = lazyPage(() => import('./pages/Audit'));
const Offcuts = lazyPage(() => import('./pages/Offcuts'));
const MachineSettings = lazyPage(() => import('./pages/MachineSettings'));
const Damages = lazyPage(() => import('./pages/Damages'));
const OtherSide = lazyPage(() => import('./pages/OtherSide'));
import { Icon } from './icons';
import { BigIcon } from './easy';
import { PushBanner } from './push';
import { GlobalSearch } from './search/GlobalSearch';
import { HOW_SLOT, HowItWorks } from './HowItWorks';
import DailyRating from './ratings/DailyRating';
const LabelTemplates = lazyPage(() => import('./labels/LabelTemplates'));
const LabelEditor = lazyPage(() => import('./labels/LabelEditor'));
const LabelPrint = lazyPage(() => import('./labels/LabelPrint'));
const Tickets = lazyPage(() => import('./tickets/Tickets'));
const TicketNew = lazyPage(() => import('./tickets/TicketNew'));
const TicketDetail = lazyPage(() => import('./tickets/TicketDetail'));
const Documents = lazyPage(() => import('./documents/Documents'));
const Measure = lazyPage(() => import('./measure/Measure'));
const DinaboxProjects = lazyPage(() => import('./dinabox/DinaboxProjects'));
const DinaboxProject = lazyPage(() => import('./dinabox/DinaboxProject'));
const Projetos3D = lazyPage(() => import('./design3d/Projetos3D'));
const SketchUp = lazyPage(() => import('./sketchup/SketchUp'));
const Editor3D = lazyPage(() => import('./design3d/Editor3D'));
const Padroes3D = lazyPage(() => import('./design3d/Padroes'));
const Visor3D = lazyPage(() => import('./design3d/Visor3D'));
const DinaboxNeeds = lazyPage(() => import('./dinabox/DinaboxNeeds'));
const DinaboxSettings = lazyPage(() => import('./dinabox/DinaboxSettings'));
const Catalog = lazyPage(() => import('./dinabox/Catalog'));
const Stock = lazyPage(() => import('./stock/Stock'));
const Approvals = lazyPage(() => import('./approvals/Approvals'));
const Scan = lazyPage(() => import('./production/Scan'));
const FactoryHome = lazyPage(() => import('./factory/FactoryHome'));
const Packing = lazyPage(() => import('./packing/Packing'));
const PackingProject = lazyPage(() => import('./packing/PackingProject'));
const Romaneio = lazyPage(() => import('./packing/Romaneio'));
const ProgressList = lazyPage(() => import('./projects/Progress'));
const ApprovalDetail = lazyPage(() => import('./approvals/ApprovalDetail'));
const Board = lazyPage(() => import('./board/Board'));
const BoardDone = lazyPage(() => import('./board/BoardDone'));
const Archived = lazyPage(() => import('./board/Archived'));
const CreateLot = lazyPage(() => import('./lots/CreateLot'));
import { CompaniesAdmin, CompanyGate, CompanyPicker } from './crm/Companies';
const ManualLot = lazyPage(() => import('./lots/ManualLot'));
const Presets = lazyPage(() => import('./lots/Presets'));
const CamTemplates = lazyPage(() => import('./cam/CamTemplates'));
const CancelRequests = lazyPage(() => import('./projects/CancelRequests'));
const SalesPanel = lazyPage(() => import('./board/Sales'));
const Profile = lazyPage(() => import('./pages/Profile'));
const Funnel = lazyPage(() => import('./crm/Funnel'));
const Clients = lazyPage(() => import('./crm/Clients'));
const ClientDetail = lazyPage(() => import('./crm/ClientDetail'));
const Conversations = lazyPage(() => import('./crm/Chat'));
const Ponto = lazyPage(() => import('./ponto/Ponto'));
const Ratings = lazyPage(() => import('./ratings/Ratings'));
const PontoTeam = lazyPage(() => import('./ponto/PontoTeam'));
const FollowUps = lazyPage(() => import('./crm/FollowUps'));
const Agenda = lazyPage(() => import('./agenda/Agenda'));
const MyAgenda = lazyPage(() => import('./agenda/Agenda').then((x) => ({ default: x.MyAgenda })));
const ServiceList = lazyPage(() => import('./service/ServiceList'));
const PostSale = lazyPage(() => import('./service/ServiceList').then((x) => ({ default: x.PostSale })));
const ServiceDetail = lazyPage(() => import('./service/ServiceDetail'));
const BoardSetup = lazyPage(() => import('./board/BoardSetup'));
const BoardNotifications = lazyPage(() => import('./board/Notifications'));
const Overview = lazyPage(() => import('./gestao/Overview'));
const DailySummary = lazyPage(() => import('./daily/DailySummary'));
const Reports = lazyPage(() => import('./gestao/Reports'));
const Purchases = lazyPage(() => import('./purchases/Purchases'));
const PurchaseOrderPage = lazyPage(() => import('./purchases/PurchaseOrder'));
const Suppliers = lazyPage(() => import('./purchases/Suppliers'));
const Payables = lazyPage(() => import('./payables/Payables'));
const Productivity = lazyPage(() => import('./production/Productivity'));
const ShopTools = lazyPage(() => import('./tools/ShopTools'));
const Picking = lazyPage(() => import('./picking/Picking'));
const PickingProject = lazyPage(() => import('./picking/PickingProject'));
const Maintenance = lazyPage(() => import('./production/Maintenance'));
const Commissions = lazyPage(() => import('./gestao/Commissions'));
const CashFlow = lazyPage(() => import('./gestao/CashFlow'));
const Results = lazyPage(() => import('./gestao/Results'));
const Quotes = lazyPage(() => import('./quotes/Quotes'));
const QuoteMd = lazyPage(() => import('./quotes/md/QuoteMd'));
const TvPanel = lazyPage(() => import('./tv/TvPanel'));
const Portal = lazyPage(() => import('./portal/Portal'));
const TvSettings = lazyPage(() => import('./tv/TvSettings'));
const BackupStatusPage = lazyPage(() => import('./backup/BackupStatus'));
const MobileApp = lazyPage(() => import('./mobile/MobileApp'));

const ROLE_LABEL: Record<string, string> = {
  ADMIN: 'Administrador', PROJETISTA: 'Projetista', OPERADOR_CNC: 'Operador CNC', ALMOXARIFE: 'Almoxarife', GESTOR: 'Gestor', VENDEDOR: 'Vendedor', MONTADOR: 'Montador',
};


// Visual fácil: ícone grande em cada item do menu e telas pouco usadas guardadas em "Mais opções".
const NAV_ICON: Record<string, string> = {
  '/resumo': '☀️', '/gestao': '🏠', '/quadro': '📋', '/quadro/avisos': '🔔', '/quadro/vendas': '💰', '/contas-pagar': '💸', '/relatorios': '📊', '/comissoes': '🤝', '/fluxo-caixa': '📈', '/resultados': '⚖️',
  '/agenda': '🚚', '/agenda/minha': '📅', '/quadro/concluidos': '✅', '/quadro/arquivados': '🗄️', '/quadro/configurar': '⚙️',
  '/crm': '🤝', '/crm/retornos': '📞', '/crm/clientes': '👥', '/crm/conversas': '💬', '/ponto': '⏰', '/ponto/equipe': '🕒', '/medicao': '📏', '/orcamentos': '🧾', '/assistencia': '🛠️', '/assistencia/pos-venda': '⭐',
  '/estoque': '📦', '/ferramentas': '🧰', '/compras': '🛒', '/fornecedores': '🏭', '/retalhos': '🧩', '/materiais': '🪵', '/cadastro': '📚',
  '/dinabox': '📐', '/projetos-3d': '🧊', '/aprovacoes': '👍', '/acompanhamento': '🔎', '/projetos': '📁', '/cancelamentos': '⛔', '/chamados': '💬', '/documentos': '📎',
  '/fabrica': '🏠', '/producao': '🏭', '/lotes/novo': '➕', '/lotes': '🗂️', '/lotes/manual': '✍️', '/apontamento': '📷', '/embalagem': '📦', '/outro-lado': '🔄',
  '/avarias': '⚠️', '/produtividade': '⏱️', '/manutencao': '🛠️', '/usinagens-padrao': '🔩', '/modelos-desenho': '✏️', '/importar': '⬆️', '/importacoes': '🕘',
  '/configuracoes': '🛠️', '/etiquetas': '🏷️', '/configuracoes/dinabox': '🔗', '/configuracoes/tv': '📺', '/configuracoes/backup': '💾', '/configuracoes/empresas': '🏢',
  '/usuarios': '👤', '/auditoria': '📜', '/perfil': '🙂', '/avaliacoes': '⭐',
};
const NAV_EXTRA = new Set(['/quadro/arquivados', '/quadro/configurar', '/fornecedores', '/cadastro', '/lotes/manual',
  '/usinagens-padrao', '/modelos-desenho', '/importar', '/importacoes', '/auditoria']);

// Telas de serviço da fábrica: no lugar do caminho em letra miúda, um botão grande de volta ao Início da fábrica.
const EASY_HEAD = new Set(['/apontamento', '/embalagem', '/outro-lado', '/avarias', '/retalhos', '/lotes', '/manutencao']); // estas já trazem o botão no topo (EasyHead)
const EASY_BACK = new Set([...EASY_HEAD, '/ponto', '/chamados/novo']);

const FS_KEY = 'ui.fs';
function applyFs(v: string) { document.documentElement.dataset.fs = v; }
applyFs(localStorage.getItem(FS_KEY) ?? '2');

const THEME_KEY = 'ui.theme';
function applyTheme(v: string) {
  document.documentElement.dataset.theme = v;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', v === 'dark' ? '#19191b' : '#2b3340'); // barra do celular
}
applyTheme(localStorage.getItem(THEME_KEY) ?? 'light');

function ThemeToggle() {
  const [t, setT] = useState(localStorage.getItem(THEME_KEY) ?? 'light');
  const flip = () => { const v = t === 'dark' ? 'light' : 'dark'; localStorage.setItem(THEME_KEY, v); applyTheme(v); setT(v); };
  return <button className="theme-btn" onClick={flip} title={t === 'dark' ? 'Voltar para o modo claro' : 'Modo noturno'} aria-label={t === 'dark' ? 'Modo claro' : 'Modo noturno'}>{t === 'dark' ? '☀️' : '🌙'}</button>;
}

function FontSize() {
  const [fs, setFs] = useState(localStorage.getItem(FS_KEY) ?? '2');
  const pick = (v: string) => { localStorage.setItem(FS_KEY, v); applyFs(v); setFs(v); };
  return (
    <div className="fs-pick" role="group" aria-label="Tamanho das letras" title="Tamanho das letras">
      {[['pp', 10, 'Letra bem pequena (compacto)'], ['p', 11.5, 'Letra pequena'], ['1', 13, 'Letra normal'], ['2', 16, 'Letra grande'], ['3', 19, 'Letra muito grande']].map(([v, px, t]) => (
        <button key={v as string} className={fs === v ? 'on' : ''} style={{ fontSize: px as number }} title={t as string} onClick={() => pick(v as string)}>A</button>
      ))}
    </div>
  );
}

export default function App() {
  const { me, loading, logout, can } = useAuth();
  const loc = useLocation();
  const [moreOpen, setMoreOpenRaw] = useState(localStorage.getItem('ui.more') === '1');
  const setMoreOpen = (f: (o: boolean) => boolean) => setMoreOpenRaw((o) => { const v = f(o); localStorage.setItem('ui.more', v ? '1' : '0'); return v; });
  // Celular: menu de gaveta (☰) e barra de módulos embaixo.
  const [drawer, setDrawer] = useState(false);
  const [openMod, setOpenMod] = useState<string | null>(null);
  useEffect(() => { setDrawer(false); setOpenMod(null); }, [loc.pathname]);
  useEffect(() => { document.body.classList.toggle('drawer-open', drawer); }, [drawer]);
  useEffect(() => { if (me && !me.mustChangePassword && loc.pathname !== '/tv' && !loc.pathname.startsWith('/portal/')) prefetchPages(); }, [me]); // eslint-disable-line react-hooks/exhaustive-deps
  const [mine, setMine] = useState(0);
  const [otherSide, setOtherSide] = useState(0);
  const [approvals, setApprovals] = useState(0);
  const [boardUnread, setBoardUnread] = useState(0);
  const [crmDue, setCrmDue] = useState(0);
  const [agendaToday, setAgendaToday] = useState(0);
  const [serviceOpen, setServiceOpen] = useState(0);
  const [cancelPending, setCancelPending] = useState(0);
  const [toolsLate, setToolsLate] = useState(0);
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
    window.addEventListener('pm-empresa', load);
    const t = window.setInterval(load, 60_000);
    return () => { window.clearInterval(t); window.removeEventListener('pm-empresa', load); };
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
  // Ferramentas do almoxarifado que passaram do prazo de devolver.
  useEffect(() => {
    if (!me || !can('tools.manage')) return;
    const load = () => api.get<{ late: number }>('/ferramentas/contagem').then((r) => setToolsLate(r.late)).catch(() => undefined);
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
  // Painel da TV: tela cheia, sem menu; com ?chave= abre sem login.
  if (loc.pathname === '/tv') return <Suspense fallback={<PageLoading />}><TvPanel /></Suspense>;
  // Portal do cliente: link sem login mandado pelo WhatsApp.
  if (loc.pathname.startsWith('/portal/')) return <Suspense fallback={<PageLoading />}><Portal /></Suspense>;
  if (loading) return <p className="muted" style={{ padding: 24 }}>Carregando…</p>;
  if (!me) return <Login />;
  // Primeiro acesso: só entra depois de criar a própria senha.
  if (me.mustChangePassword) return <CreatePassword />;
  // Impressão de etiquetas abre sem o menu, só com as etiquetas.
  if (loc.pathname === '/etiquetas/imprimir') return <LabelPrint />;
  // QR da peça do Projeto 3D: só o desenho, sem o menu.
  if (loc.pathname === '/m3d') return <Suspense fallback={<PageLoading />}><Visor3D /></Suspense>;
  // Janelinha do plugin do SketchUp (no navegador, a página de instalar).
  if (me.role !== 'MONTADOR' && loc.pathname === '/sketchup' && can('design3d.view')) return <PageBoundary k="skp"><Suspense fallback={<PageLoading />}><SketchUp /></Suspense></PageBoundary>;
  // Projeto 3D: numa guia só dele, usando a tela toda, sem o menu.
  if (me.role !== 'MONTADOR' && loc.pathname.startsWith('/projetos-3d/') && can('design3d.view')) return <PageBoundary k={loc.pathname}><Suspense fallback={<PageLoading />}><Routes>{can('design3d.setup') && <Route path="/projetos-3d/padroes" element={<Padroes3D />} />}<Route path="/projetos-3d/:id" element={<Editor3D />} /></Routes></Suspense></PageBoundary>;
  // Celular do montador: o perfil Montador só vê a tela de celular; os outros abrem por /celular.
  if (me.role === 'MONTADOR' || loc.pathname === '/celular' || loc.pathname.startsWith('/celular/')) return <Suspense fallback={<PageLoading />}><MobileApp /><DailyRating /></Suspense>;

  const seeDocs = can('board.view') || seeTickets || can('service.view') || can('agenda.view');
  // Navegação por módulos: abas no topo; o menu do lado mostra só as telas do módulo aberto.
  type Item = [string, string, boolean];
  const modules: { key: string; label: string; icon: string; items: Item[]; tab: boolean }[] = [
    { key: 'gestao', label: 'Quadro de Gestão', icon: 'quadro', tab: true, items: [
      // Quadro de projetos primeiro: é a tela que abre quando entra no sistema (pedido do Michael).
      ['/quadro', 'Quadro de projetos', can('board.view')],
      ['/resumo', 'Resumo do dia', true],
      ['/gestao', 'Visão geral', true],
      ['/quadro/avisos', 'Meus avisos', can('board.view')],
      ['/agenda', 'Entregas e montagens', can('agenda.view')],
      ['/agenda/minha', 'Minha agenda', can('agenda.view')],
      // Quem não vê valores continua achando aqui (sem dinheiro); quem vê, acha no Financeiro.
      ['/relatorios', 'Relatórios do mês', !can('board.values') && can('lots.view')],
      ['/quadro/concluidos', 'Concluídos por mês', !can('board.values') && can('board.view')],
      ['/quadro/arquivados', 'Projetos arquivados', can('board.view')],
      ['/quadro/configurar', 'Colunas e equipe', can('board.setup')],
    ] },
    // Financeiro separado da gestão dos projetos (pedido do Michael 28/12): tudo que é dinheiro numa aba só.
    { key: 'financeiro', label: 'Financeiro', icon: 'financeiro', tab: true, items: [
      ['/fluxo-caixa', 'Fluxo de caixa', can('payables.view') && can('board.values')],
      ['/contas-pagar', 'Contas a pagar', can('payables.view')],
      ['/quadro/vendas', 'Painel de vendas', can('board.values')],
      ['/comissoes', 'Comissões', can('commissions.view') || can('board.values')],
      ['/resultados', 'Custo real × orçado', can('results.view')],
      ['/relatorios', 'Relatórios do mês', can('board.values')],
      ['/quadro/concluidos', 'Concluídos por mês', can('board.values') && can('board.view')],
    ] },
    { key: 'crm', label: 'CRM', icon: 'usuarios', tab: true, items: [
      ['/crm', 'Funil de atendimento', can('crm.view')],
      ['/crm/retornos', 'Meus retornos', can('crm.view')],
      ['/crm/clientes', 'Clientes', can('crm.view')],
      ['/crm/conversas', 'Conversas', can('crm.view')],
      ['/ponto', 'Meu ponto e relatório', true],
      ['/ponto/equipe', 'Ponto da equipe', can('ponto.view')],
      ['/medicao', 'Medição', can('board.manage')],
      ['/orcamentos', 'Orçamentos', can('crm.view') && can('board.values')],
      ['/assistencia', 'Assistência', can('service.view')],
      ['/assistencia/pos-venda', 'Pós-venda a fazer', can('service.view')],
    ] },
    { key: 'estoque', label: 'Estoque', icon: 'estoque', tab: true, items: [
      ['/estoque', 'Estoque', can('stock.view')],
      ['/separacao', 'Separação por projeto', can('stock.view')],
      ['/ferramentas', 'Ferramentas', can('tools.view')],
      ['/compras', 'Compras', can('purchases.view')],
      ['/fornecedores', 'Fornecedores', can('purchases.view')],
      ['/retalhos', 'Retalhos', can('offcuts.view')],
      ['/materiais', 'Materiais', can('materials.view')],
      ['/cadastro', 'Cadastro de produtos', can('catalog.view')],
    ] },
    { key: 'projetos', label: 'Projetos', icon: 'projetos', tab: true, items: [
      ['/projetos-3d', 'Projeto 3D', can('design3d.view')],
      ['/dinabox', 'Projetos Dinabox', can('dinabox.import')],
      ['/aprovacoes', 'Aprovação de projetos', can('projects.view') && (can('projects.approve') || can('dinabox.import'))],
      ['/acompanhamento', 'Acompanhamento', can('projects.view')],
      ['/projetos', 'Todos os projetos', can('projects.view')],
      ['/cancelamentos', 'Cancelamentos', can('projects.cancel.request')],
      ['/chamados', 'Chamados', seeTickets],
      ['/documentos', 'Documentos dos projetos', seeDocs],
    ] },
    { key: 'lotes', label: 'Lotes', icon: 'lotes', tab: true, items: [
      ['/fabrica', 'Início da fábrica', can('lots.view')],
      ['/producao', 'Painel da produção', can('lots.view')],
      ['/lotes/novo', 'Criar lote', can('imports.manage')],
      ['/lotes', 'Lotes', can('lots.view')],
      ['/lotes/manual', 'Criar lote manual', can('lots.manual')],
      ['/apontamento', 'Apontamento', can('production.scan')],
      ['/embalagem', 'Embalagem e carregamento', can('lots.view')],
      ['/outro-lado', 'Usinar outro lado', can('lots.view')],
      ['/avarias', 'Avarias', can('lots.view')],
      ['/produtividade', 'Produtividade', can('lots.view')],
      ['/manutencao', 'Manutenção das máquinas', can('lots.view')],
      ['/usinagens-padrao', 'Usinagens padrão', can('lots.view')],
      ['/modelos-desenho', 'Modelos de desenho', can('lots.view')],
      ['/importar', 'Importar CSV do Speedy', can('imports.manage')],
      ['/importacoes', 'Importações', can('imports.manage')],
    ] },
    { key: 'config', label: 'Configurações', icon: 'maquina', tab: false, items: [
      ['/configuracoes', 'Máquinas e ferramentas', can('materials.view')],
      ['/etiquetas', 'Etiquetas', can('lots.view')],
      ['/configuracoes/dinabox', 'Dinabox', can('dinabox.settings')],
      ['/configuracoes/tv', 'Painel da TV', can('lots.view')],
      ['/configuracoes/backup', 'Cópia de segurança', can('users.manage')],
      ['/configuracoes/empresas', 'Empresas do CRM', can('users.manage')],
      ['/usuarios', 'Usuários', can('users.manage')],
      ['/auditoria', 'Auditoria', can('audit.view')],
      ['/perfil', 'Meu perfil', true],
      ['/avaliacoes', 'Avaliação do sistema', true],
    ] },
  ];
  const countOf = (to: string) => (to === '/chamados' ? mine : to === '/outro-lado' ? otherSide : to === '/aprovacoes' ? approvals : to === '/quadro/avisos' ? boardUnread : to === '/crm/retornos' ? crmDue : to === '/agenda/minha' ? agendaToday : to === '/assistencia' ? serviceOpen : to === '/cancelamentos' ? cancelPending : to === '/ferramentas' ? toolsLate : 0);
  const EXACT = new Set(['/', '/quadro', '/agenda', '/assistencia', '/configuracoes', '/crm', '/gestao', '/ponto']);
  const isActive = (to: string) => (to === '/lotes' ? loc.pathname.startsWith('/lotes') && loc.pathname !== '/lotes/manual' && loc.pathname !== '/lotes/novo' : EXACT.has(to) ? loc.pathname === to : loc.pathname === to || loc.pathname.startsWith(`${to}/`));
  // Módulo da tela atual: a tela mais específica (caminho mais longo) que bate com o endereço.
  const visible = modules.map((m) => ({ ...m, items: m.items.filter(([, , show]) => show) })).filter((m) => m.items.length);
  const prefixOf = (to: string) => to !== '/' && (loc.pathname === to || loc.pathname.startsWith(`${to}/`));
  let current = visible[0];
  let best = -1;
  for (const m of visible) for (const [to] of m.items) {
    const hit = isActive(to) || prefixOf(to);
    if (hit && to.length > best) { best = to.length; current = m; }
  }
  const page = current?.items.find(([to]) => isActive(to)) ?? current?.items.filter(([to]) => prefixOf(to)).sort((a, b) => b[0].length - a[0].length)[0];
  const modCount = (m: (typeof visible)[number]) => m.items.reduce((n, [to]) => n + countOf(to), 0);
  const config = visible.find((m) => m.key === 'config');
  const extras = current ? current.items.filter(([to]) => NAV_EXTRA.has(to)) : [];
  const extraActive = extras.some(([to]) => isActive(to) || prefixOf(to) || countOf(to) > 0);
  const showMore = moreOpen || extraActive;

  return (
    <div className="app-shell">
      <DailyRating />
      <header className="topbar">
        <button type="button" className="mob-menu-btn" onClick={() => setDrawer(true)} aria-label="Abrir o menu" aria-expanded={drawer}>
          <span aria-hidden="true">☰</span><span>Menu</span>{visible.reduce((n, m) => n + modCount(m), 0) > 0 && <span className="nav-count">{visible.reduce((n, m) => n + modCount(m), 0)}</span>}
        </button>
        <Link to="/" className="topbar-brand"><img src="/logo-icone.png" alt="" className="brand-img" /><div className="brand-txt"><div className="brand-name">Paracatu Madeiras</div><div className="brand-sub">Production</div></div></Link>
        {page && loc.pathname !== page[0] && <Link to={page[0]} className="mob-back" aria-label={`Voltar para ${page[1]}`}>‹</Link>}
        {page && <div className="mob-page" aria-hidden="true">{page[1]}</div>}
        <div id={HOW_SLOT} className="mob-how" />
        <nav className="mod-tabs" aria-label="Módulos">
          {visible.filter((m) => m.tab).map((m) => (
            <Link key={m.key} to={m.key === 'crm' && can('crm.view') ? '/crm/empresa' : m.items[0][0]} className={`mod-tab${current?.key === m.key ? ' active' : ''}`} aria-current={current?.key === m.key ? 'page' : undefined}>
              <Icon name={m.icon} /><span>{m.label}</span>{modCount(m) > 0 && <span className="nav-count">{modCount(m)}</span>}
            </Link>
          ))}
        </nav>
        <GlobalSearch screens={visible.flatMap((m) => m.items.map(([to, label]) => ({ to, label, module: m.label })))} />
        <div className="topbar-user">
          {config && <Link to={config.items[0][0]} className={`mod-tab mod-gear${current?.key === 'config' ? ' active' : ''}`} title="Configurações"><Icon name="maquina" /><span>Configurações</span></Link>}
          <div className="topbar-me"><div>{me.name}</div><div className="muted">{ROLE_LABEL[me.role] ?? me.role}</div></div>
          <ThemeToggle />
          <FontSize />
          <button onClick={logout}>Sair</button>
        </div>
      </header>
      {drawer && (
        <div className="mob-drawer-back" onClick={() => setDrawer(false)}>
          <div className="mob-drawer" role="dialog" aria-label="Menu" onClick={(e) => e.stopPropagation()}>
            <div className="mob-drawer-head">
              <div className="mob-drawer-me"><b>{me.name}</b><span>{ROLE_LABEL[me.role] ?? me.role}</span></div>
              <button type="button" className="mob-drawer-x" onClick={() => setDrawer(false)} aria-label="Fechar o menu">✕</button>
            </div>
            <div className="mob-drawer-tools">
              <ThemeToggle />
              <FontSize />
              <button onClick={logout}>Sair</button>
            </div>
            <nav className="mob-drawer-nav" aria-label="Menu">
              {visible.map((m) => {
                const open = (openMod ?? current?.key) === m.key;
                return (
                  <div key={m.key} className={`mob-mod${open ? ' open' : ''}`}>
                    <button type="button" className="mob-mod-head" onClick={() => setOpenMod(open ? '' : m.key)} aria-expanded={open}>
                      <Icon name={m.icon} /><span>{m.label}</span>{modCount(m) > 0 && <span className="nav-count">{modCount(m)}</span>}<span className="mob-mod-arrow" aria-hidden="true">{open ? '▴' : '▾'}</span>
                    </button>
                    {open && m.items.map(([to, label]) => (
                      <Link key={to} to={to} className={isActive(to) ? 'active' : ''} onClick={() => setDrawer(false)}>
                        <span className="nav-ico" aria-hidden="true">{NAV_ICON[to] ?? '•'}</span><span>{label}</span>{countOf(to) > 0 && <span className="nav-count">{countOf(to)}</span>}
                      </Link>
                    ))}
                  </div>
                );
              })}
            </nav>
          </div>
        </div>
      )}
      <nav className="mob-tabbar" aria-label="Módulos">
        {visible.filter((m) => m.tab).map((m) => (
          <Link key={m.key} to={m.key === 'crm' && can('crm.view') ? '/crm/empresa' : m.items[0][0]} className={current?.key === m.key ? 'active' : ''}>
            <Icon name={m.icon} /><span>{m.key === 'gestao' ? 'Gestão' : m.label}</span>{modCount(m) > 0 && <span className="nav-count">{modCount(m)}</span>}
          </Link>
        ))}
      </nav>
      <div className="layout">
        <aside className="sidebar">
          {current && (
            <nav aria-label={current.label}>
              <div className="side-title"><Icon name={current.icon} />{current.label}</div>
              {current.items.filter(([to]) => !NAV_EXTRA.has(to) || showMore).map(([to, label]) => (
                <NavLink key={to} to={to} end={EXACT.has(to) || to === '/lotes'} className={() => (isActive(to) ? 'active' : '')}><span className="nav-ico" aria-hidden="true">{NAV_ICON[to] ?? '•'}</span><span>{label}</span>{countOf(to) > 0 && <span className="nav-count">{countOf(to)}</span>}</NavLink>
              ))}
              {extras.length > 0 && !extraActive && (
                <button type="button" className="side-more" onClick={() => setMoreOpen((o) => !o)}>
                  <span className="nav-ico" aria-hidden="true">{moreOpen ? '▴' : '▾'}</span>{moreOpen ? 'Menos opções' : `Mais opções (${extras.length})`}
                </button>
              )}
            </nav>
          )}
        </aside>
      <main className="main">
        <PushBanner />
        <HowItWorks />
        {EASY_BACK.has(loc.pathname) && !EASY_HEAD.has(loc.pathname) && can('lots.view') && <Link to="/fabrica" className="ez-back no-print"><BigIcon name="casa" />Início</Link>}
        {current && page && loc.pathname !== '/fabrica' && !EASY_BACK.has(loc.pathname) && (
          <div className="crumbs">{page[1] !== current.label && <><span>{current.label}</span><span aria-hidden="true">›</span></>}{isActive(page[0]) ? <b>{page[1]}</b> : <><Link to={page[0]}>{page[1]}</Link><span aria-hidden="true">›</span><b>Detalhe</b></>}</div>
        )}
        <PageBoundary k={loc.pathname}><Suspense fallback={<PageLoading />}>
        <Routes>
          {/* Ao entrar no sistema: Operador CNC no Início da fábrica (botões gigantes); Quadro de projetos para quem pode ver; senão Painel da produção ou Visão geral. */}
          <Route path="/" element={me.role === 'OPERADOR_CNC' && can('lots.view') ? <Navigate to="/fabrica" replace /> : can('board.view') ? <Navigate to="/quadro" replace /> : can('lots.view') ? <Dashboard /> : <Navigate to="/gestao" replace />} />
          <Route path="/fabrica" element={<FactoryHome />} />
          <Route path="/producao" element={<Dashboard />} />
          <Route path="/importar" element={<ImportNew />} />
          <Route path="/importacoes" element={<Imports />} />
          <Route path="/importacoes/:id" element={<ImportPreview />} />
          <Route path="/lotes" element={<Lots />} />
          <Route path="/lotes/manual" element={<ManualLot />} />
          <Route path="/lotes/novo" element={<CreateLot />} />
          <Route path="/usinagens-padrao" element={<Presets />} />
          <Route path="/modelos-desenho" element={<CamTemplates />} />
          <Route path="/lotes/:id" element={<LotDetail />} />
          <Route path="/lotes/:id/plano" element={<CutPlan />} />
          <Route path="/projetos" element={<Projects />} />
          <Route path="/projetos/:id" element={<ProjectDetail />} />
          <Route path="/retalhos" element={<Offcuts />} />
          <Route path="/configuracoes" element={<MachineSettings />} />
          <Route path="/avarias" element={<Damages />} />
          <Route path="/outro-lado" element={<OtherSide />} />
          <Route path="/chamados" element={<Tickets />} />
          <Route path="/documentos" element={<Documents />} />
          <Route path="/medicao" element={<CompanyGate><Measure /></CompanyGate>} />
          <Route path="/chamados/novo" element={<TicketNew />} />
          <Route path="/chamados/:id" element={<TicketDetail />} />
          <Route path="/etiquetas" element={<LabelTemplates />} />
          <Route path="/etiquetas/:id" element={<LabelEditor />} />
          <Route path="/materiais" element={<Materials />} />
          {can('design3d.view') && <Route path="/projetos-3d" element={<Projetos3D />} />}
          <Route path="/dinabox" element={<DinaboxProjects />} />
          <Route path="/dinabox/pedir" element={<DinaboxNeeds />} />
          <Route path="/dinabox/:id" element={<DinaboxProject />} />
          <Route path="/configuracoes/dinabox" element={<DinaboxSettings />} />
          <Route path="/configuracoes/backup" element={<BackupStatusPage />} />
          <Route path="/configuracoes/tv" element={<TvSettings admin={can('users.manage')} />} />
          <Route path="/cadastro" element={<Catalog />} />
          <Route path="/estoque" element={<Stock />} />
          <Route path="/aprovacoes" element={<Approvals />} />
          <Route path="/apontamento" element={<Scan />} />
          <Route path="/embalagem" element={<Packing />} />
          <Route path="/acompanhamento" element={<ProgressList />} />
          <Route path="/gestao" element={<Overview />} />
          <Route path="/resumo" element={<DailySummary />} />
          <Route path="/relatorios" element={<Reports />} />
          <Route path="/resultados" element={<Results />} />
          <Route path="/compras" element={<Purchases />} />
          <Route path="/compras/:id" element={<PurchaseOrderPage />} />
          <Route path="/fornecedores" element={<Suppliers />} />
          <Route path="/produtividade" element={<Productivity />} />
          <Route path="/ferramentas" element={<ShopTools />} />
          <Route path="/separacao" element={<Picking />} />
          <Route path="/separacao/:id" element={<PickingProject />} />
          <Route path="/manutencao" element={<Maintenance />} />
          <Route path="/contas-pagar" element={<Payables />} />
          <Route path="/comissoes" element={<Commissions />} />
          <Route path="/fluxo-caixa" element={<CashFlow />} />
          <Route path="/orcamentos" element={<CompanyGate><Quotes /></CompanyGate>} />
          <Route path="/orcamentos/:id" element={<CompanyGate><QuoteMd /></CompanyGate>} />
          <Route path="/quadro" element={<Board />} />
          <Route path="/quadro/concluidos" element={<BoardDone />} />
          <Route path="/quadro/arquivados" element={<Archived />} />
          <Route path="/cancelamentos" element={<CancelRequests />} />
          <Route path="/quadro/vendas" element={<SalesPanel />} />
          <Route path="/perfil" element={<Profile />} />
          <Route path="/crm/empresa" element={<CompanyPicker />} />
          <Route path="/configuracoes/empresas" element={<CompaniesAdmin />} />
          <Route path="/crm" element={<CompanyGate><Funnel /></CompanyGate>} />
          <Route path="/crm/clientes" element={<CompanyGate><Clients /></CompanyGate>} />
          <Route path="/crm/clientes/:id" element={<CompanyGate><ClientDetail /></CompanyGate>} />
          <Route path="/crm/conversas" element={<CompanyGate><Conversations /></CompanyGate>} />
          <Route path="/crm/retornos" element={<CompanyGate><FollowUps /></CompanyGate>} />
          <Route path="/avaliacoes" element={<Ratings />} />
          <Route path="/ponto" element={<Ponto />} />
          <Route path="/ponto/equipe" element={<PontoTeam />} />
          <Route path="/ponto/equipe/:userId" element={<Ponto />} />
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
        </Suspense></PageBoundary>
      </main>
      </div>
    </div>
  );
}
