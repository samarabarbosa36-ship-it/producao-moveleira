-- CreateTable
CREATE TABLE "Design3D" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "client" TEXT,
    "data" JSONB NOT NULL,
    "rev" INTEGER NOT NULL DEFAULT 1,
    "projectId" TEXT,
    "sentRev" INTEGER,
    "sentAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Design3D_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Design3D_number_key" ON "Design3D"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Design3D_projectId_key" ON "Design3D"("projectId");

-- AddForeignKey
ALTER TABLE "Design3D" ADD CONSTRAINT "Design3D_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Design3D" ADD CONSTRAINT "Design3D_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Design3D" ADD CONSTRAINT "Design3D_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
