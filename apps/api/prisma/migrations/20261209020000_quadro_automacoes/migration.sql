-- AlterTable
ALTER TABLE "BoardCard" ADD COLUMN     "enteredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "BoardColumn" ADD COLUMN     "autoStages" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "maxDays" INTEGER,
ADD COLUMN     "required" TEXT[] DEFAULT ARRAY[]::TEXT[];


-- Desde quando o cartão está na coluna: última movimentação registrada, ou a criação.
UPDATE "BoardCard" c SET "enteredAt" = COALESCE(
  (SELECT max(m."createdAt") FROM "BoardComment" m WHERE m."cardId" = c.id AND m.type = 'movido'),
  c."createdAt");

-- A liberação agora é a aprovação dos chefes no próprio sistema (Michael, 09/12).
UPDATE "BoardColumn" SET name = 'Aguardando Aprovação dos Chefes'
  WHERE archived = false AND name ILIKE 'aguardando libera%speedy%';

-- Automações sugeridas pelo nome das colunas que vieram do Trello (dá para mudar em Colunas e equipe).
UPDATE "BoardColumn" SET "autoStages" = ARRAY['APROVACAO']
  WHERE archived = false AND name ILIKE 'aguardando aprova%chefe%';
UPDATE "BoardColumn" SET "autoStages" = ARRAY['APROVADO', 'LOTE']
  WHERE archived = false AND name ILIKE 'fila de corte%';
UPDATE "BoardColumn" SET "autoStages" = ARRAY['CORTE']
  WHERE archived = false AND name ILIKE 'corte finalizado%';
UPDATE "BoardColumn" SET "autoStages" = ARRAY['EMBALAGEM']
  WHERE archived = false AND name ILIKE 'embalagem%';
UPDATE "BoardColumn" SET "autoStages" = ARRAY['CARREGADO']
  WHERE archived = false AND name ILIKE 'aguardando entrega%';
