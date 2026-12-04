-- CreateEnum
CREATE TYPE "SecondSideStatus" AS ENUM ('PENDENTE', 'FEITO', 'CANCELADO');

-- CreateTable
CREATE TABLE "SecondSide" (
    "id" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "pieceId" TEXT NOT NULL,
    "face" TEXT NOT NULL DEFAULT 'B',
    "origin" TEXT NOT NULL,
    "status" "SecondSideStatus" NOT NULL DEFAULT 'PENDENTE',
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "doneById" TEXT,
    "doneAt" TIMESTAMP(3),

    CONSTRAINT "SecondSide_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SecondSide_status_idx" ON "SecondSide"("status");

-- CreateIndex
CREATE UNIQUE INDEX "SecondSide_pieceId_face_key" ON "SecondSide"("pieceId", "face");

-- AddForeignKey
ALTER TABLE "SecondSide" ADD CONSTRAINT "SecondSide_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "Lot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SecondSide" ADD CONSTRAINT "SecondSide_pieceId_fkey" FOREIGN KEY ("pieceId") REFERENCES "Piece"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SecondSide" ADD CONSTRAINT "SecondSide_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SecondSide" ADD CONSTRAINT "SecondSide_doneById_fkey" FOREIGN KEY ("doneById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

