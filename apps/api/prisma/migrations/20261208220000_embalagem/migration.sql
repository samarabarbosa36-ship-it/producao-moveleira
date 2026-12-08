-- CreateEnum
CREATE TYPE "VolumeStatus" AS ENUM ('ABERTO', 'FECHADO', 'EXPEDIDO');

-- AlterEnum
ALTER TYPE "LabelType" ADD VALUE 'VOLUME';

-- CreateTable
CREATE TABLE "PackVolume" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "status" "VolumeStatus" NOT NULL DEFAULT 'ABERTO',
    "description" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "shippedAt" TIMESTAMP(3),
    "shippedById" TEXT,

    CONSTRAINT "PackVolume_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackItem" (
    "id" TEXT NOT NULL,
    "volumeId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "pieceId" TEXT,
    "itemKey" TEXT,
    "reference" TEXT,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL DEFAULT 1,
    "unit" TEXT NOT NULL DEFAULT 'un',
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PackItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PackVolume_code_key" ON "PackVolume"("code");

-- CreateIndex
CREATE INDEX "PackVolume_status_idx" ON "PackVolume"("status");

-- CreateIndex
CREATE UNIQUE INDEX "PackVolume_projectId_number_key" ON "PackVolume"("projectId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "PackItem_pieceId_key" ON "PackItem"("pieceId");

-- CreateIndex
CREATE INDEX "PackItem_volumeId_idx" ON "PackItem"("volumeId");

-- CreateIndex
CREATE INDEX "PackItem_itemKey_idx" ON "PackItem"("itemKey");

-- AddForeignKey
ALTER TABLE "PackVolume" ADD CONSTRAINT "PackVolume_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PackVolume" ADD CONSTRAINT "PackVolume_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PackVolume" ADD CONSTRAINT "PackVolume_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PackVolume" ADD CONSTRAINT "PackVolume_shippedById_fkey" FOREIGN KEY ("shippedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PackItem" ADD CONSTRAINT "PackItem_volumeId_fkey" FOREIGN KEY ("volumeId") REFERENCES "PackVolume"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PackItem" ADD CONSTRAINT "PackItem_pieceId_fkey" FOREIGN KEY ("pieceId") REFERENCES "Piece"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PackItem" ADD CONSTRAINT "PackItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE SEQUENCE IF NOT EXISTS "volume_code_seq" START WITH 1;
