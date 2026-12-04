-- Formato real: peça girada 180° no plano de corte (duas peças em L encaixadas).
ALTER TABLE "CutPlanPlacement" ADD COLUMN "turned" BOOLEAN NOT NULL DEFAULT false;
