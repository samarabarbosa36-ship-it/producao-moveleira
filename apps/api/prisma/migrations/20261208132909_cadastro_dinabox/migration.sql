-- CreateEnum
CREATE TYPE "ProductKind" AS ENUM ('FABRICADO', 'COMPRADO');

-- CreateEnum
CREATE TYPE "RuleField" AS ENUM ('REFERENCIA', 'DESCRICAO', 'ACABAMENTO', 'PRIMEIRA_MEDIDA');

-- CreateEnum
CREATE TYPE "RuleMatch" AS ENUM ('IGUAL', 'COMECA', 'CONTEM');

-- CreateTable
CREATE TABLE "Operation" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sequence" INTEGER,
    "sector" TEXT,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Operation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "ProductKind" NOT NULL,
    "family" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'un',
    "location" TEXT,
    "stock" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "reserved" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "reorderPoint" DECIMAL(14,4),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "speedyCod" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductRoute" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "packaging" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ProductRoute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportRule" (
    "id" TEXT NOT NULL,
    "sort" INTEGER NOT NULL,
    "description" TEXT,
    "field" "RuleField" NOT NULL,
    "match" "RuleMatch" NOT NULL,
    "value" TEXT NOT NULL,
    "field2" "RuleField",
    "match2" "RuleMatch",
    "value2" TEXT,
    "block" BOOLEAN NOT NULL DEFAULT false,
    "newReference" TEXT,
    "newKind" "ProductKind",
    "descFrom" TEXT,
    "descTo" TEXT,
    "newOperation" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "speedyCd" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DinaboxSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "username" TEXT NOT NULL,
    "passwordEnc" TEXT NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DinaboxSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DinaboxImport" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "dinaboxId" TEXT NOT NULL,
    "version" INTEGER,
    "source" TEXT NOT NULL,
    "raw" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DinaboxImport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Operation_name_key" ON "Operation"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Product_speedyCod_key" ON "Product"("speedyCod");

-- CreateIndex
CREATE INDEX "Product_code_idx" ON "Product"("code");

-- CreateIndex
CREATE INDEX "ProductRoute_productId_idx" ON "ProductRoute"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "ImportRule_speedyCd_key" ON "ImportRule"("speedyCd");

-- CreateIndex
CREATE INDEX "ImportRule_sort_idx" ON "ImportRule"("sort");

-- CreateIndex
CREATE INDEX "DinaboxImport_projectId_createdAt_idx" ON "DinaboxImport"("projectId", "createdAt");

-- AddForeignKey
ALTER TABLE "ProductRoute" ADD CONSTRAINT "ProductRoute_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DinaboxImport" ADD CONSTRAINT "DinaboxImport_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DinaboxImport" ADD CONSTRAINT "DinaboxImport_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
