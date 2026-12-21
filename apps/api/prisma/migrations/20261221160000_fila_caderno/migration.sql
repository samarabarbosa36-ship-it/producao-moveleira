-- Fila separada do Caderno de montagem (Michael 21/12): cópia ao entrar na Fila de corte, João conclui, Samara aprova.
ALTER TABLE "BoardColumn" ADD COLUMN "queueFromColumnId" TEXT;
ALTER TABLE "BoardColumn" ADD COLUMN "reviewerIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "BoardCard" ADD COLUMN "queueSubmittedAt" TIMESTAMP(3);
ALTER TABLE "BoardCard" ADD COLUMN "queueSubmittedBy" TEXT;

-- O "Caderno de montagem" do meio do fluxo vira fila separada que recebe a cópia quando o cartão entra na "Fila de corte";
-- quem aprova = Samara (se estiver na equipe). Só se as duas colunas existirem e ainda não houver fila ligada à Fila de corte.
WITH cad AS (
  SELECT "id" FROM "BoardColumn" WHERE "archived" = false AND "name" ILIKE '%caderno%montagem%' ORDER BY "queue" ASC, "position" ASC LIMIT 1
), fila AS (
  SELECT "id" FROM "BoardColumn" WHERE "archived" = false AND "queue" = false AND "name" ILIKE '%fila%corte%' ORDER BY "position" LIMIT 1
)
UPDATE "BoardColumn" b SET
  "queue" = true, "done" = false, "sale" = false, "lost" = false, "approval" = false, "autoStages" = ARRAY[]::TEXT[],
  "queueFromColumnId" = (SELECT "id" FROM fila),
  "reviewerIds" = COALESCE((SELECT array_agg(t."id") FROM "TeamMember" t WHERE t."active" = true AND t."name" ILIKE 'samara%'), ARRAY[]::TEXT[])
WHERE b."id" = (SELECT "id" FROM cad) AND EXISTS (SELECT 1 FROM fila)
  AND NOT EXISTS (SELECT 1 FROM "BoardColumn" x WHERE x."queueFromColumnId" IS NOT NULL);
