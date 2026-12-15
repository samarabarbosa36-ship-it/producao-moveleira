-- CreateTable
CREATE TABLE "LotProject" (
    "lotId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "LotProject_pkey" PRIMARY KEY ("lotId","projectId")
);

-- CreateIndex
CREATE INDEX "LotProject_projectId_idx" ON "LotProject"("projectId");

-- AddForeignKey
ALTER TABLE "LotProject" ADD CONSTRAINT "LotProject_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "Lot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LotProject" ADD CONSTRAINT "LotProject_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Lotes que já existem: o projeto principal entra na lista de projetos do lote.
INSERT INTO "LotProject" ("lotId", "projectId") SELECT "id", "projectId" FROM "Lot" ON CONFLICT DO NOTHING;
