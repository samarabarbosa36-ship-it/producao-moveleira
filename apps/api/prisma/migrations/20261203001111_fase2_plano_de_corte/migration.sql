-- CreateEnum
CREATE TYPE "CutPlanStatus" AS ENUM ('RASCUNHO', 'APROVADO', 'SUBSTITUIDO');

-- CreateTable
CREATE TABLE "CutPlan" (
    "id" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "CutPlanStatus" NOT NULL DEFAULT 'RASCUNHO',
    "params" JSONB NOT NULL,
    "unplaced" JSONB NOT NULL,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),

    CONSTRAINT "CutPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CutPlanSheet" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "index" INTEGER NOT NULL,
    "materialId" TEXT NOT NULL,
    "lengthMm" DECIMAL(10,3) NOT NULL,
    "widthMm" DECIMAL(10,3) NOT NULL,
    "marginMm" DECIMAL(8,3) NOT NULL,
    "kerfMm" DECIMAL(8,3) NOT NULL,
    "usedAreaMm2" DECIMAL(16,3) NOT NULL,
    "offcuts" JSONB NOT NULL,

    CONSTRAINT "CutPlanSheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CutPlanPlacement" (
    "id" TEXT NOT NULL,
    "sheetId" TEXT NOT NULL,
    "pieceId" TEXT NOT NULL,
    "copy" INTEGER NOT NULL DEFAULT 1,
    "xMm" DECIMAL(10,3) NOT NULL,
    "yMm" DECIMAL(10,3) NOT NULL,
    "lengthMm" DECIMAL(10,3) NOT NULL,
    "widthMm" DECIMAL(10,3) NOT NULL,
    "rotated" BOOLEAN NOT NULL,

    CONSTRAINT "CutPlanPlacement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CutPlan_lotId_version_key" ON "CutPlan"("lotId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "CutPlanSheet_planId_index_key" ON "CutPlanSheet"("planId", "index");

-- CreateIndex
CREATE INDEX "CutPlanPlacement_pieceId_idx" ON "CutPlanPlacement"("pieceId");

-- AddForeignKey
ALTER TABLE "CutPlan" ADD CONSTRAINT "CutPlan_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "Lot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CutPlan" ADD CONSTRAINT "CutPlan_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CutPlan" ADD CONSTRAINT "CutPlan_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CutPlanSheet" ADD CONSTRAINT "CutPlanSheet_planId_fkey" FOREIGN KEY ("planId") REFERENCES "CutPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CutPlanSheet" ADD CONSTRAINT "CutPlanSheet_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CutPlanPlacement" ADD CONSTRAINT "CutPlanPlacement_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "CutPlanSheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CutPlanPlacement" ADD CONSTRAINT "CutPlanPlacement_pieceId_fkey" FOREIGN KEY ("pieceId") REFERENCES "Piece"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
