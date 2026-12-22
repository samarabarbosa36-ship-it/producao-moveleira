-- CreateTable
CREATE TABLE "SystemRating" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "stars" INTEGER,
    "problem" TEXT,
    "idea" TEXT,
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SystemRating_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SystemRating_day_idx" ON "SystemRating"("day");

-- CreateIndex
CREATE UNIQUE INDEX "SystemRating_userId_day_key" ON "SystemRating"("userId", "day");

-- AddForeignKey
ALTER TABLE "SystemRating" ADD CONSTRAINT "SystemRating_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
