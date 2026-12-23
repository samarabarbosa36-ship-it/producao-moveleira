-- CreateTable
CREATE TABLE "ShopTool" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "details" TEXT,
    "location" TEXT,
    "notes" TEXT,
    "photoPath" TEXT,
    "photoMime" TEXT,
    "photoAt" TIMESTAMP(3),
    "retiredAt" TIMESTAMP(3),
    "retiredReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopTool_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopToolUse" (
    "id" TEXT NOT NULL,
    "toolId" TEXT NOT NULL,
    "memberId" TEXT,
    "personName" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "wantedDate" DATE,
    "position" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "purpose" TEXT,
    "takenAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "returnedAt" TIMESTAMP(3),
    "returnNote" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShopToolUse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopToolRepair" (
    "id" TEXT NOT NULL,
    "toolId" TEXT NOT NULL,
    "problem" TEXT NOT NULL,
    "personName" TEXT,
    "place" TEXT,
    "expectedDate" DATE,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openedByName" TEXT NOT NULL,
    "doneAt" TIMESTAMP(3),
    "doneNote" TEXT,
    "cost" DECIMAL(12,2),

    CONSTRAINT "ShopToolRepair_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShopTool_number_key" ON "ShopTool"("number");

-- CreateIndex
CREATE INDEX "ShopToolUse_toolId_state_idx" ON "ShopToolUse"("toolId", "state");

-- CreateIndex
CREATE INDEX "ShopToolRepair_toolId_openedAt_idx" ON "ShopToolRepair"("toolId", "openedAt");

-- AddForeignKey
ALTER TABLE "ShopToolUse" ADD CONSTRAINT "ShopToolUse_toolId_fkey" FOREIGN KEY ("toolId") REFERENCES "ShopTool"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopToolUse" ADD CONSTRAINT "ShopToolUse_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "TeamMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopToolRepair" ADD CONSTRAINT "ShopToolRepair_toolId_fkey" FOREIGN KEY ("toolId") REFERENCES "ShopTool"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Só uma pessoa com a ferramenta e só um conserto aberto por vez (o Prisma não descreve índice parcial).
CREATE UNIQUE INDEX "ShopToolUse_usando_key" ON "ShopToolUse"("toolId") WHERE "state" = 'USANDO';
CREATE UNIQUE INDEX "ShopToolRepair_aberto_key" ON "ShopToolRepair"("toolId") WHERE "doneAt" IS NULL;
