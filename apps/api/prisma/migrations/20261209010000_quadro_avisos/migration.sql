-- AlterTable
ALTER TABLE "TeamMember" ADD COLUMN     "phone" TEXT,
ADD COLUMN     "userId" TEXT;

-- CreateTable
CREATE TABLE "BoardNotification" (
    "id" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "actorName" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BoardNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BoardNotification_memberId_readAt_idx" ON "BoardNotification"("memberId", "readAt");

-- CreateIndex
CREATE UNIQUE INDEX "TeamMember_userId_key" ON "TeamMember"("userId");

-- AddForeignKey
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardNotification" ADD CONSTRAINT "BoardNotification_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "TeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardNotification" ADD CONSTRAINT "BoardNotification_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "BoardCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

