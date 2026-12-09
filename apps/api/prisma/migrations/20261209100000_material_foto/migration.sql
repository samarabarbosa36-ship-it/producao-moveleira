-- AlterTable
ALTER TABLE "Material" ADD COLUMN     "dinaboxId" TEXT,
ADD COLUMN     "imageAt" TIMESTAMP(3),
ADD COLUMN     "line" TEXT;

-- CreateTable
CREATE TABLE "MaterialImage" (
    "materialId" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "source" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MaterialImage_pkey" PRIMARY KEY ("materialId")
);

-- AddForeignKey
ALTER TABLE "MaterialImage" ADD CONSTRAINT "MaterialImage_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;

