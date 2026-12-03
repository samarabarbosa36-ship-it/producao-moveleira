-- CreateEnum
CREATE TYPE "DamageStatus" AS ENUM ('ABERTA', 'EM_REPOSICAO');

-- AlterTable
ALTER TABLE "Lot" ADD COLUMN     "sourceLotId" TEXT;

-- CreateTable
CREATE TABLE "Damage" (
    "id" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "pieceId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "status" "DamageStatus" NOT NULL DEFAULT 'ABERTA',
    "replacementLotId" TEXT,
    "reportedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Damage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Damage_status_lotId_idx" ON "Damage"("status", "lotId");

-- AddForeignKey
ALTER TABLE "Lot" ADD CONSTRAINT "Lot_sourceLotId_fkey" FOREIGN KEY ("sourceLotId") REFERENCES "Lot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Damage" ADD CONSTRAINT "Damage_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "Lot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Damage" ADD CONSTRAINT "Damage_pieceId_fkey" FOREIGN KEY ("pieceId") REFERENCES "Piece"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Damage" ADD CONSTRAINT "Damage_replacementLotId_fkey" FOREIGN KEY ("replacementLotId") REFERENCES "Lot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Damage" ADD CONSTRAINT "Damage_reportedById_fkey" FOREIGN KEY ("reportedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
