-- Quais colunas exigem o botão APROVAR para o cartão sair para a direita.
ALTER TABLE "BoardColumn" ADD COLUMN "approval" BOOLEAN NOT NULL DEFAULT false;

-- Michael 21/12: precisam de aprovação as colunas até "Aguardando aprovação doc final" (inclusive); do GCODE em diante, não.
UPDATE "BoardColumn" c SET "approval" = true
FROM (SELECT "position" FROM "BoardColumn" WHERE "name" ILIKE '%doc%final%' AND "archived" = false AND "queue" = false ORDER BY "position" LIMIT 1) d
WHERE c."position" <= d."position" AND c."archived" = false AND c."queue" = false AND c."lost" = false AND c."done" = false;
