-- Material com lado brilhante e, em cada chapa do plano, se o brilhante vai para cima ou para baixo na CNC.
ALTER TABLE "Material" ADD COLUMN "glossySide" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CutPlanSheet" ADD COLUMN "glossyUp" BOOLEAN;
