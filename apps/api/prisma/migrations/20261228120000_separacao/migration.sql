-- CreateTable
CREATE TABLE "PickEntry" (
    "id" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" DECIMAL(14,4) NOT NULL,
    "userId" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PickEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PickDelivery" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "approvalId" TEXT NOT NULL,
    "receivedBy" TEXT NOT NULL,
    "memberId" TEXT,
    "items" JSONB NOT NULL,
    "note" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PickDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PickEntry_approvalId_idx" ON "PickEntry"("approvalId");

-- CreateIndex
CREATE UNIQUE INDEX "PickDelivery_number_key" ON "PickDelivery"("number");

-- CreateIndex
CREATE INDEX "PickDelivery_approvalId_idx" ON "PickDelivery"("approvalId");

-- AddForeignKey
ALTER TABLE "PickEntry" ADD CONSTRAINT "PickEntry_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "ProjectApproval"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickEntry" ADD CONSTRAINT "PickEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickDelivery" ADD CONSTRAINT "PickDelivery_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "ProjectApproval"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickDelivery" ADD CONSTRAINT "PickDelivery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

