-- CreateTable
CREATE TABLE "CamTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "design" JSONB NOT NULL,
    "refWidthMm" DECIMAL(8,2) NOT NULL,
    "refLengthMm" DECIMAL(8,2) NOT NULL,
    "anchorX" TEXT NOT NULL DEFAULT 'esquerda',
    "anchorY" TEXT NOT NULL DEFAULT 'baixo',
    "notes" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CamTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CamTemplate_name_key" ON "CamTemplate"("name");

