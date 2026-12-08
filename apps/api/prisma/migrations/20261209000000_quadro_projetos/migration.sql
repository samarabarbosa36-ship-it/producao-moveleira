-- CreateEnum
CREATE TYPE "CardPriority" AS ENUM ('BAIXA', 'NORMAL', 'ALTA', 'URGENTE');

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'VENDEDOR';

-- CreateTable
CREATE TABLE "TeamMember" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "functions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "trelloId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeamMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoardColumn" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" DOUBLE PRECISION NOT NULL,
    "ownerIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "color" TEXT,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "trelloId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BoardColumn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoardCard" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "columnId" TEXT NOT NULL,
    "position" DOUBLE PRECISION NOT NULL,
    "title" TEXT NOT NULL,
    "clientName" TEXT,
    "phone" TEXT,
    "city" TEXT,
    "environments" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sellerId" TEXT,
    "designerId" TEXT,
    "memberIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "materials" TEXT,
    "handles" TEXT,
    "hardware" TEXT,
    "description" TEXT,
    "dinaboxCode" TEXT,
    "saleValue" DECIMAL(14,2),
    "paymentTerms" TEXT,
    "dueDate" DATE,
    "priority" "CardPriority" NOT NULL DEFAULT 'NORMAL',
    "labels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "completedAt" TIMESTAMP(3),
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "trelloId" TEXT,
    "trelloUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BoardCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoardChecklist" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "BoardChecklist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoardChecklistItem" (
    "id" TEXT NOT NULL,
    "checklistId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "position" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "BoardChecklistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoardComment" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "userId" TEXT,
    "authorName" TEXT,
    "type" TEXT NOT NULL DEFAULT 'comentario',
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BoardComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoardAttachment" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "content" BYTEA,
    "url" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BoardAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TeamMember_name_key" ON "TeamMember"("name");

-- CreateIndex
CREATE UNIQUE INDEX "TeamMember_trelloId_key" ON "TeamMember"("trelloId");

-- CreateIndex
CREATE UNIQUE INDEX "BoardColumn_trelloId_key" ON "BoardColumn"("trelloId");

-- CreateIndex
CREATE UNIQUE INDEX "BoardCard_number_key" ON "BoardCard"("number");

-- CreateIndex
CREATE UNIQUE INDEX "BoardCard_trelloId_key" ON "BoardCard"("trelloId");

-- CreateIndex
CREATE INDEX "BoardCard_columnId_position_idx" ON "BoardCard"("columnId", "position");

-- CreateIndex
CREATE INDEX "BoardCard_completedAt_idx" ON "BoardCard"("completedAt");

-- CreateIndex
CREATE INDEX "BoardChecklist_cardId_idx" ON "BoardChecklist"("cardId");

-- CreateIndex
CREATE INDEX "BoardChecklistItem_checklistId_idx" ON "BoardChecklistItem"("checklistId");

-- CreateIndex
CREATE INDEX "BoardComment_cardId_idx" ON "BoardComment"("cardId");

-- CreateIndex
CREATE INDEX "BoardAttachment_cardId_idx" ON "BoardAttachment"("cardId");

-- AddForeignKey
ALTER TABLE "BoardCard" ADD CONSTRAINT "BoardCard_columnId_fkey" FOREIGN KEY ("columnId") REFERENCES "BoardColumn"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardCard" ADD CONSTRAINT "BoardCard_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "TeamMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardCard" ADD CONSTRAINT "BoardCard_designerId_fkey" FOREIGN KEY ("designerId") REFERENCES "TeamMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardChecklist" ADD CONSTRAINT "BoardChecklist_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "BoardCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardChecklistItem" ADD CONSTRAINT "BoardChecklistItem_checklistId_fkey" FOREIGN KEY ("checklistId") REFERENCES "BoardChecklist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardComment" ADD CONSTRAINT "BoardComment_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "BoardCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardComment" ADD CONSTRAINT "BoardComment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardAttachment" ADD CONSTRAINT "BoardAttachment_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "BoardCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardAttachment" ADD CONSTRAINT "BoardAttachment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

