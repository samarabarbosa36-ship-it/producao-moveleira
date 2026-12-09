-- AlterTable
ALTER TABLE "Import" ADD COLUMN     "origin" TEXT;

-- AlterTable
ALTER TABLE "Lot" ADD COLUMN     "origin" TEXT;

-- CreateTable
CREATE TABLE "MachiningPreset" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'DOBRADICA',
    "params" JSONB NOT NULL,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MachiningPreset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MachiningPreset_name_key" ON "MachiningPreset"("name");


-- Lotes que já vieram do Dinabox (nome do arquivo gerado pelo sistema).
UPDATE "Import" i SET "origin" = 'DINABOX' FROM "ImportFile" f WHERE f."id" = i."fileId" AND f."fileName" LIKE 'Lote % - Dinabox %';
UPDATE "Lot" l SET "origin" = i."origin" FROM "Import" i WHERE i."id" = l."importId" AND i."origin" IS NOT NULL;

-- Biblioteca de usinagens padrão: portas com 2, 3 e 4 dobradiças. As MEDIDAS ficam vazias de propósito:
-- quem configura preenche com as medidas reais da empresa antes de usar.
INSERT INTO "MachiningPreset" ("id", "name", "kind", "params", "updatedAt") VALUES
  (gen_random_uuid(), 'Porta com 2 dobradiças', 'DOBRADICA', '{"hinges":2,"face":null,"edge":null,"cupDiameter":null,"cupDepth":null,"edgeDistance":null,"positionMode":"distribuir","endDistance":null,"positions":[],"screwHoles":false,"screwDiameter":null,"screwDepth":null,"screwSpacing":null,"screwOffset":null,"tool":null,"screwTool":null}', now()),
  (gen_random_uuid(), 'Porta com 3 dobradiças', 'DOBRADICA', '{"hinges":3,"face":null,"edge":null,"cupDiameter":null,"cupDepth":null,"edgeDistance":null,"positionMode":"distribuir","endDistance":null,"positions":[],"screwHoles":false,"screwDiameter":null,"screwDepth":null,"screwSpacing":null,"screwOffset":null,"tool":null,"screwTool":null}', now()),
  (gen_random_uuid(), 'Porta com 4 dobradiças', 'DOBRADICA', '{"hinges":4,"face":null,"edge":null,"cupDiameter":null,"cupDepth":null,"edgeDistance":null,"positionMode":"distribuir","endDistance":null,"positions":[],"screwHoles":false,"screwDiameter":null,"screwDepth":null,"screwSpacing":null,"screwOffset":null,"tool":null,"screwTool":null}', now());
