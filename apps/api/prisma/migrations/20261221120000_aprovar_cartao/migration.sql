-- Botão APROVAR do cartão (senha do quadro): libera o cartão para andar para frente.
ALTER TABLE "BoardCard" ADD COLUMN "stageApprovedColumnId" TEXT;
ALTER TABLE "BoardCard" ADD COLUMN "stageApprovedAt" TIMESTAMP(3);
ALTER TABLE "BoardCard" ADD COLUMN "stageApprovedBy" TEXT;
