import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { usePhone } from './hooks';
import { Modal } from './ui';

/**
 * Vídeo curto que explica cada tela (public/videos/<arquivo>.mp4). A primeira regra que bate com o endereço vale;
 * tela sem vídeo não mostra o botão. Para um vídeo novo: colocar o .mp4 na pasta e uma linha aqui.
 */
const VIDEOS: [path: RegExp, query: string | null, file: string, title: string][] = [
  [/^\/fabrica$/, null, 'fabrica', 'Início da fábrica'],
  [/^\/apontamento$/, 'etapa=Fitagem', 'fitagem', 'Fitagem'],
  [/^\/apontamento$/, 'etapa=Duplagem', 'duplagem', 'Duplagem'],
  [/^\/apontamento$/, null, 'corte', 'Corte'],
  [/^\/embalagem(\/[^/]+)?$/, 'fazer=carregar', 'carregar', 'Carregar'],
  [/^\/embalagem(\/[^/]+)?$/, null, 'embalar', 'Embalar'],
  [/^\/avarias$/, null, 'avarias', 'Peça com defeito'],
  [/^\/retalhos$/, null, 'retalhos', 'Retalhos'],
  [/^\/lotes$/, null, 'lotes', 'Lotes'],
  // Produção
  [/^\/producao$/, null, 'painel', 'Painel da produção'],
  [/^\/lotes\/novo$/, null, 'criarlote', 'Criar lote'],
  [/^\/lotes\/manual$/, null, 'lotemanual', 'Lote manual'],
  [/^\/lotes\/[^/]+\/plano$/, null, 'plano', 'Plano de corte'],
  [/^\/lotes\/[^/]+$/, null, 'lote', 'Tela do lote'],
  [/^\/outro-lado$/, null, 'outrolado', 'Usinar do outro lado'],
  [/^\/produtividade$/, null, 'produtividade', 'Produtividade'],
  [/^\/manutencao$/, null, 'manutencao', 'Manutenção das máquinas'],
  [/^\/usinagens-padrao$/, null, 'usinagenspadrao', 'Usinagens padrão'],
  [/^\/modelos-desenho$/, null, 'modelosdesenho', 'Modelos de desenho'],
  [/^\/importacoes$/, null, 'importacoes', 'Importações'],
  [/^\/(importar|importacoes\/[^/]+)$/, null, 'importar', 'Importar do Speedy'],
  [/^\/embalagem\/[^/]+\/romaneio$/, null, 'romaneio', 'Romaneio de carga'],
  // Quadro de Gestão
  [/^\/quadro$/, null, 'quadro', 'Quadro de projetos'],
  [/^\/quadro\/avisos$/, null, 'avisos', 'Meus avisos'],
  [/^\/quadro\/vendas$/, null, 'vendas', 'Painel de vendas'],
  [/^\/quadro\/concluidos$/, null, 'concluidos', 'Concluídos'],
  [/^\/quadro\/arquivados$/, null, 'arquivados', 'Arquivados'],
  [/^\/quadro\/configurar$/, null, 'configurarquadro', 'Colunas e equipe'],
  [/^\/gestao$/, null, 'visaogeral', 'Visão geral'],
  [/^\/fluxo-caixa$/, null, 'fluxocaixa', 'Fluxo de caixa'],
  [/^\/comissoes$/, null, 'comissoes', 'Comissões'],
  [/^\/contas-pagar$/, null, 'contaspagar', 'Contas a pagar'],
  [/^\/resultados$/, null, 'custoreal', 'Custo real'],
  [/^\/relatorios$/, null, 'relatorios', 'Relatórios do mês'],
  [/^\/agenda$/, null, 'agenda', 'Entregas e montagens'],
  [/^\/agenda\/minha$/, null, 'minhaagenda', 'Minha agenda'],
  // CRM
  [/^\/crm$/, null, 'funil', 'Funil de atendimento'],
  [/^\/crm\/retornos$/, null, 'retornos', 'Meus retornos'],
  [/^\/crm\/clientes$/, null, 'clientes', 'Clientes'],
  [/^\/crm\/clientes\/[^/]+$/, null, 'fichacliente', 'Ficha do cliente'],
  [/^\/crm\/conversas$/, null, 'conversas', 'Conversas'],
  [/^\/ponto\/equipe(\/[^/]+)?$/, null, 'pontoequipe', 'Ponto da equipe'],
  [/^(\/celular)?\/ponto$/, null, 'ponto', 'Meu ponto'],
  [/^\/medicao$/, null, 'medicao', 'Medição'],
  [/^\/orcamentos$/, null, 'orcamentos', 'Orçamentos'],
  [/^\/orcamentos\/[^/]+$/, null, 'orcamento', 'Fazer um orçamento'],
  [/^\/assistencia$/, null, 'assistencia', 'Assistência'],
  [/^\/assistencia\/pos-venda$/, null, 'posvenda', 'Pós-venda'],
  [/^\/assistencia\/[^/]+$/, null, 'chamadoassistencia', 'Chamado de assistência'],
  // Estoque
  [/^\/estoque$/, null, 'estoque', 'Estoque'],
  [/^\/compras$/, null, 'compras', 'Compras'],
  [/^\/compras\/[^/]+$/, null, 'pedidocompra', 'Pedido de compra'],
  [/^\/fornecedores$/, null, 'fornecedores', 'Fornecedores'],
  [/^\/materiais$/, null, 'materiais', 'Materiais'],
  [/^\/cadastro$/, null, 'cadastro', 'Cadastro de produtos'],
  // Projetos
  [/^\/dinabox$/, null, 'dinabox', 'Projetos do Dinabox'],
  [/^\/dinabox\/pedir$/, null, 'oquepedir', 'O que pedir'],
  [/^\/dinabox\/[^/]+$/, null, 'projetodinabox', 'Projeto do Dinabox'],
  [/^\/aprovacoes$/, null, 'aprovacoes', 'Aprovação de projetos'],
  [/^\/aprovacoes\/[^/]+$/, null, 'aprovar', 'Aprovar um projeto'],
  [/^\/acompanhamento$/, null, 'acompanhamento', 'Acompanhamento'],
  [/^\/projetos$/, null, 'projetos', 'Todos os projetos'],
  [/^\/projetos\/[^/]+$/, null, 'projeto', 'Tela do projeto'],
  [/^\/cancelamentos$/, null, 'cancelamentos', 'Cancelamentos'],
  [/^\/chamados$/, null, 'chamados', 'Chamados'],
  [/^\/chamados\/novo$/, null, 'novochamado', 'Abrir um chamado'],
  [/^\/chamados\/[^/]+$/, null, 'chamado', 'Responder um chamado'],
  [/^\/documentos$/, null, 'documentos', 'Documentos dos projetos'],
  // Configurações
  [/^\/configuracoes$/, null, 'maquinas', 'Máquinas e ferramentas'],
  [/^\/configuracoes\/dinabox$/, null, 'configdinabox', 'Ligação com o Dinabox'],
  [/^\/configuracoes\/tv$/, null, 'configtv', 'Painel da TV'],
  [/^\/configuracoes\/backup$/, null, 'backup', 'Cópia de segurança'],
  [/^\/configuracoes\/empresas$/, null, 'empresas', 'Empresas do CRM'],
  [/^\/etiquetas$/, null, 'etiquetas', 'Etiquetas'],
  [/^\/etiquetas\/[^/]+$/, null, 'editoretiqueta', 'Editar a etiqueta'],
  [/^\/usuarios$/, null, 'usuarios', 'Usuários'],
  [/^\/auditoria$/, null, 'auditoria', 'Auditoria'],
  [/^(\/celular)?\/perfil$/, null, 'perfil', 'Meu perfil'],
  [/^\/avaliacoes$/, null, 'avaliacoes', 'Avaliação do sistema'],
  // Celular do montador
  [/^\/celular(\/[^/]+)?$/, null, 'celular', 'Agenda do montador'],
];

