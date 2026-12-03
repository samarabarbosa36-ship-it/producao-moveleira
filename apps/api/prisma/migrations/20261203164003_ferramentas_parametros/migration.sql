-- CreateEnum
CREATE TYPE "ToolAlignment" AS ENUM ('INTERNO', 'CENTRO', 'EXTERNO');

-- AlterTable
ALTER TABLE "Tool" ADD COLUMN     "alignment" "ToolAlignment" NOT NULL DEFAULT 'CENTRO',
ADD COLUMN     "alignmentOffsetMm" DECIMAL(8,3) NOT NULL DEFAULT 0,
ADD COLUMN     "code" TEXT,
ADD COLUMN     "condition" TEXT,
ADD COLUMN     "passes" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "rapid" INTEGER,
ADD COLUMN     "zEndMm" DECIMAL(8,3) NOT NULL DEFAULT 0;
