-- CreateTable
CREATE TABLE "PieceNc" (
    "id" TEXT NOT NULL,
    "pieceId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PieceNc_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PieceNc_pieceId_key" ON "PieceNc"("pieceId");

-- AddForeignKey
ALTER TABLE "PieceNc" ADD CONSTRAINT "PieceNc_pieceId_fkey" FOREIGN KEY ("pieceId") REFERENCES "Piece"("id") ON DELETE CASCADE ON UPDATE CASCADE;

