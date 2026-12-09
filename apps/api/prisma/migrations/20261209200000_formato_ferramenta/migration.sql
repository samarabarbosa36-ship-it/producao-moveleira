-- AlterTable
ALTER TABLE "Tool" ADD COLUMN     "shape" TEXT;


-- Ferramentas cujo nome diz claramente que é V (ex.: "Bit V - 90°", "Fresa V-Bit") ficam com formato V_BIT.
UPDATE "Tool" SET "shape" = 'V_BIT' WHERE "name" ~* '(bit[ -]?v\y|v[ -]?bit)';
-- Se uma delas estava como padrão de Corte, Contorno ou Rasgo, tira a marca (a 09/12 cortou a caixa de tomada com o V).
UPDATE "Tool" SET "defaultFor" = NULL WHERE "shape" = 'V_BIT' AND "defaultFor" IN ('CORTE', 'CONTORNO', 'RASGO');
