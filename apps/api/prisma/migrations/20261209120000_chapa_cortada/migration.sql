-- AlterTable
ALTER TABLE "CutPlanSheet" ADD COLUMN     "cutAt" TIMESTAMP(3),
ADD COLUMN     "cutById" TEXT;

-- AddForeignKey
ALTER TABLE "CutPlanSheet" ADD CONSTRAINT "CutPlanSheet_cutById_fkey" FOREIGN KEY ("cutById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

