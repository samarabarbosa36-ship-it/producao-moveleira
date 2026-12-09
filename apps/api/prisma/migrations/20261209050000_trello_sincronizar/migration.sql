-- AlterTable
ALTER TABLE "BoardCard" ADD COLUMN     "trelloListId" TEXT,
ADD COLUMN     "trelloSnap" JSONB;

-- AlterTable
ALTER TABLE "TrelloSettings" ADD COLUMN     "boardId" TEXT,
ADD COLUMN     "boardName" TEXT,
ADD COLUMN     "lastSync" JSONB,
ADD COLUMN     "lastSyncAt" TIMESTAMP(3),
ADD COLUMN     "syncEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "syncMinutes" INTEGER NOT NULL DEFAULT 5;

