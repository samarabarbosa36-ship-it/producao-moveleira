-- AlterTable
ALTER TABLE "BoardCard" ADD COLUMN     "queueDoneAt" TIMESTAMP(3),
ADD COLUMN     "sourceCardId" TEXT;

-- AlterTable
ALTER TABLE "BoardColumn" ADD COLUMN     "queue" BOOLEAN NOT NULL DEFAULT false;

-- AddForeignKey
ALTER TABLE "BoardCard" ADD CONSTRAINT "BoardCard_sourceCardId_fkey" FOREIGN KEY ("sourceCardId") REFERENCES "BoardCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

