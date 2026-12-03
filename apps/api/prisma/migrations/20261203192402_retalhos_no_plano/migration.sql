-- AlterTable
ALTER TABLE "CutPlanSheet" ADD COLUMN     "offcutId" TEXT;

-- AddForeignKey
ALTER TABLE "CutPlanSheet" ADD CONSTRAINT "CutPlanSheet_offcutId_fkey" FOREIGN KEY ("offcutId") REFERENCES "Offcut"("id") ON DELETE SET NULL ON UPDATE CASCADE;
