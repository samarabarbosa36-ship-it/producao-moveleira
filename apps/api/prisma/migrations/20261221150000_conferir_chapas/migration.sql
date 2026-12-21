-- Conferência de cada chapa antes de aprovar o plano de corte (Michael 21/12).
ALTER TABLE "CutPlanSheet" ADD COLUMN "checkedAt" TIMESTAMP(3);
ALTER TABLE "CutPlanSheet" ADD COLUMN "checkedById" TEXT;
ALTER TABLE "CutPlanSheet" ADD CONSTRAINT "CutPlanSheet_checkedById_fkey" FOREIGN KEY ("checkedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
