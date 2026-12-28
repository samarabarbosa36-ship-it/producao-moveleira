import { Role } from '@prisma/client';

/** Todas as permissões do sistema. Novas fases acrescentam itens aqui. */
export const PERMISSIONS = {
  'users.manage': 'Gerenciar usuários e permissões',
  'audit.view': 'Consultar log de auditoria',
  'materials.view': 'Consultar materiais',
  'materials.manage': 'Cadastrar e alterar materiais',
  'projects.view': 'Consultar projetos',
  'design3d.view': 'Ver e usar o Projeto 3D: criar, mudar e mandar para a produção (só Administrador por padrão, enquanto está em teste)',
  'design3d.setup': 'Padrões do Projeto 3D: medidas, folgas, gavetas, furos e biblioteca de módulos da empresa (só Administrador por padrão)',
  'projects.manage': 'Cadastrar e alterar projetos',
  'projects.delete': 'Excluir projeto (os buscados no Dinabox também): apaga o projeto, as buscas e as aprovações; precisa excluir os lotes dele antes (só Administrador por padrão)',
  'imports.manage': 'Importar CSV e gerenciar modelos de importação',
  'lots.view': 'Consultar lotes e peças',
  'lots.status': 'Alterar status de lotes',
  'lots.release': 'Liberar lotes para produção',
  'lots.delete': 'Excluir lote (mesmo com plano de corte aprovado): apaga peças, planos, bipagens e etiquetas do lote (só Administrador por padrão)',
  'lots.manual': 'Criar lote manual (digitar as peças, sem projeto do Dinabox) com as usinagens padrão',
  'cutplans.manage': 'Gerar planos de corte',
  'cutplans.approve': 'Aprovar planos de corte (conferindo chapa por chapa antes)',
  'offcuts.view': 'Consultar estoque de retalhos',
  'offcuts.manage': 'Cadastrar e movimentar retalhos',
  'offcuts.release': 'Liberar ou usar retalho que está reservado para um lote',
  'labels.manage': 'Criar e alterar modelos de etiqueta',
  'machines.manage': 'Configurar máquina e ferramentas',
  'damages.manage': 'Registrar avarias e criar lotes de reposição',
  'tickets.create': 'Abrir chamados para projetistas',
  'tickets.handle': 'Receber e atender chamados (aparece na lista de projetistas)',
  'otherside.handle': 'Responsável por "Usinar do outro lado" (recebe o aviso e marca como feito)',
  'catalog.view': 'Consultar cadastro de produtos, etapas e regras de importação',
  'catalog.manage': 'Importar o cadastro do Speedy e alterar produtos',
  'dinabox.import': 'Buscar projetos no Dinabox e ver o que pedir',
  'dinabox.settings': 'Configurar o login do Dinabox',
  'stock.view': 'Consultar o estoque e o histórico de movimentações',
  'stock.move': 'Dar entrada, saída, reservar e ajustar (contagem) o estoque',
  'stock.manage': 'Importar saldos do Speedy e alterar local, mínimo, grupo e custo dos produtos',
  'projects.approve': 'Aprovar projetos (chefes): libera para produzir e dá baixa no estoque',
  'projects.cancel.request': 'Pedir cancelamento de projeto (o pedido vai para um chefe aprovar)',
  'projects.cancel': 'Aprovar ou rejeitar pedidos de cancelamento (o cancelamento desfaz aprovação, cancela lotes e agenda, cartão vai para os perdidos) e reativar projeto',
  'production.scan': 'Bipar peças nas etapas (Corte, Duplagem, Fitagem)',
  'production.pack': 'Embalar (montar e fechar volumes) e conferir o carregamento',
  'board.view': 'Ver o quadro de projetos (comercial e projetistas)',
  'board.manage': 'Criar, editar e mover cartões do quadro de projetos',
  'board.values': 'Ver e alterar valor e forma de pagamento dos cartões (chefes e vendedores)',
  'board.setup': 'Configurar colunas e equipe do quadro e importar do Trello',
  'board.labels': 'Criar, mudar e apagar as etiquetas do quadro de projetos (só Administrador por padrão)',
  'crm.view': 'Ver o CRM (clientes, atendimentos e histórico de contatos)',
  'crm.manage': 'Cadastrar clientes, atendimentos e contatos no CRM',
  'agenda.view': 'Ver a agenda de entregas e montagens (e marcar como feito o que é seu)',
  'agenda.manage': 'Agendar, remarcar e cancelar entregas, montagens, assistências e medições',
  'service.view': 'Ver os chamados de assistência (pós-venda), comentar e mandar fotos',
  'service.manage': 'Abrir, resolver e cancelar chamados de assistência e pedir peça para a fábrica',
  'tools.view': 'Ver as ferramentas do almoxarifado: quem está com cada uma, lista de espera e manutenção',
  'tools.manage': 'Cadastrar ferramentas, entregar, receber de volta, reservar e mandar para manutenção',
  'purchases.view': 'Ver compras: o que comprar, pedidos de compra e fornecedores',
  'purchases.manage': 'Cadastrar fornecedores, fazer, enviar, receber e cancelar pedidos de compra',
  'payables.view': 'Ver contas a pagar e o que saiu no relatório financeiro (só Administrador por padrão)',
  'payables.manage': 'Lançar, pagar, alterar e cancelar contas a pagar',
  'maintenance.manage': 'Cadastrar e alterar a manutenção preventiva das máquinas',
  'maintenance.done': 'Marcar manutenção como feita',
  'commissions.view': 'Ver a comissão de todos os vendedores (o vendedor sempre vê a própria) (só Administrador por padrão)',
  'commissions.manage': 'Definir o % de comissão e fechar a comissão do mês (lança em Contas a pagar)',
  'results.view': 'Ver o custo real × orçado e a margem de cada projeto (só Administrador por padrão)',
  'results.manage': 'Lançar custos do projeto à mão (mão de obra, frete, terceirizado...)',
  'ponto.view': 'Ver o ponto e o relatório do dia de todas as pessoas (cada um sempre vê o próprio) (só Administrador por padrão)',
  'ratings.view': 'Ver as avaliações e ideias que cada pessoa deu para o sistema (só Administrador por padrão)',
} as const;

