-- Conferência das peças com usinagem dos dois lados, feita no plano de corte.
ALTER TABLE "CutPlan" ADD COLUMN "otherSide" JSONB;
