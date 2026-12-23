-- AlterTable
ALTER TABLE "User" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

-- Quem já usa o sistema mas ainda está com a senha criada por outra pessoa (o administrador) também
-- cria a própria uma vez. A auditoria diz quem definiu a última senha de cada um; o primeiro
-- administrador (criado na instalação, sem registro) escolheu a dele e não precisa trocar.
UPDATE "User" u SET "mustChangePassword" = true
FROM (
  SELECT DISTINCT ON ("entityId") "entityId", "userId"
  FROM "AuditLog"
  WHERE "entity" = 'user' AND "entityId" IS NOT NULL
    AND ("action" = 'criar' OR ("action" IN ('alterar', 'alterar-perfil') AND "details"->>'senhaAlterada' = 'true'))
  ORDER BY "entityId", "id" DESC
) last
WHERE last."entityId" = u."id" AND last."userId" IS DISTINCT FROM u."id";
