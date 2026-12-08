# Projetos do Dinabox (substituir o Speedy, fase 1)

## O que faz
- **Projetos Dinabox**: digite o código do projeto e o sistema busca no Dinabox com o login de
  *Configurações › Dinabox* (o mesmo login que o plugin do Speedy usa). Também aceita o `pedido.json`
  que o Speedy grava em `C:\SPEEDY Factory\Arquivos\`.
- O JSON do projeto é guardado inteiro a cada busca. Os itens são calculados como no plugin do Speedy:
  módulo, peça, chapa (m²), fita de borda (m) e itens comprados.
- Em seguida aplicamos as **regras de importação** e o **roteiro** do cadastro, para saber em que etapa/lista
  cada item cai (Corte, Almoxarifado, Chapas e Fitas de borda, Pré Montagem...). Item sem cadastro vai para
  "Conferir FABRICADO" / "Conferir COMPRADO", como no Speedy.
- **O que pedir**: abas por etapa, com estoque, reservado e disponível do cadastro. Em vermelho: item comprado
  com disponível menor que o necessário. Marque vários projetos para ver a soma.

## Cadastro do Speedy
*Cadastro de produtos › Importar cadastro do Speedy* recebe o arquivo `cadastro-speedy.json`
(formato `speedy-cadastro-v1`), tirado do backup do banco do Speedy: tabelas `operacao` (etapas),
`produto2` (produtos), `estrutura` (roteiro) e `altera_param_importacao` (regras). Reimportar atualiza sem duplicar.

Ordem das regras: primeiro as que têm segunda condição, depois as gerais, cada grupo pela numeração do Speedy.
Uma regra que troca a referência pode ser seguida por outra (ex.: COMPRADO_GEN → PUXPERFILG → PUXPERFILG15).

## Conferido
No projeto 0717815036 (GUARDA ROUPA) as quantidades por referência batem com o que o Speedy gerou
(`src/dinabox/explode.spec.ts`).

## Ainda não faz
Lote a partir dos projetos (fase 2), aprovação dos chefes com baixa no estoque (fase 3),
etapas com bipagem, volumes e etiquetas (fase 4).
