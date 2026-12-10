-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'MONTADOR';

-- CreateTable
CREATE TABLE "ScheduleFile" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "content" BYTEA NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScheduleFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ScheduleFile_eventId_idx" ON "ScheduleFile"("eventId");

-- AddForeignKey
ALTER TABLE "ScheduleFile" ADD CONSTRAINT "ScheduleFile_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "ScheduleEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleFile" ADD CONSTRAINT "ScheduleFile_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

