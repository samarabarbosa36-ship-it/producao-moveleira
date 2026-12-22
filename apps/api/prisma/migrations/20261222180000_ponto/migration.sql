-- CreateTable
CREATE TABLE "TimePunch" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimePunch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DayReport" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "items" JSONB NOT NULL,
    "pending" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DayReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TimePunch_userId_day_idx" ON "TimePunch"("userId", "day");

-- CreateIndex
CREATE INDEX "TimePunch_day_idx" ON "TimePunch"("day");

-- CreateIndex
CREATE INDEX "DayReport_day_idx" ON "DayReport"("day");

-- CreateIndex
CREATE UNIQUE INDEX "DayReport_userId_day_key" ON "DayReport"("userId", "day");

-- AddForeignKey
ALTER TABLE "TimePunch" ADD CONSTRAINT "TimePunch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DayReport" ADD CONSTRAINT "DayReport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Só uma batida válida por pessoa por minuto (canceladas não contam)
CREATE UNIQUE INDEX "TimePunch_userId_at_valid_key" ON "TimePunch"("userId", "at") WHERE "cancelledAt" IS NULL;
