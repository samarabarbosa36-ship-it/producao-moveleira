-- AlterTable
ALTER TABLE "BoardCard" ADD COLUMN     "archivedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "CardPayment" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "date" DATE NOT NULL,
    "receivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CardPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectCancelRequest" (
    "id" TEXT NOT NULL,
    "cardId" TEXT,
    "projectId" TEXT,
    "reason" TEXT NOT NULL,
    "returnStock" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'PENDENTE',
    "requestedById" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "result" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "ProjectCancelRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppSetting_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "CardPayment_cardId_date_idx" ON "CardPayment"("cardId", "date");

-- CreateIndex
CREATE INDEX "ProjectCancelRequest_status_idx" ON "ProjectCancelRequest"("status");

-- CreateIndex
CREATE INDEX "ProjectCancelRequest_cardId_idx" ON "ProjectCancelRequest"("cardId");

-- AddForeignKey
ALTER TABLE "CardPayment" ADD CONSTRAINT "CardPayment_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "BoardCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectCancelRequest" ADD CONSTRAINT "ProjectCancelRequest_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "BoardCard"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectCancelRequest" ADD CONSTRAINT "ProjectCancelRequest_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectCancelRequest" ADD CONSTRAINT "ProjectCancelRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectCancelRequest" ADD CONSTRAINT "ProjectCancelRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- O "Já recebido" de antes vira um pagamento marcado como recebido (o valor era o que já tinha entrado).
INSERT INTO "CardPayment" ("id", "cardId", "description", "amount", "date", "receivedAt", "createdAt", "updatedAt")
SELECT gen_random_uuid(), "id", 'Já recebido (lançado antes da aba Financeiro)', "paidValue",
       COALESCE("soldAt", "updatedAt")::date, COALESCE("soldAt", "updatedAt"), now(), now()
FROM "BoardCard" WHERE "paidValue" IS NOT NULL AND "paidValue" > 0;

-- Funil do CRM: a etapa "Negociação" foi juntada com "Proposta enviada (em negociação)".
INSERT INTO "ClientInteraction" ("id", "clientId", "dealId", "type", "text", "at")
SELECT gen_random_uuid(), "clientId", "id", 'SISTEMA', 'Etapa "Negociação" juntada com "Proposta enviada (em negociação)".', now()
FROM "Deal" WHERE "stage" = 'NEGOCIACAO';
UPDATE "Deal" SET "stage" = 'PROPOSTA' WHERE "stage" = 'NEGOCIACAO';
