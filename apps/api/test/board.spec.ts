import { functionsFromText } from '../src/board/board.service';
import { dinaboxFromText, doneListMonth, doneMonthFor, isDoneList, isTemplateDesc, splitListName } from '../src/board/trello';

describe('Quadro de projetos: leitura do Trello e da equipe', () => {
  it('reconhece as funções escritas pelo Michael', () => {
    expect(functionsFromText('chefe, chefe de produção e vendedor').sort()).toEqual(['CHEFE', 'CHEFE_PRODUCAO', 'VENDEDOR']);
    expect(functionsFromText('GESTOR DA MAQUINA CNC TBM')).toEqual(['CNC']);
    expect(functionsFromText('gestora do almoxarifado')).toEqual(['ALMOXARIFADO']);
    expect(functionsFromText('gerente de produção')).toEqual(['GERENTE_PRODUCAO']);
    expect(functionsFromText('montador e eletricista').sort()).toEqual(['ELETRICISTA', 'MONTADOR']);
    expect(functionsFromText('chefe e vendedora').sort()).toEqual(['CHEFE', 'VENDEDOR']);
  });

  it('separa o responsável do nome da lista', () => {
    expect(splitListName('PROJETO EXECUTIVO (VITTOR)')).toEqual({ name: 'PROJETO EXECUTIVO', owners: ['VITTOR'] });
    expect(splitListName('GCODE (SAMARA, VITTOR E MICHAEL)').owners).toEqual(['SAMARA', 'VITTOR', 'MICHAEL']);
    expect(splitListName('PEÇAS AVARIADAS OU FALTANTES (SAMARA + ARTHUR)').owners).toEqual(['SAMARA', 'ARTHUR']);
    expect(splitListName('CADERNO DE MONTAGEM (JOÃO VICTOR)/Pablo')).toEqual({ name: 'CADERNO DE MONTAGEM', owners: ['JOÃO VICTOR', 'Pablo'] });
    expect(splitListName('PROJETO PRONTO A NEGOCIAR (VENDEDOR)').owners).toEqual([]);
  });

  it('lê o mês das listas de concluídos', () => {
    expect(isDoneList('CONCLUÍDO 09/2026')).toBe(true);
    expect(isDoneList('conlcuido 07/222')).toBe(true);
    expect(isDoneList('Cocluido 11/24')).toBe(true);
    expect(isDoneList('Pendencias Financeiras')).toBe(false);
    expect(doneListMonth('Concluído em 11/26')!.toISOString().slice(0, 7)).toBe('2026-11');
    expect(doneListMonth('conlcuido 07/222')!.toISOString().slice(0, 7)).toBe('2022-07');
    // Cartão criado em 2026 jogado na lista antiga "Concluídos 10/2019": não vale o mês da lista.
    const id2026 = Math.floor(Date.UTC(2026, 7, 4) / 1000).toString(16) + '0000000000000000';
    expect(doneMonthFor('Concluídos 10/2019', id2026)).toBeNull();
    expect(doneMonthFor('Concluído 11/26', id2026)!.toISOString().slice(0, 7)).toBe('2026-11');
    expect(doneListMonth('CONCLUÍDOS 10/2025 R$ CL-268.911,09')!.toISOString().slice(0, 7)).toBe('2025-10');
  });

  it('acha o nº do Dinabox e ignora o modelo de descrição vazio', () => {
    expect(dinaboxFromText('NUMERO DINABOX **0169514242**')).toBe('0169514242');
    expect(dinaboxFromText('sem número')).toBeNull();
    expect(isTemplateDesc('## 📋 INFORMAÇÕES DO PROJETO\n*VENDEDOR RESPONSÁVEL:*\n> Preencher com o nome do vendedor responsável pelo projeto.')).toBe(true);
    expect(isTemplateDesc('Altura - 3,00 mts')).toBe(false);
  });
});

import { saleDateFromText, trelloCreated, valueFromText } from '../src/board/trello';
describe('valor e data da venda no título do Trello', () => {
  it('lê o valor', () => {
    expect(valueFromText('LUAN NUNES  -  R$ 5.689,00')).toBe(5689);
    expect(valueFromText('Kinross R$7.139,27 e R$ 1,00')).toBe(7139.27);
    expect(valueFromText('painel R$ 2,987,00 pedido')).toBeNull();
    expect(valueFromText('sem valor')).toBeNull();
  });
  it('lê a data da compra e ignora entrega', () => {
    expect(saleDateFromText('ITAU (RAFAEL) - data da compra 22/07/2026 - armário')?.toISOString().slice(0, 10)).toBe('2026-07-22');
    expect(saleDateFromText('pedido de compra nº 2128746-02 de 23/04/2026 R$ 3.850,00')?.toISOString().slice(0, 10)).toBe('2026-04-23');
    expect(saleDateFromText('pedido de compra nº 2071935-02 - com entrega programada para 23/01/2026')).toBeNull();
  });
  it('data de criação pelo id do Trello', () => {
    expect(trelloCreated('5f1b2c3d0000000000000000')?.getUTCFullYear()).toBe(2020);
    expect(trelloCreated('x')).toBeNull();
  });
});

import { nameFromTitle } from '../src/crm/crm.service';
describe('nome do cliente no título do cartão', () => {
  it('pega o começo do título', () => {
    expect(nameFromTitle('VALERIA MARIA VINHAL - LOTE 01 -> SALA')).toBe('Valeria Maria Vinhal');
    expect(nameFromTitle('Luísa mazzeo - Roupeiro')).toBe('Luísa mazzeo');
    expect(nameFromTitle('KINROSS -(MATHEUS)')).toBe('Kinross');
    expect(nameFromTitle('MD - PRISCILA FERNANDES - ORATÓRIO')).toBe('Priscila Fernandes');
    expect(nameFromTitle('CIDA E ROSEMAR - PAINEL')).toBe('Cida e Rosemar');
    expect(nameFromTitle('-')).toBeNull();
  });
});
