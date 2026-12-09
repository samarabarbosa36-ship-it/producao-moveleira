-- AlterTable
ALTER TABLE "BoardAttachment" ADD COLUMN     "fetchError" TEXT,
ADD COLUMN     "sourceUrl" TEXT;

-- CreateTable
CREATE TABLE "TrelloSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "apiKey" TEXT NOT NULL,
    "tokenEnc" TEXT NOT NULL,
    "memberName" TEXT,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrelloSettings_pkey" PRIMARY KEY ("id")
);