export type Permission = keyof typeof PERMISSIONS;
const ALL = Object.keys(PERMISSIONS) as Permission[];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  ADMIN: ALL,
  PROJETISTA: ['tools.view', 'projects.cancel.request', 'materials.view', 'projects.view', 'projects.manage', 'imports.manage', 'lots.view', 'lots.status', 'cutplans.manage', 'offcuts.view', 'labels.manage', 'machines.manage', 'damages.manage', 'tickets.create', 'tickets.handle', 'catalog.view', 'dinabox.import', 'stock.view', 'board.view', 'board.manage', 'agenda.view', 'service.view'],
  OPERADOR_CNC: ['tools.view', 'maintenance.done', 'materials.view', 'projects.view', 'lots.view', 'offcuts.view', 'offcuts.manage', 'damages.manage', 'tickets.create', 'production.scan', 'production.pack', 'board.view', 'agenda.view', 'service.view'],
  ALMOXARIFE: ['tools.view', 'tools.manage', 'materials.view', 'materials.manage', 'projects.view', 'lots.view', 'offcuts.view', 'offcuts.manage', 'tickets.create', 'catalog.view', 'catalog.manage', 'stock.view', 'stock.move', 'stock.manage', 'board.view', 'agenda.view', 'service.view', 'purchases.view', 'purchases.manage'],
  GESTOR: ['offcuts.release', 'tools.view', 'tools.manage', 'maintenance.manage', 'maintenance.done', 'projects.cancel.request', 'lots.manual', 'imports.manage', 'materials.view', 'projects.view', 'lots.view', 'lots.status', 'lots.release', 'audit.view', 'cutplans.manage', 'cutplans.approve', 'offcuts.view', 'offcuts.manage', 'labels.manage', 'machines.manage', 'damages.manage', 'tickets.create', 'otherside.handle', 'catalog.view', 'dinabox.import', 'stock.view', 'stock.move', 'production.scan', 'production.pack', 'board.view', 'board.manage', 'agenda.view', 'agenda.manage', 'service.view', 'service.manage', 'purchases.view', 'purchases.manage'],
  // Montador / motorista: só a agenda dele (tela de celular) e os chamados de assistência.
  MONTADOR: ['agenda.view', 'service.view'],
  VENDEDOR: ['projects.cancel.request', 'projects.view', 'tickets.create', 'board.view', 'board.manage', 'board.values', 'crm.view', 'crm.manage', 'agenda.view', 'agenda.manage', 'service.view', 'service.manage'],
};

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Administrador',
  PROJETISTA: 'Projetista / Programador',
  OPERADOR_CNC: 'Operador CNC',
  ALMOXARIFE: 'Almoxarife',
  GESTOR: 'Gestor de produção',
  VENDEDOR: 'Vendedor',
  MONTADOR: 'Montador / motorista',
};

export function effectivePermissions(u: { role: Role; extraPermissions: string[]; revokedPermissions: string[] }): Permission[] {
  const set = new Set<string>(ROLE_PERMISSIONS[u.role]);
  for (const p of u.extraPermissions) set.add(p);
  for (const p of u.revokedPermissions) set.delete(p);
  return ALL.filter((p) => set.has(p));
}