/** Lugar do botão de vídeo na barra do topo (App.tsx). */
export const HOW_SLOT = 'topbar-how';

export function HowItWorks() {
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState<string | null>(null);
  // O Apontamento sem ?etapa= abre na última etapa usada neste computador.
  const stage = pathname === '/apontamento' && !search.includes('etapa=') ? `etapa=${localStorage.getItem('scan.stage') ?? 'Corte'}` : '';
  const query = decodeURIComponent(search) + stage;
  const video = VIDEOS.find(([path, q]) => path.test(pathname) && (!q || query.includes(q)));
  // No celular o botão mora na barra do topo, para não cobrir nada da tela.
  const phone = usePhone();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(phone ? document.getElementById(HOW_SLOT) : null), [phone]);
  if (!video) return null;
  const [, , file, title] = video;
  return (
    <>
      {slot ? createPortal(
        <button type="button" className="how-top" onClick={() => setOpen(file)} aria-label={`Vídeo: como funciona ${title}`}><span aria-hidden="true">▶</span>Vídeo</button>, slot,
      ) : <div className="how-row no-print">
        <button type="button" className="how-btn" onClick={() => setOpen(file)} title={`Vídeo: como funciona ${title}`}><span aria-hidden="true">▶</span><b className="how-long">Como funciona</b><b className="how-short">Vídeo</b></button>
      </div>}
      {open === file && (
        <Modal wide title={`Como funciona: ${title}`} onClose={() => setOpen(null)} actions={<button onClick={() => setOpen(null)}>✕ Fechar</button>}>
          <video className="how-video" src={`/videos/${file}.mp4`} controls autoPlay playsInline />
        </Modal>
      )}
    </>
  );
}
