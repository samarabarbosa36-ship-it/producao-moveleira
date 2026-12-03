-- CreateEnum
CREATE TYPE "OffcutStatus" AS ENUM ('DISPONIVEL', 'RESERVADO', 'USADO', 'DESCARTADO');

-- CreateEnum
CREATE TYPE "LabelType" AS ENUM ('PECA', 'RETALHO');

-- CreateTable
CREATE TABLE "Offcut" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "lengthMm" DECIMAL(10,3) NOT NULL,
    "widthMm" DECIMAL(10,3) NOT NULL,
    "status" "OffcutStatus" NOT NULL DEFAULT 'DISPONIVEL',
    "location" TEXT,
    "notes" TEXT,
    "sourcePlanId" TEXT,
    "sourceSheet" INTEGER,
    "sourceLotCode" TEXT,
    "usedNote" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Offcut_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabelTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "LabelType" NOT NULL,
    "widthMm" DECIMAL(8,2) NOT NULL,
    "heightMm" DECIMAL(8,2) NOT NULL,
    "elements" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LabelTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Offcut_code_key" ON "Offcut"("code");

-- CreateIndex
CREATE INDEX "Offcut_materialId_status_idx" ON "Offcut"("materialId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LabelTemplate_name_type_key" ON "LabelTemplate"("name", "type");

-- AddForeignKey
ALTER TABLE "Offcut" ADD CONSTRAINT "Offcut_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offcut" ADD CONSTRAINT "Offcut_sourcePlanId_fkey" FOREIGN KEY ("sourcePlanId") REFERENCES "CutPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offcut" ADD CONSTRAINT "Offcut_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
