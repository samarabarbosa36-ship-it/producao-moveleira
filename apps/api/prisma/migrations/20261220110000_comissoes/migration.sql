-- AlterTable
ALTER TABLE "BoardCard" ADD COLUMN     "commissionPct" DECIMAL(5,2);

-- AlterTable
ALTER TABLE "TeamMember" ADD COLUMN     "commissionPct" DECIMAL(5,2);

-- CreateTable
CREATE TABLE "CommissionClose" (
    "id" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "base" DECIMAL(14,2) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "payableId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommissionClose_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CommissionClose_sellerId_month_key" ON "CommissionClose"("sellerId", "month");

-- AddForeignKey
ALTER TABLE "CommissionClose" ADD CONSTRAINT "CommissionClose_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "TeamMember"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
