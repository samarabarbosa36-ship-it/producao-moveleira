-- CreateTable
CREATE TABLE "PieceScan" (
    "id" TEXT NOT NULL,
    "pieceId" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PieceScan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PieceScan_lotId_stage_idx" ON "PieceScan"("lotId", "stage");

-- CreateIndex
CREATE INDEX "PieceScan_createdAt_idx" ON "PieceScan"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PieceScan_pieceId_stage_key" ON "PieceScan"("pieceId", "stage");

-- AddForeignKey
ALTER TABLE "PieceScan" ADD CONSTRAINT "PieceScan_pieceId_fkey" FOREIGN KEY ("pieceId") REFERENCES "Piece"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PieceScan" ADD CONSTRAINT "PieceScan_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "Lot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PieceScan" ADD CONSTRAINT "PieceScan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

