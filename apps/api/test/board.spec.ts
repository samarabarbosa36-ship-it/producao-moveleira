import { functionsFromText } from '../src/board/board.service';
import { dinaboxFromText, doneListMonth, isDoneList, isTemplateDesc, splitListName } from '../src/board/trello';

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
    expect(doneListMonth('CONCLUÍDOS 10/2025 R$ CL-268.911,09')!.toISOString().slice(0, 7)).toBe('2025-10');
  });

  it('acha o nº do Dinabox e ignora o modelo de descrição vazio', () => {
    expect(dinaboxFromText('NUMERO DINABOX **0169514242**')).toBe('0169514242');
    expect(dinaboxFromText('sem número')).toBeNull();
    expect(isTemplateDesc('## 📋 INFORMAÇÕES DO PROJETO\n*VENDEDOR RESPONSÁVEL:*\n> Preencher com o nome do vendedor responsável pelo projeto.')).toBe(true);
    expect(isTemplateDesc('Altura - 3,00 mts')).toBe(false);
  });
});
