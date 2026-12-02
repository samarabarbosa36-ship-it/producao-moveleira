-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'PROJETISTA', 'OPERADOR_CNC', 'ALMOXARIFE', 'GESTOR');

-- CreateEnum
CREATE TYPE "GrainDirection" AS ENUM ('NONE', 'LENGTH', 'WIDTH');

-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('PREVIEW', 'CONFIRMED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LotStatus" AS ENUM ('AGUARDANDO_IMPORTACAO', 'IMPORTADO', 'EM_CONFERENCIA', 'AGUARDANDO_PLANO', 'PLANO_GERADO', 'AGUARDANDO_LIBERACAO', 'LIBERADO', 'EM_PRODUCAO', 'FINALIZADO', 'COM_PENDENCIAS', 'CANCELADO');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "extraPermissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "revokedPermissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT,
    "details" JSONB,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Material" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "manufacturer" TEXT,
    "supplier" TEXT,
    "color" TEXT,
    "pattern" TEXT,
    "thicknessMm" DECIMAL(8,3) NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'chapa',
    "costPerSheet" DECIMAL(12,2),
    "grain" "GrainDirection" NOT NULL DEFAULT 'NONE',
    "marginMm" DECIMAL(8,3) NOT NULL DEFAULT 0,
    "kerfMm" DECIMAL(8,3) NOT NULL DEFAULT 0,
    "stockSheets" INTEGER NOT NULL DEFAULT 0,
    "minStockSheets" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SheetFormat" (
    "id" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "lengthMm" DECIMAL(10,3) NOT NULL,
    "widthMm" DECIMAL(10,3) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "SheetFormat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialAlias" (
    "id" TEXT NOT NULL,
    "alias" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'speedy',

    CONSTRAINT "MaterialAlias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Project" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "client" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "delimiter" TEXT NOT NULL DEFAULT ';',
    "encoding" TEXT,
    "mapping" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportFile" (
    "id" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Import" (
    "id" TEXT NOT NULL,
    "status" "ImportStatus" NOT NULL DEFAULT 'PREVIEW',
    "fileId" TEXT NOT NULL,
    "templateId" TEXT,
    "delimiter" TEXT NOT NULL,
    "encoding" TEXT NOT NULL,
    "headers" TEXT[],
    "mapping" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "Import_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportRow" (
    "id" TEXT NOT NULL,
    "importId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "original" JSONB NOT NULL,
    "overrides" JSONB NOT NULL DEFAULT '{}',
    "excluded" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ImportRow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lot" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "client" TEXT,
    "status" "LotStatus" NOT NULL DEFAULT 'IMPORTADO',
    "importId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LotEvent" (
    "id" BIGSERIAL NOT NULL,
    "lotId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "type" TEXT NOT NULL,
    "fromStatus" "LotStatus",
    "toStatus" "LotStatus",
    "note" TEXT,

    CONSTRAINT "LotEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Piece" (
    "id" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "importRowId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "pieceCode" TEXT,
    "moduleCode" TEXT,
    "furnitureNumber" TEXT,
    "groupCode" TEXT,
    "qrcode" TEXT,
    "name" TEXT NOT NULL,
    "lengthMm" DECIMAL(10,3) NOT NULL,
    "widthMm" DECIMAL(10,3) NOT NULL,
    "thicknessMm" DECIMAL(8,3) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "materialId" TEXT,
    "materialRaw" TEXT NOT NULL,
    "rotation90" BOOLEAN,
    "rotationFlag" BOOLEAN,
    "furnitureName" TEXT,
    "environment" TEXT,
    "client" TEXT,
    "notes" TEXT,
    "edgeTop" TEXT,
    "edgeLeft" TEXT,
    "edgeRight" TEXT,
    "edgeBottom" TEXT,
    "drillingB" TEXT,
    "machining" JSONB,
    "manufacturer" TEXT,
    "productLine" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Piece_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "AuditLog_entity_entityId_idx" ON "AuditLog"("entity", "entityId");

-- CreateIndex
CREATE INDEX "AuditLog_at_idx" ON "AuditLog"("at");

-- CreateIndex
CREATE UNIQUE INDEX "Material_code_key" ON "Material"("code");

-- CreateIndex
CREATE UNIQUE INDEX "SheetFormat_materialId_lengthMm_widthMm_key" ON "SheetFormat"("materialId", "lengthMm", "widthMm");

-- CreateIndex
CREATE UNIQUE INDEX "MaterialAlias_alias_key" ON "MaterialAlias"("alias");

-- CreateIndex
CREATE UNIQUE INDEX "Project_code_key" ON "Project"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ImportTemplate_name_key" ON "ImportTemplate"("name");

-- CreateIndex
CREATE UNIQUE INDEX "ImportRow_importId_rowNumber_key" ON "ImportRow"("importId", "rowNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Lot_importId_key" ON "Lot"("importId");

-- CreateIndex
CREATE INDEX "Lot_code_idx" ON "Lot"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Piece_importRowId_key" ON "Piece"("importRowId");

-- CreateIndex
CREATE INDEX "Piece_externalId_idx" ON "Piece"("externalId");

-- CreateIndex
CREATE UNIQUE INDEX "Piece_lotId_externalId_key" ON "Piece"("lotId", "externalId");

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SheetFormat" ADD CONSTRAINT "SheetFormat_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialAlias" ADD CONSTRAINT "MaterialAlias_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Import" ADD CONSTRAINT "Import_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "ImportFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Import" ADD CONSTRAINT "Import_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ImportTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Import" ADD CONSTRAINT "Import_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportRow" ADD CONSTRAINT "ImportRow_importId_fkey" FOREIGN KEY ("importId") REFERENCES "Import"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lot" ADD CONSTRAINT "Lot_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lot" ADD CONSTRAINT "Lot_importId_fkey" FOREIGN KEY ("importId") REFERENCES "Import"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotEvent" ADD CONSTRAINT "LotEvent_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "Lot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotEvent" ADD CONSTRAINT "LotEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Piece" ADD CONSTRAINT "Piece_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "Lot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Piece" ADD CONSTRAINT "Piece_importRowId_fkey" FOREIGN KEY ("importRowId") REFERENCES "ImportRow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Piece" ADD CONSTRAINT "Piece_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE;
