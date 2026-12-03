-- CreateEnum
CREATE TYPE "OriginCorner" AS ENUM ('INFERIOR_ESQUERDO', 'INFERIOR_DIREITO', 'SUPERIOR_ESQUERDO', 'SUPERIOR_DIREITO');

-- CreateEnum
CREATE TYPE "ToolType" AS ENUM ('FURO', 'BROCA', 'RASGO', 'CORTE', 'CONTORNO');

-- CreateTable
CREATE TABLE "Machine" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "manufacturer" TEXT,
    "model" TEXT,
    "axisXMm" DECIMAL(10,3),
    "axisYMm" DECIMAL(10,3),
    "axisZMm" DECIMAL(10,3),
    "notes" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "sheetLengthMm" DECIMAL(10,3) NOT NULL,
    "sheetWidthMm" DECIMAL(10,3) NOT NULL,
    "marginMm" DECIMAL(8,3) NOT NULL,
    "kerfMm" DECIMAL(8,3) NOT NULL,
    "useOffcuts" BOOLEAN NOT NULL DEFAULT true,
    "minOffcutLengthMm" DECIMAL(10,3) NOT NULL DEFAULT 500,
    "minOffcutWidthMm" DECIMAL(10,3) NOT NULL DEFAULT 500,
    "originCorner" "OriginCorner" NOT NULL DEFAULT 'INFERIOR_ESQUERDO',
    "machining" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Machine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tool" (
    "id" TEXT NOT NULL,
    "machineId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "ToolType" NOT NULL,
    "position" INTEGER,
    "diameterMm" DECIMAL(8,3) NOT NULL,
    "rpm" INTEGER,
    "feed" INTEGER,
    "plunge" INTEGER,
    "defaultFor" "ToolType",
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tool_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Machine_name_key" ON "Machine"("name");

-- CreateIndex
CREATE INDEX "Tool_machineId_idx" ON "Tool"("machineId");

-- CreateIndex
CREATE UNIQUE INDEX "Tool_machineId_defaultFor_key" ON "Tool"("machineId", "defaultFor");

-- AddForeignKey
ALTER TABLE "Tool" ADD CONSTRAINT "Tool_machineId_fkey" FOREIGN KEY ("machineId") REFERENCES "Machine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
