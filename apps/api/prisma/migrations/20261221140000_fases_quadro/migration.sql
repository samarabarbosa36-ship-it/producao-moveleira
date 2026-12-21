-- Fases do quadro: título, cor e linha pontilhada separando venda, executivo, produção e montagem.
ALTER TABLE "BoardColumn" ADD COLUMN "phase" TEXT;

-- Michael 21/12: venda até antes de "Negociado aguarda medida fina"; executivo até antes do "Caderno de montagem";
-- produção do caderno até antes de "Aguardando entrega"; dali em diante entrega e montagem. Perdidos ficam sem fase.
WITH a AS (
  SELECT
    (SELECT "position" FROM "BoardColumn" WHERE "archived" = false AND "name" ILIKE '%medida%fina%' ORDER BY "position" LIMIT 1) AS m,
    (SELECT "position" FROM "BoardColumn" WHERE "archived" = false AND "name" ILIKE '%caderno%' ORDER BY "position" LIMIT 1) AS c,
    (SELECT "position" FROM "BoardColumn" WHERE "archived" = false AND "name" ILIKE '%aguardando%entrega%' ORDER BY "position" LIMIT 1) AS e
)
UPDATE "BoardColumn" b SET "phase" = CASE
    WHEN a.m IS NOT NULL AND b."position" < a.m THEN 'ETAPA DE VENDA'
    WHEN a.c IS NOT NULL AND b."position" < a.c THEN 'ETAPA DE EXECUTIVO'
    WHEN a.e IS NOT NULL AND b."position" < a.e THEN 'ETAPA DE PRODUÇÃO'
    ELSE 'ETAPA DE ENTREGA E MONTAGEM'
  END
FROM a
WHERE b."archived" = false AND b."lost" = false AND (a.m IS NOT NULL OR a.c IS NOT NULL);
